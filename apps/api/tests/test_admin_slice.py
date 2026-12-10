"""Tests for S6 admin non-PHI aggregates and mock doctor verification."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi.testclient import TestClient
from pytest import MonkeyPatch
from sqlalchemy import select

from app.config import get_settings
from app.db import SessionLocal
from app.main import app
from app.models.governance import AuditEvent
from app.seed_demo import DEMO_ACCOUNTS, seed_demo_data


def _login(client: TestClient, email: str, password: str) -> str:
    res = client.post("/api/v1/auth/login", json={"identifier": email, "password": password})
    assert res.status_code == 200, res.text
    return str(res.json()["csrf_token"])


def test_admin_summary_no_phi_and_mock_doctor_verification_audited(
    monkeypatch: MonkeyPatch,
) -> None:
    monkeypatch.setenv("DEMO_MODE", "false")
    get_settings.cache_clear()
    with SessionLocal() as db:
        ids = seed_demo_data(db, reset=True)
        patient_id = ids["patient_id"]

    # Seed one RED episode via worker sync so counts reflect real DB state
    w_client = TestClient(app)
    w_email, w_pw, _ = DEMO_ACCOUNTS["worker"]
    w_csrf = _login(w_client, w_email, w_pw)
    ep_id = str(uuid.uuid4())
    push_res = w_client.post(
        "/api/v1/sync/push",
        json={
            "events": [
                {
                    "client_event_id": str(uuid.uuid4()),
                    "type": "intake_submitted",
                    "entity_id": ep_id,
                    "priority": 0,
                    "device_time": datetime.now(UTC).isoformat(),
                    "payload": {
                        "client_patient_id": patient_id,
                        "level": "RED",
                        "vitals": {"spo2": 88},
                        "triage_result": {
                            "level": "RED",
                            "primary_pathway": "adult",
                            "news2_score": 5,
                            "fired_rule_ids": ["adult_hard_red_spo2_le_91"],
                            "reasons": [],
                        },
                    },
                }
            ]
        },
        headers={"X-CSRF-Token": w_csrf},
    )
    assert push_res.status_code == 200

    # Patient cannot access admin summary or verify endpoint
    p_client = TestClient(app)
    p_email, p_pw, _ = DEMO_ACCOUNTS["patient"]
    p_csrf = _login(p_client, p_email, p_pw)
    assert p_client.get("/api/v1/admin/summary").status_code == 403
    assert (
        p_client.post(
            "/api/v1/admin/verify-doctor-mock",
            json={"registration_number": "TSMC-DEMO-2026", "state_council": "TSMC"},
            headers={"X-CSRF-Token": p_csrf},
        ).status_code
        == 403
    )

    # Admin gets non-PHI summary
    a_client = TestClient(app)
    a_email, a_pw, _ = DEMO_ACCOUNTS["admin"]
    a_csrf = _login(a_client, a_email, a_pw)
    sum_res = a_client.get("/api/v1/admin/summary")
    assert sum_res.status_code == 200, sum_res.text
    body = sum_res.json()
    assert body["by_level"]["RED"] >= 1
    assert "care_completion_rate" in body
    assert "Prototype" in body["prototype_label"]
    assert "Sunita" not in sum_res.text

    # With DEMO_MODE=false (default), mock verify and reset-demo return 403
    assert (
        a_client.post(
            "/api/v1/admin/verify-doctor-mock",
            json={"registration_number": "TSMC-DEMO-2026", "state_council": "TSMC"},
            headers={"X-CSRF-Token": a_csrf},
        ).status_code
        == 403
    )
    assert (
        a_client.post("/api/v1/admin/reset-demo", headers={"X-CSRF-Token": a_csrf}).status_code
        == 403
    )

    monkeypatch.setenv("DEMO_MODE", "true")
    get_settings.cache_clear()

    # Admin runs mock doctor verification -> automatic decision + rule_id + audit row
    ver_res = a_client.post(
        "/api/v1/admin/verify-doctor-mock",
        json={"registration_number": "TSMC-DEMO-2026", "state_council": "TSMC"},
        headers={"X-CSRF-Token": a_csrf},
    )
    assert ver_res.status_code == 200, ver_res.text
    vbody = ver_res.json()
    assert vbody["decision"] == "approved"
    assert vbody["rule_id"] == "doc.verify.auto_match"
    assert "Prototype" in vbody["prototype_label"]

    with SessionLocal() as db:
        audit_rows = (
            db.execute(
                select(AuditEvent).where(AuditEvent.action == "admin:verify_doctor_mock")
            )
            .scalars()
            .all()
        )
        rule_ids = {r.rule_id for r in audit_rows}
        assert "policy.exceptions.deny" in rule_ids
        assert "policy.exceptions.admin" in rule_ids

    # Admin resets demo data via demo-only endpoint
    reset_res = a_client.post("/api/v1/admin/reset-demo", headers={"X-CSRF-Token": a_csrf})
    assert reset_res.status_code == 200, reset_res.text
    assert reset_res.json()["status"] == "reset"
    assert a_client.get("/api/v1/admin/summary").json()["episodes_total"] == 0
    get_settings.cache_clear()
