"""Doctor priority queue and claim-lock endpoints (S2)."""

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from sqlalchemy import case, or_, select
from sqlalchemy.orm import Session

from app.auth.cookies import get_current_user, require_csrf
from app.auth.passwords import hash_token
from app.db import get_db
from app.episodes.service import apply_transition
from app.episodes.state_machine import EpisodeEventType, TransitionContext
from app.models.enums import EpisodeStatus, Role
from app.models.episodes import CareEpisode, TriageResult
from app.models.identity import User, WorkerProfile
from app.models.patients import Patient
from app.policy.checks import can_claim_case, can_view_queue
from app.policy.dependencies import enforce_and_audit, requires_policy
from app.policy.loader import load_actor_context, load_episode_context

router = APIRouter(tags=["doctor"])


def _ip_hash(request: Request) -> str:
    host = request.client.host if request.client else "unknown"
    return hash_token(host)


@router.get("/doctor/queue")
@requires_policy("can_view_queue")
def get_doctor_queue(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Return active episodes routed to this doctor/PHC, sorted RED first then oldest."""
    actor = load_actor_context(db, user_id=current_user.id)
    decision = can_view_queue(actor)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="doctor:queue",
        object_type="doctor_queue",
        object_id=str(actor.user_id),
        ip_hash=_ip_hash(request),
    )

    priority_order = case(
        (CareEpisode.current_level == "RED", 0),
        (CareEpisode.current_level == "YELLOW", 1),
        else_=2,
    )

    ownership_filters = [
        CareEpisode.assigned_doctor_id == actor.user_id,
        CareEpisode.claimed_by == actor.user_id,
    ]
    if actor.doctor_facility_id is not None:
        ownership_filters.append(WorkerProfile.phc_id == actor.doctor_facility_id)

    stmt = (
        select(CareEpisode, Patient)
        .join(Patient, Patient.id == CareEpisode.patient_id)
        .outerjoin(WorkerProfile, WorkerProfile.user_id == Patient.assigned_worker_id)
        .where(
            CareEpisode.status.notin_(
                [EpisodeStatus.CLOSED.value, EpisodeStatus.CANCELLED.value]
            ),
            or_(*ownership_filters),
        )
        .order_by(priority_order.asc(), CareEpisode.created_at.asc())
    )
    rows = db.execute(stmt).all()

    items: list[dict[str, Any]] = []
    for ep, pt in rows:
        latest_triage = db.execute(
            select(TriageResult)
            .where(TriageResult.episode_id == ep.id)
            .order_by(TriageResult.created_at.desc())
            .limit(1)
        ).scalar_one_or_none()
        items.append(
            {
                "episode_id": str(ep.id),
                "patient_id": str(pt.id),
                "patient_name": pt.name,
                "short_code": pt.short_code,
                "age_summary": f"{pt.age_years or 0}y",
                "sex": pt.sex,
                "pathway": str(ep.pathway.value if hasattr(ep.pathway, "value") else ep.pathway),
                "current_level": str(
                    ep.current_level.value
                    if hasattr(ep.current_level, "value")
                    else ep.current_level
                ),
                "status": str(ep.status),
                "is_emergency": ep.is_emergency,
                "claimed_by": str(ep.claimed_by) if ep.claimed_by else None,
                "claim_expires_at": (
                    ep.claim_expires_at.isoformat() if ep.claim_expires_at else None
                ),
                "news2_score": latest_triage.news2_score if latest_triage else None,
                "fired_rules": list(latest_triage.fired_rules) if latest_triage else [],
                "created_at": ep.created_at.isoformat(),
            }
        )

    db.commit()
    return {"items": items}


@router.post(
    "/episodes/{episode_id}/claim",
    dependencies=[Depends(require_csrf)],
)
@requires_policy("can_claim_case")
def claim_episode_case(
    episode_id: uuid.UUID,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Acquire or refresh a doctor's claim lock via the Care Episode state machine."""
    actor = load_actor_context(db, user_id=current_user.id)
    ep_ctx = load_episode_context(db, episode_id=episode_id, actor=actor)
    decision = can_claim_case(actor, ep_ctx)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="episode:claim",
        object_type="care_episode",
        object_id=str(episode_id),
        ip_hash=_ip_hash(request),
    )

    now = datetime.now(UTC)
    ep = db.execute(select(CareEpisode).where(CareEpisode.id == episode_id)).scalar_one()

    # If episode landed in TRIAGED (pre-routing), route_standard -> AWAITING_REVIEW first
    if ep.status == EpisodeStatus.TRIAGED.value:
        apply_transition(
            db,
            episode_id=ep.id,
            expected_from_state=EpisodeStatus.TRIAGED,
            event=EpisodeEventType.ROUTE_STANDARD,
            actor_id=actor.user_id,
            actor_role="system",
            client_event_id=uuid.uuid4(),
            ctx=TransitionContext(actor_id=actor.user_id, actor_role="system", now=now),
            authorize=lambda _aid, _role, _ep, _ev: None,
            now_fn=lambda: now,
        )
        db.refresh(ep)

    result = apply_transition(
        db,
        episode_id=ep.id,
        expected_from_state=EpisodeStatus(ep.status),
        event=EpisodeEventType.DOCTOR_CLAIM,
        actor_id=actor.user_id,
        actor_role=Role.DOCTOR.value,
        client_event_id=uuid.uuid4(),
        ctx=TransitionContext(
            actor_id=actor.user_id,
            actor_role=Role.DOCTOR.value,
            now=now,
            doctor_approved=actor.doctor_approved,
            doctor_on_duty=actor.doctor_on_duty,
            claimed_by=ep.claimed_by,
            claim_expires_at=ep.claim_expires_at,
        ),
        authorize=lambda _aid, _role, _ep, _ev: None,
        now_fn=lambda: now,
    )
    db.commit()
    db.refresh(ep)
    return {
        "episode_id": str(ep.id),
        "status": result.to_state.value,
        "claimed_by": str(ep.claimed_by) if ep.claimed_by else None,
        "claim_expires_at": ep.claim_expires_at.isoformat() if ep.claim_expires_at else None,
    }
