"""Domain enum constants matching PostgreSQL enums and TEXT+CHECK sets."""

from enum import StrEnum


class Role(StrEnum):
    """Native PG enum: user roles."""

    PATIENT = "patient"
    WORKER = "worker"
    DOCTOR = "doctor"
    ADMIN = "admin"


class Lang(StrEnum):
    """Native PG enum: supported UI languages."""

    EN = "en"
    HI = "hi"
    TE = "te"


class AudioLang(StrEnum):
    """Native PG enum: supported intake audio languages."""

    HI = "hi"
    TE = "te"
    UNKNOWN = "unknown"


class TriageLevel(StrEnum):
    """Native PG enum: triage severity levels."""

    RED = "RED"
    YELLOW = "YELLOW"
    GREEN = "GREEN"


class Pathway(StrEnum):
    """Native PG enum: clinical triage pathways."""

    ADULT = "adult"
    MATERNAL = "maternal"
    CHILD = "child"
    NEONATE = "neonate"


class Consciousness(StrEnum):
    """Native PG enum: AVPU + new confusion."""

    ALERT = "alert"
    VOICE = "voice"
    PAIN = "pain"
    UNRESPONSIVE = "unresponsive"
    NEW_CONFUSION = "new_confusion"


class AccountStatus(StrEnum):
    """TEXT+CHECK: user account lifecycle states."""

    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"
    SUSPENDED = "suspended"
    INACTIVE = "inactive"


class EpisodeStatus(StrEnum):
    """TEXT+CHECK: care episode state machine persisted states (recovered is event-only)."""

    CREATED = "created"
    ASSESSED = "assessed"
    TRIAGED = "triaged"
    AWAITING_REVIEW = "awaiting_review"
    IN_REVIEW = "in_review"
    CARE_PLAN = "care_plan"
    IN_PROGRESS = "in_progress"
    BLOCKED = "blocked"
    FOLLOW_UP = "follow_up"
    EMERGENCY_TRANSFER = "emergency_transfer"
    PENDING_OUTCOME = "pending_outcome"
    CLOSED = "closed"
    CANCELLED = "cancelled"


class TaskStatus(StrEnum):
    """TEXT+CHECK: care task lifecycle states."""

    OPEN = "open"
    IN_PROGRESS = "in_progress"
    DONE = "done"
    BLOCKED = "blocked"
    CANCELLED = "cancelled"


class TaskType(StrEnum):
    """TEXT+CHECK: care task types."""

    VISIT_PATIENT = "visit_patient"
    GET_TEST = "get_test"
    COLLECT_MEDICINE = "collect_medicine"
    FOLLOW_UP_VISIT = "follow_up_visit"
    RECOVERY_ASSIST = "recovery_assist"
    CONFIRM_ARRIVAL = "confirm_arrival"
    OTHER = "other"


class VerifyStatus(StrEnum):
    """TEXT+CHECK: task completion verification level."""

    PATIENT_REPORTED = "patient_reported"
    WORKER_VERIFIED = "worker_verified"
    FACILITY_VERIFIED = "facility_verified"


class FacilityType(StrEnum):
    """TEXT+CHECK: healthcare facility categories."""

    PHC = "phc"
    SUB_CENTRE = "sub_centre"
    CHC = "chc"
    DISTRICT_HOSPITAL = "district_hospital"
    LAB = "lab"
    PHARMACY = "pharmacy"


class AsrStatus(StrEnum):
    """TEXT+CHECK: ASR job/clip status (docs/13 §9)."""

    PENDING = "pending"
    DONE = "done"
    LOW_CONFIDENCE = "low_confidence"
    FAILED = "failed"
    SKIPPED_SILENT = "skipped_silent"
    DEFERRED = "deferred"


class MessageChannel(StrEnum):
    """TEXT+CHECK: outgoing message delivery channels."""

    INBOX = "inbox"
    PATIENT_PAGE = "patient_page"
    SMS_SIM = "sms_sim"
