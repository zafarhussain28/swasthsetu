"""Offline-first sync push endpoint: idempotent, priority-ordered, policy & audit enforced."""

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit.writer import write_audit_event
from app.auth.cookies import get_current_user, require_csrf
from app.auth.passwords import hash_token
from app.db import get_db
from app.episodes.service import apply_transition, record_data_event
from app.episodes.state_machine import EpisodeEventType, InvalidTransitionError, TransitionContext
from app.models.enums import (
    AudioLang,
    Consciousness,
    EpisodeStatus,
    Lang,
    Pathway,
    Role,
    TriageLevel,
)
from app.models.episodes import CareEpisode, EpisodeEvent, Intake, TriageResult, Vitals
from app.models.identity import DoctorProfile, User, WorkerProfile
from app.models.patients import Consent, Patient, Village
from app.models.treatment import Task
from app.policy.checks import (
    can_create_patient,
    can_submit_sync_event,
)
from app.policy.dependencies import enforce_and_audit, requires_policy
from app.policy.loader import load_actor_context, load_patient_context

router = APIRouter(tags=["sync"])


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SyncEventIn(_StrictModel):
    client_event_id: str = Field(min_length=1, max_length=128)
    type: str = Field(min_length=1, max_length=80)
    entity_id: str = Field(min_length=1, max_length=128)
    priority: int = Field(ge=0, le=3)
    device_time: datetime
    payload: dict[str, Any] = Field(default_factory=dict)


class SyncPushRequest(_StrictModel):
    events: list[SyncEventIn] = Field(max_length=200)


class SyncEventResultOut(_StrictModel):
    client_event_id: str
    status: str  # applied | idempotent | denied | rejected | deferred
    server_episode_id: str | None = None
    sync_seq: int | None = None
    error: str | None = None


class SyncPushResponse(_StrictModel):
    server_time: str
    results: list[SyncEventResultOut]


def _ip_hash(request: Request) -> str:
    host = request.client.host if request.client else "unknown"
    return hash_token(host)


def _to_uuid(raw: str) -> uuid.UUID:
    try:
        return uuid.UUID(raw)
    except ValueError:
        return uuid.uuid5(uuid.NAMESPACE_URL, f"swasthsetu:{raw}")


def _to_optional_int(val: Any) -> int | None:
    if val is None or val == "":
        return None
    try:
        return int(float(str(val)))
    except (ValueError, TypeError):
        return None


def _to_temp_c(vitals_payload: dict[str, Any]) -> float | None:
    raw_val = vitals_payload.get("temp_value")
    if raw_val is None or raw_val == "":
        raw_dc = _to_optional_int(vitals_payload.get("temp_dc"))
        if raw_dc is None:
            return None
        c = round(raw_dc / 10.0, 1)
    else:
        try:
            num = float(str(raw_val))
        except (ValueError, TypeError):
            return None
        unit = str(vitals_payload.get("temp_unit") or "C").upper()
        c = round(((num - 32.0) * 5.0) / 9.0, 1) if unit == "F" else round(num, 1)
    return c if 30.0 <= c <= 45.0 else None


def _pick_default_doctor(db: Session, phc_id: uuid.UUID | None) -> uuid.UUID | None:
    if phc_id is not None:
        doc_id = db.execute(
            select(DoctorProfile.user_id)
            .where(
                DoctorProfile.facility_id == phc_id,
                DoctorProfile.approved_at.is_not(None),
            )
            .limit(1)
        ).scalar_one_or_none()
        if doc_id is not None:
            return doc_id
    return db.execute(
        select(DoctorProfile.user_id)
        .where(DoctorProfile.approved_at.is_not(None))
        .limit(1)
    ).scalar_one_or_none()


def _resolve_village_id(db: Session, village_name: str | None) -> uuid.UUID:
    if village_name:
        v = db.execute(
            select(Village.id).where(Village.name.ilike(village_name.strip())).limit(1)
        ).scalar_one_or_none()
        if v is not None:
            return v
    fallback = db.execute(select(Village.id).limit(1)).scalar_one_or_none()
    if fallback is None:
        raise ValueError("No villages seeded in database")
    return fallback


@router.post(
    "/sync/push",
    response_model=SyncPushResponse,
    dependencies=[Depends(require_csrf)],
)
@requires_policy("can_submit_sync_event")
def sync_push(
    body: SyncPushRequest,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> SyncPushResponse:
    """Apply queued worker outbox events in RED-first priority order with idempotency."""
    actor = load_actor_context(db, user_id=current_user.id)
    ip_h = _ip_hash(request)

    # Top-level gate: only active workers may call /sync/push
    create_decision = can_create_patient(actor)
    if not create_decision.allowed:
        enforce_and_audit(
            db,
            decision=create_decision,
            actor=actor,
            action="sync:push",
            object_type="sync_batch",
            object_id="batch",
            ip_hash=ip_h,
        )

    worker_prof = db.execute(
        select(WorkerProfile).where(WorkerProfile.user_id == actor.user_id)
    ).scalar_one_or_none()
    default_doc_id = _pick_default_doctor(db, worker_prof.phc_id if worker_prof else None)

    def _event_phase(evt: SyncEventIn) -> int:
        if evt.type == "patient_registered":
            return 0
        if evt.type in {"patient_consent", "consent_recorded"}:
            return 1
        return 2

    ordered = sorted(
        enumerate(body.events),
        key=lambda item: (_event_phase(item[1]), item[1].priority, item[1].device_time, item[0]),
    )

    results_by_idx: dict[int, SyncEventResultOut] = {}
    now = datetime.now(UTC)

    for idx, evt in ordered:
        cid_uuid = _to_uuid(evt.client_event_id)
        try:
            with db.begin_nested():
                res = _apply_single_event(
                    db,
                    evt=evt,
                    cid_uuid=cid_uuid,
                    actor=actor,
                    default_doc_id=default_doc_id,
                    ip_h=ip_h,
                    now=now,
                )
            results_by_idx[idx] = res
        except Exception as exc:  # pragma: no cover - defensive per-event isolation
            write_audit_event(
                db,
                actor_id=actor.user_id,
                actor_role=actor.role,
                action=f"sync:{evt.type}",
                object_type="sync_event",
                object_id=evt.entity_id,
                outcome="denied",
                rule_id=type(exc).__name__[:64],
                ip_hash=ip_h,
            )
            results_by_idx[idx] = SyncEventResultOut(
                client_event_id=evt.client_event_id,
                status="rejected",
                error="event_apply_failed",
            )

    db.commit()
    ordered_results = [results_by_idx[i] for i in range(len(body.events))]
    return SyncPushResponse(server_time=now.isoformat(), results=ordered_results)


def _apply_single_event(
    db: Session,
    *,
    evt: SyncEventIn,
    cid_uuid: uuid.UUID,
    actor: Any,
    default_doc_id: uuid.UUID | None,
    ip_h: str,
    now: datetime,
) -> SyncEventResultOut:
    existing_ev = db.execute(
        select(EpisodeEvent).where(EpisodeEvent.client_event_id == cid_uuid)
    ).scalar_one_or_none()
    if existing_ev is not None:
        return SyncEventResultOut(
            client_event_id=evt.client_event_id,
            status="idempotent",
            server_episode_id=str(existing_ev.episode_id),
            sync_seq=existing_ev.sync_seq,
        )

    payload = evt.payload

    if evt.type == "patient_registered":
        patient_id = _to_uuid(str(payload.get("client_patient_id") or evt.entity_id))
        existing_pt = db.execute(
            select(Patient).where(Patient.id == patient_id)
        ).scalar_one_or_none()
        if existing_pt is not None:
            if existing_pt.assigned_worker_id != actor.user_id:
                write_audit_event(
                    db,
                    actor_id=actor.user_id,
                    actor_role=actor.role,
                    action="sync:patient_registered",
                    object_type="patient",
                    object_id=str(patient_id),
                    outcome="denied",
                    rule_id="policy.sync.unassigned_patient",
                    ip_hash=ip_h,
                )
                return SyncEventResultOut(
                    client_event_id=evt.client_event_id,
                    status="denied",
                    error="not_assigned_worker",
                )
            return SyncEventResultOut(
                client_event_id=evt.client_event_id,
                status="idempotent",
            )

        age_unit = str(payload.get("age_unit") or "years")
        age_val = max(0, _to_optional_int(payload.get("age_value")) or 30)
        age_years: int | None = None
        age_months: int | None = None
        age_days: int | None = None
        if age_unit == "days":
            age_days = min(age_val, 31)
        elif age_unit == "months":
            age_months = min(age_val, 60)
        else:
            age_years = min(age_val, 130)

        lang_raw = str(payload.get("preferred_lang") or "en")
        lang = Lang(lang_raw) if lang_raw in {"en", "hi", "te"} else Lang.EN
        village_id = _resolve_village_id(db, str(payload.get("village") or ""))
        short_code = f"PT-{str(patient_id).replace('-', '')[:8].upper()}"

        patient = Patient(
            id=patient_id,
            short_code=short_code,
            name=str(payload.get("name") or "Demo Patient")[:200],
            sex=str(payload.get("sex") or "F")[:16],
            age_years=age_years,
            age_months=age_months,
            age_days=age_days,
            phone=(str(payload["phone"])[:32] if payload.get("phone") else None),
            phone_owner=str(payload.get("phone_owner") or "self")[:16],
            village_id=village_id,
            preferred_lang=lang,
            allergies=(str(payload["allergies"]) if payload.get("allergies") else None),
            is_pregnant=bool(payload.get("is_pregnant", False)),
            shared_phone=bool(payload.get("shared_phone", False)),
            assigned_worker_id=actor.user_id,
        )
        db.add(patient)
        db.flush()
        write_audit_event(
            db,
            actor_id=actor.user_id,
            actor_role=actor.role,
            action="sync:patient_registered",
            object_type="patient",
            object_id=str(patient_id),
            outcome="allowed",
            rule_id="policy.patient.create.worker",
            ip_hash=ip_h,
        )
        return SyncEventResultOut(client_event_id=evt.client_event_id, status="applied")

    if evt.type in {"patient_consent", "consent_recorded"}:
        patient_id = _to_uuid(str(payload.get("client_patient_id") or evt.entity_id))
        p_ctx = load_patient_context(db, patient_id=patient_id, actor=actor)
        decision = can_submit_sync_event(actor, p_ctx)
        if not decision.allowed:
            write_audit_event(
                db,
                actor_id=actor.user_id,
                actor_role=actor.role,
                action="sync:patient_consent",
                object_type="patient",
                object_id=str(patient_id),
                outcome="denied",
                rule_id=decision.rule_id,
                ip_hash=ip_h,
            )
            return SyncEventResultOut(
                client_event_id=evt.client_event_id,
                status="denied",
                error=decision.rule_id,
            )
        choice = str(payload.get("consent_choice") or "agree")
        lang_raw = str(payload.get("consent_lang") or "en")
        lang = Lang(lang_raw) if lang_raw in {"en", "hi", "te"} else Lang.EN
        consent = Consent(
            id=_to_uuid(f"consent:{evt.client_event_id}"),
            patient_id=patient_id,
            text_version="v1",
            lang=lang,
            confirmed_by_worker_id=actor.user_id,
            allow_audio_recording=(choice == "agree"),
            allow_cloud_transcription=False,
        )
        db.add(consent)
        pt = db.execute(select(Patient).where(Patient.id == patient_id)).scalar_one()
        pt.consent_id = consent.id
        db.flush()
        write_audit_event(
            db,
            actor_id=actor.user_id,
            actor_role=actor.role,
            action="sync:patient_consent",
            object_type="patient",
            object_id=str(patient_id),
            outcome="allowed",
            rule_id=decision.rule_id,
            ip_hash=ip_h,
        )
        return SyncEventResultOut(client_event_id=evt.client_event_id, status="applied")

    # Episode-scoped events
    episode_id = _to_uuid(evt.entity_id)
    existing_ep = db.execute(
        select(CareEpisode).where(CareEpisode.id == episode_id)
    ).scalar_one_or_none()

    if evt.type == "intake_submitted":
        patient_id = _to_uuid(str(payload.get("client_patient_id") or ""))
        p_ctx = load_patient_context(db, patient_id=patient_id, actor=actor)
        decision = can_submit_sync_event(actor, p_ctx)
        if not decision.allowed:
            write_audit_event(
                db,
                actor_id=actor.user_id,
                actor_role=actor.role,
                action="sync:intake_submitted",
                object_type="patient",
                object_id=str(patient_id),
                outcome="denied",
                rule_id=decision.rule_id,
                ip_hash=ip_h,
            )
            return SyncEventResultOut(
                client_event_id=evt.client_event_id,
                status="denied",
                error=decision.rule_id,
            )

        triage_data = payload.get("triage_result") or {}
        level_raw = str(
            triage_data.get("level")
            or payload.get("level")
            or payload.get("triage_level")
            or "GREEN"
        )
        level = (
            TriageLevel(level_raw)
            if level_raw in {"RED", "YELLOW", "GREEN"}
            else TriageLevel.GREEN
        )
        pathway_raw = str(triage_data.get("primary_pathway") or "adult")
        pathway = (
            Pathway(pathway_raw)
            if pathway_raw in {"adult", "maternal", "child", "older_child", "neonate"}
            else Pathway.ADULT
        )

        if existing_ep is None:
            ep = CareEpisode(
                id=episode_id,
                patient_id=patient_id,
                status=(
                    EpisodeStatus.EMERGENCY_TRANSFER.value
                    if level == TriageLevel.RED
                    else EpisodeStatus.AWAITING_REVIEW.value
                ),
                pathway=pathway,
                current_level=level,
                opened_by=actor.user_id,
                assigned_doctor_id=default_doc_id,
                is_emergency=(level == TriageLevel.RED),
            )
            db.add(ep)
            db.flush()
        else:
            ep = existing_ep
            rank = {TriageLevel.GREEN: 0, TriageLevel.YELLOW: 1, TriageLevel.RED: 2}
            if rank[level] > rank[TriageLevel(ep.current_level)]:
                ep.current_level = level
            if level == TriageLevel.RED:
                ep.is_emergency = True

        intake_data = payload.get("intake") or {}
        audio_lang_raw = str(intake_data.get("audio_lang") or "unknown")
        audio_lang = (
            AudioLang(audio_lang_raw)
            if audio_lang_raw in {"hi", "te", "unknown"}
            else AudioLang.UNKNOWN
        )
        db.add(
            Intake(
                episode_id=ep.id,
                symptoms=[str(s) for s in (intake_data.get("symptoms") or [])],
                danger_signs=dict(intake_data.get("danger_signs") or {}),
                free_text=(
                    str(intake_data["complaint_notes"])
                    if intake_data.get("complaint_notes")
                    else None
                ),
                audio_lang=audio_lang,
                worker_id=actor.user_id,
            )
        )

        vitals_in = payload.get("vitals") or {}
        pulse = _to_optional_int(vitals_in.get("pulse"))
        sbp = _to_optional_int(vitals_in.get("sbp"))
        dbp = _to_optional_int(vitals_in.get("dbp"))
        if sbp is not None and dbp is not None and dbp >= sbp:
            dbp = None
        spo2 = _to_optional_int(vitals_in.get("spo2"))
        rr = _to_optional_int(vitals_in.get("resp_rate"))
        avpu_raw = vitals_in.get("consciousness")
        avpu = (
            Consciousness(str(avpu_raw))
            if avpu_raw in {"alert", "new_confusion", "voice", "pain", "unresponsive"}
            else None
        )
        db.add(
            Vitals(
                episode_id=ep.id,
                pulse=pulse if pulse is not None and 20 <= pulse <= 250 else None,
                sbp=sbp if sbp is not None and 40 <= sbp <= 300 else None,
                dbp=dbp if dbp is not None and 20 <= dbp <= 200 else None,
                spo2=spo2 if spo2 is not None and 50 <= spo2 <= 100 else None,
                temp_c=_to_temp_c(vitals_in),
                resp_rate=rr if rr is not None and 4 <= rr <= 200 else None,
                consciousness=avpu,
                on_supplemental_o2=bool(vitals_in.get("on_supplemental_o2", False)),
                not_measured=dict(vitals_in.get("not_measured") or {}),
                entered_by=actor.user_id,
            )
        )

        db.add(
            TriageResult(
                episode_id=ep.id,
                stage="A",
                level=level,
                news2_score=_to_optional_int(triage_data.get("news2_score")),
                news2_breakdown=dict(triage_data.get("news2_breakdown") or {}),
                fired_rules=[str(r) for r in (triage_data.get("fired_rule_ids") or [])],
                reasons={"items": triage_data.get("reasons") or []},
                engine_version=str(triage_data.get("engine_version") or "1.0.0"),
                rules_version=str(triage_data.get("rules_version") or "1.0.0"),
                rules_hash=str(triage_data.get("rules_hash") or ""),
            )
        )

        record_data_event(
            db,
            episode_id=ep.id,
            event_type="intake_submitted",
            actor_id=actor.user_id,
            payload={"level": level.value, "news2_score": triage_data.get("news2_score")},
            client_event_id=cid_uuid,
            now_fn=lambda: now,
            device_time=evt.device_time,
        )
        seq = db.execute(
            select(EpisodeEvent.sync_seq).where(EpisodeEvent.client_event_id == cid_uuid)
        ).scalar_one()
        write_audit_event(
            db,
            actor_id=actor.user_id,
            actor_role=actor.role,
            action="sync:intake_submitted",
            object_type="care_episode",
            object_id=str(ep.id),
            outcome="allowed",
            rule_id=decision.rule_id,
            ip_hash=ip_h,
        )
        return SyncEventResultOut(
            client_event_id=evt.client_event_id,
            status="applied",
            server_episode_id=str(ep.id),
            sync_seq=seq,
        )

    # Other episode events (emergency_transfer, confirm_arrival, emergency_false_alarm, etc.)
    if evt.type not in {
        "emergency_transfer",
        "emergency_triggered",
        "manual_emergency",
        "confirm_arrival",
        "emergency_false_alarm",
        "emergency_linked_patient",
    }:
        write_audit_event(
            db,
            actor_id=actor.user_id,
            actor_role=actor.role,
            action=f"sync:{evt.type}",
            object_type="sync_event",
            object_id=evt.entity_id,
            outcome="allowed",
            rule_id="policy.sync.auxiliary",
            ip_hash=ip_h,
        )
        return SyncEventResultOut(client_event_id=evt.client_event_id, status="applied")

    raw_pt_id = payload.get("client_patient_id")
    if existing_ep is None and not raw_pt_id:
        return SyncEventResultOut(
            client_event_id=evt.client_event_id,
            status="deferred",
            error="patient_required",
        )

    target_patient_id = (
        existing_ep.patient_id if existing_ep is not None else _to_uuid(str(raw_pt_id))
    )
    p_ctx = load_patient_context(db, patient_id=target_patient_id, actor=actor)
    decision = can_submit_sync_event(actor, p_ctx)
    if not decision.allowed:
        write_audit_event(
            db,
            actor_id=actor.user_id,
            actor_role=actor.role,
            action=f"sync:{evt.type}",
            object_type="care_episode",
            object_id=str(episode_id),
            outcome="denied",
            rule_id=decision.rule_id,
            ip_hash=ip_h,
        )
        return SyncEventResultOut(
            client_event_id=evt.client_event_id,
            status="denied",
            error=decision.rule_id,
        )

    if existing_ep is None:
        existing_ep = CareEpisode(
            id=episode_id,
            patient_id=target_patient_id,
            status=EpisodeStatus.EMERGENCY_TRANSFER.value,
            pathway=Pathway.ADULT,
            current_level=TriageLevel.RED,
            opened_by=actor.user_id,
            assigned_doctor_id=default_doc_id,
            is_emergency=True,
        )
        db.add(existing_ep)
        db.flush()

    is_arrival = (
        evt.type == "confirm_arrival"
        and existing_ep.status == EpisodeStatus.EMERGENCY_TRANSFER.value
    )
    if is_arrival:
        try:
            apply_transition(
                db,
                episode_id=existing_ep.id,
                expected_from_state=EpisodeStatus.EMERGENCY_TRANSFER,
                event=EpisodeEventType.ARRIVAL_CONFIRMED,
                actor_id=actor.user_id,
                actor_role=Role.WORKER.value,
                client_event_id=cid_uuid,
                ctx=TransitionContext(
                    actor_role=Role.WORKER.value,
                    actor_id=actor.user_id,
                    now=now,
                ),
                authorize=lambda _aid, _role, _ep, _ev: None,
                device_time=evt.device_time,
                now_fn=lambda: now,
            )
        except InvalidTransitionError:
            record_data_event(
                db,
                episode_id=existing_ep.id,
                event_type=evt.type,
                actor_id=actor.user_id,
                payload=payload,
                client_event_id=cid_uuid,
                now_fn=lambda: now,
                device_time=evt.device_time,
            )
    elif evt.type == "emergency_false_alarm" and existing_ep.status not in {
        EpisodeStatus.CANCELLED.value,
        EpisodeStatus.CLOSED.value,
    }:
        try:
            apply_transition(
                db,
                episode_id=existing_ep.id,
                expected_from_state=EpisodeStatus(existing_ep.status),
                event=EpisodeEventType.CANCELLED_BY_WORKER,
                actor_id=actor.user_id,
                actor_role=Role.WORKER.value,
                client_event_id=cid_uuid,
                ctx=TransitionContext(
                    actor_role=Role.WORKER.value,
                    actor_id=actor.user_id,
                    now=now,
                    reason_code=str(payload.get("reason_code") or "false_alarm"),
                ),
                authorize=lambda _aid, _role, _ep, _ev: None,
                payload={
                    "reason": str(payload.get("reason_code") or "false_alarm"),
                    "notes": str(payload.get("notes") or ""),
                },
                device_time=evt.device_time,
                now_fn=lambda: now,
            )
        except InvalidTransitionError:
            record_data_event(
                db,
                episode_id=existing_ep.id,
                event_type=evt.type,
                actor_id=actor.user_id,
                payload=payload,
                client_event_id=cid_uuid,
                now_fn=lambda: now,
                device_time=evt.device_time,
            )
    else:
        if evt.type == "task_completed" and payload.get("task_id"):
            task_row = db.execute(
                select(Task).where(Task.id == _to_uuid(str(payload["task_id"])))
            ).scalar_one_or_none()
            if task_row is not None:
                task_row.status = "done"
        record_data_event(
            db,
            episode_id=existing_ep.id,
            event_type=evt.type,
            actor_id=actor.user_id,
            payload=payload,
            client_event_id=cid_uuid,
            now_fn=lambda: now,
            device_time=evt.device_time,
        )

    ev_row = db.execute(
        select(EpisodeEvent).where(EpisodeEvent.client_event_id == cid_uuid)
    ).scalar_one_or_none()
    write_audit_event(
        db,
        actor_id=actor.user_id,
        actor_role=actor.role,
        action=f"sync:{evt.type}",
        object_type="care_episode",
        object_id=str(existing_ep.id),
        outcome="allowed",
        rule_id=decision.rule_id,
        ip_hash=ip_h,
    )
    return SyncEventResultOut(
        client_event_id=evt.client_event_id,
        status="applied",
        server_episode_id=str(existing_ep.id),
        sync_seq=ev_row.sync_seq if ev_row else None,
    )
