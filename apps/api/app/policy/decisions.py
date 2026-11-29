"""Policy decisions, access scopes, and request resource contexts (T-015)."""

from dataclasses import dataclass, field
from enum import StrEnum
from uuid import UUID


class AccessScope(StrEnum):
    """Data visibility scope returned by every policy evaluation."""

    NONE = "NONE"
    FULL_CLINICAL = "FULL_CLINICAL"
    SIMPLIFIED_PATIENT = "SIMPLIFIED_PATIENT"
    CAREGIVER_LIMITED = "CAREGIVER_LIMITED"
    SUMMARY_MIN = "SUMMARY_MIN"


@dataclass(frozen=True)
class PolicyDecision:
    """Result of evaluating a policy rule; rule_id is audited and never shown to clients."""

    allowed: bool
    scope: AccessScope
    reason: str
    http_status: int
    rule_id: str


@dataclass(frozen=True)
class ActorContext:
    """Authoritative caller context loaded from the database on every request."""

    user_id: UUID
    role: str
    status: str
    worker_active: bool = False
    worker_phc_id: UUID | None = None
    doctor_approved: bool = False
    doctor_on_duty: bool = False
    doctor_facility_id: UUID | None = None
    doctor_specialty: str | None = None
    reauth_recent: bool = False
    break_glass_today_count: int = 0
    break_glass_daily_cap: int = 5


@dataclass(frozen=True)
class PatientContext:
    """Target patient relationship context loaded from DB."""

    patient_id: UUID | None = None
    assigned_worker_id: UUID | None = None
    phc_id: UUID | None = None
    patient_user_id: UUID | None = None
    guardian_user_id: UUID | None = None
    active_caregiver_user_ids: frozenset[UUID] = field(default_factory=frozenset)
    consent_withdrawn: bool = False
    has_routed_episode_for_actor_doctor: bool = False
    has_active_break_glass_for_actor_doctor: bool = False
    has_active_red_episode: bool = False


@dataclass(frozen=True)
class EpisodeContext:
    """Target episode relationship and state context loaded from DB."""

    episode_id: UUID | None = None
    patient: PatientContext = field(default_factory=PatientContext)
    status: str = "created"
    current_level: str = "GREEN"
    is_emergency: bool = False
    assigned_doctor_id: UUID | None = None
    claimed_by: UUID | None = None
    active_referral_doctor_ids: frozenset[UUID] = field(default_factory=frozenset)
    active_referral_specialties: frozenset[str] = field(default_factory=frozenset)
    has_active_break_glass: bool = False
    allow_audio_recording: bool = False
    allow_cloud_transcription: bool = False
    task_owner_user_id: UUID | None = None
