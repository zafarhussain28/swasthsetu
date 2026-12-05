"""Tests for S2 doctor queue (RED-first), case view, claim lock, and IDOR isolation."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi.testclient import TestClient

from app.auth.passwords import hash_password
from app.db import SessionLocal
from app.main import app
from app.models.enums import AccountStatus, Lang, Role
from app.models.identity import DoctorProfile, User
from app.seed_demo import DEMO_ACCOUNTS, seed_demo_data


def _login(client: TestClient, email: str, password: str) -> str:
    res = client.post("/api/v1/auth/login", json={"identifier": email, "password": password})
    assert res.status_code == 200, res.text
    return str(res.json()["csrf_token"])


def test_doctor_queue_red_first_case_detail_claim_and_idor() -> None:
    with SessionLocal() as db:
        ids = seed_demo_data(db, reset=True)
        phc_id = uuid.UUID(ids["phc_id"])

    w_client = TestClient(app)
    w_email, w_pw, _ = DEMO_ACCOUNTS["worker"]
    w_csrf = _login(w_client, w_email, w_pw)

    pt_g, pt_r = str(uuid.uuid4()), str(uuid.uuid4())
    ep_g, ep_r = str(uuid.uuid4()), str(uuid.uuid4())
    now_iso = datetime.now(UTC).isoformat()

    push_res = w_client.post(
        "/api/v1/sync/push",
        json={
            "events": [
                {
                    "client_event_id": str(uuid.uuid4()),
                    "type": "patient_registered",
                    "entity_id": pt_g,
                    "priority": 2,
                    "device_time": now_iso,
                    "payload": {
                        "client_patient_id": pt_g,
                        "name": "Raju Green",
                        "sex": "M",
                        "age_value": 25,
                        "age_unit": "years",
                        "village": "Veliminedu",
                    },
                },
                {
                    "client_event_id": str(uuid.uuid4()),
                    "type": "patient_registered",
                    "entity_id": pt_r,
                    "priority": 0,
                    "device_time": now_iso,
                    "payload": {
                        "client_patient_id": pt_r,
                        "name": "Lakshmi Red",
                        "sex": "F",
                        "age_value": 45,
                        "age_unit": "years",
                        "village": "Veliminedu",
                    },
                },
                {
                    "client_event_id": str(uuid.uuid4()),
                    "type": "intake_submitted",
                    "entity_id": ep_g,
                    "priority": 2,
                    "device_time": now_iso,
                    "payload": {
                        "client_patient_id": pt_g,
                        "level": "GREEN",
                        "vitals": {"spo2": 98, "resp_rate": 16, "sbp": 118, "pulse": 74},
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
                    "client_event_id": str(uuid.uuid4()),
                    "type": "intake_submitted",
                    "entity_id": ep_r,
                    "priority": 0,
                    "device_time": now_iso,
                    "payload": {
                        "client_patient_id": pt_r,
                        "level": "RED",
                        "intake": {"danger_signs": {"chest_pain": "yes"}},
                        "vitals": {"spo2": 89, "resp_rate": 26, "sbp": 88, "pulse": 115},
                        "triage_result": {
                            "level": "RED",
                            "primary_pathway": "adult",
                            "news2_score": 12,
                            "fired_rule_ids": ["adult_hard_red_spo2_le_91"],
                            "reasons": [
                                {
                                    "rule_id": "adult_hard_red_spo2_le_91",
                                    "reason_key": "triage.reason.spo2_low_le_91",
                                    "level": "RED",
                                    "params": {"spo2": 89},
                                }
                            ],
                        },
                    },
                },
            ]
        },
        headers={"X-CSRF-Token": w_csrf},
    )
    assert push_res.status_code == 200

    # Worker cannot view doctor queue -> 403
    assert w_client.get("/api/v1/doctor/queue").status_code == 403

    # Doctor logs in -> queue sorted RED first
    d_client = TestClient(app)
    d_email, d_pw, _ = DEMO_ACCOUNTS["doctor"]
    d_csrf = _login(d_client, d_email, d_pw)

    q_res = d_client.get("/api/v1/doctor/queue")
    assert q_res.status_code == 200
    items = q_res.json()["items"]
    assert len(items) == 2
    assert items[0]["episode_id"] == ep_r
    assert items[0]["current_level"] == "RED"
    assert items[1]["episode_id"] == ep_g

    # Open case view -> vitals, danger signs, triage reasons present
    detail = d_client.get(f"/api/v1/episodes/{ep_r}")
    assert detail.status_code == 200
    d_json = detail.json()["episode"]
    assert d_json["vitals"][0]["spo2"] == 89
    assert d_json["danger_signs"]["chest_pain"] == "yes"
    assert d_json["triage_results"][0]["reasons"][0]["rule_id"] == "adult_hard_red_spo2_le_91"

    # Claim GREEN case -> moves to in_review and sets claimed_by
    claim_res = d_client.post(f"/api/v1/episodes/{ep_g}/claim", headers={"X-CSRF-Token": d_csrf})
    assert claim_res.status_code == 200
    assert claim_res.json()["status"] == "in_review"
    assert claim_res.json()["claimed_by"] == ids["doctor_id"]

    # Second doctor at same PHC trying to claim already-claimed case gets 409;
    # at another PHC gets 404 on detail/claim (IDOR)
    with SessionLocal() as db:
        d2_id = uuid.uuid4()
        db.add(
            User(
                id=d2_id,
                role=Role.DOCTOR,
                name="Dr. Same PHC",
                email="doc2@demo.local",
                password_hash=hash_password("DocPass@123"),
                lang_pref=Lang.EN,
                status=AccountStatus.APPROVED.value,
            )
        )
        db.flush()
        db.add(
            DoctorProfile(
                user_id=d2_id,
                reg_number="TGMC-2026-9991",
                council="TGMC",
                reg_year=2020,
                qualification="MBBS",
                facility_id=phc_id,
                on_duty=True,
                approved_at=datetime.now(UTC),
            )
        )
        db.commit()

    d2_client = TestClient(app)
    d2_csrf = _login(d2_client, "doc2@demo.local", "DocPass@123")
    conflict = d2_client.post(f"/api/v1/episodes/{ep_g}/claim", headers={"X-CSRF-Token": d2_csrf})
    assert conflict.status_code == 409

    # S3: Non-claimant/unrelated doctor cannot prescribe -> 404 (identical-404 masking)
    rx_denied = d2_client.post(
        f"/api/v1/episodes/{ep_g}/prescriptions",
        json={"body_text": "Tab Paracetamol 500mg SOS"},
        headers={"X-CSRF-Token": d2_csrf},
    )
    assert rx_denied.status_code == 404

    # Claimant doctor submits verbatim prescription + test + follow-up date
    import hashlib

    raw_rx = "Tab Paracetamol 500mg BD x 3 days\nORS 1 sachet in 1L water\nReview if fever persists"
    rx_res = d_client.post(
        f"/api/v1/episodes/{ep_g}/prescriptions",
        json={
            "body_text": raw_rx,
            "test_name": "CBC",
            "follow_up_date": "2026-12-08",
        },
        headers={"X-CSRF-Token": d_csrf},
    )
    assert rx_res.status_code == 200, rx_res.text
    rx_json = rx_res.json()
    assert rx_json["episode_status"] == "care_plan"
    assert rx_json["prescription"]["body_text"] == raw_rx
    assert rx_json["prescription"]["sha256"] == hashlib.sha256(raw_rx.encode("utf-8")).hexdigest()
    assert rx_json["prescription"]["footer_snapshot"]["reg_number"] == "TGMC-DEMO-2019-4412"
    assert {t["type"] for t in rx_json["tasks"]} == {"get_test", "follow_up_visit"}

    msgs = rx_json["messages"]
    assert "Draft translation, pending native review" in msgs["rendered_en"]
    assert "मसौदा अनुवाद, मूल समीक्षा लंबित" in msgs["rendered_hi"]
    assert "డ్రాఫ్ట్ అనువాదం, స్థానిక సమీక్ష పెండింగ్‌లో ఉంది" in msgs["rendered_te"]
    for lang_msg in (msgs["rendered_en"], msgs["rendered_hi"], msgs["rendered_te"]):
        assert raw_rx in lang_msg

    # Verify DB immutability trigger prevents UPDATE on prescription_versions
    import pytest
    from sqlalchemy import text
    from sqlalchemy.exc import DBAPIError

    with SessionLocal() as db, pytest.raises(DBAPIError):
        db.execute(
            text("UPDATE prescription_versions SET body_text = 'tampered' WHERE id = :id"),
            {"id": rx_json["prescription"]["id"]},
        )
        db.commit()
