"""Pure, table-driven Care Episode State Machine (T-012)."""

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum
from typing import Any, Literal
from uuid import UUID

from app.errors import AppError
from app.models.enums import EpisodeStatus, TriageLevel

ActorType = Literal["worker", "doctor", "patient", "system"]


class EpisodeEventType(StrEnum):
    """All recognized care episode state-transition events."""

    INTAKE_SAVED = "intake_saved"
    TRIAGE_DONE = "triage_done"
    ROUTE_RED = "route_red"
    ROUTE_STANDARD = "route_standard"
    DOCTOR_CLAIM = "doctor_claim"
    CLAIM_EXPIRED = "claim_expired"
    DOCTOR_RELEASE = "doctor_release"
    DOCTOR_ESCALATE = "doctor_escalate"
    REFERRAL_TIMEOUT = "referral_timeout"
    DOCTOR_ACKNOWLEDGED = "doctor_acknowledged"
    RED_ACK_TIMEOUT = "red_ack_timeout"
    PRESCRIPTION_SUBMITTED = "prescription_submitted"
    PRESCRIPTION_AMENDED = "prescription_amended"
    OVERRIDE_TO_RED = "override_to_red"
    OVERRIDE_DOWNGRADE = "override_downgrade"
    TASKS_STARTED = "tasks_started"
    NO_TASKS_TO_FOLLOW_UP = "no_tasks_to_follow_up"
    TASK_BLOCKED = "task_blocked"
    RECOVERY_SUCCEEDED = "recovery_succeeded"
    RECOVERY_FAILED = "recovery_failed"
    ALL_REQUIRED_DONE = "all_required_done"
    FOLLOW_UP_DONE_AND_VERIFIED = "follow_up_done_and_verified"
    ARRIVAL_CONFIRMED = "arrival_confirmed"
    OUTCOME_RECORDED = "outcome_recorded"
    NEW_DETERIORATION = "new_deterioration"
    CANCELLED_BY_WORKER = "cancelled_by_worker"
    REOPEN_CANCELLED = "reopen_cancelled"


class InvalidTransitionError(AppError):
    """Raised when a transition, actor role, or guard is invalid (HTTP 409)."""

    def __init__(self, reason: str, details: dict[str, Any] | None = None) -> None:
        super().__init__(
            code="INVALID_TRANSITION",
            message_key="errors.invalid_transition",
            status_code=409,
            details={"reason": reason, **(details or {})},
        )
        self.reason = reason


@dataclass(frozen=True)
class Effect:
    """Plain-data side effect returned by the state machine."""

    kind: str
    payload: dict[str, Any] = field(default_factory=dict)


@dataclass
class TransitionContext:
    """Inputs evaluated by transition guards and effect builders (no I/O)."""

    actor_id: UUID
    actor_role: ActorType
    now: datetime
    has_intake: bool = False
    has_vitals: bool = False
    has_not_measured: bool = False
    has_stage_a_triage: bool = False
    triage_level: TriageLevel = TriageLevel.GREEN
    current_level: TriageLevel = TriageLevel.GREEN
    doctor_approved: bool = False
    doctor_on_duty: bool = False
    claimed_by: UUID | None = None
    claim_expires_at: datetime | None = None
    to_specialty: str | None = None
    to_doctor_id: UUID | None = None
    has_active_referral: bool = False
    has_timed_out_open_referral: bool = False
    is_emergency: bool = False
    red_ack_overdue: bool = False
    has_prescription_body: bool = False
    has_structured_tasks: bool = False
    explicit_no_further_steps: bool = False
    no_further_steps_reason: str | None = None
    has_prescription_version: bool = False
    new_required_tasks: bool = False
    reason: str | None = None
    reason_code: str | None = None
    to_level: TriageLevel | None = None
    remaining_blocked_tasks_after: int = 0
    all_required_tasks_done: bool = False
    all_required_tasks_verified: bool = False
    allow_patient_reported: bool = False
    target_state: EpisodeStatus | None = None
    upgraded_to_red: bool = False
    non_followup_task_count: int = 0
    has_open_confirm_arrival: bool = False


@dataclass(frozen=True)
class TransitionResult:
    """Evaluated state transition output."""

    from_state: EpisodeStatus
    event: EpisodeEventType
    to_state: EpisodeStatus
    effects: tuple[Effect, ...]


GuardFn = Callable[[TransitionContext], str | None]
NextStateFn = Callable[[TransitionContext], EpisodeStatus]
EffectsFn = Callable[[TransitionContext, EpisodeStatus], tuple[Effect, ...]]


@dataclass(frozen=True)
class TransitionSpec:
    """Declarative specification for one (from_state, event) transition."""

    from_state: EpisodeStatus
    event: EpisodeEventType
    allowed_actors: frozenset[ActorType]
    resolve_next_state: NextStateFn
    guard: GuardFn
    build_effects: EffectsFn


def _const_state(state: EpisodeStatus) -> NextStateFn:
    return lambda _ctx: state


def _ok(_ctx: TransitionContext) -> str | None:
    return None


def _guard_intake(ctx: TransitionContext) -> str | None:
    if not ctx.has_intake:
        return "intake_required"
    if not (ctx.has_vitals or ctx.has_not_measured):
        return "vitals_or_not_measured_required"
    return None


def _guard_triage_done(ctx: TransitionContext) -> str | None:
    return None if ctx.has_stage_a_triage else "stage_a_triage_required"


def _guard_route_red(ctx: TransitionContext) -> str | None:
    return None if ctx.triage_level == TriageLevel.RED else "red_level_required"


def _guard_route_standard(ctx: TransitionContext) -> str | None:
    if ctx.triage_level in (TriageLevel.YELLOW, TriageLevel.GREEN):
        return None
    return "non_red_level_required"


def _guard_claim(ctx: TransitionContext) -> str | None:
    if not (ctx.doctor_approved and ctx.doctor_on_duty):
        return "approved_on_duty_doctor_required"
    if ctx.claimed_by is not None and (
        ctx.claim_expires_at is None or ctx.claim_expires_at > ctx.now
    ):
        return "episode_already_claimed"
    return None


def _guard_claim_expired(ctx: TransitionContext) -> str | None:
    if ctx.claimed_by is None:
        return "no_active_claim"
    if ctx.claim_expires_at is not None and ctx.claim_expires_at > ctx.now:
        return "claim_not_expired"
    return None


def _guard_claimant(ctx: TransitionContext) -> str | None:
    if ctx.claimed_by is None or ctx.claimed_by != ctx.actor_id:
        return "actor_must_hold_claim"
    return None


def _guard_escalate(ctx: TransitionContext) -> str | None:
    err = _guard_claimant(ctx)
    if err:
        return err
    if not (ctx.to_specialty and ctx.to_specialty.strip()):
        return "specialty_required"
    if ctx.to_doctor_id is not None and ctx.to_doctor_id == ctx.actor_id:
        return "cannot_escalate_to_self"
    return None


def _guard_referral_timeout(ctx: TransitionContext) -> str | None:
    return None if ctx.has_timed_out_open_referral else "no_timed_out_referral"


def _guard_red_ack(ctx: TransitionContext) -> str | None:
    return None if ctx.is_emergency else "emergency_required"


def _guard_red_ack_timeout(ctx: TransitionContext) -> str | None:
    if not ctx.is_emergency:
        return "emergency_required"
    return None if ctx.red_ack_overdue else "red_ack_not_overdue"


def _guard_prescribe(ctx: TransitionContext) -> str | None:
    err = _guard_claimant(ctx)
    if err:
        return err
    if not ctx.has_prescription_body:
        return "prescription_body_required"
    if (
        not ctx.has_structured_tasks
        and ctx.explicit_no_further_steps
        and not (ctx.no_further_steps_reason and ctx.no_further_steps_reason.strip())
    ):
        return "no_further_steps_reason_required"
    return None


def _guard_amend(ctx: TransitionContext) -> str | None:
    if not (ctx.doctor_approved and ctx.has_prescription_version and ctx.has_prescription_body):
        return "valid_doctor_and_prescription_required"
    if (
        not ctx.has_structured_tasks
        and ctx.explicit_no_further_steps
        and not (ctx.no_further_steps_reason and ctx.no_further_steps_reason.strip())
    ):
        return "no_further_steps_reason_required"
    return None


def _guard_override_to_red(ctx: TransitionContext) -> str | None:
    if ctx.current_level == TriageLevel.RED:
        return "already_red"
    if not (ctx.reason and ctx.reason.strip()):
        return "override_reason_required"
    return None


def _guard_override_downgrade(ctx: TransitionContext) -> str | None:
    err = _guard_claimant(ctx)
    if err:
        return err
    if not (ctx.reason and ctx.reason.strip()):
        return "override_reason_required"
    if ctx.to_level not in (TriageLevel.YELLOW, TriageLevel.GREEN):
        return "downgrade_target_must_be_non_red"
    return None


def _guard_tasks_started(ctx: TransitionContext) -> str | None:
    return None if ctx.non_followup_task_count > 0 else "requires_non_followup_tasks"


def _guard_no_tasks_to_followup(ctx: TransitionContext) -> str | None:
    return None if ctx.non_followup_task_count == 0 else "has_non_followup_tasks"


def _guard_all_required_done(ctx: TransitionContext) -> str | None:
    return None if ctx.all_required_tasks_done else "required_tasks_incomplete"


def _guard_closure(ctx: TransitionContext) -> str | None:
    if not ctx.all_required_tasks_done:
        return "required_tasks_incomplete"
    if ctx.explicit_no_further_steps and ctx.no_further_steps_reason:
        return None
    if not ctx.all_required_tasks_verified and not ctx.allow_patient_reported:
        return "worker_verification_required"
    return None


def _guard_outcome(ctx: TransitionContext) -> str | None:
    if ctx.target_state not in (
        EpisodeStatus.IN_REVIEW,
        EpisodeStatus.CARE_PLAN,
        EpisodeStatus.CLOSED,
    ):
        return "invalid_outcome_target"
    if ctx.target_state == EpisodeStatus.CARE_PLAN and not ctx.has_prescription_version:
        return "care_plan_requires_prescription"
    if ctx.target_state == EpisodeStatus.CLOSED and not (ctx.reason and ctx.reason.strip()):
        return "close_reason_required"
    return None


def _guard_cancel(ctx: TransitionContext) -> str | None:
    if not (ctx.reason_code and ctx.reason_code.strip()):
        return "cancel_reason_code_required"
    return None


def _guard_reason(ctx: TransitionContext) -> str | None:
    if not (ctx.reason and ctx.reason.strip()):
        return "reason_required"
    return None


def _fx_route_red(_ctx: TransitionContext, _to: EpisodeStatus) -> tuple[Effect, ...]:
    return (
        Effect("set_is_emergency"),
        Effect("enqueue_alert_doctor"),
        Effect("create_confirm_arrival_task"),
        Effect("start_red_ack_timer"),
    )


def _fx_claim(_ctx: TransitionContext, _to: EpisodeStatus) -> tuple[Effect, ...]:
    return (Effect("set_claim_lock"),)


def _fx_claim_expired(_ctx: TransitionContext, _to: EpisodeStatus) -> tuple[Effect, ...]:
    return (Effect("clear_claim_lock"),)


def _fx_release(ctx: TransitionContext, _to: EpisodeStatus) -> tuple[Effect, ...]:
    effects = [Effect("clear_claim_lock")]
    if ctx.has_active_referral:
        effects.append(Effect("release_referral_with_note", {"note": ctx.reason or ""}))
    return tuple(effects)


def _fx_escalate(ctx: TransitionContext, _to: EpisodeStatus) -> tuple[Effect, ...]:
    return (
        Effect(
            "create_referral",
            {
                "to_specialty": ctx.to_specialty,
                "to_doctor_id": str(ctx.to_doctor_id) if ctx.to_doctor_id else None,
            },
        ),
        Effect("clear_claim_lock"),
        Effect("schedule_referral_fallback_timer"),
    )


def _fx_prescribe_standard(ctx: TransitionContext, _to: EpisodeStatus) -> tuple[Effect, ...]:
    effects = [
        Effect("create_prescription_version"),
        Effect("complete_open_referral_if_any"),
        Effect("enqueue_prescription_messages"),
    ]
    if ctx.has_structured_tasks:
        effects.append(Effect("create_tasks_from_plan"))
    elif not ctx.explicit_no_further_steps:
        effects.append(Effect("create_default_followup_task"))
    else:
        effects.append(
            Effect(
                "record_no_further_steps",
                {"reason": ctx.no_further_steps_reason},
            )
        )
    return tuple(effects)


def _fx_prescribe_emergency(_ctx: TransitionContext, _to: EpisodeStatus) -> tuple[Effect, ...]:
    return (
        Effect("create_prescription_version"),
        Effect("complete_open_referral_if_any"),
        Effect("enqueue_prescription_messages"),
        Effect("defer_tasks_until_outcome"),
    )


def _fx_amend(ctx: TransitionContext, _to: EpisodeStatus) -> tuple[Effect, ...]:
    effects = [
        Effect("create_prescription_version", {"amendment": True}),
        Effect("enqueue_prescription_messages"),
    ]
    if ctx.has_structured_tasks:
        effects.append(Effect("create_tasks_from_plan"))
    elif not ctx.explicit_no_further_steps:
        effects.append(Effect("create_default_followup_task"))
    return tuple(effects)


def _fx_override_to_red(ctx: TransitionContext, _to: EpisodeStatus) -> tuple[Effect, ...]:
    return (
        Effect("record_doctor_override", {"to_level": "RED", "reason": ctx.reason}),
        Effect("preserve_claim_lock"),
        Effect("set_is_emergency"),
        Effect("enqueue_alert_doctor"),
        Effect("create_confirm_arrival_task"),
        Effect("start_red_ack_timer"),
        Effect("enqueue_notify_worker", {"reason": "override_to_red"}),
    )


def _fx_override_downgrade(ctx: TransitionContext, to_state: EpisodeStatus) -> tuple[Effect, ...]:
    effects = [
        Effect(
            "record_doctor_override",
            {"to_level": ctx.to_level.value if ctx.to_level else "YELLOW", "reason": ctx.reason},
        ),
        Effect("preserve_claim_lock"),
        Effect("enqueue_notify_worker", {"reason": "override_downgrade"}),
    ]
    if to_state == EpisodeStatus.IN_REVIEW:
        effects.extend([Effect("clear_is_emergency"), Effect("cancel_confirm_arrival_task")])
    return tuple(effects)


def _fx_recovery_succeeded(_ctx: TransitionContext, to_state: EpisodeStatus) -> tuple[Effect, ...]:
    effects = [Effect("log_recovery_attempt", {"outcome": "succeeded"})]
    if to_state == EpisodeStatus.IN_PROGRESS:
        effects.append(Effect("emit_recovered_event"))
    return tuple(effects)


def _fx_recovery_failed(_ctx: TransitionContext, _to: EpisodeStatus) -> tuple[Effect, ...]:
    return (
        Effect("create_recovery_assist_task"),
        Effect("log_recovery_attempt", {"outcome": "failed"}),
    )


def _fx_outcome(ctx: TransitionContext, to_state: EpisodeStatus) -> tuple[Effect, ...]:
    effects = [Effect("record_emergency_outcome", {"reason": ctx.reason or ""})]
    if to_state == EpisodeStatus.CARE_PLAN:
        effects.append(Effect("materialize_deferred_tasks"))
    elif to_state == EpisodeStatus.CLOSED:
        effects.append(Effect("set_closed_at", {"reason": ctx.reason}))
    return tuple(effects)


def _fx_deterioration(ctx: TransitionContext, to_state: EpisodeStatus) -> tuple[Effect, ...]:
    effects = [Effect("preserve_claim_lock"), Effect("record_deterioration")]
    if ctx.upgraded_to_red and not ctx.is_emergency:
        effects.extend(
            [
                Effect("set_is_emergency"),
                Effect("alert_claimant"),
                Effect("enqueue_alert_doctor"),
                Effect("start_red_ack_timer"),
            ]
        )
        if not ctx.has_open_confirm_arrival:
            effects.append(Effect("create_confirm_arrival_task"))
    return tuple(effects)


def _fx_cancel(ctx: TransitionContext, _to: EpisodeStatus) -> tuple[Effect, ...]:
    effects = [Effect("log_cancellation", {"reason_code": ctx.reason_code})]
    if ctx.is_emergency or ctx.has_prescription_version:
        effects.extend(
            [
                Effect("notify_assigned_doctor", {"reason_code": ctx.reason_code}),
                Effect("flag_audit_high_attention"),
                Effect("enqueue_weekly_digest_item"),
            ]
        )
    return tuple(effects)


def _resolve_recovery(ctx: TransitionContext) -> EpisodeStatus:
    if ctx.remaining_blocked_tasks_after > 0:
        return EpisodeStatus.BLOCKED
    return EpisodeStatus.IN_PROGRESS


def _resolve_deterioration(from_state: EpisodeStatus) -> NextStateFn:
    def _inner(ctx: TransitionContext) -> EpisodeStatus:
        if from_state in (EpisodeStatus.EMERGENCY_TRANSFER, EpisodeStatus.PENDING_OUTCOME):
            return from_state
        if ctx.upgraded_to_red:
            return EpisodeStatus.EMERGENCY_TRANSFER
        return EpisodeStatus.TRIAGED

    return _inner


def _build_transition_table() -> dict[tuple[EpisodeStatus, EpisodeEventType], TransitionSpec]:
    specs: list[TransitionSpec] = [
        TransitionSpec(
            EpisodeStatus.CREATED,
            EpisodeEventType.INTAKE_SAVED,
            frozenset({"worker"}),
            _const_state(EpisodeStatus.ASSESSED),
            _guard_intake,
            lambda _c, _t: (Effect("record_assessed"),),
        ),
        TransitionSpec(
            EpisodeStatus.ASSESSED,
            EpisodeEventType.TRIAGE_DONE,
            frozenset({"worker", "system"}),
            _const_state(EpisodeStatus.TRIAGED),
            _guard_triage_done,
            lambda _c, _t: (Effect("record_triaged"),),
        ),
        TransitionSpec(
            EpisodeStatus.TRIAGED,
            EpisodeEventType.ROUTE_RED,
            frozenset({"worker", "system"}),
            _const_state(EpisodeStatus.EMERGENCY_TRANSFER),
            _guard_route_red,
            _fx_route_red,
        ),
        TransitionSpec(
            EpisodeStatus.TRIAGED,
            EpisodeEventType.ROUTE_STANDARD,
            frozenset({"worker", "system"}),
            _const_state(EpisodeStatus.AWAITING_REVIEW),
            _guard_route_standard,
            lambda _c, _t: (Effect("enqueue_priority_queue"),),
        ),
        TransitionSpec(
            EpisodeStatus.AWAITING_REVIEW,
            EpisodeEventType.DOCTOR_CLAIM,
            frozenset({"doctor"}),
            _const_state(EpisodeStatus.IN_REVIEW),
            _guard_claim,
            _fx_claim,
        ),
        TransitionSpec(
            EpisodeStatus.IN_REVIEW,
            EpisodeEventType.CLAIM_EXPIRED,
            frozenset({"system"}),
            _const_state(EpisodeStatus.AWAITING_REVIEW),
            _guard_claim_expired,
            _fx_claim_expired,
        ),
        TransitionSpec(
            EpisodeStatus.IN_REVIEW,
            EpisodeEventType.DOCTOR_RELEASE,
            frozenset({"doctor"}),
            _const_state(EpisodeStatus.AWAITING_REVIEW),
            _guard_claimant,
            _fx_release,
        ),
        TransitionSpec(
            EpisodeStatus.IN_REVIEW,
            EpisodeEventType.DOCTOR_ESCALATE,
            frozenset({"doctor"}),
            _const_state(EpisodeStatus.AWAITING_REVIEW),
            _guard_escalate,
            _fx_escalate,
        ),
        TransitionSpec(
            EpisodeStatus.AWAITING_REVIEW,
            EpisodeEventType.REFERRAL_TIMEOUT,
            frozenset({"system"}),
            _const_state(EpisodeStatus.AWAITING_REVIEW),
            _guard_referral_timeout,
            lambda _c, _t: (Effect("fallback_referral_to_phc_queue"),),
        ),
        TransitionSpec(
            EpisodeStatus.IN_REVIEW,
            EpisodeEventType.PRESCRIPTION_SUBMITTED,
            frozenset({"doctor"}),
            _const_state(EpisodeStatus.CARE_PLAN),
            _guard_prescribe,
            _fx_prescribe_standard,
        ),
        TransitionSpec(
            EpisodeStatus.CARE_PLAN,
            EpisodeEventType.TASKS_STARTED,
            frozenset({"worker", "system"}),
            _const_state(EpisodeStatus.IN_PROGRESS),
            _guard_tasks_started,
            lambda _c, _t: (Effect("activate_tasks"),),
        ),
        TransitionSpec(
            EpisodeStatus.CARE_PLAN,
            EpisodeEventType.NO_TASKS_TO_FOLLOW_UP,
            frozenset({"worker", "system"}),
            _const_state(EpisodeStatus.FOLLOW_UP),
            _guard_no_tasks_to_followup,
            lambda _c, _t: (Effect("schedule_follow_up"),),
        ),
        TransitionSpec(
            EpisodeStatus.IN_PROGRESS,
            EpisodeEventType.TASK_BLOCKED,
            frozenset({"worker", "patient", "system"}),
            _const_state(EpisodeStatus.BLOCKED),
            _ok,
            lambda _c, _t: (Effect("enqueue_recovery_engine"),),
        ),
        TransitionSpec(
            EpisodeStatus.BLOCKED,
            EpisodeEventType.TASK_BLOCKED,
            frozenset({"worker", "patient", "system"}),
            _const_state(EpisodeStatus.BLOCKED),
            _ok,
            lambda _c, _t: (Effect("enqueue_recovery_engine"),),
        ),
        TransitionSpec(
            EpisodeStatus.BLOCKED,
            EpisodeEventType.RECOVERY_SUCCEEDED,
            frozenset({"worker", "system"}),
            _resolve_recovery,
            _ok,
            _fx_recovery_succeeded,
        ),
        TransitionSpec(
            EpisodeStatus.BLOCKED,
            EpisodeEventType.RECOVERY_FAILED,
            frozenset({"worker", "system"}),
            _resolve_recovery,
            _ok,
            _fx_recovery_failed,
        ),
        TransitionSpec(
            EpisodeStatus.IN_PROGRESS,
            EpisodeEventType.ALL_REQUIRED_DONE,
            frozenset({"worker", "system"}),
            _const_state(EpisodeStatus.FOLLOW_UP),
            _guard_all_required_done,
            lambda _c, _t: (Effect("ready_for_follow_up"),),
        ),
        TransitionSpec(
            EpisodeStatus.FOLLOW_UP,
            EpisodeEventType.FOLLOW_UP_DONE_AND_VERIFIED,
            frozenset({"worker", "system"}),
            _const_state(EpisodeStatus.CLOSED),
            _guard_closure,
            lambda _c, _t: (Effect("set_closed_at"),),
        ),
        TransitionSpec(
            EpisodeStatus.EMERGENCY_TRANSFER,
            EpisodeEventType.ARRIVAL_CONFIRMED,
            frozenset({"worker", "doctor"}),
            _const_state(EpisodeStatus.PENDING_OUTCOME),
            _ok,
            lambda _c, _t: (Effect("complete_confirm_arrival_task"),),
        ),
        TransitionSpec(
            EpisodeStatus.EMERGENCY_TRANSFER,
            EpisodeEventType.DOCTOR_ACKNOWLEDGED,
            frozenset({"doctor"}),
            _const_state(EpisodeStatus.EMERGENCY_TRANSFER),
            _guard_red_ack,
            lambda _c, _t: (Effect("mark_red_acknowledged"),),
        ),
        TransitionSpec(
            EpisodeStatus.EMERGENCY_TRANSFER,
            EpisodeEventType.RED_ACK_TIMEOUT,
            frozenset({"system"}),
            _const_state(EpisodeStatus.EMERGENCY_TRANSFER),
            _guard_red_ack_timeout,
            lambda _c, _t: (
                Effect("reassign_to_backup_doctor"),
                Effect("enqueue_notify_worker_call_108"),
            ),
        ),
        TransitionSpec(
            EpisodeStatus.PENDING_OUTCOME,
            EpisodeEventType.OUTCOME_RECORDED,
            frozenset({"doctor"}),
            lambda ctx: ctx.target_state or EpisodeStatus.IN_REVIEW,
            _guard_outcome,
            _fx_outcome,
        ),
        TransitionSpec(
            EpisodeStatus.IN_REVIEW,
            EpisodeEventType.OVERRIDE_DOWNGRADE,
            frozenset({"doctor"}),
            _const_state(EpisodeStatus.IN_REVIEW),
            _guard_override_downgrade,
            _fx_override_downgrade,
        ),
        TransitionSpec(
            EpisodeStatus.CANCELLED,
            EpisodeEventType.REOPEN_CANCELLED,
            frozenset({"doctor"}),
            _const_state(EpisodeStatus.TRIAGED),
            _guard_reason,
            lambda _c, _t: (Effect("log_reopen"),),
        ),
    ]

    for emerg_st in (EpisodeStatus.EMERGENCY_TRANSFER, EpisodeStatus.PENDING_OUTCOME):
        specs.extend(
            [
                TransitionSpec(
                    emerg_st,
                    EpisodeEventType.DOCTOR_CLAIM,
                    frozenset({"doctor"}),
                    _const_state(emerg_st),
                    _guard_claim,
                    _fx_claim,
                ),
                TransitionSpec(
                    emerg_st,
                    EpisodeEventType.CLAIM_EXPIRED,
                    frozenset({"system"}),
                    _const_state(emerg_st),
                    _guard_claim_expired,
                    _fx_claim_expired,
                ),
                TransitionSpec(
                    emerg_st,
                    EpisodeEventType.DOCTOR_RELEASE,
                    frozenset({"doctor"}),
                    _const_state(emerg_st),
                    _guard_claimant,
                    _fx_release,
                ),
                TransitionSpec(
                    emerg_st,
                    EpisodeEventType.DOCTOR_ESCALATE,
                    frozenset({"doctor"}),
                    _const_state(emerg_st),
                    _guard_escalate,
                    _fx_escalate,
                ),
                TransitionSpec(
                    emerg_st,
                    EpisodeEventType.REFERRAL_TIMEOUT,
                    frozenset({"system"}),
                    _const_state(emerg_st),
                    _guard_referral_timeout,
                    lambda _c, _t: (Effect("fallback_referral_to_phc_queue"),),
                ),
                TransitionSpec(
                    emerg_st,
                    EpisodeEventType.PRESCRIPTION_SUBMITTED,
                    frozenset({"doctor"}),
                    _const_state(emerg_st),
                    _guard_prescribe,
                    _fx_prescribe_emergency,
                ),
                TransitionSpec(
                    emerg_st,
                    EpisodeEventType.OVERRIDE_DOWNGRADE,
                    frozenset({"doctor"}),
                    _const_state(EpisodeStatus.IN_REVIEW),
                    _guard_override_downgrade,
                    _fx_override_downgrade,
                ),
            ]
        )

    for amend_st in (
        EpisodeStatus.CARE_PLAN,
        EpisodeStatus.IN_PROGRESS,
        EpisodeStatus.BLOCKED,
        EpisodeStatus.FOLLOW_UP,
    ):
        next_fn: NextStateFn = (
            (
                lambda ctx: (
                    EpisodeStatus.IN_PROGRESS if ctx.new_required_tasks else EpisodeStatus.FOLLOW_UP
                )
            )
            if amend_st == EpisodeStatus.FOLLOW_UP
            else _const_state(amend_st)
        )
        specs.append(
            TransitionSpec(
                amend_st,
                EpisodeEventType.PRESCRIPTION_AMENDED,
                frozenset({"doctor"}),
                next_fn,
                _guard_amend,
                _fx_amend,
            )
        )

    for ov_red_st in (
        EpisodeStatus.AWAITING_REVIEW,
        EpisodeStatus.IN_REVIEW,
        EpisodeStatus.CARE_PLAN,
        EpisodeStatus.IN_PROGRESS,
        EpisodeStatus.BLOCKED,
        EpisodeStatus.FOLLOW_UP,
    ):
        specs.append(
            TransitionSpec(
                ov_red_st,
                EpisodeEventType.OVERRIDE_TO_RED,
                frozenset({"doctor"}),
                _const_state(EpisodeStatus.EMERGENCY_TRANSFER),
                _guard_override_to_red,
                _fx_override_to_red,
            )
        )

    for det_st in (
        EpisodeStatus.TRIAGED,
        EpisodeStatus.AWAITING_REVIEW,
        EpisodeStatus.IN_REVIEW,
        EpisodeStatus.CARE_PLAN,
        EpisodeStatus.IN_PROGRESS,
        EpisodeStatus.BLOCKED,
        EpisodeStatus.FOLLOW_UP,
        EpisodeStatus.EMERGENCY_TRANSFER,
        EpisodeStatus.PENDING_OUTCOME,
    ):
        specs.append(
            TransitionSpec(
                det_st,
                EpisodeEventType.NEW_DETERIORATION,
                frozenset({"worker", "system"}),
                _resolve_deterioration(det_st),
                _ok,
                _fx_deterioration,
            )
        )

    for cancel_st in EpisodeStatus:
        if cancel_st in (EpisodeStatus.CLOSED, EpisodeStatus.CANCELLED):
            continue
        specs.append(
            TransitionSpec(
                cancel_st,
                EpisodeEventType.CANCELLED_BY_WORKER,
                frozenset({"worker"}),
                _const_state(EpisodeStatus.CANCELLED),
                _guard_cancel,
                _fx_cancel,
            )
        )

    return {(s.from_state, s.event): s for s in specs}


TRANSITION_TABLE: dict[tuple[EpisodeStatus, EpisodeEventType], TransitionSpec] = (
    _build_transition_table()
)


def evaluate_transition(
    from_state: EpisodeStatus,
    event: EpisodeEventType,
    ctx: TransitionContext,
) -> TransitionResult:
    """Evaluate a state transition purely with zero I/O."""
    spec = TRANSITION_TABLE.get((from_state, event))
    if spec is None:
        raise InvalidTransitionError(
            f"Event '{event.value}' is not valid from state '{from_state.value}'"
        )
    if ctx.actor_role not in spec.allowed_actors:
        raise InvalidTransitionError(
            f"Actor role '{ctx.actor_role}' cannot trigger '{event.value}'",
            details={"allowed_actors": sorted(spec.allowed_actors)},
        )
    guard_error = spec.guard(ctx)
    if guard_error is not None:
        raise InvalidTransitionError(guard_error)
    to_state = spec.resolve_next_state(ctx)
    effects = spec.build_effects(ctx, to_state)
    return TransitionResult(
        from_state=from_state,
        event=event,
        to_state=to_state,
        effects=effects,
    )
