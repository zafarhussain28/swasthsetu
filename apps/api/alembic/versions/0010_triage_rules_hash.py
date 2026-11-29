"""Add rules_hash column to triage_results for rules-version traceability (T-030).

Revision ID: 0010_triage_rules_hash
Revises: 0009_security_policy_keys
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0010_triage_rules_hash"
down_revision: str | Sequence[str] | None = "0009_security_policy_keys"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "triage_results",
        sa.Column(
            "rules_hash",
            sa.String(length=64),
            nullable=False,
            server_default=sa.text("''"),
        ),
    )


def downgrade() -> None:
    op.drop_column("triage_results", "rules_hash")
