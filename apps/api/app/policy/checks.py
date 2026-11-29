"""Pure, zero-I/O relationship-based authorization checks (T-015)."""

from collections.abc import Callable

from app.models.enums import AccountStatus, EpisodeStatus, Role, TriageLevel
from app.policy.decisions import (
    AccessScope,
    ActorContext,
    EpisodeContext,
    PatientContext,
    PolicyDecision,
)

KNOWN_ROLES: frozenset[str] = frozenset(r.value for r in Role)
TERMINAL_EPISODE_STATES: frozenset[str] = frozenset(
    {EpisodeStatus.CLOSED.value, EpisodeStatus.CANCELLED.value}
)


def _allow(scope: AccessScope, rule_id: str) -> PolicyDecision:
    return PolicyDecision(
        allowed=True,
        scope=scope,
        reason="allowed",
        http_status=200,
        rule_id=rule_id,
    )


def _deny(http_status: int, reason: str, rule_id: str) -> PolicyDecision:
    return PolicyDecision(
        allowed=False,
        scope=AccessScope.NONE,
        reason=reason,
        http_status=http_status,
        rule_id=rule_id,
    )


def _not_found(rule_id: str) -> PolicyDecision:
    return _deny(404, "not_found_or_denied", rule_id)


def _precheck_actor(
    actor: ActorContext, *, allow_non_approved: bool = False
) -> PolicyDecision | None:
    if actor.role not in KNOWN_ROLES:
        return _deny(403, "unknown_role", "policy.unknown_role")
    if not allow_non_approved and actor.status != AccountStatus.APPROVED.value:
        return _deny(403, "account_not_active", "policy.account_not_active")
    return None


def _is_patient_self_or_guardian(actor: ActorContext, patient: PatientContext) -> bool:
    return actor.user_id in {patient.patient_user_id, patient.guardian_user_id}


def _is_active_caregiver(actor: ActorContext, patient: PatientContext) -> bool:
    return actor.user_id in patient.active_caregiver_user_ids


def _is_doctor_related_to_episode(actor: ActorContext, ep: EpisodeContext) -> bool:
    if ep.assigned_doctor_id == actor.user_id or ep.claimed_by == actor.user_id:
        return True
    if actor.user_id in ep.active_referral_doctor_ids:
        return True
    return bool(
        actor.doctor_specialty and actor.doctor_specialty in ep.active_referral_specialties
    )


def can_view_own_status(actor: ActorContext) -> PolicyDecision:
    """Allow any known authenticated user to inspect their own profile/verification status."""
    err = _precheck_actor(actor, allow_non_approved=True)
    if err:
        return err
    return _allow(AccessScope.SIMPLIFIED_PATIENT, "policy.own_status.allow")


def can_create_patient(actor: ActorContext) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role == Role.WORKER.value and actor.worker_active:
        return _allow(AccessScope.FULL_CLINICAL, "policy.patient.create.worker")
    return _deny(403, "role_not_permitted", "policy.patient.create.deny")


def can_list_patients(actor: ActorContext) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role == Role.WORKER.value and actor.worker_active:
        return _allow(AccessScope.FULL_CLINICAL, "policy.patient.list.worker")
    return _deny(403, "role_not_permitted", "policy.patient.list.deny")


def can_view_patient(actor: ActorContext, patient: PatientContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role == Role.ADMIN.value:
        return _deny(403, "admin_no_phi", "policy.admin_no_phi")
    if patient is None or patient.patient_id is None:
        return _not_found("policy.patient.missing")

    if actor.role == Role.PATIENT.value:
        if _is_patient_self_or_guardian(actor, patient):
            return _allow(AccessScope.SIMPLIFIED_PATIENT, "policy.patient.view.self")
        if _is_active_caregiver(actor, patient):
            if patient.consent_withdrawn:
                return _not_found("policy.patient.view.consent_withdrawn")
            return _allow(AccessScope.CAREGIVER_LIMITED, "policy.patient.view.caregiver")
        return _not_found("policy.patient.view.wrong_patient")

    if actor.role == Role.WORKER.value:
        if (
            actor.worker_active
            and patient.assigned_worker_id == actor.user_id
            and not patient.consent_withdrawn
        ):
            return _allow(AccessScope.FULL_CLINICAL, "policy.patient.view.worker")
        return _not_found("policy.patient.view.wrong_worker")

    if actor.role == Role.DOCTOR.value:
        if not actor.doctor_approved:
            return _deny(403, "doctor_not_approved", "policy.doctor.unapproved")
        if patient.has_active_break_glass_for_actor_doctor and patient.has_active_red_episode:
            return _allow(AccessScope.SUMMARY_MIN, "policy.patient.view.break_glass")
        if patient.has_routed_episode_for_actor_doctor and not patient.consent_withdrawn:
            return _allow(AccessScope.FULL_CLINICAL, "policy.patient.view.doctor_routed")
        return _not_found("policy.patient.view.wrong_doctor")

    return _deny(403, "role_not_permitted", "policy.patient.view.deny")


def can_edit_patient(actor: ActorContext, patient: PatientContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.WORKER.value:
        return _deny(403, "role_not_permitted", "policy.patient.edit.role_deny")
    if patient is None or patient.patient_id is None:
        return _not_found("policy.patient.missing")
    if (
        actor.worker_active
        and patient.assigned_worker_id == actor.user_id
        and not patient.consent_withdrawn
    ):
        return _allow(AccessScope.FULL_CLINICAL, "policy.patient.edit.worker")
    return _not_found("policy.patient.edit.wrong_worker")


def can_record_consent(actor: ActorContext, patient: PatientContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.WORKER.value:
        return _deny(403, "role_not_permitted", "policy.consent.record.role_deny")
    if patient is None or patient.patient_id is None:
        return _not_found("policy.patient.missing")
    if actor.worker_active and patient.assigned_worker_id == actor.user_id:
        return _allow(AccessScope.FULL_CLINICAL, "policy.consent.record.worker")
    return _not_found("policy.consent.record.wrong_worker")


def can_request_consent_withdrawal(
    actor: ActorContext, patient: PatientContext | None
) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role == Role.ADMIN.value or actor.role == Role.DOCTOR.value:
        return _deny(403, "role_not_permitted", "policy.consent.withdraw.role_deny")
    if patient is None or patient.patient_id is None:
        return _not_found("policy.patient.missing")
    if actor.role == Role.PATIENT.value and _is_patient_self_or_guardian(actor, patient):
        return _allow(AccessScope.SIMPLIFIED_PATIENT, "policy.consent.withdraw.patient")
    if (
        actor.role == Role.WORKER.value
        and actor.worker_active
        and patient.assigned_worker_id == actor.user_id
    ):
        return _allow(AccessScope.FULL_CLINICAL, "policy.consent.withdraw.worker")
    return _not_found("policy.consent.withdraw.wrong_rel")


def can_manage_caregivers(actor: ActorContext, patient: PatientContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.PATIENT.value:
        return _deny(403, "role_not_permitted", "policy.caregiver.manage.role_deny")
    if patient is None or patient.patient_id is None:
        return _not_found("policy.patient.missing")
    if _is_patient_self_or_guardian(actor, patient):
        return _allow(AccessScope.SIMPLIFIED_PATIENT, "policy.caregiver.manage.self")
    return _not_found("policy.caregiver.manage.wrong_patient")


def can_view_access_history(actor: ActorContext, patient: PatientContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.PATIENT.value:
        return _deny(403, "role_not_permitted", "policy.access_history.role_deny")
    if patient is None or patient.patient_id is None:
        return _not_found("policy.patient.missing")
    if _is_patient_self_or_guardian(actor, patient):
        return _allow(AccessScope.SIMPLIFIED_PATIENT, "policy.access_history.self")
    return _not_found("policy.access_history.wrong_patient")


def can_create_episode(actor: ActorContext, patient: PatientContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.WORKER.value:
        return _deny(403, "role_not_permitted", "policy.episode.create.role_deny")
    if patient is None or patient.patient_id is None:
        return _not_found("policy.patient.missing")
    if (
        actor.worker_active
        and patient.assigned_worker_id == actor.user_id
        and not patient.consent_withdrawn
    ):
        return _allow(AccessScope.FULL_CLINICAL, "policy.episode.create.worker")
    return _not_found("policy.episode.create.wrong_worker")


def can_view_episode(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role == Role.ADMIN.value:
        return _deny(403, "admin_no_phi", "policy.admin_no_phi")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")

    patient = ep.patient
    if actor.role == Role.PATIENT.value:
        if _is_patient_self_or_guardian(actor, patient):
            return _allow(AccessScope.SIMPLIFIED_PATIENT, "policy.episode.view.self")
        if _is_active_caregiver(actor, patient) and not patient.consent_withdrawn:
            return _allow(AccessScope.CAREGIVER_LIMITED, "policy.episode.view.caregiver")
        return _not_found("policy.episode.view.wrong_patient")

    if actor.role == Role.WORKER.value:
        if (
            actor.worker_active
            and patient.assigned_worker_id == actor.user_id
            and not patient.consent_withdrawn
        ):
            return _allow(AccessScope.FULL_CLINICAL, "policy.episode.view.worker")
        return _not_found("policy.episode.view.wrong_worker")

    if actor.role == Role.DOCTOR.value:
        if not actor.doctor_approved:
            return _deny(403, "doctor_not_approved", "policy.doctor.unapproved")
        if ep.has_active_break_glass and ep.current_level == TriageLevel.RED.value:
            return _allow(AccessScope.SUMMARY_MIN, "policy.episode.view.break_glass")
        if _is_doctor_related_to_episode(actor, ep) and not patient.consent_withdrawn:
            return _allow(AccessScope.FULL_CLINICAL, "policy.episode.view.doctor_routed")
        return _not_found("policy.episode.view.wrong_doctor")

    return _deny(403, "role_not_permitted", "policy.episode.view.deny")


def can_record_intake_vitals_triage(
    actor: ActorContext, ep: EpisodeContext | None
) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.WORKER.value:
        return _deny(403, "role_not_permitted", "policy.intake.role_deny")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")
    if not (
        actor.worker_active
        and ep.patient.assigned_worker_id == actor.user_id
        and not ep.patient.consent_withdrawn
    ):
        return _not_found("policy.intake.wrong_worker")
    if ep.status in TERMINAL_EPISODE_STATES:
        return _deny(403, "episode_terminal_readonly", "policy.episode.terminal_readonly")
    return _allow(AccessScope.FULL_CLINICAL, "policy.intake.worker")


def can_reassess_episode(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    return can_record_intake_vitals_triage(actor, ep)


def can_confirm_arrival(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role not in (Role.WORKER.value, Role.DOCTOR.value):
        return _deny(403, "role_not_permitted", "policy.arrival.role_deny")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")
    if actor.role == Role.WORKER.value:
        if not (actor.worker_active and ep.patient.assigned_worker_id == actor.user_id):
            return _not_found("policy.arrival.wrong_worker")
    else:
        if not actor.doctor_approved or not _is_doctor_related_to_episode(actor, ep):
            return _not_found("policy.arrival.wrong_doctor")
    if ep.status != EpisodeStatus.EMERGENCY_TRANSFER.value:
        return _deny(403, "not_in_emergency_transfer", "policy.arrival.wrong_state")
    return _allow(AccessScope.FULL_CLINICAL, "policy.arrival.allow")


def can_cancel_episode(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.WORKER.value:
        return _deny(403, "role_not_permitted", "policy.cancel.role_deny")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")
    if not (actor.worker_active and ep.patient.assigned_worker_id == actor.user_id):
        return _not_found("policy.cancel.wrong_worker")
    if ep.status in TERMINAL_EPISODE_STATES:
        return _deny(403, "episode_terminal_readonly", "policy.episode.terminal_readonly")
    return _allow(AccessScope.FULL_CLINICAL, "policy.cancel.worker")


def can_reopen_episode(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.DOCTOR.value:
        return _deny(403, "role_not_permitted", "policy.reopen.role_deny")
    if not actor.doctor_approved:
        return _deny(403, "doctor_not_approved", "policy.doctor.unapproved")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")
    if (
        not _is_doctor_related_to_episode(actor, ep)
        and actor.doctor_facility_id != ep.patient.phc_id
    ):
        return _not_found("policy.reopen.wrong_doctor")
    if ep.status != EpisodeStatus.CANCELLED.value:
        return _deny(403, "only_cancelled_reopenable", "policy.reopen.wrong_state")
    return _allow(AccessScope.FULL_CLINICAL, "policy.reopen.doctor")


def can_submit_sync_event(actor: ActorContext, patient: PatientContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.WORKER.value:
        return _deny(403, "role_not_permitted", "policy.sync.role_deny")
    if patient is None or patient.patient_id is None:
        return _not_found("policy.patient.missing")
    if (
        actor.worker_active
        and patient.assigned_worker_id == actor.user_id
        and not patient.consent_withdrawn
    ):
        return _allow(AccessScope.FULL_CLINICAL, "policy.sync.worker")
    return _not_found("policy.sync.unassigned_patient")


def can_upload_audio(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    base = can_record_intake_vitals_triage(actor, ep)
    if not base.allowed:
        return base
    assert ep is not None
    if not ep.allow_audio_recording:
        return _deny(403, "audio_recording_not_consented", "policy.audio.upload.no_consent")
    return _allow(AccessScope.FULL_CLINICAL, "policy.audio.upload.worker")


def can_view_audio(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role not in (Role.WORKER.value, Role.DOCTOR.value):
        return _deny(403, "role_not_permitted", "policy.audio.view.role_deny")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")
    if ep.patient.consent_withdrawn or not ep.allow_audio_recording:
        return _deny(403, "audio_not_consented", "policy.audio.view.no_consent")
    if actor.role == Role.WORKER.value:
        if actor.worker_active and ep.patient.assigned_worker_id == actor.user_id:
            return _allow(AccessScope.FULL_CLINICAL, "policy.audio.view.worker")
        return _not_found("policy.audio.view.wrong_worker")
    if actor.doctor_approved and _is_doctor_related_to_episode(actor, ep):
        return _allow(AccessScope.FULL_CLINICAL, "policy.audio.view.doctor")
    return _not_found("policy.audio.view.wrong_doctor")


def can_view_transcripts(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role not in (Role.WORKER.value, Role.DOCTOR.value):
        return _deny(403, "role_not_permitted", "policy.transcript.view.role_deny")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")
    if actor.role == Role.WORKER.value:
        if not (actor.worker_active and ep.patient.assigned_worker_id == actor.user_id):
            return _not_found("policy.transcript.view.wrong_worker")
    else:
        if not (actor.doctor_approved and _is_doctor_related_to_episode(actor, ep)):
            return _not_found("policy.transcript.view.wrong_doctor")
    if ep.patient.consent_withdrawn or not ep.allow_cloud_transcription:
        return _deny(403, "cloud_transcription_not_consented", "policy.transcript.no_consent")
    return _allow(AccessScope.FULL_CLINICAL, "policy.transcript.view.allow")


def can_view_queue(actor: ActorContext) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role == Role.DOCTOR.value and actor.doctor_approved:
        return _allow(AccessScope.FULL_CLINICAL, "policy.queue.doctor")
    return _deny(403, "role_not_permitted", "policy.queue.deny")


def can_claim_case(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.DOCTOR.value:
        return _deny(403, "role_not_permitted", "policy.claim.role_deny")
    if not actor.doctor_approved:
        return _deny(403, "doctor_not_approved", "policy.doctor.unapproved")
    if not actor.doctor_on_duty:
        return _deny(403, "doctor_off_duty", "policy.claim.off_duty")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")

    same_phc = (
        actor.doctor_facility_id is not None and actor.doctor_facility_id == ep.patient.phc_id
    )
    referred_to_actor = actor.user_id in ep.active_referral_doctor_ids or (
        actor.doctor_specialty is not None
        and actor.doctor_specialty in ep.active_referral_specialties
    )
    assigned_to_actor = ep.assigned_doctor_id == actor.user_id
    if not (same_phc or referred_to_actor or assigned_to_actor) or ep.patient.consent_withdrawn:
        return _not_found("policy.claim.wrong_facility_or_referral")
    if ep.status in TERMINAL_EPISODE_STATES:
        return _deny(403, "episode_terminal_readonly", "policy.episode.terminal_readonly")
    return _allow(AccessScope.FULL_CLINICAL, "policy.claim.doctor")


def can_release_case(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.DOCTOR.value or not actor.doctor_approved:
        return _deny(403, "role_not_permitted", "policy.release.role_deny")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")
    if not _is_doctor_related_to_episode(actor, ep) and ep.claimed_by != actor.user_id:
        return _not_found("policy.release.wrong_doctor")
    if ep.claimed_by != actor.user_id:
        return _deny(403, "not_claimant", "policy.release.not_claimant")
    if ep.status in TERMINAL_EPISODE_STATES:
        return _deny(403, "episode_terminal_readonly", "policy.episode.terminal_readonly")
    return _allow(AccessScope.FULL_CLINICAL, "policy.release.doctor")


def can_override(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.DOCTOR.value or not actor.doctor_approved:
        return _deny(403, "role_not_permitted", "policy.override.role_deny")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")
    if ep.patient.consent_withdrawn or not _is_doctor_related_to_episode(actor, ep):
        return _not_found("policy.override.wrong_doctor")
    if ep.claimed_by != actor.user_id:
        return _deny(403, "not_claimant", "policy.override.not_claimant")
    if ep.status in TERMINAL_EPISODE_STATES:
        return _deny(403, "episode_terminal_readonly", "policy.episode.terminal_readonly")
    return _allow(AccessScope.FULL_CLINICAL, "policy.override.doctor")


def can_prescribe(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.DOCTOR.value or not actor.doctor_approved:
        return _deny(403, "role_not_permitted", "policy.prescribe.role_deny")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")
    if ep.patient.consent_withdrawn or not _is_doctor_related_to_episode(actor, ep):
        return _not_found("policy.prescribe.wrong_doctor")
    if ep.status in TERMINAL_EPISODE_STATES:
        return _deny(403, "episode_terminal_readonly", "policy.episode.terminal_readonly")
    if ep.claimed_by != actor.user_id:
        return _deny(403, "not_claimant", "policy.prescribe.not_claimant")
    return _allow(AccessScope.FULL_CLINICAL, "policy.prescribe.doctor")


def can_amend_prescription(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.DOCTOR.value or not actor.doctor_approved:
        return _deny(403, "role_not_permitted", "policy.amend.role_deny")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")
    if ep.patient.consent_withdrawn or not _is_doctor_related_to_episode(actor, ep):
        return _not_found("policy.amend.wrong_doctor")
    if ep.status in TERMINAL_EPISODE_STATES:
        return _deny(403, "episode_terminal_readonly", "policy.episode.terminal_readonly")
    return _allow(AccessScope.FULL_CLINICAL, "policy.amend.doctor")


def can_view_prescription(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role == Role.ADMIN.value:
        return _deny(403, "admin_no_phi", "policy.admin_no_phi")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")

    patient = ep.patient
    if actor.role == Role.PATIENT.value:
        if _is_patient_self_or_guardian(actor, patient):
            return _allow(AccessScope.SIMPLIFIED_PATIENT, "policy.rx.view.self")
        return _not_found("policy.rx.view.wrong_patient")

    if actor.role == Role.WORKER.value:
        if (
            actor.worker_active
            and patient.assigned_worker_id == actor.user_id
            and not patient.consent_withdrawn
        ):
            return _allow(AccessScope.FULL_CLINICAL, "policy.rx.view.worker")
        return _not_found("policy.rx.view.wrong_worker")

    if actor.role == Role.DOCTOR.value:
        if (
            actor.doctor_approved
            and _is_doctor_related_to_episode(actor, ep)
            and not patient.consent_withdrawn
        ):
            return _allow(AccessScope.FULL_CLINICAL, "policy.rx.view.doctor")
        return _not_found("policy.rx.view.wrong_doctor")

    return _deny(403, "role_not_permitted", "policy.rx.view.deny")


def can_escalate_case(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    return can_release_case(actor, ep)


def can_set_duty(actor: ActorContext) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role == Role.DOCTOR.value and actor.doctor_approved:
        return _allow(AccessScope.FULL_CLINICAL, "policy.duty.doctor")
    return _deny(403, "role_not_permitted", "policy.duty.deny")


def can_ack_emergency(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.DOCTOR.value or not actor.doctor_approved:
        return _deny(403, "role_not_permitted", "policy.ack_red.role_deny")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")
    if not (
        _is_doctor_related_to_episode(actor, ep)
        or (actor.doctor_on_duty and actor.doctor_facility_id == ep.patient.phc_id)
    ):
        return _not_found("policy.ack_red.wrong_doctor")
    if ep.status != EpisodeStatus.EMERGENCY_TRANSFER.value:
        return _deny(403, "not_in_emergency_transfer", "policy.ack_red.wrong_state")
    return _allow(AccessScope.FULL_CLINICAL, "policy.ack_red.doctor")


def can_break_glass(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.DOCTOR.value or not actor.doctor_approved:
        return _deny(403, "role_not_permitted", "policy.break_glass.role_deny")
    if not actor.doctor_on_duty:
        return _deny(403, "doctor_off_duty", "policy.break_glass.off_duty")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")
    if ep.current_level != TriageLevel.RED.value or ep.status in TERMINAL_EPISODE_STATES:
        return _deny(403, "break_glass_requires_active_red", "policy.break_glass.not_red")
    if ep.assigned_doctor_id is not None:
        return _deny(403, "episode_already_routed", "policy.break_glass.already_routed")
    if actor.break_glass_today_count >= actor.break_glass_daily_cap:
        return _deny(403, "break_glass_cap_reached", "policy.break_glass.cap")
    return _allow(AccessScope.SUMMARY_MIN, "policy.break_glass.allow")


def can_view_messages(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role not in (Role.WORKER.value, Role.PATIENT.value):
        return _deny(403, "role_not_permitted", "policy.messages.role_deny")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")
    if actor.role == Role.WORKER.value:
        if (
            actor.worker_active
            and ep.patient.assigned_worker_id == actor.user_id
            and not ep.patient.consent_withdrawn
        ):
            return _allow(AccessScope.FULL_CLINICAL, "policy.messages.worker")
        return _not_found("policy.messages.wrong_worker")
    if _is_patient_self_or_guardian(actor, ep.patient):
        return _allow(AccessScope.SIMPLIFIED_PATIENT, "policy.messages.self")
    if _is_active_caregiver(actor, ep.patient) and not ep.patient.consent_withdrawn:
        return _allow(AccessScope.CAREGIVER_LIMITED, "policy.messages.caregiver")
    return _not_found("policy.messages.wrong_patient")


def can_ack_message(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    dec = can_view_messages(actor, ep)
    if not dec.allowed:
        return dec
    if dec.scope == AccessScope.CAREGIVER_LIMITED:
        return _not_found("policy.messages.caregiver_readonly")
    return dec


def can_view_tasks(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    return can_view_messages(actor, ep)


def can_update_task(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role not in (Role.WORKER.value, Role.PATIENT.value):
        return _deny(403, "role_not_permitted", "policy.tasks.update.role_deny")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")
    if actor.role == Role.WORKER.value:
        if not (
            actor.worker_active
            and (
                ep.task_owner_user_id == actor.user_id
                or ep.patient.assigned_worker_id == actor.user_id
            )
            and not ep.patient.consent_withdrawn
        ):
            return _not_found("policy.tasks.update.wrong_worker")
        if ep.status in TERMINAL_EPISODE_STATES:
            return _deny(403, "episode_terminal_readonly", "policy.episode.terminal_readonly")
        return _allow(AccessScope.FULL_CLINICAL, "policy.tasks.update.worker")

    if not _is_patient_self_or_guardian(actor, ep.patient):
        return _not_found("policy.tasks.update.wrong_patient")
    if ep.status in TERMINAL_EPISODE_STATES:
        return _deny(403, "episode_terminal_readonly", "policy.episode.terminal_readonly")
    return _allow(AccessScope.SIMPLIFIED_PATIENT, "policy.tasks.update.patient_reported")


def can_patient_update_limited(actor: ActorContext, ep: EpisodeContext | None) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.PATIENT.value:
        return _deny(403, "role_not_permitted", "policy.patient_limited.role_deny")
    if ep is None or ep.episode_id is None:
        return _not_found("policy.episode.missing")
    if not _is_patient_self_or_guardian(actor, ep.patient):
        return _not_found("policy.patient_limited.wrong_patient")
    if ep.status in TERMINAL_EPISODE_STATES:
        return _deny(403, "episode_terminal_readonly", "policy.episode.terminal_readonly")
    return _allow(AccessScope.SIMPLIFIED_PATIENT, "policy.patient_limited.allow")


def can_view_facilities(actor: ActorContext) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    scope = (
        AccessScope.SIMPLIFIED_PATIENT
        if actor.role == Role.PATIENT.value
        else AccessScope.FULL_CLINICAL
    )
    return _allow(scope, "policy.facilities.view")


def can_report_facility(actor: ActorContext) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role == Role.WORKER.value and actor.worker_active:
        return _allow(AccessScope.FULL_CLINICAL, "policy.facilities.report.worker")
    return _deny(403, "role_not_permitted", "policy.facilities.report.deny")


def can_manage_facilities(actor: ActorContext) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role == Role.ADMIN.value:
        return _allow(AccessScope.FULL_CLINICAL, "policy.facilities.manage.admin")
    return _deny(403, "role_not_permitted", "policy.facilities.manage.deny")


def can_review_exceptions(actor: ActorContext) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role == Role.ADMIN.value:
        return _allow(AccessScope.FULL_CLINICAL, "policy.exceptions.admin")
    return _deny(403, "role_not_permitted", "policy.exceptions.deny")


def can_view_aggregates(actor: ActorContext) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role in (Role.ADMIN.value, Role.WORKER.value, Role.DOCTOR.value):
        return _allow(AccessScope.FULL_CLINICAL, f"policy.aggregates.{actor.role}")
    return _deny(403, "role_not_permitted", "policy.aggregates.deny")


def can_manage_policy(actor: ActorContext) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role != Role.ADMIN.value:
        return _deny(403, "role_not_permitted", "policy.manage.role_deny")
    if not actor.reauth_recent:
        return _deny(403, "reauth_required", "policy.manage.reauth_required")
    return _allow(AccessScope.FULL_CLINICAL, "policy.manage.admin")


def can_manage_roster(actor: ActorContext) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role == Role.ADMIN.value:
        return _allow(AccessScope.FULL_CLINICAL, "policy.roster.admin")
    return _deny(403, "role_not_permitted", "policy.roster.deny")


def can_view_audit(actor: ActorContext) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role == Role.ADMIN.value:
        return _allow(AccessScope.FULL_CLINICAL, "policy.audit.admin_summary")
    return _deny(403, "role_not_permitted", "policy.audit.deny")


def can_run_internal_job(actor: ActorContext) -> PolicyDecision:
    err = _precheck_actor(actor)
    if err:
        return err
    if actor.role == Role.ADMIN.value:
        return _allow(AccessScope.FULL_CLINICAL, "policy.internal_job.admin")
    return _deny(403, "role_not_permitted", "policy.internal_job.deny")


PolicyFn = Callable[..., PolicyDecision]

PHI_POLICY_ACTIONS: frozenset[str] = frozenset(
    {
        "can_create_patient",
        "can_list_patients",
        "can_view_patient",
        "can_edit_patient",
        "can_record_consent",
        "can_request_consent_withdrawal",
        "can_manage_caregivers",
        "can_view_access_history",
        "can_create_episode",
        "can_view_episode",
        "can_record_intake_vitals_triage",
        "can_reassess_episode",
        "can_confirm_arrival",
        "can_cancel_episode",
        "can_reopen_episode",
        "can_submit_sync_event",
        "can_upload_audio",
        "can_view_audio",
        "can_view_transcripts",
        "can_view_queue",
        "can_claim_case",
        "can_release_case",
        "can_override",
        "can_prescribe",
        "can_amend_prescription",
        "can_view_prescription",
        "can_escalate_case",
        "can_ack_emergency",
        "can_break_glass",
        "can_view_messages",
        "can_ack_message",
        "can_view_tasks",
        "can_update_task",
        "can_patient_update_limited",
    }
)

_ACTION_REGISTRY: dict[str, PolicyFn] = {
    "can_view_own_status": lambda actor, _p, _e: can_view_own_status(actor),
    "can_create_patient": lambda actor, _p, _e: can_create_patient(actor),
    "can_list_patients": lambda actor, _p, _e: can_list_patients(actor),
    "can_view_patient": lambda actor, p, _e: can_view_patient(actor, p),
    "can_edit_patient": lambda actor, p, _e: can_edit_patient(actor, p),
    "can_record_consent": lambda actor, p, _e: can_record_consent(actor, p),
    "can_request_consent_withdrawal": lambda actor, p, _e: can_request_consent_withdrawal(actor, p),
    "can_manage_caregivers": lambda actor, p, _e: can_manage_caregivers(actor, p),
    "can_view_access_history": lambda actor, p, _e: can_view_access_history(actor, p),
    "can_create_episode": lambda actor, p, _e: can_create_episode(actor, p),
    "can_view_episode": lambda actor, _p, e: can_view_episode(actor, e),
    "can_record_intake_vitals_triage": lambda actor, _p, e: can_record_intake_vitals_triage(
        actor, e
    ),
    "can_reassess_episode": lambda actor, _p, e: can_reassess_episode(actor, e),
    "can_confirm_arrival": lambda actor, _p, e: can_confirm_arrival(actor, e),
    "can_cancel_episode": lambda actor, _p, e: can_cancel_episode(actor, e),
    "can_reopen_episode": lambda actor, _p, e: can_reopen_episode(actor, e),
    "can_submit_sync_event": lambda actor, p, _e: can_submit_sync_event(actor, p),
    "can_upload_audio": lambda actor, _p, e: can_upload_audio(actor, e),
    "can_view_audio": lambda actor, _p, e: can_view_audio(actor, e),
    "can_view_transcripts": lambda actor, _p, e: can_view_transcripts(actor, e),
    "can_view_queue": lambda actor, _p, _e: can_view_queue(actor),
    "can_claim_case": lambda actor, _p, e: can_claim_case(actor, e),
    "can_release_case": lambda actor, _p, e: can_release_case(actor, e),
    "can_override": lambda actor, _p, e: can_override(actor, e),
    "can_prescribe": lambda actor, _p, e: can_prescribe(actor, e),
    "can_amend_prescription": lambda actor, _p, e: can_amend_prescription(actor, e),
    "can_view_prescription": lambda actor, _p, e: can_view_prescription(actor, e),
    "can_escalate_case": lambda actor, _p, e: can_escalate_case(actor, e),
    "can_set_duty": lambda actor, _p, _e: can_set_duty(actor),
    "can_ack_emergency": lambda actor, _p, e: can_ack_emergency(actor, e),
    "can_break_glass": lambda actor, _p, e: can_break_glass(actor, e),
    "can_view_messages": lambda actor, _p, e: can_view_messages(actor, e),
    "can_ack_message": lambda actor, _p, e: can_ack_message(actor, e),
    "can_view_tasks": lambda actor, _p, e: can_view_tasks(actor, e),
    "can_update_task": lambda actor, _p, e: can_update_task(actor, e),
    "can_patient_update_limited": lambda actor, _p, e: can_patient_update_limited(actor, e),
    "can_view_facilities": lambda actor, _p, _e: can_view_facilities(actor),
    "can_report_facility": lambda actor, _p, _e: can_report_facility(actor),
    "can_manage_facilities": lambda actor, _p, _e: can_manage_facilities(actor),
    "can_review_exceptions": lambda actor, _p, _e: can_review_exceptions(actor),
    "can_view_aggregates": lambda actor, _p, _e: can_view_aggregates(actor),
    "can_manage_policy": lambda actor, _p, _e: can_manage_policy(actor),
    "can_manage_roster": lambda actor, _p, _e: can_manage_roster(actor),
    "can_view_audit": lambda actor, _p, _e: can_view_audit(actor),
    "can_run_internal_job": lambda actor, _p, _e: can_run_internal_job(actor),
}

ALL_POLICY_ACTIONS: frozenset[str] = frozenset(_ACTION_REGISTRY.keys())


def evaluate_policy_action(
    action: str,
    *,
    actor: ActorContext,
    patient: PatientContext | None = None,
    episode: EpisodeContext | None = None,
) -> PolicyDecision:
    """Dispatch a named policy action with deny-by-default fallback."""
    fn = _ACTION_REGISTRY.get(action)
    if fn is None:
        return _deny(403, "unknown_action", "policy.unknown_action")
    return fn(actor, patient, episode)
