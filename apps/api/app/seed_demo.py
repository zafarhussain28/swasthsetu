"""Synthetic demo seed & reset helper for SwasthSetu (S1)."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.auth.passwords import hash_password, hash_token
from app.models.enums import AccountStatus, Lang, Role
from app.models.identity import DoctorProfile, RosterEntry, User, WorkerProfile
from app.models.patients import Consent, Patient, Village
from app.models.treatment import Facility

DEMO_ACCOUNTS = {
    "worker": ("worker@demo.swasthsetu.local", "DemoWorker@2026", "Kavita Devi"),
    "doctor": ("doctor@demo.swasthsetu.local", "DemoDoctor@2026", "Dr. Arjun Rao"),
    "patient": ("patient@demo.swasthsetu.local", "DemoPatient@2026", "Sunita Devi"),
    "admin": ("admin@demo.swasthsetu.local", "DemoAdmin@2026", "District Admin Demo"),
}

_FACILITY_TYPE_MAP = {
    "PHC": "phc",
    "CHC": "chc",
    "DH": "district_hospital",
    "SUB_CENTRE": "sub_centre",
    "SUBCENTRE": "sub_centre",
    "LAB": "lab",
    "PHARMACY": "pharmacy",
}


def _det_uuid(key: str) -> uuid.UUID:
    return uuid.uuid5(uuid.NAMESPACE_URL, f"swasthsetu:seed:{key}")


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[3]


def reset_demo_tables(db: Session) -> None:
    """Truncate mutable & immutable demo tables cleanly for --reset-demo."""
    db.execute(
        text(
            "TRUNCATE TABLE "
            "facility_reports, sms_sim_log, recovery_attempts, messages, tasks, referrals, "
            "prescription_versions, doctor_overrides, triage_results, vitals, transcripts, "
            "audio_clips, intakes, episode_events, care_episodes, access_grants, "
            "caregiver_grants, consents, patients, worker_profiles, roster_entries, "
            "doctor_profiles, refresh_tokens, otp_challenges, login_attempts, "
            "audit_events, exceptions_queue, jobs, facilities, villages, users "
            "RESTART IDENTITY CASCADE"
        )
    )
    db.commit()
    db.expunge_all()


def seed_demo_data(db: Session, *, reset: bool = False) -> dict[str, str]:
    """Idempotently seed synthetic villages, facilities, and demo accounts."""
    if reset:
        reset_demo_tables(db)

    seed_path = _repo_root() / "data" / "facilities.seed.json"
    bundle = json.loads(seed_path.read_text(encoding="utf-8"))
    district = str(bundle.get("district", "Nalgonda Demo District"))
    now = datetime.now(UTC)

    village_by_name: dict[str, uuid.UUID] = {}
    for v in bundle.get("villages", []):
        vid = _det_uuid(f"village:{v['id']}")
        existing_v = db.execute(select(Village).where(Village.id == vid)).scalar_one_or_none()
        if existing_v is None:
            db.add(
                Village(
                    id=vid,
                    name=str(v["name"]),
                    block=str(v["block"]),
                    district=district,
                    lat=float(v["lat"]),
                    lng=float(v["lng"]),
                )
            )
        village_by_name[str(v["name"]).lower()] = vid
    db.flush()

    facility_by_seed_id: dict[str, uuid.UUID] = {}
    for f in bundle.get("facilities", []):
        fid = _det_uuid(f"facility:{f['id']}")
        ftype = _FACILITY_TYPE_MAP.get(str(f["type"]).upper(), "phc")
        caps = f.get("capabilities", [])
        tests = ["cbc", "rbs", "urine", "malaria"] if "lab_diagnostics" in caps else []
        existing_f = db.execute(select(Facility).where(Facility.id == fid)).scalar_one_or_none()
        if existing_f is None:
            db.add(
                Facility(
                    id=fid,
                    name=str(f["name"]),
                    type=ftype,
                    lat=float(f["lat"]),
                    lng=float(f["lng"]),
                    address=f"{f.get('village', '')}, {f.get('block', '')}".strip(", "),
                    phone=str(f.get("phone") or ""),
                    hours={"text": str(f.get("hours") or "09:00-17:00")},
                    open_24x7=bool(f.get("open_24x7", False)),
                    capabilities=[str(c) for c in f.get("capabilities", [])],
                    tests_offered=tests,
                    is_demo=True,
                    available=bool(f.get("available", True)),
                    unavailable_reason=f.get("unavailable_reason"),
                    last_verified_at=now,
                    source="seed",
                )
            )
        facility_by_seed_id[str(f["id"])] = fid
    db.flush()

    veliminedu_id = village_by_name.get("veliminedu") or next(iter(village_by_name.values()))
    phc_id = facility_by_seed_id.get("fac-phc-02") or next(iter(facility_by_seed_id.values()))

    def _ensure_user(role: Role, email: str, password: str, name: str, phone: str) -> User:
        u = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
        if u is None:
            u = User(
                id=_det_uuid(f"user:{email}"),
                role=role,
                name=name,
                email=email,
                phone=phone,
                password_hash=hash_password(password),
                lang_pref=Lang.EN,
                status=AccountStatus.APPROVED.value,
            )
            db.add(u)
            db.flush()
        return u

    w_email, w_pass, w_name = DEMO_ACCOUNTS["worker"]
    worker = _ensure_user(Role.WORKER, w_email, w_pass, w_name, "9000000101")
    roster_id = _det_uuid("roster:worker-demo")
    existing_roster = db.execute(
        select(RosterEntry).where(RosterEntry.id == roster_id)
    ).scalar_one_or_none()
    if existing_roster is None:
        db.add(
            RosterEntry(
                id=roster_id,
                name=w_name,
                phone="9000000101",
                village_id=veliminedu_id,
                phc_id=phc_id,
                invite_code_hash=hash_token("DEMO-INVITE-01"),
                activated=True,
            )
        )
        db.flush()
    existing_wp = db.execute(
        select(WorkerProfile).where(WorkerProfile.user_id == worker.id)
    ).scalar_one_or_none()
    if existing_wp is None:
        db.add(
            WorkerProfile(
                user_id=worker.id,
                roster_id=roster_id,
                village_id=veliminedu_id,
                phc_id=phc_id,
                active=True,
                device_bound_at=now,
            )
        )

    d_email, d_pass, d_name = DEMO_ACCOUNTS["doctor"]
    doctor = _ensure_user(Role.DOCTOR, d_email, d_pass, d_name, "9000000102")
    existing_dp = db.execute(
        select(DoctorProfile).where(DoctorProfile.user_id == doctor.id)
    ).scalar_one_or_none()
    if existing_dp is None:
        db.add(
            DoctorProfile(
                user_id=doctor.id,
                reg_number="TGMC-DEMO-2019-4412",
                council="Telangana Medical Council (Demo)",
                reg_year=2019,
                qualification="MBBS, MD (Community Medicine)",
                specialty="General Medicine",
                experience_years=7,
                facility_id=phc_id,
                languages_spoken=["en", "hi", "te"],
                on_duty=True,
                approved_at=now,
                approved_by="auto:mock_registry",
                verification_state={"status": "verified", "rule_id": "doc.verify.auto_match"},
            )
        )

    p_email, p_pass, p_name = DEMO_ACCOUNTS["patient"]
    patient_user = _ensure_user(Role.PATIENT, p_email, p_pass, p_name, "9000000103")
    pt_id = _det_uuid("patient:demo-sunita")
    if db.execute(select(Patient).where(Patient.id == pt_id)).scalar_one_or_none() is None:
        consent_id = _det_uuid("consent:demo-sunita")
        demo_pt = Patient(
            id=pt_id,
            short_code="PT-DEMO01",
            name=p_name,
            sex="F",
            age_years=54,
            phone="9000000103",
            phone_owner="self",
            village_id=veliminedu_id,
            preferred_lang=Lang.HI,
            user_id=patient_user.id,
            assigned_worker_id=worker.id,
            consent_id=None,
            shared_phone=False,
        )
        db.add(demo_pt)
        db.flush()
        db.add(
            Consent(
                id=consent_id,
                patient_id=pt_id,
                text_version="v1",
                lang=Lang.HI,
                confirmed_by_worker_id=worker.id,
                allow_audio_recording=True,
                allow_cloud_transcription=False,
            )
        )
        db.flush()
        demo_pt.consent_id = consent_id

    a_email, a_pass, a_name = DEMO_ACCOUNTS["admin"]
    _ensure_user(Role.ADMIN, a_email, a_pass, a_name, "9000000104")

    db.commit()
    return {
        "worker_id": str(worker.id),
        "doctor_id": str(doctor.id),
        "patient_user_id": str(patient_user.id),
        "patient_id": str(pt_id),
        "phc_id": str(phc_id),
        "village_id": str(veliminedu_id),
    }
