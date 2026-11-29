"""Single-request context loaders and transactional authorization bridge (T-015)."""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.episodes.state_machine import ActorType, EpisodeEventType
from app.errors import AppError
from app.models.episodes import CareEpisode
from app.models.governance import AuditEvent, Policy
from app.models.identity import DoctorProfile, User, WorkerProfile
from app.models.patients import AccessGrant, CaregiverGrant, Consent, Patient, Village
from app.models.treatment import Referral
from app.policy.checks import evaluate_policy_action
from app.policy.decisions import ActorContext, EpisodeContext, PatientContext


def _read_int_policy(db: Session, key: str, default: int) -> int:
    val = db.execute(select(Policy.value).where(Policy.key == key)).scalar_one_or_none()
    if isinstance(val, int):
        return val
    return default


def load_actor_context(
    db: Session,
    *,
    user_id: uuid.UUID,
    now: datetime | None = None,
    for_update: bool = False,
) -> ActorContext:
    """Load fresh authoritative actor status and profile directly from DB."""
    current_time = now or datetime.now(UTC)
    stmt = select(User).where(User.id == user_id)
    if for_update:
        stmt = stmt.with_for_update(key_share=True)
    user = db.execute(stmt).scalar_one_or_none()
    if user is None:
        return ActorContext(user_id=user_id, role="unknown", status="inactive")

    role_val = user.role.value if hasattr(user.role, "value") else str(user.role)
    reauth_minutes = _read_int_policy(db, "reauth.window_minutes", 10)
    reauth_recent = bool(
        user.last_login_at is not None
        and user.last_login_at >= current_time - timedelta(minutes=reauth_minutes)
    )

    worker_active = False
    worker_phc_id: uuid.UUID | None = None
    if role_val == "worker":
        wp = db.execute(
            select(WorkerProfile).where(WorkerProfile.user_id == user.id)
        ).scalar_one_or_none()
        if wp is not None:
            worker_active = wp.active
            worker_phc_id = wp.phc_id

    doctor_approved = False
    doctor_on_duty = False
    doctor_facility_id: uuid.UUID | None = None
    doctor_specialty: str | None = None
    break_glass_today = 0
    break_glass_cap = _read_int_policy(db, "break_glass.daily_cap", 5)

    if role_val == "doctor":
        dp = db.execute(
            select(DoctorProfile).where(DoctorProfile.user_id == user.id)
        ).scalar_one_or_none()
        if dp is not None:
            doctor_approved = dp.approved_at is not None and str(user.status) == "approved"
            doctor_on_duty = dp.on_duty
            doctor_facility_id = dp.facility_id
            doctor_specialty = dp.specialty
        day_start = current_time.replace(hour=0, minute=0, second=0, microsecond=0)
        break_glass_today = db.execute(
            select(func.count())
            .select_from(AccessGrant)
            .where(
                AccessGrant.user_id == user.id,
                AccessGrant.granted_at >= day_start,
            )
        ).scalar_one()

    return ActorContext(
        user_id=user.id,
        role=role_val,
        status=str(user.status),
        worker_active=worker_active,
        worker_phc_id=worker_phc_id,
        doctor_approved=doctor_approved,
        doctor_on_duty=doctor_on_duty,
        doctor_facility_id=doctor_facility_id,
        doctor_specialty=doctor_specialty,
        reauth_recent=reauth_recent,
        break_glass_today_count=break_glass_today,
        break_glass_daily_cap=break_glass_cap,
    )


def load_patient_context(
    db: Session,
    *,
    patient_id: uuid.UUID,
    actor: ActorContext,
    now: datetime | None = None,
    for_update: bool = False,
) -> PatientContext:
    """Load patient relationship and consent state once per request."""
    current_time = now or datetime.now(UTC)
    stmt = select(Patient).where(Patient.id == patient_id)
    if for_update:
        stmt = stmt.with_for_update(key_share=True)
    patient = db.execute(stmt).scalar_one_or_none()
    if patient is None:
        return PatientContext(patient_id=None)

    phc_id: uuid.UUID | None = None
    wp = db.execute(
        select(WorkerProfile.phc_id).where(WorkerProfile.user_id == patient.assigned_worker_id)
    ).scalar_one_or_none()
    phc_id = wp
    if phc_id is None:
        _ = db.execute(
            select(Village.id).where(Village.id == patient.village_id)
        ).scalar_one_or_none()

    consent = db.execute(
        select(Consent)
        .where(Consent.patient_id == patient.id)
        .order_by(Consent.given_at.desc())
        .limit(1)
    ).scalar_one_or_none()
    consent_withdrawn = consent is not None and consent.withdrawn_at is not None

    cg_rows = (
        db.execute(
            select(CaregiverGrant.caregiver_user_id).where(
                CaregiverGrant.patient_id == patient.id,
                CaregiverGrant.revoked_at.is_(None),
                CaregiverGrant.caregiver_user_id.is_not(None),
            )
        )
        .scalars()
        .all()
    )
    active_cgs = frozenset(uid for uid in cg_rows if uid is not None)

    has_routed = False
    has_bg = False
    has_red = False
    if actor.role == "doctor":
        ep_rows = (
            db.execute(select(CareEpisode).where(CareEpisode.patient_id == patient.id))
            .scalars()
            .all()
        )
        for ep in ep_rows:
            if str(ep.current_level) == "RED" and ep.status not in ("closed", "cancelled"):
                has_red = True
            if ep.assigned_doctor_id == actor.user_id or ep.claimed_by == actor.user_id:
                has_routed = True
            ref_hit = db.execute(
                select(Referral.id).where(
                    Referral.episode_id == ep.id,
                    Referral.status == "open",
                    (Referral.to_doctor_id == actor.user_id)
                    | (
                        (Referral.to_specialty == actor.doctor_specialty)
                        if actor.doctor_specialty
                        else False
                    ),
                )
            ).scalar_one_or_none()
            if ref_hit is not None:
                has_routed = True
        bg_hit = db.execute(
            select(AccessGrant.id).where(
                AccessGrant.user_id == actor.user_id,
                AccessGrant.patient_id == patient.id,
                AccessGrant.expires_at > current_time,
            )
        ).scalar_one_or_none()
        has_bg = bg_hit is not None

    return PatientContext(
        patient_id=patient.id,
        assigned_worker_id=patient.assigned_worker_id,
        phc_id=phc_id,
        patient_user_id=patient.user_id,
        guardian_user_id=patient.guardian_user_id,
        active_caregiver_user_ids=active_cgs,
        consent_withdrawn=consent_withdrawn,
        has_routed_episode_for_actor_doctor=has_routed,
        has_active_break_glass_for_actor_doctor=has_bg,
        has_active_red_episode=has_red,
    )


def load_episode_context(
    db: Session,
    *,
    episode_id: uuid.UUID,
    actor: ActorContext,
    now: datetime | None = None,
    for_update: bool = False,
) -> EpisodeContext:
    """Load episode + patient context once (with optional FOR UPDATE lock)."""
    current_time = now or datetime.now(UTC)
    stmt = select(CareEpisode).where(CareEpisode.id == episode_id)
    if for_update:
        stmt = stmt.with_for_update(key_share=True)
    ep = db.execute(stmt).scalar_one_or_none()
    if ep is None:
        return EpisodeContext(episode_id=None, patient=PatientContext(patient_id=None))

    patient_ctx = load_patient_context(
        db,
        patient_id=ep.patient_id,
        actor=actor,
        now=current_time,
        for_update=for_update,
    )
    refs = (
        db.execute(select(Referral).where(Referral.episode_id == ep.id, Referral.status == "open"))
        .scalars()
        .all()
    )
    ref_docs = frozenset(r.to_doctor_id for r in refs if r.to_doctor_id is not None)
    ref_specs = frozenset(r.to_specialty for r in refs if r.to_specialty)

    bg_hit = db.execute(
        select(AccessGrant.id).where(
            AccessGrant.user_id == actor.user_id,
            AccessGrant.expires_at > current_time,
            (AccessGrant.episode_id == ep.id) | (AccessGrant.patient_id == ep.patient_id),
        )
    ).scalar_one_or_none()

    consent = db.execute(
        select(Consent)
        .where(Consent.patient_id == ep.patient_id)
        .order_by(Consent.given_at.desc())
        .limit(1)
    ).scalar_one_or_none()
    allow_audio = bool(
        consent is not None and consent.allow_audio_recording and consent.withdrawn_at is None
    )
    allow_cloud = bool(
        consent is not None and consent.allow_cloud_transcription and consent.withdrawn_at is None
    )

    return EpisodeContext(
        episode_id=ep.id,
        patient=patient_ctx,
        status=str(ep.status),
        current_level=str(
            ep.current_level.value if hasattr(ep.current_level, "value") else ep.current_level
        ),
        is_emergency=ep.is_emergency,
        assigned_doctor_id=ep.assigned_doctor_id,
        claimed_by=ep.claimed_by,
        active_referral_doctor_ids=ref_docs,
        active_referral_specialties=ref_specs,
        has_active_break_glass=bg_hit is not None,
        allow_audio_recording=allow_audio,
        allow_cloud_transcription=allow_cloud,
    )


_EVENT_TO_POLICY_ACTION: dict[EpisodeEventType, str] = {
    EpisodeEventType.INTAKE_SAVED: "can_record_intake_vitals_triage",
    EpisodeEventType.TRIAGE_DONE: "can_record_intake_vitals_triage",
    EpisodeEventType.DOCTOR_CLAIM: "can_claim_case",
    EpisodeEventType.DOCTOR_RELEASE: "can_release_case",
    EpisodeEventType.DOCTOR_ESCALATE: "can_escalate_case",
    EpisodeEventType.DOCTOR_ACKNOWLEDGED: "can_ack_emergency",
    EpisodeEventType.PRESCRIPTION_SUBMITTED: "can_prescribe",
    EpisodeEventType.PRESCRIPTION_AMENDED: "can_amend_prescription",
    EpisodeEventType.OVERRIDE_TO_RED: "can_override",
    EpisodeEventType.OVERRIDE_DOWNGRADE: "can_override",
    EpisodeEventType.ARRIVAL_CONFIRMED: "can_confirm_arrival",
    EpisodeEventType.CANCELLED_BY_WORKER: "can_cancel_episode",
    EpisodeEventType.REOPEN_CANCELLED: "can_reopen_episode",
    EpisodeEventType.NEW_DETERIORATION: "can_reassess_episode",
}


def make_policy_authorizer(
    db: Session,
) -> object:
    """Build an authorize callable for apply_transition using fresh locked DB context."""

    def _authorize(
        actor_id: uuid.UUID,
        actor_role: ActorType,
        episode: CareEpisode,
        event: EpisodeEventType,
    ) -> None:
        if actor_role == "system":
            return
        actor = load_actor_context(db, user_id=actor_id, for_update=True)
        ep_ctx = load_episode_context(db, episode_id=episode.id, actor=actor, for_update=True)
        action = _EVENT_TO_POLICY_ACTION.get(event, "can_view_episode")
        decision = evaluate_policy_action(
            action, actor=actor, patient=ep_ctx.patient, episode=ep_ctx
        )
        if not decision.allowed:
            db.add(
                AuditEvent(
                    actor_id=actor_id,
                    actor_role=actor.role,
                    action=f"policy:{action}",
                    object_type="care_episode",
                    object_id=str(episode.id),
                    outcome="denied",
                    rule_id=decision.rule_id,
                )
            )
            db.flush()
            if decision.http_status == 404:
                raise AppError("NOT_FOUND", "errors.not_found", status_code=404)
            raise AppError("POLICY_DENIED", "errors.policy_denied", status_code=403)

    return _authorize
