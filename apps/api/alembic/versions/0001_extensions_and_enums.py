"""Extensions, stable native PostgreSQL enums, and shared updated_at trigger function.

Revision ID: 0001_extensions_and_enums
Revises: None
Create Date: 2026-11-28
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0001_extensions_enums"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS pgcrypto;")

    op.execute("CREATE TYPE role AS ENUM ('patient', 'worker', 'doctor', 'admin');")
    op.execute("CREATE TYPE lang AS ENUM ('en', 'hi', 'te');")
    op.execute("CREATE TYPE audio_lang AS ENUM ('hi', 'te', 'unknown');")
    op.execute("CREATE TYPE triage_level AS ENUM ('RED', 'YELLOW', 'GREEN');")
    op.execute("CREATE TYPE pathway AS ENUM ('adult', 'maternal', 'child', 'neonate');")
    op.execute(
        "CREATE TYPE consciousness AS ENUM "
        "('alert', 'voice', 'pain', 'unresponsive', 'new_confusion');"
    )

    op.execute(
        sa.text(
            """
            CREATE OR REPLACE FUNCTION set_updated_at()
            RETURNS TRIGGER AS $$
            BEGIN
                NEW.updated_at = now();
                RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;
            """
        )
    )


def downgrade() -> None:
    op.execute("DROP FUNCTION IF EXISTS set_updated_at() CASCADE;")
    op.execute("DROP TYPE IF EXISTS consciousness;")
    op.execute("DROP TYPE IF EXISTS pathway;")
    op.execute("DROP TYPE IF EXISTS triage_level;")
    op.execute("DROP TYPE IF EXISTS audio_lang;")
    op.execute("DROP TYPE IF EXISTS lang;")
    op.execute("DROP TYPE IF EXISTS role;")
