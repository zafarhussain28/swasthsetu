"""Tests for S4 worker inbox, 'Told patient' acknowledgement, and patient next-step view."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.seed_demo import DEMO_ACCOUNTS, seed_demo_data


def _login(client: TestClient, email: str, password: str) -> str:
    res = client.post("/api/v1/auth/login", json={"identifier": email, "password": password})
    assert res.status_code == 200, res.text
    return str(res.json()["csrf_token"])


def test_worker_inbox_ack_and_patient_next_step_with_verbatim_rx() -> None:
    with SessionLocal() as db:
        ids = seed_demo_data(db, reset=True)
        patient_id = ids["patient_id"]

    w_client = TestClient(app)
    w_email, w_pw, _ = DEMO_ACCOUNTS["worker"]
    w_csrf = _login(w_client, w_email, w_pw)

    ep_id = str(uuid.uuid4())
    now_iso = datetime.now(UTC).isoformat()

    push_res = w_client.post(
        "/api/v1/sync/push",
        json={
            "events": [
                {
                    "client_event_id": str(uuid.uuid4()),
                    "type": "intake_submitted",
                    "entity_id": ep_id,
                    "priority": 1,
                    "device_time": now_iso,
                    "payload": {
                        "client_patient_id": patient_id,
                        "level": "YELLOW",
                        "vitals": {"spo2": 95, "resp_rate": 21, "sbp": 115, "pulse": 96},
                        "triage_result": {
                            "level": "YELLOW",
                            "primary_pathway": "adult",
                            "news2_score": 3,
                            "fired_rule_ids": [],
                            "reasons": [],
                        },
                    },
                }
            ]
        },
        headers={"X-CSRF-Token": w_csrf},
    )
    assert push_res.status_code == 200

    # Doctor claims and submits prescription
    d_client = TestClient(app)
    d_email, d_pw, _ = DEMO_ACCOUNTS["doctor"]
    d_csrf = _login(d_client, d_email, d_pw)
    claim_res = d_client.post(f"/api/v1/episodes/{ep_id}/claim", headers={"X-CSRF-Token": d_csrf})
    assert claim_res.status_code == 200

    rx_text = "Tab Azithromycin 500mg OD x 3 days"
    rx_res = d_client.post(
        f"/api/v1/episodes/{ep_id}/prescriptions",
        json={"body_text": rx_text, "test_name": "CBC", "follow_up_date": "2026-12-08"},
        headers={"X-CSRF-Token": d_csrf},
    )
    assert rx_res.status_code == 200

    # Worker views inbox and marks "Told patient"
    inbox_res = w_client.get("/api/v1/worker/inbox")
    assert inbox_res.status_code == 200
    items = inbox_res.json()["items"]
    assert len(items) == 1
    msg_id = items[0]["id"]
    assert items[0]["rx_body_text"] == rx_text
    assert items[0]["read_at"] is None

    ack_res = w_client.post(f"/api/v1/messages/{msg_id}/ack", headers={"X-CSRF-Token": w_csrf})
    assert ack_res.status_code == 200
    assert ack_res.json()["read_at"] is not None

    # Non-patient (doctor) cannot call /patient/episodes -> 403
    assert d_client.get("/api/v1/patient/episodes").status_code == 403

    # Patient logs in and views next step, progress, and verbatim prescription
    p_client = TestClient(app)
    p_email, p_pw, _ = DEMO_ACCOUNTS["patient"]
    _login(p_client, p_email, p_pw)

    p_res = p_client.get("/api/v1/patient/episodes")
    assert p_res.status_code == 200
    p_items = p_res.json()["items"]
    assert len(p_items) == 1
    assert p_items[0]["next_step"] == "CBC"
    assert p_items[0]["progress"] == {"done": 0, "total": 2}
    assert p_items[0]["prescription"]["body_text"] == rx_text
