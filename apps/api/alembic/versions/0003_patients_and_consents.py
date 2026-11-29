"""Villages, patients, consents (with cloud transcription toggle), caregivers, access grants.

Revision ID: 0003_patients_and_consents
Revises: 0002_identity_and_access
Create Date: 2026-11-28
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0003_patients_consents"
down_revision: str | Sequence[str] | None = "0002_identity_access"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "villages",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("block", sa.String(200), nullable=False),
        sa.Column("district", sa.String(200), nullable=False),
        sa.Column("lat", sa.Double(), nullable=False),
        sa.Column("lng", sa.Double(), nullable=False),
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
        "CREATE TRIGGER trg_villages_updated_at BEFORE UPDATE ON villages "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at();"
    )

    op.create_table(
        "patients",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("short_code", sa.String(32), nullable=False, unique=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("sex", sa.String(16), nullable=False),
        sa.Column("age_years", sa.Integer(), nullable=True),
        sa.Column("age_months", sa.Integer(), nullable=True),
        sa.Column("age_days", sa.Integer(), nullable=True),
        sa.Column("dob", sa.Date(), nullable=True),
        sa.Column("phone", sa.String(32), nullable=True),
        sa.Column("phone_owner", sa.String(16), nullable=False, server_default="self"),
        sa.Column(
            "village_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("villages.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "preferred_lang",
            postgresql.ENUM("en", "hi", "te", name="lang", create_type=False),
            nullable=False,
            server_default="en",
        ),
        sa.Column("allergies", sa.Text(), nullable=True),
        sa.Column("is_pregnant", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("gestation_weeks", sa.Integer(), nullable=True),
        sa.Column(
            "guardian_user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "assigned_worker_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("consent_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("shared_phone", sa.Boolean(), nullable=False, server_default=sa.text("false")),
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
        sa.CheckConstraint(
            "age_years IS NOT NULL OR age_months IS NOT NULL "
            "OR age_days IS NOT NULL OR dob IS NOT NULL",
            name="ck_patients_age_present",
        ),
        sa.CheckConstraint(
            "age_years IS NULL OR (age_years >= 0 AND age_years <= 130)",
            name="ck_patients_age_years",
        ),
        sa.CheckConstraint(
            "age_months IS NULL OR (age_months >= 0 AND age_months <= 60)",
            name="ck_patients_age_months",
        ),
        sa.CheckConstraint(
            "age_days IS NULL OR (age_days >= 0 AND age_days <= 31)",
            name="ck_patients_age_days",
        ),
        sa.CheckConstraint(
            "age_years IS NULL OR age_months IS NULL OR age_months <= 11",
            name="ck_patients_age_months_rem",
        ),
    )
    op.create_index("ix_patients_assigned_worker", "patients", ["assigned_worker_id"])
    op.create_index("ix_patients_phone", "patients", ["phone"])
    op.execute(
        "CREATE TRIGGER trg_patients_updated_at BEFORE UPDATE ON patients "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at();"
    )

    op.create_table(
        "consents",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "patient_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("patients.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("text_version", sa.String(32), nullable=False),
        sa.Column(
            "lang",
            postgresql.ENUM("en", "hi", "te", name="lang", create_type=False),
            nullable=False,
        ),
        sa.Column(
            "allow_audio_recording", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
        sa.Column(
            "allow_cloud_transcription",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
        sa.Column(
            "given_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")
        ),
        sa.Column(
            "confirmed_by_worker_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("withdrawn_at", sa.DateTime(timezone=True), nullable=True),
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
        "CREATE TRIGGER trg_consents_updated_at BEFORE UPDATE ON consents "
        "FOR EACH ROW EXECUTE FUNCTION set_updated_at();"
    )
    op.create_foreign_key(
        "fk_patients_consent_id",
        "patients",
        "consents",
        ["consent_id"],
        ["id"],
        ondelete="SET NULL",
    )

    op.create_table(
        "caregiver_grants",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "patient_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("patients.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("caregiver_name", sa.String(200), nullable=False),
        sa.Column("caregiver_phone", sa.String(32), nullable=False),
        sa.Column(
            "caregiver_user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "granted_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ix_caregiver_grants_patient", "caregiver_grants", ["patient_id"])

    op.create_table(
        "access_grants",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "patient_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("patients.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("episode_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column(
            "granted_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("reviewed", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ix_access_grants_user_expires", "access_grants", ["user_id", "expires_at"])


def downgrade() -> None:
    op.drop_index("ix_access_grants_user_expires", table_name="access_grants")
    op.drop_table("access_grants")

    op.drop_index("ix_caregiver_grants_patient", table_name="caregiver_grants")
    op.drop_table("caregiver_grants")

    op.drop_constraint("fk_patients_consent_id", "patients", type_="foreignkey")
    op.execute("DROP TRIGGER IF EXISTS trg_consents_updated_at ON consents;")
    op.drop_table("consents")

    op.execute("DROP TRIGGER IF EXISTS trg_patients_updated_at ON patients;")
    op.drop_index("ix_patients_phone", table_name="patients")
    op.drop_index("ix_patients_assigned_worker", table_name="patients")
    op.drop_table("patients")

    op.execute("DROP TRIGGER IF EXISTS trg_villages_updated_at ON villages;")
    op.drop_table("villages")
