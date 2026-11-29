"""Append-only audit writer and redacted admin/patient audit summaries (T-016)."""

import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.governance import AuditEvent


def write_audit_event(
    db: Session,
    *,
    actor_id: uuid.UUID | None,
    actor_role: str,
    action: str,
    object_type: str,
    object_id: str,
    outcome: str,
    rule_id: str | None = None,
    ip_hash: str | None = None,
) -> AuditEvent:
    """Append an immutable audit event row."""
    row = AuditEvent(
        actor_id=actor_id,
        actor_role=actor_role,
        action=action,
        object_type=object_type,
        object_id=object_id,
        outcome=outcome,
        rule_id=rule_id[:64] if rule_id else None,
        ip_hash=ip_hash,
    )
    db.add(row)
    db.flush()
    return row


def summarize_audit_for_admin(db: Session) -> dict[str, Any]:
    """Return aggregated audit counts only — zero patient IDs or per-patient timelines."""
    rows = db.execute(
        select(AuditEvent.action, AuditEvent.outcome, func.count())
        .group_by(AuditEvent.action, AuditEvent.outcome)
        .order_by(AuditEvent.action, AuditEvent.outcome)
    ).all()
    items: list[dict[str, Any]] = [
        {"action": str(action), "outcome": str(outcome), "count": int(cnt)}
        for action, outcome, cnt in rows
    ]
    total_denied = sum(
        int(cnt) for _action, outcome, cnt in rows if str(outcome) == "denied"
    )
    total_allowed = sum(
        int(cnt) for _action, outcome, cnt in rows if str(outcome) == "allowed"
    )
    return {
        "total_allowed": total_allowed,
        "total_denied": total_denied,
        "by_action": items,
    }


def list_patient_access_history(db: Session, *, patient_id: uuid.UUID) -> list[dict[str, str]]:
    """Return who viewed a patient's record (role, action, timestamp only)."""
    rows = db.execute(
        select(AuditEvent.actor_role, AuditEvent.action, AuditEvent.outcome, AuditEvent.created_at)
        .where(
            AuditEvent.object_type == "patient",
            AuditEvent.object_id == str(patient_id),
            AuditEvent.outcome == "allowed",
        )
        .order_by(AuditEvent.created_at.desc())
        .limit(100)
    ).all()
    return [
        {
            "actor_role": str(role),
            "action": str(action),
            "accessed_at": created_at.isoformat(),
        }
        for role, action, _outcome, created_at in rows
    ]
