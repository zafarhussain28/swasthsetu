"""Seed break-glass and admin re-authentication policy thresholds (T-015).

Revision ID: 0009_security_policy_keys
Revises: 0008_episode_status_policies
Create Date: 2026-11-29
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0009_security_policy_keys"
down_revision: str | Sequence[str] | None = "0008_episode_status_policies"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SECURITY_POLICIES: list[tuple[str, object, str]] = [
    ("break_glass.expiry_minutes", 60, "Break-glass emergency access grant TTL in minutes"),
    ("break_glass.daily_cap", 5, "Maximum break-glass grants per doctor per UTC day"),
    ("reauth.window_minutes", 10, "Recent re-authentication window for sensitive admin actions"),
]


def upgrade() -> None:
    conn = op.get_bind()
    for key, val, desc in SECURITY_POLICIES:
        conn.execute(
            sa.text(
                "INSERT INTO policy (key, value, description) "
                "VALUES (:key, CAST(:val AS jsonb), :desc) "
                "ON CONFLICT (key) DO NOTHING"
            ),
            {"key": key, "val": json.dumps(val), "desc": desc},
        )


def downgrade() -> None:
    conn = op.get_bind()
    for key, _, _ in SECURITY_POLICIES:
        conn.execute(sa.text("DELETE FROM policy WHERE key = :key"), {"key": key})
