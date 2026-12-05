"""Allow-list DTO projection serializers keyed strictly by AccessScope (T-015)."""

from typing import Any

from app.policy.decisions import AccessScope

_SUMMARY_MIN_EPISODE_FIELDS = (
    "episode_id",
    "short_code",
    "age_summary",
    "sex",
    "pathway",
    "current_level",
    "fired_rules",
    "vitals_summary",
    "allergies",
    "is_pregnant",
)

_SIMPLIFIED_PATIENT_EPISODE_FIELDS = (
    "episode_id",
    "status",
    "current_level",
    "next_step",
    "tasks",
    "messages",
    "prescriptions",
    "timeline_summary",
)

_CAREGIVER_LIMITED_EPISODE_FIELDS = ("episode_id", "next_step", "tasks")

_FULL_CLINICAL_EPISODE_FIELDS = (
    "episode_id",
    "patient_id",
    "patient_name",
    "short_code",
    "age_summary",
    "sex",
    "allergies",
    "is_pregnant",
    "status",
    "pathway",
    "current_level",
    "is_emergency",
    "assigned_doctor_id",
    "claimed_by",
    "claim_expires_at",
    "vitals",
    "symptoms",
    "danger_signs",
    "audio_clips",
    "transcripts",
    "triage_results",
    "prescriptions",
    "tasks",
    "messages",
    "history",
)


def project_episode_dto(data: dict[str, Any], scope: AccessScope) -> dict[str, Any]:
    """Return an allow-listed episode payload for the given AccessScope."""
    if scope == AccessScope.NONE:
        return {}
    if scope == AccessScope.SUMMARY_MIN:
        return {k: data[k] for k in _SUMMARY_MIN_EPISODE_FIELDS if k in data}
    if scope == AccessScope.CAREGIVER_LIMITED:
        return {k: data[k] for k in _CAREGIVER_LIMITED_EPISODE_FIELDS if k in data}
    if scope == AccessScope.SIMPLIFIED_PATIENT:
        return {k: data[k] for k in _SIMPLIFIED_PATIENT_EPISODE_FIELDS if k in data}
    return {k: data[k] for k in _FULL_CLINICAL_EPISODE_FIELDS if k in data}


def project_patient_dto(data: dict[str, Any], scope: AccessScope) -> dict[str, Any]:
    """Return an allow-listed patient payload for the given AccessScope."""
    if scope == AccessScope.NONE:
        return {}
    allowed: tuple[str, ...]
    if scope == AccessScope.SUMMARY_MIN:
        allowed = ("id", "short_code", "sex", "age_years", "allergies", "is_pregnant")
    elif scope == AccessScope.CAREGIVER_LIMITED:
        allowed = ("id", "preferred_lang")
    elif scope == AccessScope.SIMPLIFIED_PATIENT:
        allowed = ("id", "short_code", "name", "preferred_lang", "shared_phone")
    else:
        allowed = (
            "id",
            "short_code",
            "name",
            "sex",
            "age_years",
            "age_months",
            "age_days",
            "phone",
            "phone_owner",
            "village_id",
            "preferred_lang",
            "allergies",
            "is_pregnant",
            "gestation_weeks",
            "shared_phone",
        )
    return {k: data[k] for k in allowed if k in data}
