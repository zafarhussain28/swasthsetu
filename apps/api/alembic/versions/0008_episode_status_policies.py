"""Remove transient 'recovered' from persisted care_episodes.status and seed T-012 policies.

Revision ID: 0008_episode_status_policies
Revises: 0007_immutability_rls
Create Date: 2026-11-28
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0008_episode_status_policies"
down_revision: str | Sequence[str] | None = "0007_immutability_rls"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

NEW_CHECK = (
    "status IN ('created', 'assessed', 'triaged', 'awaiting_review', 'in_review', "
    "'care_plan', 'in_progress', 'blocked', 'follow_up', "
    "'emergency_transfer', 'pending_outcome', 'closed', 'cancelled')"
)
OLD_CHECK = (
    "status IN ('created', 'assessed', 'triaged', 'awaiting_review', 'in_review', "
    "'care_plan', 'in_progress', 'blocked', 'recovered', 'follow_up', "
    "'emergency_transfer', 'pending_outcome', 'closed', 'cancelled')"
)

EXTRA_POLICIES: list[tuple[str, object, str]] = [
    ("followup.default_days", 7, "Default follow-up task days when doctor submits without steps"),
    ("blocked.stuck_hours", 48, "Hours in blocked status before sweeper raises exception"),
    ("referral.timeout_minutes", 60, "Minutes before un-claimed specialist referral falls back"),
]


def upgrade() -> None:
    op.drop_constraint("ck_care_episodes_status", "care_episodes", type_="check")
    op.create_check_constraint("ck_care_episodes_status", "care_episodes", NEW_CHECK)

    conn = op.get_bind()
    for key, val, desc in EXTRA_POLICIES:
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
    for key, _, _ in EXTRA_POLICIES:
        conn.execute(sa.text("DELETE FROM policy WHERE key = :key"), {"key": key})

    op.drop_constraint("ck_care_episodes_status", "care_episodes", type_="check")
    op.create_check_constraint("ck_care_episodes_status", "care_episodes", OLD_CHECK)
