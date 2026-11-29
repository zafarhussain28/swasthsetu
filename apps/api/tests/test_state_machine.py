"""Exhaustive tests for Care Episode State Machine (T-012, written tests-first)."""

import threading
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from hypothesis import given
from hypothesis import settings as hyp_settings
from hypothesis import strategies as st
from sqlalchemy import text

from app.db import SessionLocal
from app.episodes.service import (
    apply_transition,
    find_stuck_blocked_episodes,
    record_data_event,
)
from app.episodes.state_machine import (
    TRANSITION_TABLE,
    ActorType,
    EpisodeEventType,
    InvalidTransitionError,
    TransitionContext,
    evaluate_transition,
)
from app.errors import AppError
from app.models.enums import EpisodeStatus, TriageLevel
from app.models.episodes import CareEpisode


def _fixed_now() -> datetime:
    return datetime(2026, 11, 28, 12, 0, 0, tzinfo=UTC)


def _valid_ctx(
    from_state: EpisodeStatus,
    event: EpisodeEventType,
    actor_role: ActorType,
) -> TransitionContext:
    actor_id = uuid.UUID("11111111-1111-1111-1111-111111111111")
    other_id = uuid.UUID("22222222-2222-2222-2222-222222222222")
    now = _fixed_now()
    return TransitionContext(
        actor_id=actor_id,
        actor_role=actor_role,
        now=now,
        has_intake=True,
        has_vitals=True,
        has_not_measured=False,
        has_stage_a_triage=True,
        triage_level=TriageLevel.RED if event == EpisodeEventType.ROUTE_RED else TriageLevel.YELLOW,
        current_level=TriageLevel.RED
        if from_state in (EpisodeStatus.EMERGENCY_TRANSFER, EpisodeStatus.PENDING_OUTCOME)
        else TriageLevel.YELLOW,
        doctor_approved=True,
        doctor_on_duty=True,
        claimed_by=None if event == EpisodeEventType.DOCTOR_CLAIM else actor_id,
        claim_expires_at=(now - timedelta(minutes=1))
        if event == EpisodeEventType.CLAIM_EXPIRED
        else (now + timedelta(minutes=10)),
        to_specialty="cardiology",
        to_doctor_id=other_id,
        has_active_referral=True,
        has_timed_out_open_referral=True,
        is_emergency=from_state
        in (EpisodeStatus.EMERGENCY_TRANSFER, EpisodeStatus.PENDING_OUTCOME),
        red_ack_overdue=True,
        has_prescription_body=True,
        has_structured_tasks=True,
        explicit_no_further_steps=False,
        no_further_steps_reason=None,
        has_prescription_version=True,
        new_required_tasks=True,
        reason="Clinical justification",
        reason_code="false_alarm",
        to_level=TriageLevel.YELLOW,
        remaining_blocked_tasks_after=0,
        all_required_tasks_done=True,
        all_required_tasks_verified=True,
        allow_patient_reported=False,
        target_state=EpisodeStatus.IN_REVIEW,
        upgraded_to_red=(event == EpisodeEventType.NEW_DETERIORATION),
        non_followup_task_count=0 if event == EpisodeEventType.NO_TASKS_TO_FOLLOW_UP else 1,
        has_open_confirm_arrival=True,
    )


def test_db_check_constraint_matches_episode_status_enum() -> None:
    """Drift guard: care_episodes.status DB CHECK must match EpisodeStatus enum exactly."""
    with SessionLocal() as db:
        constraint_def = db.execute(
            text(
                "SELECT pg_get_constraintdef(oid) "
                "FROM pg_constraint WHERE conname = 'ck_care_episodes_status'"
            )
        ).scalar_one()
    for status in EpisodeStatus:
        assert f"'{status.value}'" in constraint_def
    assert "'recovered'" not in constraint_def
    assert "recovered" not in {s.value for s in EpisodeStatus}


def test_matrix_every_state_by_event_and_actor_role() -> None:
    """Every (state x event x actor_role) pair either matches spec or raises."""
    actors: tuple[ActorType, ...] = ("worker", "doctor", "patient", "system")
    for state in EpisodeStatus:
        for event in EpisodeEventType:
            spec = TRANSITION_TABLE.get((state, event))
            for actor_role in actors:
                ctx = _valid_ctx(state, event, actor_role)
                if spec is not None and actor_role in spec.allowed_actors:
                    result = evaluate_transition(state, event, ctx)
                    assert result.from_state == state
                    assert result.to_state in EpisodeStatus
                else:
                    with pytest.raises(InvalidTransitionError) as exc:
                        evaluate_transition(state, event, ctx)
                    assert exc.value.status_code == 409


def test_guard_failures_for_critical_transitions() -> None:
    """Each safety guard blocks invalid transitions cleanly."""
    now = _fixed_now()
    # 1. intake_saved requires intake + vitals/not_measured
    ctx = _valid_ctx(EpisodeStatus.CREATED, EpisodeEventType.INTAKE_SAVED, "worker")
    ctx.has_vitals = False
    ctx.has_not_measured = False
    with pytest.raises(InvalidTransitionError):
        evaluate_transition(EpisodeStatus.CREATED, EpisodeEventType.INTAKE_SAVED, ctx)

    # 2. route_red requires RED; route_standard requires YELLOW/GREEN
    ctx = _valid_ctx(EpisodeStatus.TRIAGED, EpisodeEventType.ROUTE_RED, "worker")
    ctx.triage_level = TriageLevel.YELLOW
    with pytest.raises(InvalidTransitionError):
        evaluate_transition(EpisodeStatus.TRIAGED, EpisodeEventType.ROUTE_RED, ctx)

    ctx = _valid_ctx(EpisodeStatus.TRIAGED, EpisodeEventType.ROUTE_STANDARD, "worker")
    ctx.triage_level = TriageLevel.RED
    with pytest.raises(InvalidTransitionError):
        evaluate_transition(EpisodeStatus.TRIAGED, EpisodeEventType.ROUTE_STANDARD, ctx)

    # 3. doctor_escalate cannot target claimant themself
    ctx = _valid_ctx(EpisodeStatus.IN_REVIEW, EpisodeEventType.DOCTOR_ESCALATE, "doctor")
    ctx.to_doctor_id = ctx.actor_id
    with pytest.raises(InvalidTransitionError):
        evaluate_transition(EpisodeStatus.IN_REVIEW, EpisodeEventType.DOCTOR_ESCALATE, ctx)

    # 4. override_downgrade requires claimant and mandatory reason
    ctx = _valid_ctx(
        EpisodeStatus.EMERGENCY_TRANSFER, EpisodeEventType.OVERRIDE_DOWNGRADE, "doctor"
    )
    ctx.claimed_by = uuid.UUID("99999999-9999-9999-9999-999999999999")
    with pytest.raises(InvalidTransitionError):
        evaluate_transition(
            EpisodeStatus.EMERGENCY_TRANSFER, EpisodeEventType.OVERRIDE_DOWNGRADE, ctx
        )

    ctx = _valid_ctx(
        EpisodeStatus.EMERGENCY_TRANSFER, EpisodeEventType.OVERRIDE_DOWNGRADE, "doctor"
    )
    ctx.reason = "   "
    with pytest.raises(InvalidTransitionError):
        evaluate_transition(
            EpisodeStatus.EMERGENCY_TRANSFER, EpisodeEventType.OVERRIDE_DOWNGRADE, ctx
        )

    # 5. override_to_red blocked if already RED
    ctx = _valid_ctx(EpisodeStatus.IN_REVIEW, EpisodeEventType.OVERRIDE_TO_RED, "doctor")
    ctx.current_level = TriageLevel.RED
    with pytest.raises(InvalidTransitionError):
        evaluate_transition(EpisodeStatus.IN_REVIEW, EpisodeEventType.OVERRIDE_TO_RED, ctx)

    # 6. prescription_submitted without structured tasks creates default follow_up unless explicit
    ctx = _valid_ctx(EpisodeStatus.IN_REVIEW, EpisodeEventType.PRESCRIPTION_SUBMITTED, "doctor")
    ctx.has_structured_tasks = False
    ctx.explicit_no_further_steps = False
    res = evaluate_transition(EpisodeStatus.IN_REVIEW, EpisodeEventType.PRESCRIPTION_SUBMITTED, ctx)
    assert any(e.kind == "create_default_followup_task" for e in res.effects)

    # Explicit no-further-steps requires a reason
    ctx.explicit_no_further_steps = True
    ctx.no_further_steps_reason = ""
    with pytest.raises(InvalidTransitionError):
        evaluate_transition(EpisodeStatus.IN_REVIEW, EpisodeEventType.PRESCRIPTION_SUBMITTED, ctx)

    # 7. follow_up_done_and_verified requires worker verification by default
    ctx = _valid_ctx(
        EpisodeStatus.FOLLOW_UP, EpisodeEventType.FOLLOW_UP_DONE_AND_VERIFIED, "worker"
    )
    ctx.all_required_tasks_verified = False
    with pytest.raises(InvalidTransitionError):
        evaluate_transition(
            EpisodeStatus.FOLLOW_UP, EpisodeEventType.FOLLOW_UP_DONE_AND_VERIFIED, ctx
        )

    # 8. outcome_recorded to care_plan requires prescription_version; closed requires reason
    ctx = _valid_ctx(EpisodeStatus.PENDING_OUTCOME, EpisodeEventType.OUTCOME_RECORDED, "doctor")
    ctx.target_state = EpisodeStatus.CARE_PLAN
    ctx.has_prescription_version = False
    with pytest.raises(InvalidTransitionError):
        evaluate_transition(EpisodeStatus.PENDING_OUTCOME, EpisodeEventType.OUTCOME_RECORDED, ctx)

    ctx.target_state = EpisodeStatus.CLOSED
    ctx.reason = ""
    with pytest.raises(InvalidTransitionError):
        evaluate_transition(EpisodeStatus.PENDING_OUTCOME, EpisodeEventType.OUTCOME_RECORDED, ctx)
    assert now == _fixed_now()


def test_emergency_prescription_does_not_exit_emergency_and_defers_tasks() -> None:
    """Safety fix 1: prescription in emergency_transfer/pending_outcome keeps status."""
    for st_val in (EpisodeStatus.EMERGENCY_TRANSFER, EpisodeStatus.PENDING_OUTCOME):
        ctx = _valid_ctx(st_val, EpisodeEventType.PRESCRIPTION_SUBMITTED, "doctor")
        res = evaluate_transition(st_val, EpisodeEventType.PRESCRIPTION_SUBMITTED, ctx)
        assert res.to_state == st_val
        kinds = {e.kind for e in res.effects}
        assert "create_prescription_version" in kinds
        assert "enqueue_prescription_messages" in kinds
        assert "defer_tasks_until_outcome" in kinds


def test_multiple_blocked_tasks_keep_episode_blocked() -> None:
    """Safety fix 5: episode stays blocked until remaining_blocked_tasks_after == 0."""
    ctx = _valid_ctx(EpisodeStatus.BLOCKED, EpisodeEventType.RECOVERY_SUCCEEDED, "system")
    ctx.remaining_blocked_tasks_after = 1
    res_stay = evaluate_transition(EpisodeStatus.BLOCKED, EpisodeEventType.RECOVERY_SUCCEEDED, ctx)
    assert res_stay.to_state == EpisodeStatus.BLOCKED

    ctx.remaining_blocked_tasks_after = 0
    res_done = evaluate_transition(EpisodeStatus.BLOCKED, EpisodeEventType.RECOVERY_SUCCEEDED, ctx)
    assert res_done.to_state == EpisodeStatus.IN_PROGRESS
    assert any(e.kind == "emit_recovered_event" for e in res_done.effects)


def test_worker_cancel_during_emergency_or_rx_notifies_and_flags_audit() -> None:
    """Safety fix 2: cancelling emergency/prescribed episode notifies doctor + flags review."""
    ctx = _valid_ctx(
        EpisodeStatus.EMERGENCY_TRANSFER, EpisodeEventType.CANCELLED_BY_WORKER, "worker"
    )
    res = evaluate_transition(
        EpisodeStatus.EMERGENCY_TRANSFER, EpisodeEventType.CANCELLED_BY_WORKER, ctx
    )
    assert res.to_state == EpisodeStatus.CANCELLED
    kinds = {e.kind for e in res.effects}
    assert "notify_assigned_doctor" in kinds
    assert "flag_audit_high_attention" in kinds

    # Reopen allowed by doctor only
    reopen_ctx = _valid_ctx(EpisodeStatus.CANCELLED, EpisodeEventType.REOPEN_CANCELLED, "doctor")
    reopen_res = evaluate_transition(
        EpisodeStatus.CANCELLED, EpisodeEventType.REOPEN_CANCELLED, reopen_ctx
    )
    assert reopen_res.to_state == EpisodeStatus.TRIAGED


def test_deterioration_on_red_is_idempotent_and_during_review_preserves_claim() -> None:
    """Safety fix 6: already RED emits no duplicate confirm_arrival; review alerts claimant."""
    ctx_red = _valid_ctx(
        EpisodeStatus.EMERGENCY_TRANSFER, EpisodeEventType.NEW_DETERIORATION, "system"
    )
    res_red = evaluate_transition(
        EpisodeStatus.EMERGENCY_TRANSFER, EpisodeEventType.NEW_DETERIORATION, ctx_red
    )
    assert res_red.to_state == EpisodeStatus.EMERGENCY_TRANSFER
    assert not any(e.kind == "create_confirm_arrival_task" for e in res_red.effects)

    ctx_rev = _valid_ctx(EpisodeStatus.IN_REVIEW, EpisodeEventType.NEW_DETERIORATION, "system")
    ctx_rev.upgraded_to_red = True
    res_rev = evaluate_transition(
        EpisodeStatus.IN_REVIEW, EpisodeEventType.NEW_DETERIORATION, ctx_rev
    )
    assert res_rev.to_state == EpisodeStatus.EMERGENCY_TRANSFER
    kinds = {e.kind for e in res_rev.effects}
    assert "alert_claimant" in kinds
    assert "preserve_claim_lock" in kinds


def test_graph_properties_no_dead_ends_and_red_path_safety() -> None:
    """Closed/cancelled terminal guarantees, reachability, and RED->care_plan guard."""
    # Closed has zero outgoing edges
    assert not any(s == EpisodeStatus.CLOSED for (s, _) in TRANSITION_TABLE)
    # Cancelled has only reopen_cancelled
    cancelled_events = [e for (s, e) in TRANSITION_TABLE if s == EpisodeStatus.CANCELLED]
    assert cancelled_events == [EpisodeEventType.REOPEN_CANCELLED]

    # Build adjacency graph of possible transitions
    adj: dict[EpisodeStatus, set[EpisodeStatus]] = {s: set() for s in EpisodeStatus}
    for (from_s, event), spec in TRANSITION_TABLE.items():
        for role in spec.allowed_actors:
            ctx = _valid_ctx(from_s, event, role)
            adj[from_s].add(spec.resolve_next_state(ctx))
            if event == EpisodeEventType.OUTCOME_RECORDED:
                for t in (EpisodeStatus.IN_REVIEW, EpisodeStatus.CARE_PLAN, EpisodeStatus.CLOSED):
                    ctx.target_state = t
                    adj[from_s].add(spec.resolve_next_state(ctx))

    # Every non-terminal state can reach CLOSED or CANCELLED
    for start in EpisodeStatus:
        if start in (EpisodeStatus.CLOSED, EpisodeStatus.CANCELLED):
            continue
        seen = {start}
        stack = [start]
        while stack:
            cur = stack.pop()
            for nxt in adj[cur]:
                if nxt not in seen:
                    seen.add(nxt)
                    stack.append(nxt)
        assert EpisodeStatus.CLOSED in seen or EpisodeStatus.CANCELLED in seen

    # RED path (emergency_transfer) cannot reach care_plan without arrival/outcome
    direct_from_emergency = {
        spec.resolve_next_state(
            _valid_ctx(
                EpisodeStatus.EMERGENCY_TRANSFER,
                ev,
                next(iter(spec.allowed_actors)),
            )
        )
        for (st_val, ev), spec in TRANSITION_TABLE.items()
        if st_val == EpisodeStatus.EMERGENCY_TRANSFER
    }
    assert EpisodeStatus.CARE_PLAN not in direct_from_emergency


@hyp_settings(max_examples=80, deadline=None)
@given(
    events=st.lists(st.sampled_from(list(EpisodeEventType)), min_size=1, max_size=15),
)
def test_property_random_sequences_never_produce_invalid_status(
    events: list[EpisodeEventType],
) -> None:
    """Random event sequences stay within EpisodeStatus or raise InvalidTransitionError."""
    state = EpisodeStatus.CREATED
    for ev in events:
        spec = TRANSITION_TABLE.get((state, ev))
        if spec is None:
            with pytest.raises(InvalidTransitionError):
                evaluate_transition(state, ev, _valid_ctx(state, ev, "worker"))
            continue
        role = next(iter(spec.allowed_actors))
        res = evaluate_transition(state, ev, _valid_ctx(state, ev, role))
        assert res.to_state in EpisodeStatus
        state = res.to_state


def _create_episode_fixture() -> tuple[uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID]:
    with SessionLocal() as db:
        worker_id = db.execute(
            text(
                "INSERT INTO users (role, name, phone, status) "
                "VALUES ('worker', 'SM Worker', :phone, 'approved') RETURNING id"
            ),
            {"phone": f"+9196{uuid.uuid4().int % 100000000:08d}"},
        ).scalar_one()
        doctor_id = db.execute(
            text(
                "INSERT INTO users (role, name, email, status) "
                "VALUES ('doctor', 'SM Doctor', :email, 'approved') RETURNING id"
            ),
            {"email": f"dr-sm-{uuid.uuid4().hex[:8]}@demo.local"},
        ).scalar_one()
        village_id = db.execute(
            text(
                "INSERT INTO villages (name, block, district, lat, lng) "
                "VALUES ('SmV', 'B1', 'D1', 17.3, 78.3) RETURNING id"
            )
        ).scalar_one()
        patient_id = db.execute(
            text(
                "INSERT INTO patients "
                "(short_code, name, sex, age_years, village_id, assigned_worker_id) "
                "VALUES (:sc, 'SM Patient', 'F', 58, :vid, :wid) RETURNING id"
            ),
            {"sc": f"SM-{uuid.uuid4().hex[:8]}", "vid": village_id, "wid": worker_id},
        ).scalar_one()
        ep_id = db.execute(
            text(
                "INSERT INTO care_episodes (patient_id, pathway, opened_by) "
                "VALUES (:pid, 'adult', :wid) RETURNING id"
            ),
            {"pid": patient_id, "wid": worker_id},
        ).scalar_one()
        db.commit()
    return worker_id, doctor_id, patient_id, ep_id


def _allow_all(
    _actor_id: uuid.UUID, _actor_role: ActorType, _ep: CareEpisode, _ev: EpisodeEventType
) -> None:
    return None


def _deny_all(
    _actor_id: uuid.UUID, _actor_role: ActorType, _ep: CareEpisode, _ev: EpisodeEventType
) -> None:
    raise AppError("POLICY_DENIED", "errors.policy_denied", status_code=403)


def test_persistence_idempotency_and_data_preserved_on_invalid_transition() -> None:
    """Atomic persistence, idempotent client_event_id replay, and data retention on 409."""
    worker_id, _doctor_id, _patient_id, ep_id = _create_episode_fixture()
    data_cid = uuid.uuid4()
    t_cid = uuid.uuid4()

    with SessionLocal() as db:
        # Data event persists unconditionally
        record_data_event(
            db,
            episode_id=ep_id,
            event_type="vitals_recorded",
            actor_id=worker_id,
            payload={"spo2": 89},
            client_event_id=data_cid,
            now_fn=_fixed_now,
        )
        db.commit()

        ctx = _valid_ctx(EpisodeStatus.CREATED, EpisodeEventType.INTAKE_SAVED, "worker")
        ctx.actor_id = worker_id
        r1 = apply_transition(
            db,
            episode_id=ep_id,
            event=EpisodeEventType.INTAKE_SAVED,
            actor_id=worker_id,
            actor_role="worker",
            expected_from_state=EpisodeStatus.CREATED,
            client_event_id=t_cid,
            authorize=_allow_all,
            ctx=ctx,
            now_fn=_fixed_now,
        )
        db.commit()
        assert r1.to_state == EpisodeStatus.ASSESSED

        # Replay with same client_event_id is idempotent and changes nothing
        r2 = apply_transition(
            db,
            episode_id=ep_id,
            event=EpisodeEventType.INTAKE_SAVED,
            actor_id=worker_id,
            actor_role="worker",
            expected_from_state=EpisodeStatus.CREATED,
            client_event_id=t_cid,
            authorize=_allow_all,
            ctx=ctx,
            now_fn=_fixed_now,
        )
        assert r2.idempotent_replay is True
        assert r2.to_state == EpisodeStatus.ASSESSED

        # Invalid transition (prescription_submitted from assessed) raises 409,
        # records transition_rejected in episode_events, and keeps data intact.
        bad_cid = uuid.uuid4()
        bad_ctx = _valid_ctx(
            EpisodeStatus.ASSESSED, EpisodeEventType.PRESCRIPTION_SUBMITTED, "doctor"
        )
        with pytest.raises(InvalidTransitionError):
            apply_transition(
                db,
                episode_id=ep_id,
                event=EpisodeEventType.PRESCRIPTION_SUBMITTED,
                actor_id=worker_id,
                actor_role="doctor",
                expected_from_state=EpisodeStatus.ASSESSED,
                client_event_id=bad_cid,
                authorize=_allow_all,
                ctx=bad_ctx,
                now_fn=_fixed_now,
            )

        rejected_count = db.execute(
            text(
                "SELECT count(*) FROM episode_events "
                "WHERE episode_id = :eid AND type = 'transition_rejected'"
            ),
            {"eid": ep_id},
        ).scalar_one()
        data_count = db.execute(
            text(
                "SELECT count(*) FROM episode_events "
                "WHERE episode_id = :eid AND client_event_id = :cid"
            ),
            {"eid": ep_id, "cid": data_cid},
        ).scalar_one()
        assert rejected_count == 1
        assert data_count == 1

        # Authorize callable denial blocks transition cleanly
        with pytest.raises(AppError) as pol_exc:
            apply_transition(
                db,
                episode_id=ep_id,
                event=EpisodeEventType.TRIAGE_DONE,
                actor_id=worker_id,
                actor_role="worker",
                expected_from_state=EpisodeStatus.ASSESSED,
                client_event_id=uuid.uuid4(),
                authorize=_deny_all,
                ctx=_valid_ctx(EpisodeStatus.ASSESSED, EpisodeEventType.TRIAGE_DONE, "worker"),
                now_fn=_fixed_now,
            )
        assert pol_exc.value.status_code == 403


def test_concurrency_two_simultaneous_claims_exactly_one_wins() -> None:
    """Concurrent SELECT FOR UPDATE transitions on one episode: exactly one claim wins."""
    worker_id, doc1, _patient_id, ep_id = _create_episode_fixture()
    with SessionLocal() as db:
        doc2 = db.execute(
            text(
                "INSERT INTO users (role, name, email, status) "
                "VALUES ('doctor', 'SM Doctor 2', :email, 'approved') RETURNING id"
            ),
            {"email": f"dr2-{uuid.uuid4().hex[:8]}@demo.local"},
        ).scalar_one()
        db.execute(
            text("UPDATE care_episodes SET status = 'awaiting_review' WHERE id = :eid"),
            {"eid": ep_id},
        )
        db.commit()

    barrier = threading.Barrier(2)
    results: list[str] = []
    lock = threading.Lock()

    def attempt_claim(doc_id: uuid.UUID) -> None:
        barrier.wait(timeout=5)
        with SessionLocal() as db:
            ctx = _valid_ctx(EpisodeStatus.AWAITING_REVIEW, EpisodeEventType.DOCTOR_CLAIM, "doctor")
            ctx.actor_id = doc_id
            ctx.claimed_by = None
            try:
                apply_transition(
                    db,
                    episode_id=ep_id,
                    event=EpisodeEventType.DOCTOR_CLAIM,
                    actor_id=doc_id,
                    actor_role="doctor",
                    expected_from_state=EpisodeStatus.AWAITING_REVIEW,
                    client_event_id=uuid.uuid4(),
                    authorize=_allow_all,
                    ctx=ctx,
                    now_fn=_fixed_now,
                )
                db.commit()
                with lock:
                    results.append("won")
            except InvalidTransitionError:
                db.rollback()
                with lock:
                    results.append("lost")

    t1 = threading.Thread(target=attempt_claim, args=(doc1,))
    t2 = threading.Thread(target=attempt_claim, args=(doc2,))
    t1.start()
    t2.start()
    t1.join(timeout=10)
    t2.join(timeout=10)

    assert sorted(results) == ["lost", "won"]


def test_stuck_blocked_sweeper_creates_exception_and_recovery_assist() -> None:
    """Rule 10 sweeper flags episodes stuck in blocked past policy.blocked.stuck_hours."""
    worker_id, _doc, _patient, ep_id = _create_episode_fixture()
    old_time = _fixed_now() - timedelta(hours=60)
    with SessionLocal() as db:
        db.execute(
            text("UPDATE care_episodes SET status = 'blocked', updated_at = :ts WHERE id = :eid"),
            {"ts": old_time, "eid": ep_id},
        )
        # trg_care_episodes_updated_at sets updated_at=now(), so pass future 'now' below.
        db.commit()

    with SessionLocal() as db:
        future_now = datetime.now(UTC) + timedelta(hours=50)
        flagged = find_stuck_blocked_episodes(db, now=future_now, stuck_hours=48)
        db.commit()
        assert ep_id in flagged

        ex_count = db.execute(
            text(
                "SELECT count(*) FROM exceptions_queue "
                "WHERE kind = 'stuck_blocked_episode' AND ref_id = :eid"
            ),
            {"eid": str(ep_id)},
        ).scalar_one()
        task_count = db.execute(
            text(
                "SELECT count(*) FROM tasks " "WHERE episode_id = :eid AND type = 'recovery_assist'"
            ),
            {"eid": ep_id},
        ).scalar_one()
        assert ex_count == 1
        assert task_count == 1
        # Running again is idempotent
        flagged2 = find_stuck_blocked_episodes(db, now=future_now, stuck_hours=48)
        assert ep_id not in flagged2

    _: Any = worker_id
