"""Independent expected-results matrix, scope, 404 masking, and route coverage tests (T-015)."""

import csv
import uuid
from pathlib import Path

import pytest
from hypothesis import given
from hypothesis import strategies as st

from app.models.enums import AccountStatus, EpisodeStatus, Role, TriageLevel
from app.policy.checks import (
    ALL_POLICY_ACTIONS,
    PHI_POLICY_ACTIONS,
    evaluate_policy_action,
)
from app.policy.decisions import (
    AccessScope,
    ActorContext,
    EpisodeContext,
    PatientContext,
)
from app.policy.serializers import project_episode_dto

MATRIX_PATH = Path(__file__).resolve().parent / "fixtures" / "policy_expected_matrix.csv"

ACTOR_ID = uuid.UUID("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
OTHER_ID = uuid.UUID("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")
PHC_A = uuid.UUID("cccccccc-cccc-cccc-cccc-cccccccccccc")
PHC_B = uuid.UUID("dddddddd-dddd-dddd-dddd-dddddddddddd")
PATIENT_UUID = uuid.UUID("eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee")
EPISODE_UUID = uuid.UUID("ffffffff-ffff-ffff-ffff-ffffffffffff")


def _load_matrix() -> list[dict[str, str]]:
    with MATRIX_PATH.open("r", encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def _build_contexts(row: dict[str, str]) -> tuple[ActorContext, PatientContext, EpisodeContext]:
    role = row["role"]
    status = row["account_status"]
    rel = row["relationship"]
    consent = row["consent_state"]
    ep_state = row["episode_state"]
    on_duty = row["on_duty"] == "true"
    same_phc = row["same_phc"] == "true"
    reauth_recent = row["reauth_recent"] == "true"

    actor = ActorContext(
        user_id=ACTOR_ID,
        role=role,
        status=status,
        worker_active=(role == "worker" and status == "approved"),
        worker_phc_id=PHC_A if same_phc else PHC_B,
        doctor_approved=(role == "doctor" and status == "approved"),
        doctor_on_duty=on_duty,
        doctor_facility_id=PHC_A if same_phc else PHC_B,
        doctor_specialty="cardiology" if rel == "referred_doctor" else None,
        reauth_recent=reauth_recent,
        break_glass_today_count=0,
        break_glass_daily_cap=5,
    )

    is_missing = rel == "missing_id"
    patient = PatientContext(
        patient_id=None if is_missing else PATIENT_UUID,
        assigned_worker_id=ACTOR_ID
        if rel in ("assigned_worker", "task_owner_worker")
        else OTHER_ID,
        phc_id=PHC_A,
        patient_user_id=ACTOR_ID if rel == "self" else OTHER_ID,
        guardian_user_id=ACTOR_ID if rel == "guardian" else None,
        active_caregiver_user_ids=frozenset({ACTOR_ID})
        if rel == "active_caregiver"
        else frozenset(),
        consent_withdrawn=(consent == "withdrawn"),
        has_routed_episode_for_actor_doctor=rel
        in ("routed_doctor", "claimed_doctor", "referred_doctor"),
        has_active_break_glass_for_actor_doctor=(rel == "break_glass_red"),
        has_active_red_episode=(ep_state in ("emergency_transfer", "pending_outcome")),
    )

    is_unrouted_red = (
        row["action"] == "can_break_glass" and ep_state == "emergency_transfer" and rel == "none"
    )
    episode = EpisodeContext(
        episode_id=None if is_missing else EPISODE_UUID,
        patient=patient,
        status=ep_state,
        current_level=TriageLevel.RED.value
        if ep_state in ("emergency_transfer", "pending_outcome")
        else TriageLevel.YELLOW.value,
        is_emergency=ep_state in ("emergency_transfer", "pending_outcome"),
        assigned_doctor_id=None
        if is_unrouted_red
        else (ACTOR_ID if rel == "routed_doctor" else OTHER_ID),
        claimed_by=ACTOR_ID if rel == "claimed_doctor" else None,
        active_referral_doctor_ids=frozenset({ACTOR_ID})
        if rel == "referred_doctor"
        else frozenset(),
        active_referral_specialties=frozenset({"cardiology"})
        if rel == "referred_doctor"
        else frozenset(),
        has_active_break_glass=(rel == "break_glass_red"),
        allow_audio_recording=(consent != "no_audio" and consent != "withdrawn"),
        allow_cloud_transcription=(consent != "no_cloud_tx" and consent != "withdrawn"),
        task_owner_user_id=ACTOR_ID if rel == "task_owner_worker" else OTHER_ID,
    )
    return actor, patient, episode


@pytest.mark.parametrize("row", _load_matrix(), ids=lambda r: r["case_id"])
def test_policy_expected_matrix_csv(row: dict[str, str]) -> None:
    """Every row in independent policy_expected_matrix.csv matches implementation."""
    actor, patient, episode = _build_contexts(row)
    decision = evaluate_policy_action(
        row["action"],
        actor=actor,
        patient=patient,
        episode=episode,
    )
    assert decision.allowed is (
        row["expected_allowed"] == "true"
    ), f"{row['case_id']} ({row['action']}): got {decision}"
    assert decision.scope.value == row["expected_scope"], f"{row['case_id']}: scope mismatch"
    assert decision.http_status == int(
        row["expected_http_status"]
    ), f"{row['case_id']}: status mismatch"
    assert decision.rule_id


def test_unknown_action_denies_by_default() -> None:
    """Unknown action or unknown role always denies by default."""
    actor = ActorContext(user_id=ACTOR_ID, role="admin", status="approved")
    decision = evaluate_policy_action("can_invent_backdoor", actor=actor)
    assert decision.allowed is False
    assert decision.scope == AccessScope.NONE
    assert decision.http_status == 403


def test_summary_min_excludes_audio_transcripts_history_phone_address() -> None:
    """Break-glass SUMMARY_MIN allow-list DTO strictly omits sensitive non-emergency fields."""
    sample = {
        "episode_id": str(EPISODE_UUID),
        "short_code": "SS-101",
        "name": "Sunita",
        "phone": "+919000000001",
        "address": "House 12, Village X",
        "age_summary": "58y",
        "sex": "F",
        "pathway": "adult",
        "current_level": "RED",
        "fired_rules": ["spo2_le_91"],
        "vitals_summary": {"spo2": 89, "pulse": 110},
        "allergies": "Penicillin",
        "is_pregnant": False,
        "audio_clips": [{"id": "clip-1", "url": "signed"}],
        "transcripts": [{"text": "ఊపిరి ఆడటం లేదు"}],
        "history": [{"event": "past"}],
        "news2_breakdown": {"spo2": 3},
        "prescriptions": [{"body": "Tab..."}],
    }
    dto = project_episode_dto(sample, AccessScope.SUMMARY_MIN)
    for forbidden in (
        "audio_clips",
        "transcripts",
        "history",
        "phone",
        "address",
        "name",
        "prescriptions",
    ):
        assert forbidden not in dto
    assert dto["current_level"] == "RED"
    assert dto["short_code"] == "SS-101"

    cg_dto = project_episode_dto(
        {**sample, "next_step": "Get blood test", "tasks": [{"id": "t1"}]},
        AccessScope.CAREGIVER_LIMITED,
    )
    assert set(cg_dto.keys()) == {"episode_id", "next_step", "tasks"}


@given(
    action=st.sampled_from(sorted(PHI_POLICY_ACTIONS)),
    status=st.sampled_from([s.value for s in AccountStatus]),
    consent_withdrawn=st.booleans(),
    ep_status=st.sampled_from([e.value for e in EpisodeStatus]),
)
def test_property_admin_never_allowed_on_any_phi_function(
    action: str,
    status: str,
    consent_withdrawn: bool,
    ep_status: str,
) -> None:
    """Property: admin is NEVER allowed on any PHI policy function."""
    actor = ActorContext(
        user_id=ACTOR_ID,
        role=Role.ADMIN.value,
        status=status,
        reauth_recent=True,
    )
    patient = PatientContext(
        patient_id=PATIENT_UUID,
        assigned_worker_id=ACTOR_ID,
        phc_id=PHC_A,
        patient_user_id=ACTOR_ID,
        consent_withdrawn=consent_withdrawn,
        has_routed_episode_for_actor_doctor=True,
    )
    episode = EpisodeContext(
        episode_id=EPISODE_UUID,
        patient=patient,
        status=ep_status,
        current_level=TriageLevel.RED.value,
        assigned_doctor_id=ACTOR_ID,
        claimed_by=ACTOR_ID,
    )
    dec = evaluate_policy_action(action, actor=actor, patient=patient, episode=episode)
    assert dec.allowed is False
    assert dec.scope == AccessScope.NONE
    assert dec.http_status == 403


@given(
    action=st.sampled_from(sorted(ALL_POLICY_ACTIONS - {"can_view_own_status"})),
    role=st.sampled_from([r.value for r in Role]),
    status=st.sampled_from(
        [
            AccountStatus.PENDING.value,
            AccountStatus.REJECTED.value,
            AccountStatus.SUSPENDED.value,
            AccountStatus.INACTIVE.value,
        ]
    ),
)
def test_property_non_approved_account_never_allowed_except_own_status(
    action: str,
    role: str,
    status: str,
) -> None:
    """Property: pending/rejected/suspended/inactive accounts are denied everywhere else."""
    actor = ActorContext(
        user_id=ACTOR_ID,
        role=role,
        status=status,
        worker_active=True,
        doctor_approved=False,
        doctor_on_duty=True,
        doctor_facility_id=PHC_A,
        reauth_recent=True,
    )
    patient = PatientContext(
        patient_id=PATIENT_UUID,
        assigned_worker_id=ACTOR_ID,
        phc_id=PHC_A,
        patient_user_id=ACTOR_ID,
        guardian_user_id=ACTOR_ID,
        has_routed_episode_for_actor_doctor=True,
    )
    episode = EpisodeContext(
        episode_id=EPISODE_UUID,
        patient=patient,
        status=EpisodeStatus.IN_REVIEW.value,
        current_level=TriageLevel.YELLOW.value,
        assigned_doctor_id=ACTOR_ID,
        claimed_by=ACTOR_ID,
        task_owner_user_id=ACTOR_ID,
    )
    dec = evaluate_policy_action(action, actor=actor, patient=patient, episode=episode)
    assert dec.allowed is False
    assert dec.scope == AccessScope.NONE
