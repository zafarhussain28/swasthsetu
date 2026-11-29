"""Transactional Care Episode state-transition & outbox service (T-012)."""

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import SessionLocal
from app.episodes.state_machine import (
    ActorType,
    Effect,
    EpisodeEventType,
    InvalidTransitionError,
    TransitionContext,
    evaluate_transition,
)
from app.models.enums import EpisodeStatus, TaskStatus, TaskType, TriageLevel
from app.models.episodes import CareEpisode, EpisodeEvent
from app.models.governance import AuditEvent, ExceptionItem, Job
from app.models.treatment import Task

AuthorizeFn = Callable[[uuid.UUID, ActorType, CareEpisode, EpisodeEventType], None]


@dataclass(frozen=True)
class AppliedTransitionResult:
    """Result returned by apply_transition."""

    episode_id: uuid.UUID
    from_state: EpisodeStatus
    to_state: EpisodeStatus
    effects: tuple[Effect, ...]
    idempotent_replay: bool = False


def _record_rejection(
    *,
    episode_id: uuid.UUID,
    actor_id: uuid.UUID,
    actor_role: ActorType,
    event: EpisodeEventType,
    client_event_id: uuid.UUID,
    reason: str,
    device_time: datetime | None,
    now: datetime,
) -> None:
    """Persist rejected transition attempt and denied audit row independently."""
    with SessionLocal() as rej_db:
        existing = rej_db.execute(
            select(EpisodeEvent).where(EpisodeEvent.client_event_id == client_event_id)
        ).scalar_one_or_none()
        if existing is None:
            rej_db.add(
                EpisodeEvent(
                    episode_id=episode_id,
                    type="transition_rejected",
                    actor_id=actor_id,
                    payload={
                        "attempted_event": event.value,
                        "reason": reason,
                    },
                    server_time=now,
                    device_time=device_time,
                    client_event_id=client_event_id,
                    sync_seq=0,
                )
            )
            rej_db.add(
                AuditEvent(
                    actor_id=actor_id,
                    actor_role=actor_role,
                    action=f"transition:{event.value}",
                    object_type="care_episode",
                    object_id=str(episode_id),
                    outcome="denied",
                    rule_id=reason[:64],
                )
            )
            rej_db.commit()


def record_data_event(
    db: Session,
    *,
    episode_id: uuid.UUID,
    event_type: str,
    actor_id: uuid.UUID,
    payload: dict[str, Any],
    client_event_id: uuid.UUID,
    now_fn: Callable[[], datetime],
    device_time: datetime | None = None,
) -> int:
    """Persist clinical data events unconditionally and idempotently."""
    existing = db.execute(
        select(EpisodeEvent).where(EpisodeEvent.client_event_id == client_event_id)
    ).scalar_one_or_none()
    if existing is not None:
        return existing.sync_seq

    ev = EpisodeEvent(
        episode_id=episode_id,
        type=event_type,
        actor_id=actor_id,
        payload=payload,
        server_time=now_fn(),
        device_time=device_time,
        client_event_id=client_event_id,
        sync_seq=0,
    )
    db.add(ev)
    db.flush()
    return ev.sync_seq


def _apply_effect_to_db(
    db: Session,
    *,
    episode: CareEpisode,
    effect: Effect,
    actor_id: uuid.UUID,
    now: datetime,
    claim_minutes: int,
    client_event_id: uuid.UUID,
) -> None:
    if effect.kind == "set_claim_lock":
        episode.claimed_by = actor_id
        episode.claim_expires_at = now + timedelta(minutes=claim_minutes)
    elif effect.kind == "clear_claim_lock":
        episode.claimed_by = None
        episode.claim_expires_at = None
    elif effect.kind == "set_is_emergency":
        episode.is_emergency = True
    elif effect.kind == "clear_is_emergency":
        episode.is_emergency = False
    elif effect.kind == "set_closed_at":
        episode.closed_at = now
        reason = effect.payload.get("reason")
        if isinstance(reason, str):
            episode.close_reason = reason
    elif effect.kind == "record_emergency_outcome":
        reason = effect.payload.get("reason")
        if isinstance(reason, str):
            episode.emergency_outcome = reason
    elif effect.kind == "emit_recovered_event":
        recovered_cid = uuid.uuid5(client_event_id, "recovered")
        db.add(
            EpisodeEvent(
                episode_id=episode.id,
                type="recovered",
                actor_id=actor_id,
                payload={"source_event_id": str(client_event_id)},
                server_time=now,
                client_event_id=recovered_cid,
                sync_seq=0,
            )
        )
    elif effect.kind.startswith(("enqueue_", "start_", "schedule_", "alert_", "notify_", "flag_")):
        priority = 0 if episode.current_level == TriageLevel.RED else 1
        db.add(
            Job(
                kind=effect.kind,
                payload={"episode_id": str(episode.id), **effect.payload},
                priority=priority,
                status="pending",
                run_after=now,
            )
        )


def apply_transition(
    db: Session,
    *,
    episode_id: uuid.UUID,
    event: EpisodeEventType,
    actor_id: uuid.UUID,
    actor_role: ActorType,
    expected_from_state: EpisodeStatus,
    client_event_id: uuid.UUID,
    authorize: AuthorizeFn,
    ctx: TransitionContext,
    now_fn: Callable[[], datetime],
    payload: dict[str, Any] | None = None,
    device_time: datetime | None = None,
    claim_minutes: int = 10,
) -> AppliedTransitionResult:
    """Lock episode row, authorize, evaluate state machine, persist status + events + outbox."""
    now = now_fn()

    existing = db.execute(
        select(EpisodeEvent).where(EpisodeEvent.client_event_id == client_event_id)
    ).scalar_one_or_none()
    if existing is not None:
        if existing.type == "transition_rejected":
            raise InvalidTransitionError(str(existing.payload.get("reason", "rejected")))
        effects_raw = existing.payload.get("effects", [])
        effects = tuple(
            Effect(str(item["kind"]), dict(item.get("payload", {}))) for item in effects_raw
        )
        return AppliedTransitionResult(
            episode_id=episode_id,
            from_state=EpisodeStatus(str(existing.payload["from_state"])),
            to_state=EpisodeStatus(str(existing.payload["to_state"])),
            effects=effects,
            idempotent_replay=True,
        )

    episode = db.execute(
        select(CareEpisode).where(CareEpisode.id == episode_id).with_for_update(key_share=True)
    ).scalar_one()

    authorize(actor_id, actor_role, episode, event)

    current_state = EpisodeStatus(episode.status)
    if current_state != expected_from_state:
        reason = f"expected_{expected_from_state.value}_got_{current_state.value}"
        _record_rejection(
            episode_id=episode_id,
            actor_id=actor_id,
            actor_role=actor_role,
            event=event,
            client_event_id=client_event_id,
            reason=reason,
            device_time=device_time,
            now=now,
        )
        raise InvalidTransitionError(reason)

    # Hydrate lock & emergency fields from authoritative locked row
    ctx.claimed_by = episode.claimed_by
    ctx.claim_expires_at = episode.claim_expires_at
    ctx.is_emergency = episode.is_emergency
    ctx.current_level = TriageLevel(episode.current_level)
    ctx.now = now

    try:
        result = evaluate_transition(current_state, event, ctx)
    except InvalidTransitionError as exc:
        _record_rejection(
            episode_id=episode_id,
            actor_id=actor_id,
            actor_role=actor_role,
            event=event,
            client_event_id=client_event_id,
            reason=exc.reason,
            device_time=device_time,
            now=now,
        )
        raise

    episode.status = result.to_state.value
    for eff in result.effects:
        _apply_effect_to_db(
            db,
            episode=episode,
            effect=eff,
            actor_id=actor_id,
            now=now,
            claim_minutes=claim_minutes,
            client_event_id=client_event_id,
        )

    db.add(
        EpisodeEvent(
            episode_id=episode.id,
            type=event.value,
            actor_id=actor_id,
            payload={
                "from_state": result.from_state.value,
                "to_state": result.to_state.value,
                "effects": [{"kind": e.kind, "payload": e.payload} for e in result.effects],
                **(payload or {}),
            },
            server_time=now,
            device_time=device_time,
            client_event_id=client_event_id,
            sync_seq=0,
        )
    )
    db.add(
        AuditEvent(
            actor_id=actor_id,
            actor_role=actor_role,
            action=f"transition:{event.value}",
            object_type="care_episode",
            object_id=str(episode.id),
            outcome="allowed",
        )
    )
    db.flush()
    return AppliedTransitionResult(
        episode_id=episode.id,
        from_state=result.from_state,
        to_state=result.to_state,
        effects=result.effects,
        idempotent_replay=False,
    )


def find_stuck_blocked_episodes(db: Session, *, now: datetime, stuck_hours: int) -> list[uuid.UUID]:
    """Sweeper rule: flag episodes stuck in blocked past threshold + create worker assist task."""
    cutoff = now - timedelta(hours=stuck_hours)
    stuck_episodes = (
        db.execute(
            select(CareEpisode).where(
                CareEpisode.status == EpisodeStatus.BLOCKED.value,
                CareEpisode.updated_at <= cutoff,
            )
        )
        .scalars()
        .all()
    )
    flagged: list[uuid.UUID] = []
    for ep in stuck_episodes:
        existing = db.execute(
            select(ExceptionItem).where(
                ExceptionItem.kind == "stuck_blocked_episode",
                ExceptionItem.ref_id == str(ep.id),
                ExceptionItem.status == "open",
            )
        ).scalar_one_or_none()
        if existing is not None:
            continue
        db.add(
            ExceptionItem(
                kind="stuck_blocked_episode",
                ref_id=str(ep.id),
                details={"stuck_hours": stuck_hours},
                status="open",
            )
        )
        db.add(
            Task(
                episode_id=ep.id,
                type=TaskType.RECOVERY_ASSIST.value,
                owner_role="worker",
                owner_user_id=ep.opened_by,
                due_at=now + timedelta(hours=24),
                status=TaskStatus.OPEN.value,
                created_by="rule:blocked_stuck",
            )
        )
        flagged.append(ep.id)
    db.flush()
    return flagged
