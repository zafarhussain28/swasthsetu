"""Governance, audit, policy defaults, exceptions queue, analytics, SKIP LOCKED jobs, ASR budget.

Revision ID: 0006_governance_and_jobs
Revises: 0005_treatment_messages_directory
Create Date: 2026-11-28
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0006_governance_jobs"
down_revision: str | Sequence[str] | None = "0005_treatment_dir"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DEFAULT_POLICIES: list[tuple[str, object, str]] = [
    ("registry.name_match_threshold", 85, "Fuzzy name match threshold for auto-approve"),
    ("registry.reverify_days", 7, "Doctor registry re-verification interval in days"),
    ("offline.max_days", 7, "Max offline unlock window for worker PWA"),
    ("red.ack_minutes", 5, "Doctor acknowledgement SLA for RED alerts"),
    ("claim.minutes", 10, "Doctor case claim lock duration"),
    ("doctor.idle_minutes", 30, "Doctor auto off-duty inactivity window"),
    ("facility.stale_days", 90, "Days before facility shows stale warning"),
    ("facility.report_threshold", 3, "Distinct worker reports to mark unavailable"),
    ("facility.report_window_h", 24, "Window in hours for unavailability reports"),
    ("facility.unavailable_ttl_h", 48, "Auto-clear TTL in hours for unavailable facility"),
    ("followup.overdue_days", 2, "Overdue days before creating worker visit task"),
    ("bottleneck.episodes", 10, "Open episodes waiting on one service before alert"),
    ("bottleneck.days", 3, "Days waiting on one service before bottleneck alert"),
    ("audio.max_seconds", 120, "Maximum audio clip duration in seconds"),
    ("audio.max_clips", 5, "Maximum audio clips per intake"),
    ("closure.allow_patient_reported", False, "Allow closure with patient-reported only"),
    ("analytics.min_cell", 5, "Small-number suppression threshold (<5)"),
    (
        "emergency.numbers",
        {"ambulance": "108", "unified": "112"},
        "Configured emergency numbers per district",
    ),
    ("anomaly.worker_views_per_hour", 25, "Max distinct patient views per hour"),
    ("retention.audio_days", 90, "Retention days before audio purge after closure"),
    ("asr.neurons_per_audio_min", 47, "Estimated Cloudflare Workers AI Neurons per audio minute"),
    ("asr.daily_neuron_budget", 9000, "Daily free-tier safety Neuron budget (out of 10,000)"),
    ("asr.max_attempts", 3, "Max transient retry attempts per ASR job"),
]


def upgrade() -> None:
    op.create_table(
        "audit_events",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("actor_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("actor_role", sa.String(32), nullable=False),
        sa.Column("action", sa.String(100), nullable=False),
        sa.Column("object_type", sa.String(64), nullable=False),
        sa.Column("object_id", sa.String(64), nullable=False),
        sa.Column("outcome", sa.String(16), nullable=False),
        sa.Column("rule_id", sa.String(64), nullable=True),
        sa.Column("ip_hash", sa.String(128), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint("outcome IN ('allowed', 'denied')", name="ck_audit_outcome"),
    )
    op.create_index(
        "ix_audit_events_object_time",
        "audit_events",
        ["object_type", "object_id", "created_at"],
    )
    op.create_index("ix_audit_events_actor_time", "audit_events", ["actor_id", "created_at"])

    op.create_table(
        "policy",
        sa.Column("key", sa.String(120), primary_key=True),
        sa.Column("value", postgresql.JSONB(), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "updated_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.execute(
        "CREATE TRIGGER trg_policy_updated_at BEFORE UPDATE ON policy "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at();"
    )

    conn = op.get_bind()
    for key, val, desc in DEFAULT_POLICIES:
        conn.execute(
            sa.text(
                "INSERT INTO policy (key, value, description) "
                "VALUES (:key, CAST(:val AS jsonb), :desc) "
                "ON CONFLICT (key) DO NOTHING"
            ),
            {"key": key, "val": json.dumps(val), "desc": desc},
        )

    op.create_table(
        "exceptions_queue",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("kind", sa.String(64), nullable=False),
        sa.Column("ref_id", sa.String(128), nullable=False),
        sa.Column(
            "details", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column("status", sa.String(32), nullable=False, server_default="open"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "resolved_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_exceptions_queue_status", "exceptions_queue", ["status", "created_at"])

    op.create_table(
        "analytics_daily",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("date_utc", sa.Date(), nullable=False),
        sa.Column("scope_type", sa.String(32), nullable=False),
        sa.Column("scope_id", sa.String(64), nullable=False),
        sa.Column(
            "metrics", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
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
        sa.UniqueConstraint("date_utc", "scope_type", "scope_id", name="uq_analytics_daily_scope"),
    )
    op.execute(
        "CREATE TRIGGER trg_analytics_daily_updated_at BEFORE UPDATE ON analytics_daily "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at();"
    )

    op.create_table(
        "jobs",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("kind", sa.String(64), nullable=False),
        sa.Column(
            "payload", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column("priority", sa.Integer(), nullable=False, server_default="2"),
        sa.Column("status", sa.String(32), nullable=False, server_default="pending"),
        sa.Column(
            "run_after", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")
        ),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_error", sa.Text(), nullable=True),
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
    op.create_index("ix_jobs_dequeue", "jobs", ["status", "priority", "run_after"])
    op.execute(
        "CREATE TRIGGER trg_jobs_updated_at BEFORE UPDATE ON jobs "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at();"
    )

    op.create_table(
        "asr_usage_daily",
        sa.Column("date_utc", sa.Date(), primary_key=True),
        sa.Column("est_neurons", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("audio_seconds", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("calls", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("failures", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.execute(
        "CREATE TRIGGER trg_asr_usage_daily_updated_at BEFORE UPDATE ON asr_usage_daily "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at();"
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_asr_usage_daily_updated_at ON asr_usage_daily;")
    op.drop_table("asr_usage_daily")

    op.execute("DROP TRIGGER IF EXISTS trg_jobs_updated_at ON jobs;")
    op.drop_index("ix_jobs_dequeue", table_name="jobs")
    op.drop_table("jobs")

    op.execute("DROP TRIGGER IF EXISTS trg_analytics_daily_updated_at ON analytics_daily;")
    op.drop_table("analytics_daily")

    op.drop_index("ix_exceptions_queue_status", table_name="exceptions_queue")
    op.drop_table("exceptions_queue")

    op.execute("DROP TRIGGER IF EXISTS trg_policy_updated_at ON policy;")
    op.drop_table("policy")

    op.drop_index("ix_audit_events_actor_time", table_name="audit_events")
    op.drop_index("ix_audit_events_object_time", table_name="audit_events")
    op.drop_table("audit_events")
