"""Care episode, intake, audio, transcript, vitals, triage, and override models."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Double,
    ForeignKey,
    Integer,
    String,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base
from app.models.enums import (
    AsrStatus,
    AudioLang,
    Consciousness,
    EpisodeStatus,
    Pathway,
    TriageLevel,
)
from app.models.identity import _pg_enum


class CareEpisode(Base):
    """Longitudinal care episode spine tying intake, triage, care plan, and closure."""

    __tablename__ = "care_episodes"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    patient_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("patients.id", ondelete="RESTRICT"), nullable=False
    )
    status: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=EpisodeStatus.CREATED.value
    )
    pathway: Mapped[Pathway] = mapped_column(_pg_enum(Pathway, "pathway"), nullable=False)
    current_level: Mapped[TriageLevel] = mapped_column(
        _pg_enum(TriageLevel, "triage_level"),
        nullable=False,
        server_default=TriageLevel.GREEN.value,
    )
    opened_by: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    assigned_doctor_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    claimed_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    claim_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    is_emergency: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false")
    emergency_outcome: Mapped[str | None] = mapped_column(Text, nullable=True)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    close_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class EpisodeEvent(Base):
    """Append-only care episode event log with advisory-lock-serialized sync_seq."""

    __tablename__ = "episode_events"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    episode_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("care_episodes.id", ondelete="CASCADE"), nullable=False
    )
    type: Mapped[str] = mapped_column(String(80), nullable=False)
    actor_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, server_default="{}")
    server_time: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    device_time: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    client_event_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, unique=True
    )
    sync_seq: Mapped[int] = mapped_column(BigInteger, nullable=False, unique=True)


class Intake(Base):
    """Structured symptom icons, danger-sign checklist answers, and free text."""

    __tablename__ = "intakes"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    episode_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("care_episodes.id", ondelete="CASCADE"), nullable=False
    )
    symptoms: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, server_default="{}")
    danger_signs: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, server_default="{}")
    free_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    audio_lang: Mapped[AudioLang] = mapped_column(
        _pg_enum(AudioLang, "audio_lang"),
        nullable=False,
        server_default=AudioLang.UNKNOWN.value,
    )
    worker_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class AudioClip(Base):
    """Private voice recording metadata and ASR processing state (docs/13 §9)."""

    __tablename__ = "audio_clips"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    intake_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("intakes.id", ondelete="CASCADE"), nullable=False
    )
    client_clip_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, unique=True
    )
    storage_ref: Mapped[str] = mapped_column(Text, nullable=False)
    duration_s: Mapped[float] = mapped_column(Double, nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    lang: Mapped[AudioLang] = mapped_column(_pg_enum(AudioLang, "audio_lang"), nullable=False)
    transcript_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    transcript_lang: Mapped[str | None] = mapped_column(String(16), nullable=True)
    asr_confidence: Mapped[float | None] = mapped_column(Double, nullable=True)
    asr_status: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=AsrStatus.PENDING.value
    )
    asr_provider: Mapped[str | None] = mapped_column(String(64), nullable=True)
    asr_model: Mapped[str | None] = mapped_column(String(128), nullable=True)
    asr_checks: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, server_default="{}")
    consented: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="false")
    cloud_transcription_consented: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="false"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Transcript(Base):
    """Per-language ASR transcript child table for audio_lang='unknown' (docs/13 §9)."""

    __tablename__ = "transcripts"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    audio_clip_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("audio_clips.id", ondelete="CASCADE"), nullable=False
    )
    language: Mapped[str] = mapped_column(String(16), nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    probability: Mapped[float | None] = mapped_column(Double, nullable=True)
    checks: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, server_default="{}")
    provider: Mapped[str] = mapped_column(String(64), nullable=False)
    model: Mapped[str] = mapped_column(String(128), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Vitals(Base):
    """Manual vitals readings; DB CHECKs block only physically impossible values."""

    __tablename__ = "vitals"
    __table_args__ = (
        CheckConstraint("pulse IS NULL OR (pulse >= 20 AND pulse <= 250)", name="ck_vitals_pulse"),
        CheckConstraint("sbp IS NULL OR (sbp >= 40 AND sbp <= 300)", name="ck_vitals_sbp"),
        CheckConstraint("dbp IS NULL OR (dbp >= 20 AND dbp <= 200)", name="ck_vitals_dbp"),
        CheckConstraint(
            "sbp IS NULL OR dbp IS NULL OR dbp < sbp",
            name="ck_vitals_dbp_lt_sbp",
        ),
        CheckConstraint("spo2 IS NULL OR (spo2 >= 50 AND spo2 <= 100)", name="ck_vitals_spo2"),
        CheckConstraint(
            "temp_c IS NULL OR (temp_c >= 30.0 AND temp_c <= 45.0)",
            name="ck_vitals_temp_c",
        ),
        CheckConstraint(
            "resp_rate IS NULL OR (resp_rate >= 4 AND resp_rate <= 200)",
            name="ck_vitals_resp_rate",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    episode_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("care_episodes.id", ondelete="CASCADE"), nullable=False
    )
    taken_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    pulse: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sbp: Mapped[int | None] = mapped_column(Integer, nullable=True)
    dbp: Mapped[int | None] = mapped_column(Integer, nullable=True)
    spo2: Mapped[int | None] = mapped_column(Integer, nullable=True)
    temp_c: Mapped[float | None] = mapped_column(Double, nullable=True)
    resp_rate: Mapped[int | None] = mapped_column(Integer, nullable=True)
    consciousness: Mapped[Consciousness | None] = mapped_column(
        _pg_enum(Consciousness, "consciousness"), nullable=True
    )
    on_supplemental_o2: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="false"
    )
    not_measured: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, server_default="{}")
    entered_by: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    reading_no: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class TriageResult(Base):
    """Stage A (on-device) and Stage B (server) triage evaluation records."""

    __tablename__ = "triage_results"
    __table_args__ = (CheckConstraint("stage IN ('A', 'B')", name="ck_triage_stage"),)

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    episode_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("care_episodes.id", ondelete="CASCADE"), nullable=False
    )
    stage: Mapped[str] = mapped_column(String(1), nullable=False)
    level: Mapped[TriageLevel] = mapped_column(
        _pg_enum(TriageLevel, "triage_level"), nullable=False
    )
    news2_score: Mapped[int | None] = mapped_column(Integer, nullable=True)
    news2_breakdown: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default="{}"
    )
    fired_rules: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False, server_default="{}")
    reasons: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, server_default="{}")
    ml_probability: Mapped[float | None] = mapped_column(Double, nullable=True)
    phrase_hits: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, nullable=False, server_default="[]"
    )
    engine_version: Mapped[str] = mapped_column(String(32), nullable=False)
    rules_version: Mapped[str] = mapped_column(String(32), nullable=False)
    rules_hash: Mapped[str] = mapped_column(String(64), nullable=False, server_default="")
    upgraded_from: Mapped[TriageLevel | None] = mapped_column(
        _pg_enum(TriageLevel, "triage_level"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class DoctorOverride(Base):
    """Logged doctor override of automated severity with mandatory reason."""

    __tablename__ = "doctor_overrides"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    episode_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("care_episodes.id", ondelete="CASCADE"), nullable=False
    )
    doctor_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    from_level: Mapped[TriageLevel] = mapped_column(
        _pg_enum(TriageLevel, "triage_level"), nullable=False
    )
    to_level: Mapped[TriageLevel] = mapped_column(
        _pg_enum(TriageLevel, "triage_level"), nullable=False
    )
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
