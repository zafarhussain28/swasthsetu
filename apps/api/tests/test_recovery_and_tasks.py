"""Tests for S5 last-mile recovery, task completion, and simulated missed follow-up."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi.testclient import TestClient
from pytest import MonkeyPatch

from app.config import get_settings
from app.db import SessionLocal
from app.main import app
from app.seed_demo import DEMO_ACCOUNTS, seed_demo_data


def _login(client: TestClient, email: str, password: str) -> str:
    res = client.post("/api/v1/auth/login", json={"identifier": email, "password": password})
    assert res.status_code == 200, res.text
    return str(res.json()["csrf_token"])


def test_patient_recovers_unavailable_lab_completes_task_and_worker_simulates_followup(
    monkeypatch: MonkeyPatch,
) -> None:
    monkeypatch.setenv("DEMO_MODE", "false")
    get_settings.cache_clear()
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

    # Doctor claims and submits prescription with test_name so get_test targets unavailable lab
    d_client = TestClient(app)
    d_email, d_pw, _ = DEMO_ACCOUNTS["doctor"]
    d_csrf = _login(d_client, d_email, d_pw)
    claim_res = d_client.post(f"/api/v1/episodes/{ep_id}/claim", headers={"X-CSRF-Token": d_csrf})
    assert claim_res.status_code == 200

    rx_res = d_client.post(
        f"/api/v1/episodes/{ep_id}/prescriptions",
        json={
            "body_text": "Tab Paracetamol 500mg SOS",
            "test_name": "CBC",
            "follow_up_date": "2026-12-09",
        },
        headers={"X-CSRF-Token": d_csrf},
    )
    assert rx_res.status_code == 200

    # Patient fetches episodes & facilities
    p_client = TestClient(app)
    p_email, p_pw, _ = DEMO_ACCOUNTS["patient"]
    p_csrf = _login(p_client, p_email, p_pw)

    fac_res = p_client.get("/api/v1/facilities")
    assert fac_res.status_code == 200
    facilities = {f["id"]: f for f in fac_res.json()["items"]}

    p_eps = p_client.get("/api/v1/patient/episodes")
    assert p_eps.status_code == 200
    tasks = p_eps.json()["items"][0]["tasks"]
    test_task = next(t for t in tasks if t["type"] == "get_test")
    orig_fac = facilities[test_task["facility_id"]]
    assert orig_fac["available"] is False

    # Doctor cannot recover/complete patient task (IDOR/relationship check -> 403)
    assert (
        d_client.post(
            f"/api/v1/tasks/{test_task['id']}/recover",
            headers={"X-CSRF-Token": d_csrf},
        ).status_code
        == 403
    )

    # Patient recovers -> rerouted to nearest available lab
    rec_res = p_client.post(
        f"/api/v1/tasks/{test_task['id']}/recover",
        headers={"X-CSRF-Token": p_csrf},
    )
    assert rec_res.status_code == 200, rec_res.text
    proposed = rec_res.json()["proposed_facility"]
    assert proposed["id"] != test_task["facility_id"]
    assert facilities[proposed["id"]]["available"] is True

    # Patient marks task done -> progress updates
    done_res = p_client.post(
        f"/api/v1/tasks/{test_task['id']}/complete",
        headers={"X-CSRF-Token": p_csrf},
    )
    assert done_res.status_code == 200
    assert done_res.json()["status"] == "done"

    p_eps_after = p_client.get("/api/v1/patient/episodes").json()["items"][0]
    assert p_eps_after["progress"]["done"] == 1

    # Worker lists tasks & simulates missed follow-up -> creates visit_patient task
    wt_before = w_client.get("/api/v1/worker/tasks")
    assert wt_before.status_code == 200
    assert len(wt_before.json()["episodes"]) >= 1

    # With DEMO_MODE=false, simulate-missed-followup returns 403
    assert (
        w_client.post(
            f"/api/v1/episodes/{ep_id}/simulate-missed-followup",
            headers={"X-CSRF-Token": w_csrf},
        ).status_code
        == 403
    )

    monkeypatch.setenv("DEMO_MODE", "true")
    get_settings.cache_clear()

    sim_res = w_client.post(
        f"/api/v1/episodes/{ep_id}/simulate-missed-followup",
        headers={"X-CSRF-Token": w_csrf},
    )
    assert sim_res.status_code == 200, sim_res.text
    assert sim_res.json()["task"]["type"] == "visit_patient"
    assert sim_res.json()["task"]["status"] == "open"
    get_settings.cache_clear()
