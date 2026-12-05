"""Tests for S1 /sync/push (RED-first priority, idempotency, policy, audit) and seed_demo."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.db import SessionLocal
from app.main import app
from app.models.episodes import CareEpisode, EpisodeEvent
from app.models.governance import AuditEvent
from app.models.identity import RosterEntry, User, WorkerProfile
from app.models.patients import Patient
from app.seed_demo import DEMO_ACCOUNTS, seed_demo_data


def _login(client: TestClient, email: str, password: str) -> str:
    res = client.post(
        "/api/v1/auth/login",
        json={"identifier": email, "password": password},
    )
    assert res.status_code == 200, res.text
    return str(res.json()["csrf_token"])


def test_seed_demo_and_sync_push_priority_idempotency_policy_audit() -> None:
    with SessionLocal() as db:
        ids = seed_demo_data(db, reset=True)
    assert "worker_id" in ids and "doctor_id" in ids

    client = TestClient(app)

    # Non-worker (doctor) cannot push sync events -> 403 + audit denied
    doc_email, doc_pw, _ = DEMO_ACCOUNTS["doctor"]
    doc_csrf = _login(client, doc_email, doc_pw)
    denied_res = client.post(
        "/api/v1/sync/push",
        json={"events": []},
        headers={"X-CSRF-Token": doc_csrf},
    )
    assert denied_res.status_code == 403

    # Worker logs in online against real API
    w_email, w_pw, _ = DEMO_ACCOUNTS["worker"]
    w_csrf = _login(client, w_email, w_pw)

    pt_green_id = str(uuid.uuid4())
    pt_red_id = str(uuid.uuid4())
    ep_green_id = str(uuid.uuid4())
    ep_red_id = str(uuid.uuid4())
    ev_green_id = str(uuid.uuid4())
    ev_red_id = str(uuid.uuid4())
    now_iso = datetime.now(UTC).isoformat()

    # Send GREEN event BEFORE RED event in array -> server must apply RED first (lower sync_seq)
    payload = {
        "events": [
            {
                "client_event_id": str(uuid.uuid4()),
                "type": "patient_registered",
                "entity_id": pt_green_id,
                "priority": 2,
                "device_time": now_iso,
                "payload": {
                    "client_patient_id": pt_green_id,
                    "name": "Green Patient",
                    "sex": "M",
                    "age_value": 28,
                    "age_unit": "years",
                    "village": "Veliminedu",
                },
            },
            {
                "client_event_id": str(uuid.uuid4()),
                "type": "patient_registered",
                "entity_id": pt_red_id,
                "priority": 0,
                "device_time": now_iso,
                "payload": {
                    "client_patient_id": pt_red_id,
                    "name": "Red Patient",
                    "sex": "F",
                    "age_value": 54,
                    "age_unit": "years",
                    "village": "Veliminedu",
                },
            },
            {
                "client_event_id": ev_green_id,
                "type": "intake_submitted",
                "entity_id": ep_green_id,
                "priority": 2,
                "device_time": now_iso,
                "payload": {
                    "client_patient_id": pt_green_id,
                    "level": "GREEN",
                    "intake": {"symptoms": ["cough"], "danger_signs": {}, "audio_lang": "hi"},
                    "vitals": {"spo2": 98, "resp_rate": 16, "sbp": 120, "pulse": 76},
                    "triage_result": {
                        "level": "GREEN",
                        "primary_pathway": "adult",
                        "news2_score": 0,
                        "fired_rule_ids": [],
                        "reasons": [],
                    },
                },
            },
            {
                "client_event_id": ev_red_id,
                "type": "intake_submitted",
                "entity_id": ep_red_id,
                "priority": 0,
                "device_time": now_iso,
                "payload": {
                    "client_patient_id": pt_red_id,
                    "level": "RED",
                    "intake": {
                        "symptoms": ["chest_pain"],
                        "danger_signs": {"chest_pain": "yes"},
                        "audio_lang": "hi",
                    },
                    "vitals": {"spo2": 89, "resp_rate": 26, "sbp": 88, "pulse": 115},
                    "triage_result": {
                        "level": "RED",
                        "primary_pathway": "adult",
                        "news2_score": 12,
                        "fired_rule_ids": ["adult_hard_red_spo2_le_91", "news2_ge_7"],
                        "reasons": [],
                    },
                },
            },
        ]
    }

    push_res = client.post(
        "/api/v1/sync/push",
        json=payload,
        headers={"X-CSRF-Token": w_csrf},
    )
    assert push_res.status_code == 200, push_res.text
    results = {r["client_event_id"]: r for r in push_res.json()["results"]}
    assert results[ev_red_id]["status"] == "applied"
    assert results[ev_green_id]["status"] == "applied"
    assert results[ev_red_id]["sync_seq"] < results[ev_green_id]["sync_seq"]

    # Replay same batch -> idempotent, zero duplicate episodes
    replay_res = client.post(
        "/api/v1/sync/push",
        json=payload,
        headers={"X-CSRF-Token": w_csrf},
    )
    assert replay_res.status_code == 200
    replay_results = {r["client_event_id"]: r for r in replay_res.json()["results"]}
    assert replay_results[ev_red_id]["status"] == "idempotent"
    assert replay_results[ev_green_id]["status"] == "idempotent"

    with SessionLocal() as db:
        ep_count = db.execute(select(func.count()).select_from(CareEpisode)).scalar_one()
        assert ep_count == 2

        # Second worker cannot submit intake for first worker's patient (IDOR check)
        from app.auth.passwords import hash_password, hash_token
        from app.models.enums import AccountStatus, Lang, Role

        w2_id = uuid.uuid4()
        r2_id = uuid.uuid4()
        db.add(
            User(
                id=w2_id,
                role=Role.WORKER,
                name="Other Worker",
                email="worker2@demo.local",
                password_hash=hash_password("OtherPass@123"),
                lang_pref=Lang.EN,
                status=AccountStatus.APPROVED.value,
            )
        )
        db.add(
            RosterEntry(
                id=r2_id,
                name="Other Worker",
                phone="9000000199",
                invite_code_hash=hash_token("INV2"),
                activated=True,
            )
        )
        db.flush()
        db.add(WorkerProfile(user_id=w2_id, roster_id=r2_id, active=True))
        db.commit()

    w2_client = TestClient(app)
    w2_csrf = _login(w2_client, "worker2@demo.local", "OtherPass@123")
    idor_res = w2_client.post(
        "/api/v1/sync/push",
        json={
            "events": [
                {
                    "client_event_id": str(uuid.uuid4()),
                    "type": "intake_submitted",
                    "entity_id": str(uuid.uuid4()),
                    "priority": 0,
                    "device_time": now_iso,
                    "payload": {
                        "client_patient_id": pt_red_id,
                        "level": "RED",
                        "triage_result": {"level": "RED", "primary_pathway": "adult"},
                    },
                }
            ]
        },
        headers={"X-CSRF-Token": w2_csrf},
    )
    assert idor_res.status_code == 200
    assert idor_res.json()["results"][0]["status"] == "denied"

    with SessionLocal() as db:
        # Audit events recorded for allowed and denied sync actions
        audit_actions = db.execute(select(AuditEvent.action, AuditEvent.outcome)).all()
        assert ("sync:intake_submitted", "allowed") in audit_actions
        assert ("sync:intake_submitted", "denied") in audit_actions
        assert ("sync:push", "denied") in audit_actions

        # Confirm Patient & EpisodeEvent rows exist cleanly
        pt_count = db.execute(select(func.count()).select_from(Patient)).scalar_one()
        assert pt_count == 3  # 1 seeded + 2 synced
        assert db.execute(select(func.count()).select_from(EpisodeEvent)).scalar_one() == 2
