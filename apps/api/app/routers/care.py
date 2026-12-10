"""Worker inbox, message ack, patient next-step, and S5 recovery endpoints (S4/S5)."""

import math
import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.auth.cookies import get_current_user, require_csrf
from app.auth.passwords import hash_token
from app.config import get_settings
from app.db import get_db
from app.episodes.service import record_data_event
from app.errors import AppError
from app.models.enums import TaskStatus, TaskType
from app.models.episodes import CareEpisode
from app.models.identity import User
from app.models.patients import Patient, Village
from app.models.treatment import Facility, Message, PrescriptionVersion, RecoveryAttempt, Task
from app.policy.checks import (
    can_ack_message,
    can_list_patients,
    can_update_task,
    can_view_facilities,
    can_view_own_status,
)
from app.policy.dependencies import enforce_and_audit, requires_policy
from app.policy.loader import load_actor_context, load_episode_context

router = APIRouter(tags=["care-messages"])


def _ip_hash(request: Request) -> str:
    host = request.client.host if request.client else "unknown"
    return hash_token(host)


@router.get("/worker/inbox")
@requires_policy("can_list_patients")
def list_worker_inbox(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Return inbox messages for episodes of patients assigned to the authenticated worker."""
    actor = load_actor_context(db, user_id=current_user.id)
    decision = can_list_patients(actor)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="worker:inbox",
        object_type="message",
        object_id="inbox",
        ip_hash=_ip_hash(request),
    )

    rows = db.execute(
        select(Message, CareEpisode, Patient)
        .join(CareEpisode, CareEpisode.id == Message.episode_id)
        .join(Patient, Patient.id == CareEpisode.patient_id)
        .where(
            Patient.assigned_worker_id == actor.user_id,
            Message.recipient == "worker",
        )
        .order_by(Message.created_at.desc())
    ).all()

    items: list[dict[str, Any]] = []
    for msg, ep, pt in rows:
        rx_body: str | None = None
        rx_sha: str | None = None
        if msg.prescription_version_id:
            pv = db.execute(
                select(PrescriptionVersion).where(
                    PrescriptionVersion.id == msg.prescription_version_id
                )
            ).scalar_one_or_none()
            if pv:
                rx_body = pv.body_text
                rx_sha = pv.sha256
        items.append(
            {
                "id": str(msg.id),
                "episode_id": str(ep.id),
                "patient_name": pt.name,
                "short_code": pt.short_code,
                "rendered_en": msg.rendered_en,
                "rendered_hi": msg.rendered_hi,
                "rendered_te": msg.rendered_te,
                "rx_body_text": rx_body,
                "rx_sha256": rx_sha,
                "read_at": msg.read_at.isoformat() if msg.read_at else None,
                "created_at": msg.created_at.isoformat(),
            }
        )
    db.commit()
    return {"items": items}


@router.post(
    "/messages/{message_id}/ack",
    dependencies=[Depends(require_csrf)],
)
@requires_policy("can_ack_message")
def acknowledge_message(
    message_id: uuid.UUID,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Mark a message as told/read by the authorized worker or patient."""
    actor = load_actor_context(db, user_id=current_user.id)
    msg = db.execute(select(Message).where(Message.id == message_id)).scalar_one_or_none()
    ep_ctx = (
        load_episode_context(db, episode_id=msg.episode_id, actor=actor)
        if msg is not None
        else None
    )
    decision = can_ack_message(actor, ep_ctx)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="message:ack",
        object_type="message",
        object_id=str(message_id),
        ip_hash=_ip_hash(request),
    )
    if msg is None:
        raise AppError("NOT_FOUND", "errors.not_found", status_code=404)

    now = datetime.now(UTC)
    if msg.read_at is None:
        msg.read_at = now
        record_data_event(
            db,
            episode_id=msg.episode_id,
            event_type="message_acknowledged",
            actor_id=actor.user_id,
            payload={"message_id": str(msg.id), "role": actor.role},
            client_event_id=uuid.uuid5(uuid.NAMESPACE_URL, f"ack:{msg.id}:{actor.user_id}"),
            now_fn=lambda: now,
        )
    db.commit()
    return {"id": str(msg.id), "read_at": msg.read_at.isoformat()}


@router.get("/patient/episodes")
@requires_policy("can_view_own_status")
def list_patient_episodes(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Return simplified next-step, progress, and verbatim Rx view for the logged-in patient."""
    actor = load_actor_context(db, user_id=current_user.id)
    decision = can_view_own_status(actor)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="patient:episodes",
        object_type="patient",
        object_id=str(actor.user_id),
        ip_hash=_ip_hash(request),
    )
    if actor.role != "patient":
        raise AppError("POLICY_DENIED", "errors.policy_denied", status_code=403)

    rows = db.execute(
        select(CareEpisode, Patient)
        .join(Patient, Patient.id == CareEpisode.patient_id)
        .where(
            or_(
                Patient.user_id == actor.user_id,
                Patient.guardian_user_id == actor.user_id,
            )
        )
        .order_by(CareEpisode.updated_at.desc())
    ).all()

    items: list[dict[str, Any]] = []
    for ep, pt in rows:
        tasks = (
            db.execute(select(Task).where(Task.episode_id == ep.id).order_by(Task.created_at.asc()))
            .scalars()
            .all()
        )
        messages = (
            db.execute(
                select(Message)
                .where(Message.episode_id == ep.id, Message.recipient == "patient")
                .order_by(Message.created_at.desc())
            )
            .scalars()
            .all()
        )
        latest_rx = db.execute(
            select(PrescriptionVersion)
            .where(PrescriptionVersion.episode_id == ep.id)
            .order_by(PrescriptionVersion.version_no.desc())
            .limit(1)
        ).scalar_one_or_none()

        open_tasks = [t for t in tasks if t.status in {"open", "in_progress", "blocked"}]
        done_tasks = [t for t in tasks if t.status == "done"]
        next_step = (
            str(open_tasks[0].evidence.get("test_name") or open_tasks[0].type)
            if open_tasks
            else "Complete follow-up care"
        )

        items.append(
            {
                "episode_id": str(ep.id),
                "patient_name": pt.name,
                "status": str(ep.status),
                "current_level": str(
                    ep.current_level.value
                    if hasattr(ep.current_level, "value")
                    else ep.current_level
                ),
                "next_step": next_step,
                "progress": {"done": len(done_tasks), "total": len(tasks)},
                "tasks": [
                    {
                        "id": str(t.id),
                        "type": t.type,
                        "status": t.status,
                        "facility_id": str(t.facility_id) if t.facility_id else None,
                        "due_at": t.due_at.isoformat() if t.due_at else None,
                        "evidence": t.evidence,
                    }
                    for t in tasks
                ],
                "messages": [
                    {
                        "id": str(m.id),
                        "rendered_en": m.rendered_en,
                        "rendered_hi": m.rendered_hi,
                        "rendered_te": m.rendered_te,
                        "created_at": m.created_at.isoformat(),
                    }
                    for m in messages
                ],
                "prescription": (
                    {
                        "body_text": latest_rx.body_text,
                        "sha256": latest_rx.sha256,
                        "footer_snapshot": latest_rx.footer_snapshot,
                    }
                    if latest_rx
                    else None
                ),
            }
        )

    db.commit()
    return {"items": items}


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * r * math.asin(math.sqrt(a)), 1)


@router.get("/facilities")
@requires_policy("can_view_facilities")
def list_facilities(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """List public/non-PHI facility directory entries."""
    actor = load_actor_context(db, user_id=current_user.id)
    decision = can_view_facilities(actor)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="facilities:list",
        object_type="facility",
        object_id="list",
        ip_hash=_ip_hash(request),
    )
    rows = (
        db.execute(select(Facility).order_by(Facility.available.desc(), Facility.name.asc()))
        .scalars()
        .all()
    )
    db.commit()
    return {
        "items": [
            {
                "id": str(f.id),
                "name": f.name,
                "type": f.type,
                "lat": f.lat,
                "lng": f.lng,
                "phone": f.phone,
                "available": f.available,
                "unavailable_reason": f.unavailable_reason,
                "capabilities": list(f.capabilities),
                "tests_offered": list(f.tests_offered),
            }
            for f in rows
        ]
    }


@router.post(
    "/tasks/{task_id}/recover",
    dependencies=[Depends(require_csrf)],
)
@requires_policy("can_update_task")
def recover_unavailable_facility_task(
    task_id: uuid.UUID,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Propose next nearest eligible facility for a test task and log RecoveryAttempt."""
    actor = load_actor_context(db, user_id=current_user.id)
    tk = db.execute(select(Task).where(Task.id == task_id)).scalar_one_or_none()
    ep_ctx = (
        load_episode_context(db, episode_id=tk.episode_id, actor=actor) if tk is not None else None
    )
    decision = can_update_task(actor, ep_ctx)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="task:recover",
        object_type="task",
        object_id=str(task_id),
        ip_hash=_ip_hash(request),
    )
    if tk is None:
        raise AppError("NOT_FOUND", "errors.not_found", status_code=404)

    ep = db.execute(select(CareEpisode).where(CareEpisode.id == tk.episode_id)).scalar_one()
    pt = db.execute(select(Patient).where(Patient.id == ep.patient_id)).scalar_one()
    village = db.execute(select(Village).where(Village.id == pt.village_id)).scalar_one_or_none()
    ref_lat = village.lat if village else 17.2602
    ref_lng = village.lng if village else 79.119

    candidates = db.execute(select(Facility).where(Facility.available.is_(True))).scalars().all()
    eligible = [
        f
        for f in candidates
        if f.id != tk.facility_id
        and ("lab_diagnostics" in f.capabilities or f.type == "lab")
    ]
    if not eligible:
        raise AppError("NO_ELIGIBLE_FACILITY", "errors.not_found", status_code=404)

    eligible.sort(key=lambda f: _haversine_km(ref_lat, ref_lng, f.lat, f.lng))
    best = eligible[0]
    dist_km = _haversine_km(ref_lat, ref_lng, best.lat, best.lng)
    orig_id = tk.facility_id

    attempt = RecoveryAttempt(
        task_id=tk.id,
        original_facility_id=orig_id,
        tried_facility_ids=[best.id],
        outcome="proposed_alternative",
    )
    db.add(attempt)
    db.flush()

    tk.facility_id = best.id
    tk.status = TaskStatus.IN_PROGRESS.value
    tk.evidence = {
        **tk.evidence,
        "recovered_facility_name": best.name,
        "recovered_distance_km": dist_km,
    }

    now = datetime.now(UTC)
    record_data_event(
        db,
        episode_id=ep.id,
        event_type="recovery_proposed",
        actor_id=actor.user_id,
        payload={
            "task_id": str(tk.id),
            "original_facility_id": str(orig_id) if orig_id else None,
            "proposed_facility_id": str(best.id),
            "proposed_facility_name": best.name,
            "distance_km": dist_km,
        },
        client_event_id=uuid.uuid4(),
        now_fn=lambda: now,
    )
    db.commit()
    return {
        "task_id": str(tk.id),
        "attempt_id": str(attempt.id),
        "original_facility_id": str(orig_id) if orig_id else None,
        "proposed_facility": {
            "id": str(best.id),
            "name": best.name,
            "type": best.type,
            "phone": best.phone,
            "distance_km": dist_km,
        },
    }


@router.post(
    "/tasks/{task_id}/complete",
    dependencies=[Depends(require_csrf)],
)
@requires_policy("can_update_task")
def complete_task(
    task_id: uuid.UUID,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Mark a care-plan task done by its authorized patient or assigned worker."""
    actor = load_actor_context(db, user_id=current_user.id)
    tk = db.execute(select(Task).where(Task.id == task_id)).scalar_one_or_none()
    ep_ctx = (
        load_episode_context(db, episode_id=tk.episode_id, actor=actor) if tk is not None else None
    )
    decision = can_update_task(actor, ep_ctx)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="task:complete",
        object_type="task",
        object_id=str(task_id),
        ip_hash=_ip_hash(request),
    )
    if tk is None:
        raise AppError("NOT_FOUND", "errors.not_found", status_code=404)

    now = datetime.now(UTC)
    tk.status = TaskStatus.DONE.value
    tk.verify_status = "worker_verified" if actor.role == "worker" else "patient_reported"
    record_data_event(
        db,
        episode_id=tk.episode_id,
        event_type="task_completed",
        actor_id=actor.user_id,
        payload={"task_id": str(tk.id), "verify_status": tk.verify_status},
        client_event_id=uuid.uuid5(uuid.NAMESPACE_URL, f"task-done:{tk.id}"),
        now_fn=lambda: now,
    )
    db.commit()
    return {"id": str(tk.id), "status": tk.status, "verify_status": tk.verify_status}


@router.get("/worker/tasks")
@requires_policy("can_list_patients")
def list_worker_tasks(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """List server tasks & active episodes for patients assigned to this worker."""
    actor = load_actor_context(db, user_id=current_user.id)
    decision = can_list_patients(actor)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="worker:tasks",
        object_type="task",
        object_id="list",
        ip_hash=_ip_hash(request),
    )
    rows = db.execute(
        select(Task, CareEpisode, Patient)
        .join(CareEpisode, CareEpisode.id == Task.episode_id)
        .join(Patient, Patient.id == CareEpisode.patient_id)
        .where(Patient.assigned_worker_id == actor.user_id)
        .order_by(Task.created_at.desc())
    ).all()
    ep_rows = db.execute(
        select(CareEpisode, Patient)
        .join(Patient, Patient.id == CareEpisode.patient_id)
        .where(Patient.assigned_worker_id == actor.user_id)
        .order_by(CareEpisode.created_at.desc())
    ).all()
    db.commit()
    return {
        "tasks": [
            {
                "id": str(tk.id),
                "episode_id": str(ep.id),
                "patient_name": pt.name,
                "type": tk.type,
                "status": tk.status,
                "owner_role": tk.owner_role,
                "evidence": tk.evidence,
                "due_at": tk.due_at.isoformat() if tk.due_at else None,
            }
            for tk, ep, pt in rows
        ],
        "episodes": [
            {"episode_id": str(ep.id), "patient_name": pt.name, "status": ep.status}
            for ep, pt in ep_rows
        ],
    }


@router.post(
    "/episodes/{episode_id}/simulate-missed-followup",
    dependencies=[Depends(require_csrf)],
)
@requires_policy("can_update_task")
def simulate_missed_followup(
    episode_id: uuid.UUID,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Prototype demo control: simulate an overdue follow-up creating a worker visit task."""
    actor = load_actor_context(db, user_id=current_user.id)
    ep_ctx = load_episode_context(db, episode_id=episode_id, actor=actor)
    decision = can_update_task(actor, ep_ctx)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="episode:simulate_missed_followup",
        object_type="care_episode",
        object_id=str(episode_id),
        ip_hash=_ip_hash(request),
    )
    if not get_settings().demo_mode:
        raise AppError("DEMO_ONLY", "errors.policy_denied", status_code=403)
    ep = db.execute(select(CareEpisode).where(CareEpisode.id == episode_id)).scalar_one()
    pt = db.execute(select(Patient).where(Patient.id == ep.patient_id)).scalar_one()
    now = datetime.now(UTC)
    visit_task = Task(
        episode_id=ep.id,
        type=TaskType.VISIT_PATIENT.value,
        owner_role="worker",
        owner_user_id=pt.assigned_worker_id,
        due_at=now + timedelta(hours=24),
        status=TaskStatus.OPEN.value,
        evidence={"reason": "missed_followup_prototype_sim", "patient_name": pt.name},
        created_by="rule:overdue_followup_sim",
    )
    db.add(visit_task)
    db.flush()
    record_data_event(
        db,
        episode_id=ep.id,
        event_type="overdue_followup_simulated",
        actor_id=actor.user_id,
        payload={"task_id": str(visit_task.id), "prototype": True},
        client_event_id=uuid.uuid4(),
        now_fn=lambda: now,
    )
    db.commit()
    return {
        "task": {
            "id": str(visit_task.id),
            "episode_id": str(ep.id),
            "patient_name": pt.name,
            "type": visit_task.type,
            "status": visit_task.status,
        }
    }
