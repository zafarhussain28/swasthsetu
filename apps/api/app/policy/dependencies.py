"""Route policy decorator, audit logging enforcement, and identical-404 masking (T-015/T-016)."""

from collections.abc import Callable
from functools import wraps
from typing import Any, ParamSpec, TypeVar, cast

from sqlalchemy.orm import Session

from app.audit.writer import write_audit_event
from app.errors import AppError
from app.policy.decisions import AccessScope, ActorContext, PolicyDecision

P = ParamSpec("P")
R = TypeVar("R")

PUBLIC_ROUTES: frozenset[tuple[str, str]] = frozenset(
    {
        ("GET", "/api/v1/healthz"),
        ("POST", "/api/v1/auth/login"),
        ("POST", "/api/v1/auth/refresh"),
        ("POST", "/api/v1/auth/logout"),
        ("POST", "/api/v1/auth/otp/request"),
        ("POST", "/api/v1/auth/otp/verify"),
        ("POST", "/api/v1/auth/unlock-step-up"),
    }
)


def requires_policy(policy_name: str) -> Callable[[Callable[P, R]], Callable[P, R]]:
    """Mark a route handler with its declared policy action (checked by route-coverage tests)."""

    def _decorator(fn: Callable[P, R]) -> Callable[P, R]:
        @wraps(fn)
        def _wrapper(*args: P.args, **kwargs: P.kwargs) -> R:
            return fn(*args, **kwargs)

        cast(Any, _wrapper)._required_policy = policy_name
        return _wrapper

    return _decorator


def enforce_and_audit(
    db: Session,
    *,
    decision: PolicyDecision,
    actor: ActorContext,
    action: str,
    object_type: str,
    object_id: str,
    ip_hash: str | None = None,
) -> AccessScope:
    """Persist audit event for allowed/denied policy decision and raise uniform HTTP errors."""
    write_audit_event(
        db,
        actor_id=actor.user_id,
        actor_role=actor.role,
        action=action,
        object_type=object_type,
        object_id=object_id,
        outcome="allowed" if decision.allowed else "denied",
        rule_id=decision.rule_id,
        ip_hash=ip_hash,
    )
    if not decision.allowed:
        db.commit()
        if decision.http_status == 404:
            # Identical 404 shape/code/message_key as a missing ID; never leak rule_id or reason.
            raise AppError("NOT_FOUND", "errors.not_found", status_code=404)
        raise AppError("POLICY_DENIED", "errors.policy_denied", status_code=403)
    return decision.scope
