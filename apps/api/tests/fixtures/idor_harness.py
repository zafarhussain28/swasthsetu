"""Reusable IDOR, admin-no-PHI, and identical-404 test harness fixtures (T-021)."""

import uuid
from dataclasses import dataclass

from fastapi.testclient import TestClient
from sqlalchemy import text

from app.auth.passwords import hash_password
from app.db import SessionLocal
from app.models.enums import AccountStatus, Role


@dataclass
class IdorScenarioActors:
    """Seeded synthetic actors and IDs for relationship-based authorization tests."""

    worker_a: uuid.UUID
    worker_b: uuid.UUID
    doctor_routed: uuid.UUID
    doctor_unrelated: uuid.UUID
    patient_user_a: uuid.UUID
    patient_user_b: uuid.UUID
    caregiver_user: uuid.UUID
    admin_user: uuid.UUID
    patient_a_id: uuid.UUID
    episode_a_id: uuid.UUID
    unrouted_red_episode_id: uuid.UUID
    missing_id: uuid.UUID


def login_as(client: TestClient, identifier: str, password: str = "HarnessPass!2026") -> None:
    """Authenticate TestClient as a given seeded user."""
    client.cookies.clear()
    res = client.post(
        "/api/v1/auth/login",
        json={"identifier": identifier, "password": password},
    )
    assert res.status_code == 200, res.text


def seed_idor_actors() -> tuple[IdorScenarioActors, dict[str, str]]:
    """Create isolated synthetic users, patient, episode, and relationships in DB."""
    pw_hash = hash_password("HarnessPass!2026")
    uid_tag = uuid.uuid4().hex[:8]
    emails: dict[str, str] = {}

    with SessionLocal() as db:

        def _mk_user(
            key: str, role: Role, status: AccountStatus = AccountStatus.APPROVED
        ) -> uuid.UUID:
            email = f"{key}-{uid_tag}@demo.local"
            emails[key] = email
            return db.execute(
                text(
                    "INSERT INTO users (role, name, email, password_hash, status) "
                    "VALUES (:role, :name, :email, :pw, :status) RETURNING id"
                ),
                {
                    "role": role.value,
                    "name": f"Harness {key}",
                    "email": email,
                    "pw": pw_hash,
                    "status": status.value,
                },
            ).scalar_one()

        worker_a = _mk_user("worker_a", Role.WORKER)
        worker_b = _mk_user("worker_b", Role.WORKER)
        doctor_routed = _mk_user("doctor_routed", Role.DOCTOR)
        doctor_unrelated = _mk_user("doctor_unrelated", Role.DOCTOR)
        patient_user_a = _mk_user("patient_a", Role.PATIENT)
        patient_user_b = _mk_user("patient_b", Role.PATIENT)
        caregiver_user = _mk_user("caregiver", Role.PATIENT)
        admin_user = _mk_user("admin", Role.ADMIN)

        village_id = db.execute(
            text(
                "INSERT INTO villages (name, block, district, lat, lng) "
                "VALUES (:n, 'B1', 'D1', 17.4, 78.4) RETURNING id"
            ),
            {"n": f"V-{uid_tag}"},
        ).scalar_one()
        phc_id = db.execute(
            text(
                "INSERT INTO facilities (name, type, lat, lng, capabilities) "
                "VALUES (:n, 'phc', 17.41, 78.41, ARRAY['emergency']) RETURNING id"
            ),
            {"n": f"PHC-{uid_tag}"},
        ).scalar_one()

        for wid in (worker_a, worker_b):
            rid = db.execute(
                text(
                    "INSERT INTO roster_entries "
                    "(name, phone, village_id, phc_id, invite_code_hash, activated) "
                    "VALUES ('W', :ph, :vid, :pid, 'h', true) RETURNING id"
                ),
                {
                    "ph": f"+9191{uuid.uuid4().int % 100000000:08d}",
                    "vid": village_id,
                    "pid": phc_id,
                },
            ).scalar_one()
            db.execute(
                text(
                    "INSERT INTO worker_profiles (user_id, roster_id, village_id, phc_id, active) "
                    "VALUES (:uid, :rid, :vid, :pid, true)"
                ),
                {"uid": wid, "rid": rid, "vid": village_id, "pid": phc_id},
            )

        for did, on_duty in ((doctor_routed, True), (doctor_unrelated, True)):
            db.execute(
                text(
                    "INSERT INTO doctor_profiles "
                    "(user_id, reg_number, council, reg_year, qualification, "
                    "facility_id, on_duty, approved_at) "
                    "VALUES (:uid, :reg, 'TSMC', 2018, 'MBBS', :fid, :duty, now())"
                ),
                {"uid": did, "reg": f"REG-{uuid.uuid4().hex[:8]}", "fid": phc_id, "duty": on_duty},
            )

        patient_a_id = db.execute(
            text(
                "INSERT INTO patients "
                "(short_code, name, sex, age_years, phone, village_id, "
                "allergies, user_id, assigned_worker_id) "
                "VALUES (:sc, 'Sunita Demo', 'F', 58, '+919000011111', "
                ":vid, 'Sulfa', :uid, :wid) RETURNING id"
            ),
            {"sc": f"SS-{uid_tag}", "vid": village_id, "uid": patient_user_a, "wid": worker_a},
        ).scalar_one()

        db.execute(
            text(
                "INSERT INTO consents "
                "(patient_id, text_version, lang, allow_audio_recording, "
                "allow_cloud_transcription, confirmed_by_worker_id) "
                "VALUES (:pid, 'v1', 'te', true, true, :wid)"
            ),
            {"pid": patient_a_id, "wid": worker_a},
        )
        db.execute(
            text(
                "INSERT INTO caregiver_grants "
                "(patient_id, caregiver_name, caregiver_phone, caregiver_user_id) "
                "VALUES (:pid, 'Caregiver A', '+919000022222', :cuid)"
            ),
            {"pid": patient_a_id, "cuid": caregiver_user},
        )

        episode_a_id = db.execute(
            text(
                "INSERT INTO care_episodes "
                "(patient_id, status, pathway, current_level, opened_by, assigned_doctor_id) "
                "VALUES (:pid, 'in_review', 'adult', 'YELLOW', :wid, :did) RETURNING id"
            ),
            {"pid": patient_a_id, "wid": worker_a, "did": doctor_routed},
        ).scalar_one()

        unrouted_red_id = db.execute(
            text(
                "INSERT INTO care_episodes "
                "(patient_id, status, pathway, current_level, "
                "opened_by, assigned_doctor_id, is_emergency) "
                "VALUES (:pid, 'emergency_transfer', 'adult', 'RED', :wid, NULL, true) RETURNING id"
            ),
            {"pid": patient_a_id, "wid": worker_a},
        ).scalar_one()

        db.commit()

    actors = IdorScenarioActors(
        worker_a=worker_a,
        worker_b=worker_b,
        doctor_routed=doctor_routed,
        doctor_unrelated=doctor_unrelated,
        patient_user_a=patient_user_a,
        patient_user_b=patient_user_b,
        caregiver_user=caregiver_user,
        admin_user=admin_user,
        patient_a_id=patient_a_id,
        episode_a_id=episode_a_id,
        unrouted_red_episode_id=unrouted_red_id,
        missing_id=uuid.uuid4(),
    )
    return actors, emails


def assert_admin_denied_on_phi_routes(client: TestClient, actors: IdorScenarioActors) -> None:
    """Assert admin receives 403 on all PHI endpoints."""
    for path in (
        "/api/v1/patients",
        f"/api/v1/patients/{actors.patient_a_id}",
        f"/api/v1/patients/{actors.patient_a_id}/access-history",
        f"/api/v1/episodes/{actors.episode_a_id}",
    ):
        res = client.get(path)
        assert res.status_code == 403, f"Admin was not denied 403 on {path}: {res.status_code}"
