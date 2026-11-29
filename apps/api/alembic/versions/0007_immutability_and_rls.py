"""Immutability triggers on prescription_versions/audit_events and RLS deny-all.

Revision ID: 0007_immutability_and_rls
Revises: 0006_governance_and_jobs
Create Date: 2026-11-28
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0007_immutability_rls"
down_revision: str | Sequence[str] | None = "0006_governance_jobs"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ALL_TABLES: list[str] = [
    "users",
    "doctor_profiles",
    "roster_entries",
    "worker_profiles",
    "refresh_tokens",
    "otp_challenges",
    "login_attempts",
    "villages",
    "patients",
    "consents",
    "caregiver_grants",
    "access_grants",
    "care_episodes",
    "episode_events",
    "intakes",
    "audio_clips",
    "transcripts",
    "vitals",
    "triage_results",
    "doctor_overrides",
    "prescription_versions",
    "referrals",
    "facilities",
    "tasks",
    "recovery_attempts",
    "messages",
    "sms_sim_log",
    "facility_reports",
    "audit_events",
    "policy",
    "exceptions_queue",
    "analytics_daily",
    "jobs",
    "asr_usage_daily",
]


def upgrade() -> None:
    op.execute(
        sa.text(
            """
            CREATE OR REPLACE FUNCTION reject_immutable_mutation()
            RETURNS TRIGGER AS $$
            BEGIN
                RAISE EXCEPTION 'Table % is immutable: % is not allowed', TG_TABLE_NAME, TG_OP
                    USING ERRCODE = 'restrict_violation';
            END;
            $$ LANGUAGE plpgsql;
            """
        )
    )

    op.execute(
        "CREATE TRIGGER trg_prescription_versions_immutable "
        "BEFORE UPDATE OR DELETE ON prescription_versions "
        "FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();"
    )
    op.execute(
        "CREATE TRIGGER trg_audit_events_immutable "
        "BEFORE UPDATE OR DELETE ON audit_events "
        "FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();"
    )

    op.execute(
        sa.text(
            """
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
                    CREATE ROLE anon NOLOGIN;
                END IF;
                IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
                    CREATE ROLE authenticated NOLOGIN;
                END IF;
            END
            $$;
            """
        )
    )

    for table in ALL_TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;")
        op.execute(f"REVOKE ALL ON TABLE {table} FROM anon, authenticated;")


def downgrade() -> None:
    for table in reversed(ALL_TABLES):
        op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY;")

    op.execute("DROP TRIGGER IF EXISTS trg_audit_events_immutable ON audit_events;")
    op.execute(
        "DROP TRIGGER IF EXISTS trg_prescription_versions_immutable ON prescription_versions;"
    )
    op.execute("DROP FUNCTION IF EXISTS reject_immutable_mutation() CASCADE;")
