"""Database trigger immutability and RLS deny-all tests (T-011)."""

import uuid

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.db import SessionLocal

RLS_TABLES = [
    "users",
    "patients",
    "care_episodes",
    "episode_events",
    "audio_clips",
    "transcripts",
    "vitals",
    "triage_results",
    "prescription_versions",
    "messages",
    "audit_events",
    "policy",
]


def test_prescription_versions_and_audit_events_are_immutable() -> None:
    """UPDATE and DELETE must fail on prescription_versions and audit_events."""
    with SessionLocal() as db:
        doctor_id = db.execute(
            text(
                "INSERT INTO users (role, name, email, status) "
                "VALUES ('doctor', 'Dr Immut', :email, 'approved') RETURNING id"
            ),
            {"email": f"dr-{uuid.uuid4().hex[:8]}@demo.local"},
        ).scalar_one()
        worker_id = db.execute(
            text(
                "INSERT INTO users (role, name, phone, status) "
                "VALUES ('worker', 'W Immut', :phone, 'approved') RETURNING id"
            ),
            {"phone": f"+9197{uuid.uuid4().int % 100000000:08d}"},
        ).scalar_one()
        village_id = db.execute(
            text(
                "INSERT INTO villages (name, block, district, lat, lng) "
                "VALUES ('ImV', 'B1', 'D1', 17.2, 78.2) RETURNING id"
            )
        ).scalar_one()
        patient_id = db.execute(
            text(
                "INSERT INTO patients "
                "(short_code, name, sex, age_years, village_id, assigned_worker_id) "
                "VALUES (:sc, 'P Immut', 'F', 50, :vid, :wid) RETURNING id"
            ),
            {"sc": f"I-{uuid.uuid4().hex[:8]}", "vid": village_id, "wid": worker_id},
        ).scalar_one()
        ep_id = db.execute(
            text(
                "INSERT INTO care_episodes (patient_id, pathway, opened_by) "
                "VALUES (:pid, 'adult', :wid) RETURNING id"
            ),
            {"pid": patient_id, "wid": worker_id},
        ).scalar_one()
        rx_id = db.execute(
            text(
                "INSERT INTO prescription_versions "
                "(episode_id, version_no, body_text, doctor_id, footer_snapshot, sha256) "
                "VALUES (:eid, 1, 'Tab Paracetamol 500mg', :did, '{}'::jsonb, repeat('a', 64)) "
                "RETURNING id"
            ),
            {"eid": ep_id, "did": doctor_id},
        ).scalar_one()
        audit_id = db.execute(
            text(
                "INSERT INTO audit_events "
                "(actor_id, actor_role, action, object_type, object_id, outcome) "
                "VALUES (:did, 'doctor', 'prescribe', 'episode', :eid_txt, 'allowed') RETURNING id"
            ),
            {"did": doctor_id, "eid_txt": str(ep_id)},
        ).scalar_one()
        db.commit()

        with pytest.raises(DBAPIError, match="immutable"):
            db.execute(
                text("UPDATE prescription_versions SET body_text = 'tampered' WHERE id = :id"),
                {"id": rx_id},
            )
        db.rollback()

        with pytest.raises(DBAPIError, match="immutable"):
            db.execute(text("DELETE FROM prescription_versions WHERE id = :id"), {"id": rx_id})
        db.rollback()

        with pytest.raises(DBAPIError, match="immutable"):
            db.execute(
                text("UPDATE audit_events SET outcome = 'denied' WHERE id = :id"),
                {"id": audit_id},
            )
        db.rollback()

        with pytest.raises(DBAPIError, match="immutable"):
            db.execute(text("DELETE FROM audit_events WHERE id = :id"), {"id": audit_id})
        db.rollback()


@pytest.mark.parametrize("role_name", ["anon", "authenticated"])
@pytest.mark.parametrize("table_name", RLS_TABLES)
def test_rls_denies_anon_and_authenticated_roles(role_name: str, table_name: str) -> None:
    """Direct DB roles anon and authenticated are denied on all application tables."""
    with SessionLocal() as db:
        db.execute(text(f"SET LOCAL ROLE {role_name};"))
        with pytest.raises(DBAPIError):
            db.execute(text(f"SELECT count(*) FROM {table_name};"))
        db.rollback()
