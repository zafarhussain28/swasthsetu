"""Care episodes, advisory-locked episode_events, intake, audio, transcripts, vitals, triage.

Revision ID: 0004_episodes_intake_triage
Revises: 0003_patients_and_consents
Create Date: 2026-11-28
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0004_episodes_triage"
down_revision: str | Sequence[str] | None = "0003_patients_consents"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

EPISODE_STATUS_CHECK = (
    "status IN ('created', 'assessed', 'triaged', 'awaiting_review', 'in_review', "
    "'care_plan', 'in_progress', 'blocked', 'recovered', 'follow_up', "
    "'emergency_transfer', 'pending_outcome', 'closed', 'cancelled')"
)
ASR_STATUS_CHECK = (
    "asr_status IN ('pending', 'done', 'low_confidence', 'failed', 'skipped_silent', 'deferred')"
)


def upgrade() -> None:
    op.create_table(
        "care_episodes",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "patient_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("patients.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("status", sa.Text(), nullable=False, server_default="created"),
        sa.Column(
            "pathway",
            postgresql.ENUM(
                "adult", "maternal", "child", "neonate", name="pathway", create_type=False
            ),
            nullable=False,
        ),
        sa.Column(
            "current_level",
            postgresql.ENUM("RED", "YELLOW", "GREEN", name="triage_level", create_type=False),
            nullable=False,
            server_default="GREEN",
        ),
        sa.Column(
            "opened_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "assigned_doctor_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "claimed_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("claim_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("is_emergency", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("emergency_outcome", sa.Text(), nullable=True),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("close_reason", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(EPISODE_STATUS_CHECK, name="ck_care_episodes_status"),
    )
    op.create_index(
        "ix_care_episodes_doctor_queue",
        "care_episodes",
        ["assigned_doctor_id", "status", "current_level", "created_at"],
    )
    op.create_index("ix_care_episodes_patient_id", "care_episodes", ["patient_id"])
    op.execute(
        "CREATE TRIGGER trg_care_episodes_updated_at BEFORE UPDATE ON care_episodes "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at();"
    )

    op.create_table(
        "episode_events",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "episode_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("care_episodes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("type", sa.String(80), nullable=False),
        sa.Column(
            "actor_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "payload",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "server_time",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("device_time", sa.DateTime(timezone=True), nullable=True),
        sa.Column("client_event_id", postgresql.UUID(as_uuid=True), nullable=False, unique=True),
        sa.Column("sync_seq", sa.BigInteger(), nullable=False, unique=True),
    )
    op.create_index(
        "ix_episode_events_episode_time", "episode_events", ["episode_id", "server_time"]
    )
    op.execute(
        sa.text(
            """
            CREATE OR REPLACE FUNCTION assign_episode_event_sync_seq()
            RETURNS TRIGGER AS $$
            BEGIN
                PERFORM pg_advisory_xact_lock(hashtext('episode_events_sync_seq'));
                IF NEW.sync_seq IS NULL OR NEW.sync_seq = 0 THEN
                    SELECT COALESCE(MAX(sync_seq), 0) + 1
                    INTO NEW.sync_seq
                    FROM episode_events;
                END IF;
                RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;
            """
        )
    )
    op.execute(
        "CREATE TRIGGER trg_episode_events_sync_seq "
        "BEFORE INSERT ON episode_events "
        "FOR EACH ROW EXECUTE FUNCTION assign_episode_event_sync_seq();"
    )

    op.create_table(
        "intakes",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "episode_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("care_episodes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "symptoms",
            postgresql.ARRAY(sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'"),
        ),
        sa.Column(
            "danger_signs",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("free_text", sa.Text(), nullable=True),
        sa.Column(
            "audio_lang",
            postgresql.ENUM("hi", "te", "unknown", name="audio_lang", create_type=False),
            nullable=False,
            server_default="unknown",
        ),
        sa.Column(
            "worker_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.execute(
        "CREATE TRIGGER trg_intakes_updated_at BEFORE UPDATE ON intakes "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at();"
    )

    op.create_table(
        "audio_clips",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "intake_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("intakes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("client_clip_id", postgresql.UUID(as_uuid=True), nullable=False, unique=True),
        sa.Column("storage_ref", sa.Text(), nullable=False),
        sa.Column("duration_s", sa.Double(), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column(
            "lang",
            postgresql.ENUM("hi", "te", "unknown", name="audio_lang", create_type=False),
            nullable=False,
        ),
        sa.Column("transcript_text", sa.Text(), nullable=True),
        sa.Column("transcript_lang", sa.String(16), nullable=True),
        sa.Column("asr_confidence", sa.Double(), nullable=True),
        sa.Column("asr_status", sa.Text(), nullable=False, server_default="pending"),
        sa.Column("asr_provider", sa.String(64), nullable=True),
        sa.Column("asr_model", sa.String(128), nullable=True),
        sa.Column(
            "asr_checks",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("consented", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column(
            "cloud_transcription_consented",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(ASR_STATUS_CHECK, name="ck_audio_clips_asr_status"),
    )
    op.create_index("ix_audio_clips_intake", "audio_clips", ["intake_id"])
    op.execute(
        "CREATE TRIGGER trg_audio_clips_updated_at BEFORE UPDATE ON audio_clips "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at();"
    )

    op.create_table(
        "transcripts",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "audio_clip_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("audio_clips.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("language", sa.String(16), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("probability", sa.Double(), nullable=True),
        sa.Column(
            "checks", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column("provider", sa.String(64), nullable=False),
        sa.Column("model", sa.String(128), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ix_transcripts_audio_clip_id", "transcripts", ["audio_clip_id"])

    op.create_table(
        "vitals",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "episode_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("care_episodes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "taken_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")
        ),
        sa.Column("pulse", sa.Integer(), nullable=True),
        sa.Column("sbp", sa.Integer(), nullable=True),
        sa.Column("dbp", sa.Integer(), nullable=True),
        sa.Column("spo2", sa.Integer(), nullable=True),
        sa.Column("temp_c", sa.Double(), nullable=True),
        sa.Column("resp_rate", sa.Integer(), nullable=True),
        sa.Column(
            "consciousness",
            postgresql.ENUM(
                "alert",
                "voice",
                "pain",
                "unresponsive",
                "new_confusion",
                name="consciousness",
                create_type=False,
            ),
            nullable=True,
        ),
        sa.Column(
            "on_supplemental_o2", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
        sa.Column(
            "not_measured",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "entered_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("reading_no", sa.Integer(), nullable=False, server_default="1"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(
            "pulse IS NULL OR (pulse >= 20 AND pulse <= 250)", name="ck_vitals_pulse"
        ),
        sa.CheckConstraint("sbp IS NULL OR (sbp >= 40 AND sbp <= 300)", name="ck_vitals_sbp"),
        sa.CheckConstraint("dbp IS NULL OR (dbp >= 20 AND dbp <= 200)", name="ck_vitals_dbp"),
        sa.CheckConstraint("sbp IS NULL OR dbp IS NULL OR dbp < sbp", name="ck_vitals_dbp_lt_sbp"),
        sa.CheckConstraint("spo2 IS NULL OR (spo2 >= 50 AND spo2 <= 100)", name="ck_vitals_spo2"),
        sa.CheckConstraint(
            "temp_c IS NULL OR (temp_c >= 30.0 AND temp_c <= 45.0)", name="ck_vitals_temp_c"
        ),
        sa.CheckConstraint(
            "resp_rate IS NULL OR (resp_rate >= 4 AND resp_rate <= 200)",
            name="ck_vitals_resp_rate",
        ),
    )
    op.create_index("ix_vitals_episode_reading", "vitals", ["episode_id", "reading_no"])

    op.create_table(
        "triage_results",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "episode_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("care_episodes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("stage", sa.String(1), nullable=False),
        sa.Column(
            "level",
            postgresql.ENUM("RED", "YELLOW", "GREEN", name="triage_level", create_type=False),
            nullable=False,
        ),
        sa.Column("news2_score", sa.Integer(), nullable=True),
        sa.Column(
            "news2_breakdown",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "fired_rules",
            postgresql.ARRAY(sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'"),
        ),
        sa.Column(
            "reasons", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column("ml_probability", sa.Double(), nullable=True),
        sa.Column(
            "phrase_hits", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")
        ),
        sa.Column("engine_version", sa.String(32), nullable=False),
        sa.Column("rules_version", sa.String(32), nullable=False),
        sa.Column(
            "upgraded_from",
            postgresql.ENUM("RED", "YELLOW", "GREEN", name="triage_level", create_type=False),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint("stage IN ('A', 'B')", name="ck_triage_stage"),
    )
    op.create_index(
        "ix_triage_results_episode_created", "triage_results", ["episode_id", "created_at"]
    )

    op.create_table(
        "doctor_overrides",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "episode_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("care_episodes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "doctor_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "from_level",
            postgresql.ENUM("RED", "YELLOW", "GREEN", name="triage_level", create_type=False),
            nullable=False,
        ),
        sa.Column(
            "to_level",
            postgresql.ENUM("RED", "YELLOW", "GREEN", name="triage_level", create_type=False),
            nullable=False,
        ),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )


def downgrade() -> None:
    op.drop_table("doctor_overrides")

    op.drop_index("ix_triage_results_episode_created", table_name="triage_results")
    op.drop_table("triage_results")

    op.drop_index("ix_vitals_episode_reading", table_name="vitals")
    op.drop_table("vitals")

    op.drop_index("ix_transcripts_audio_clip_id", table_name="transcripts")
    op.drop_table("transcripts")

    op.execute("DROP TRIGGER IF EXISTS trg_audio_clips_updated_at ON audio_clips;")
    op.drop_index("ix_audio_clips_intake", table_name="audio_clips")
    op.drop_table("audio_clips")

    op.execute("DROP TRIGGER IF EXISTS trg_intakes_updated_at ON intakes;")
    op.drop_table("intakes")

    op.execute("DROP TRIGGER IF EXISTS trg_episode_events_sync_seq ON episode_events;")
    op.execute("DROP FUNCTION IF EXISTS assign_episode_event_sync_seq() CASCADE;")
    op.drop_index("ix_episode_events_episode_time", table_name="episode_events")
    op.drop_table("episode_events")

    op.execute("DROP TRIGGER IF EXISTS trg_care_episodes_updated_at ON care_episodes;")
    op.drop_index("ix_care_episodes_patient_id", table_name="care_episodes")
    op.drop_index("ix_care_episodes_doctor_queue", table_name="care_episodes")
    op.drop_table("care_episodes")
