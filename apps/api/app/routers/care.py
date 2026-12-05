"""Worker inbox, message acknowledgement, and patient next-step endpoints (S4)."""

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.auth.cookies import get_current_user, require_csrf
from app.auth.passwords import hash_token
from app.db import get_db
from app.episodes.service import record_data_event
from app.errors import AppError
from app.models.episodes import CareEpisode
from app.models.identity import User
from app.models.patients import Patient
from app.models.treatment import Message, PrescriptionVersion, Task
from app.policy.checks import can_ack_message, can_list_patients, can_view_own_status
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
