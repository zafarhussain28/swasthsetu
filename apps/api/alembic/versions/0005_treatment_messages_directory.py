"""Prescriptions, referrals, facilities, tasks, recovery attempts, and messages.

Revision ID: 0005_treatment_messages_directory
Revises: 0004_episodes_intake_triage
Create Date: 2026-11-28
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0005_treatment_dir"
down_revision: str | Sequence[str] | None = "0004_episodes_triage"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

FACILITY_TYPE_CHECK = "type IN ('phc', 'sub_centre', 'chc', 'district_hospital', 'lab', 'pharmacy')"
TASK_TYPE_CHECK = (
    "type IN ('visit_patient', 'get_test', 'collect_medicine', 'follow_up_visit', "
    "'recovery_assist', 'confirm_arrival', 'other')"
)
TASK_STATUS_CHECK = "status IN ('open', 'in_progress', 'done', 'blocked', 'cancelled')"
VERIFY_STATUS_CHECK = (
    "verify_status IS NULL OR verify_status IN "
    "('patient_reported', 'worker_verified', 'facility_verified')"
)
MESSAGE_CHANNEL_CHECK = "channel IN ('inbox', 'patient_page', 'sms_sim')"


def upgrade() -> None:
    op.create_table(
        "prescription_versions",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "episode_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("care_episodes.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("body_text", sa.Text(), nullable=False),
        sa.Column(
            "structured", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column(
            "doctor_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("footer_snapshot", postgresql.JSONB(), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column(
            "supersedes_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("prescription_versions.id"),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.UniqueConstraint("episode_id", "version_no", name="uq_prescription_episode_version"),
    )

    op.create_table(
        "referrals",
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
            "from_doctor_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("to_specialty", sa.String(150), nullable=False),
        sa.Column(
            "to_doctor_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("status", sa.String(32), nullable=False, server_default="open"),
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
        "CREATE TRIGGER trg_referrals_updated_at BEFORE UPDATE ON referrals "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at();"
    )

    op.create_table(
        "facilities",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("type", sa.Text(), nullable=False),
        sa.Column("lat", sa.Double(), nullable=False),
        sa.Column("lng", sa.Double(), nullable=False),
        sa.Column("address", sa.Text(), nullable=False, server_default=""),
        sa.Column("phone", sa.String(32), nullable=True),
        sa.Column(
            "hours", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column("open_24x7", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column(
            "capabilities",
            postgresql.ARRAY(sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'"),
        ),
        sa.Column(
            "tests_offered",
            postgresql.ARRAY(sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'"),
        ),
        sa.Column("is_demo", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("available", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("unavailable_reason", sa.Text(), nullable=True),
        sa.Column(
            "last_verified_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("source", sa.String(64), nullable=False, server_default="seed"),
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
        sa.CheckConstraint(FACILITY_TYPE_CHECK, name="ck_facilities_type"),
    )
    op.create_index("ix_facilities_lat_lng", "facilities", ["lat", "lng"])
    op.create_index("ix_facilities_type_available", "facilities", ["type", "available"])
    op.create_index(
        "ix_facilities_capabilities_gin",
        "facilities",
        ["capabilities"],
        postgresql_using="gin",
    )
    op.execute(
        "CREATE TRIGGER trg_facilities_updated_at BEFORE UPDATE ON facilities "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at();"
    )

    op.create_table(
        "tasks",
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
        sa.Column("type", sa.Text(), nullable=False),
        sa.Column("owner_role", sa.String(32), nullable=False),
        sa.Column(
            "owner_user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "facility_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("facilities.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("status", sa.Text(), nullable=False, server_default="open"),
        sa.Column("verify_status", sa.Text(), nullable=True),
        sa.Column(
            "evidence", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column("created_by", sa.String(64), nullable=False, server_default="system"),
        sa.Column("blocked_reason", sa.Text(), nullable=True),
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
        sa.CheckConstraint(TASK_TYPE_CHECK, name="ck_tasks_type"),
        sa.CheckConstraint(TASK_STATUS_CHECK, name="ck_tasks_status"),
        sa.CheckConstraint(VERIFY_STATUS_CHECK, name="ck_tasks_verify_status"),
    )
    op.create_index("ix_tasks_worker_queue", "tasks", ["owner_user_id", "status", "due_at"])
    op.create_index("ix_tasks_episode_status", "tasks", ["episode_id", "status"])
    op.execute(
        "CREATE TRIGGER trg_tasks_updated_at BEFORE UPDATE ON tasks "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at();"
    )

    op.create_table(
        "recovery_attempts",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "task_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tasks.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "original_facility_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("facilities.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "tried_facility_ids",
            postgresql.ARRAY(postgresql.UUID(as_uuid=True)),
            nullable=False,
            server_default=sa.text("'{}'"),
        ),
        sa.Column("outcome", sa.String(64), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )

    op.create_table(
        "messages",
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
        sa.Column("template_id", sa.String(100), nullable=False),
        sa.Column(
            "variables", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column("rendered_en", sa.Text(), nullable=False),
        sa.Column("rendered_hi", sa.Text(), nullable=False),
        sa.Column("rendered_te", sa.Text(), nullable=False),
        sa.Column(
            "prescription_version_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("prescription_versions.id", ondelete="RESTRICT"),
            nullable=True,
        ),
        sa.Column("recipient", sa.String(16), nullable=False),
        sa.Column("channel", sa.Text(), nullable=False),
        sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(MESSAGE_CHANNEL_CHECK, name="ck_messages_channel"),
    )
    op.create_index("ix_messages_episode_created", "messages", ["episode_id", "created_at"])

    op.create_table(
        "sms_sim_log",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("to_phone_masked", sa.String(32), nullable=False),
        sa.Column(
            "message_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("messages.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("segment_count", sa.Integer(), nullable=False, server_default="1"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )

    op.create_table(
        "facility_reports",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "facility_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("facilities.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "worker_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("report_type", sa.String(32), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index(
        "ix_facility_reports_facility_time", "facility_reports", ["facility_id", "created_at"]
    )


def downgrade() -> None:
    op.drop_index("ix_facility_reports_facility_time", table_name="facility_reports")
    op.drop_table("facility_reports")

    op.drop_table("sms_sim_log")

    op.drop_index("ix_messages_episode_created", table_name="messages")
    op.drop_table("messages")

    op.drop_table("recovery_attempts")

    op.execute("DROP TRIGGER IF EXISTS trg_tasks_updated_at ON tasks;")
    op.drop_index("ix_tasks_episode_status", table_name="tasks")
    op.drop_index("ix_tasks_worker_queue", table_name="tasks")
    op.drop_table("tasks")

    op.execute("DROP TRIGGER IF EXISTS trg_facilities_updated_at ON facilities;")
    op.drop_index("ix_facilities_capabilities_gin", table_name="facilities")
    op.drop_index("ix_facilities_type_available", table_name="facilities")
    op.drop_index("ix_facilities_lat_lng", table_name="facilities")
    op.drop_table("facilities")

    op.execute("DROP TRIGGER IF EXISTS trg_referrals_updated_at ON referrals;")
    op.drop_table("referrals")

    op.drop_table("prescription_versions")
