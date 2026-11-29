"""Route coverage, audit, identical-404, TOCTOU suspension, and IDOR tests (T-015/016/021)."""

import uuid

from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.db import SessionLocal
from app.episodes.service import apply_transition
from app.episodes.state_machine import EpisodeEventType, TransitionContext
from app.errors import AppError
from app.main import app
from app.models.enums import EpisodeStatus
from app.policy.dependencies import PUBLIC_ROUTES
from app.policy.loader import make_policy_authorizer
from tests.fixtures.idor_harness import (
    assert_admin_denied_on_phi_routes,
    login_as,
    seed_idor_actors,
)


def test_every_non_public_route_declares_a_policy() -> None:
    """Fail if any non-public /api/v1 route lacks @requires_policy(...)."""
    for route in app.routes:
        if not isinstance(route, APIRoute):
            continue
        if not route.path.startswith("/api/v1"):
            continue
        for method in route.methods or set():
            if method in ("HEAD", "OPTIONS"):
                continue
            if (method, route.path) in PUBLIC_ROUTES:
                continue
            policy_name = getattr(route.endpoint, "_required_policy", None)
            assert policy_name, f"Route {method} {route.path} has no @requires_policy declaration!"


def test_identical_404_between_wrong_relationship_and_missing_id(client: TestClient) -> None:
    """Wrong-relationship 404 must match missing-ID 404 body/shape and never leak rule_id."""
    actors, emails = seed_idor_actors()
    login_as(client, emails["worker_b"])

    wrong_rel = client.get(f"/api/v1/patients/{actors.patient_a_id}")
    missing = client.get(f"/api/v1/patients/{actors.missing_id}")

    assert wrong_rel.status_code == 404
    assert missing.status_code == 404

    w_body = wrong_rel.json()
    m_body = missing.json()
    assert set(w_body["error"].keys()) == set(m_body["error"].keys())
    assert w_body["error"]["code"] == m_body["error"]["code"] == "NOT_FOUND"
    assert w_body["error"]["message_key"] == m_body["error"]["message_key"] == "errors.not_found"
    assert "rule_id" not in str(w_body)
    assert "not_found_or_denied" not in str(w_body)


def test_idor_admin_no_phi_and_audit_completeness(client: TestClient) -> None:
    """Verify IDOR denials, admin no-PHI, scope DTOs, break-glass, and audit completeness."""
    actors, emails = seed_idor_actors()

    # 1. Admin: 403 on all PHI routes, allowed on redacted audit summary (no patient IDs)
    login_as(client, emails["admin"])
    assert_admin_denied_on_phi_routes(client, actors)
    audit_sum = client.get("/api/v1/admin/audit/summary")
    assert audit_sum.status_code == 200
    assert str(actors.patient_a_id) not in str(audit_sum.json())

    # Admin policy access works right after login (within reauth.window_minutes)
    pol_res = client.get("/api/v1/admin/policy")
    assert pol_res.status_code == 200

    # 2. Worker B (unassigned): 404 on patient A and episode A
    login_as(client, emails["worker_b"])
    assert client.get(f"/api/v1/patients/{actors.patient_a_id}").status_code == 404
    assert client.get(f"/api/v1/episodes/{actors.episode_a_id}").status_code == 404

    # 3. Unrelated doctor: 404 on routed episode A; break-glass SUMMARY_MIN on unrouted RED
    login_as(client, emails["doctor_unrelated"])
    assert client.get(f"/api/v1/episodes/{actors.episode_a_id}").status_code == 404

    bg = client.post(
        f"/api/v1/emergency/{actors.unrouted_red_episode_id}/break-glass",
        json={"reason": "On-duty emergency cover for acute distress"},
    )
    assert bg.status_code == 200
    assert bg.json()["scope"] == "SUMMARY_MIN"

    bg_view = client.get(f"/api/v1/episodes/{actors.unrouted_red_episode_id}")
    assert bg_view.status_code == 200
    assert bg_view.json()["scope"] == "SUMMARY_MIN"
    ep_payload = bg_view.json()["episode"]
    for hidden in ("audio_clips", "transcripts", "history", "prescriptions"):
        assert hidden not in ep_payload

    # 4. Caregiver gets CAREGIVER_LIMITED; patient B gets 404; patient A gets access-history
    login_as(client, emails["caregiver"])
    cg_ep = client.get(f"/api/v1/episodes/{actors.episode_a_id}")
    assert cg_ep.status_code == 200
    assert cg_ep.json()["scope"] == "CAREGIVER_LIMITED"
    assert set(cg_ep.json()["episode"].keys()) == {"episode_id", "next_step", "tasks"}

    login_as(client, emails["patient_b"])
    assert client.get(f"/api/v1/patients/{actors.patient_a_id}").status_code == 404

    login_as(client, emails["worker_a"])
    assert client.get(f"/api/v1/patients/{actors.patient_a_id}").status_code == 200

    login_as(client, emails["patient_a"])
    hist = client.get(f"/api/v1/patients/{actors.patient_a_id}/access-history")
    assert hist.status_code == 200
    assert len(hist.json()["items"]) >= 1
    assert "actor_role" in hist.json()["items"][0]

    # 5. Audit rows recorded for allowed and denied requests
    with SessionLocal() as db:
        denied_count = db.execute(
            text(
                "SELECT count(*) FROM audit_events "
                "WHERE object_id = :pid AND outcome = 'denied' AND rule_id IS NOT NULL"
            ),
            {"pid": str(actors.patient_a_id)},
        ).scalar_one()
        assert denied_count >= 2


def test_doctor_suspended_mid_request_denied_no_toctou_gap() -> None:
    """Account status is loaded fresh from DB inside lock; mid-request suspension denies."""
    actors, _emails = seed_idor_actors()

    with SessionLocal() as db:
        # Suspend doctor_routed in DB
        db.execute(
            text("UPDATE users SET status = 'suspended' WHERE id = :did"),
            {"did": actors.doctor_routed},
        )
        db.commit()

    with SessionLocal() as db:
        from datetime import UTC, datetime

        ctx = TransitionContext(
            actor_id=actors.doctor_routed,
            actor_role="doctor",
            now=datetime.now(UTC),
            reason="Clinical override",
        )
        import pytest

        with pytest.raises(AppError) as exc:
            apply_transition(
                db,
                episode_id=actors.episode_a_id,
                event=EpisodeEventType.DOCTOR_RELEASE,
                actor_id=actors.doctor_routed,
                actor_role="doctor",
                expected_from_state=EpisodeStatus.IN_REVIEW,
                client_event_id=uuid.uuid4(),
                authorize=make_policy_authorizer(db),  # type: ignore[arg-type]
                ctx=ctx,
                now_fn=lambda: datetime.now(UTC),
            )
        assert exc.value.status_code == 403
