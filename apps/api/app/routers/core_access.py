"""Policy-enforced patient, episode, break-glass, and admin audit endpoints (T-015/T-016)."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit.writer import (
    list_patient_access_history,
    summarize_audit_for_admin,
    write_audit_event,
)
from app.auth.cookies import get_current_user
from app.auth.passwords import hash_token
from app.db import get_db
from app.errors import AppError
from app.models.episodes import CareEpisode, Intake, TriageResult, Vitals
from app.models.governance import Policy
from app.models.identity import User
from app.models.patients import AccessGrant, Patient
from app.models.treatment import Message, PrescriptionVersion, Task
from app.policy.checks import (
    can_break_glass,
    can_list_patients,
    can_manage_policy,
    can_view_access_history,
    can_view_audit,
    can_view_episode,
    can_view_patient,
)
from app.policy.decisions import AccessScope
from app.policy.dependencies import enforce_and_audit, requires_policy
from app.policy.loader import (
    load_actor_context,
    load_episode_context,
    load_patient_context,
)
from app.policy.serializers import project_episode_dto, project_patient_dto

router = APIRouter(tags=["core-access"])


class BreakGlassRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str = Field(min_length=5, max_length=500)


def _ip_hash(request: Request) -> str:
    host = request.client.host if request.client else "unknown"
    return hash_token(host)


@router.get("/patients")
@requires_policy("can_list_patients")
def list_assigned_patients(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """List patients assigned to the authenticated worker only."""
    actor = load_actor_context(db, user_id=current_user.id)
    decision = can_list_patients(actor)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="patient:list",
        object_type="patient",
        object_id="list",
        ip_hash=_ip_hash(request),
    )
    rows = (
        db.execute(select(Patient).where(Patient.assigned_worker_id == current_user.id))
        .scalars()
        .all()
    )
    db.commit()
    return {
        "items": [
            project_patient_dto(
                {
                    "id": str(p.id),
                    "short_code": p.short_code,
                    "name": p.name,
                    "sex": p.sex,
                    "age_years": p.age_years,
                    "age_months": p.age_months,
                    "age_days": p.age_days,
                    "village_id": str(p.village_id),
                    "preferred_lang": str(
                        p.preferred_lang.value
                        if hasattr(p.preferred_lang, "value")
                        else p.preferred_lang
                    ),
                    "shared_phone": p.shared_phone,
                },
                AccessScope.FULL_CLINICAL,
            )
            for p in rows
        ]
    }


@router.get("/patients/{patient_id}")
@requires_policy("can_view_patient")
def get_patient_detail(
    patient_id: uuid.UUID,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """View a patient record scoped by relationship with identical-404 masking."""
    actor = load_actor_context(db, user_id=current_user.id)
    patient_ctx = load_patient_context(db, patient_id=patient_id, actor=actor)
    decision = can_view_patient(actor, patient_ctx)
    scope = enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="patient:view",
        object_type="patient",
        object_id=str(patient_id),
        ip_hash=_ip_hash(request),
    )
    patient = db.execute(select(Patient).where(Patient.id == patient_id)).scalar_one_or_none()
    if patient is None:
        raise AppError("NOT_FOUND", "errors.not_found", status_code=404)
    db.commit()
    return {
        "scope": scope.value,
        "patient": project_patient_dto(
            {
                "id": str(patient.id),
                "short_code": patient.short_code,
                "name": patient.name,
                "sex": patient.sex,
                "age_years": patient.age_years,
                "age_months": patient.age_months,
                "age_days": patient.age_days,
                "phone": patient.phone,
                "phone_owner": patient.phone_owner,
                "village_id": str(patient.village_id),
                "preferred_lang": str(
                    patient.preferred_lang.value
                    if hasattr(patient.preferred_lang, "value")
                    else patient.preferred_lang
                ),
                "allergies": patient.allergies,
                "is_pregnant": patient.is_pregnant,
                "gestation_weeks": patient.gestation_weeks,
                "shared_phone": patient.shared_phone,
            },
            scope,
        ),
    }


@router.get("/patients/{patient_id}/access-history")
@requires_policy("can_view_access_history")
def get_patient_access_history(
    patient_id: uuid.UUID,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Return role and timestamps of who accessed the patient's record."""
    actor = load_actor_context(db, user_id=current_user.id)
    patient_ctx = load_patient_context(db, patient_id=patient_id, actor=actor)
    decision = can_view_access_history(actor, patient_ctx)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="patient:access_history",
        object_type="patient",
        object_id=str(patient_id),
        ip_hash=_ip_hash(request),
    )
    history = list_patient_access_history(db, patient_id=patient_id)
    db.commit()
    return {"items": history}


@router.get("/episodes/{episode_id}")
@requires_policy("can_view_episode")
def get_episode_detail(
    episode_id: uuid.UUID,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """View an episode projected strictly to the caller's AccessScope."""
    actor = load_actor_context(db, user_id=current_user.id)
    ep_ctx = load_episode_context(db, episode_id=episode_id, actor=actor)
    decision = can_view_episode(actor, ep_ctx)
    scope = enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="episode:view",
        object_type="care_episode",
        object_id=str(episode_id),
        ip_hash=_ip_hash(request),
    )
    ep = db.execute(select(CareEpisode).where(CareEpisode.id == episode_id)).scalar_one_or_none()
    if ep is None:
        raise AppError("NOT_FOUND", "errors.not_found", status_code=404)
    patient = db.execute(select(Patient).where(Patient.id == ep.patient_id)).scalar_one()
    latest_intake = db.execute(
        select(Intake)
        .where(Intake.episode_id == ep.id)
        .order_by(Intake.created_at.desc())
        .limit(1)
    ).scalar_one_or_none()
    all_vitals = (
        db.execute(
            select(Vitals).where(Vitals.episode_id == ep.id).order_by(Vitals.reading_no.desc())
        )
        .scalars()
        .all()
    )
    latest_vitals = all_vitals[0] if all_vitals else None
    all_triage = (
        db.execute(
            select(TriageResult)
            .where(TriageResult.episode_id == ep.id)
            .order_by(TriageResult.created_at.desc())
        )
        .scalars()
        .all()
    )
    latest_triage = all_triage[0] if all_triage else None
    all_prescriptions = (
        db.execute(
            select(PrescriptionVersion)
            .where(PrescriptionVersion.episode_id == ep.id)
            .order_by(PrescriptionVersion.version_no.desc())
        )
        .scalars()
        .all()
    )
    all_tasks = (
        db.execute(select(Task).where(Task.episode_id == ep.id).order_by(Task.created_at.asc()))
        .scalars()
        .all()
    )
    all_messages = (
        db.execute(
            select(Message).where(Message.episode_id == ep.id).order_by(Message.created_at.desc())
        )
        .scalars()
        .all()
    )
    db.commit()

    payload: dict[str, Any] = {
        "episode_id": str(ep.id),
        "patient_id": str(ep.patient_id),
        "patient_name": patient.name,
        "short_code": patient.short_code,
        "age_summary": f"{patient.age_years or 0}y",
        "sex": patient.sex,
        "status": str(ep.status),
        "pathway": str(ep.pathway.value if hasattr(ep.pathway, "value") else ep.pathway),
        "current_level": str(
            ep.current_level.value if hasattr(ep.current_level, "value") else ep.current_level
        ),
        "is_emergency": ep.is_emergency,
        "assigned_doctor_id": str(ep.assigned_doctor_id) if ep.assigned_doctor_id else None,
        "claimed_by": str(ep.claimed_by) if ep.claimed_by else None,
        "claim_expires_at": ep.claim_expires_at.isoformat() if ep.claim_expires_at else None,
        "allergies": patient.allergies,
        "is_pregnant": patient.is_pregnant,
        "fired_rules": list(latest_triage.fired_rules) if latest_triage else [],
        "vitals_summary": (
            {
                "spo2": latest_vitals.spo2,
                "pulse": latest_vitals.pulse,
                "sbp": latest_vitals.sbp,
                "dbp": latest_vitals.dbp,
                "temp_c": latest_vitals.temp_c,
                "resp_rate": latest_vitals.resp_rate,
                "consciousness": (
                    str(
                        latest_vitals.consciousness.value
                        if hasattr(latest_vitals.consciousness, "value")
                        else latest_vitals.consciousness
                    )
                    if latest_vitals.consciousness
                    else None
                ),
            }
            if latest_vitals
            else {}
        ),
        "vitals": [
            {
                "id": str(v.id),
                "reading_no": v.reading_no,
                "spo2": v.spo2,
                "pulse": v.pulse,
                "sbp": v.sbp,
                "dbp": v.dbp,
                "temp_c": v.temp_c,
                "resp_rate": v.resp_rate,
                "consciousness": (
                    str(
                        v.consciousness.value
                        if hasattr(v.consciousness, "value")
                        else v.consciousness
                    )
                    if v.consciousness
                    else None
                ),
                "on_supplemental_o2": v.on_supplemental_o2,
                "not_measured": v.not_measured,
                "taken_at": v.taken_at.isoformat(),
            }
            for v in all_vitals
        ],
        "symptoms": list(latest_intake.symptoms) if latest_intake else [],
        "danger_signs": dict(latest_intake.danger_signs) if latest_intake else {},
        "free_text": latest_intake.free_text if latest_intake else None,
        "audio_clips": [],
        "transcripts": [],
        "triage_results": [
            {
                "id": str(tr.id),
                "stage": tr.stage,
                "level": str(tr.level.value if hasattr(tr.level, "value") else tr.level),
                "news2_score": tr.news2_score,
                "fired_rules": list(tr.fired_rules),
                "reasons": list(tr.reasons.get("items", [])),
                "created_at": tr.created_at.isoformat(),
            }
            for tr in all_triage
        ],
        "prescriptions": [
            {
                "id": str(pv.id),
                "version_no": pv.version_no,
                "body_text": pv.body_text,
                "sha256": pv.sha256,
                "structured": pv.structured,
                "footer_snapshot": pv.footer_snapshot,
                "created_at": pv.created_at.isoformat(),
            }
            for pv in all_prescriptions
        ],
        "tasks": [
            {
                "id": str(tk.id),
                "type": tk.type,
                "owner_role": tk.owner_role,
                "facility_id": str(tk.facility_id) if tk.facility_id else None,
                "status": tk.status,
                "due_at": tk.due_at.isoformat() if tk.due_at else None,
                "evidence": tk.evidence,
                "blocked_reason": tk.blocked_reason,
            }
            for tk in all_tasks
        ],
        "messages": [
            {
                "id": str(m.id),
                "recipient": m.recipient,
                "channel": m.channel,
                "rendered_en": m.rendered_en,
                "rendered_hi": m.rendered_hi,
                "rendered_te": m.rendered_te,
                "read_at": m.read_at.isoformat() if m.read_at else None,
                "created_at": m.created_at.isoformat(),
            }
            for m in all_messages
        ],
        "history": [],
        "next_step": None,
        "timeline_summary": [],
    }
    return {"scope": scope.value, "episode": project_episode_dto(payload, scope)}


@router.post("/emergency/{episode_id}/break-glass")
@requires_policy("can_break_glass")
def create_break_glass_access(
    episode_id: uuid.UUID,
    body: BreakGlassRequest,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Grant short-lived SUMMARY_MIN break-glass access for an unrouted active RED episode."""
    now = datetime.now(UTC)
    actor = load_actor_context(db, user_id=current_user.id, now=now, for_update=True)
    ep_ctx = load_episode_context(db, episode_id=episode_id, actor=actor, now=now, for_update=True)
    decision = can_break_glass(actor, ep_ctx)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="emergency:break_glass",
        object_type="care_episode",
        object_id=str(episode_id),
        ip_hash=_ip_hash(request),
    )

    expiry_minutes_val = db.execute(
        select(Policy.value).where(Policy.key == "break_glass.expiry_minutes")
    ).scalar_one_or_none()
    expiry_minutes = expiry_minutes_val if isinstance(expiry_minutes_val, int) else 60
    expires_at = now + timedelta(minutes=expiry_minutes)

    grant = AccessGrant(
        user_id=current_user.id,
        patient_id=ep_ctx.patient.patient_id,
        episode_id=episode_id,
        reason=body.reason.strip(),
        granted_at=now,
        expires_at=expires_at,
        reviewed=False,
    )
    db.add(grant)
    write_audit_event(
        db,
        actor_id=current_user.id,
        actor_role=actor.role,
        action="break_glass_granted",
        object_type="care_episode",
        object_id=str(episode_id),
        outcome="allowed",
        rule_id="policy.break_glass.allow",
        ip_hash=_ip_hash(request),
    )
    db.commit()
    return {
        "scope": AccessScope.SUMMARY_MIN.value,
        "expires_at": expires_at.isoformat(),
    }


@router.get("/admin/audit/summary")
@requires_policy("can_view_audit")
def get_admin_audit_summary(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Return aggregated audit counts only (no patient IDs or per-patient timelines)."""
    actor = load_actor_context(db, user_id=current_user.id)
    decision = can_view_audit(actor)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="admin:audit_summary",
        object_type="audit_events",
        object_id="summary",
        ip_hash=_ip_hash(request),
    )
    summary = summarize_audit_for_admin(db)
    db.commit()
    return summary


@router.get("/admin/policy")
@requires_policy("can_manage_policy")
def get_admin_policy(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Read runtime policy table (requires recent re-authentication)."""
    actor = load_actor_context(db, user_id=current_user.id)
    decision = can_manage_policy(actor)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="admin:policy_read",
        object_type="policy",
        object_id="all",
        ip_hash=_ip_hash(request),
    )
    rows = db.execute(select(Policy).order_by(Policy.key)).scalars().all()
    db.commit()
    return {"items": [{"key": r.key, "value": r.value, "description": r.description} for r in rows]}
