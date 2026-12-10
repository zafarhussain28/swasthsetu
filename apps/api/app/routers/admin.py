"""Admin aggregates and mock doctor verification endpoints (S6)."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.cookies import get_current_user, require_csrf
from app.auth.passwords import hash_token
from app.config import get_settings
from app.db import get_db
from app.errors import AppError
from app.models.episodes import CareEpisode
from app.models.identity import User
from app.models.treatment import Task
from app.policy.checks import can_review_exceptions, can_view_aggregates
from app.policy.dependencies import enforce_and_audit, requires_policy
from app.policy.loader import load_actor_context
from app.seed_demo import seed_demo_data

router = APIRouter(tags=["admin"])

MOCK_REGISTRY: dict[str, dict[str, str]] = {
    "TSMC-DEMO-2026": {"name": "Dr. Arjun Rao (Demo)", "council": "TSMC", "status": "active"},
    "NMC-DEMO-2026": {"name": "Dr. Meera Iyer (Demo)", "council": "NMC", "status": "active"},
}


def _ip_hash(request: Request) -> str:
    host = request.client.host if request.client else "unknown"
    return hash_token(host)


class MockDoctorVerifyBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    registration_number: str = Field(min_length=3, max_length=64)
    state_council: str = Field(min_length=2, max_length=32)


@router.get("/admin/summary")
@requires_policy("can_view_aggregates")
def get_admin_summary(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Return non-PHI aggregate counts by triage level and care-completion rate."""
    actor = load_actor_context(db, user_id=current_user.id)
    decision = can_view_aggregates(actor)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="admin:summary",
        object_type="aggregates",
        object_id="summary",
        ip_hash=_ip_hash(request),
    )

    episodes = db.execute(select(CareEpisode)).scalars().all()
    by_level = {"RED": 0, "YELLOW": 0, "GREEN": 0}
    for ep in episodes:
        raw_lvl = ep.current_level
        lvl = str(raw_lvl.value if hasattr(raw_lvl, "value") else raw_lvl)
        if lvl in by_level:
            by_level[lvl] += 1

    tasks = db.execute(select(Task)).scalars().all()
    tasks_total = len(tasks)
    tasks_done = sum(1 for tk in tasks if tk.status == "done")
    care_completion_rate = round((tasks_done / tasks_total) * 100.0, 1) if tasks_total > 0 else 0.0

    db.commit()
    return {
        "prototype_label": "Prototype / synthetic",
        "episodes_total": len(episodes),
        "by_level": by_level,
        "tasks_total": tasks_total,
        "tasks_done": tasks_done,
        "care_completion_rate": care_completion_rate,
    }


@router.post(
    "/admin/verify-doctor-mock",
    dependencies=[Depends(require_csrf)],
)
@requires_policy("can_review_exceptions")
def verify_doctor_mock(
    body: MockDoctorVerifyBody,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Mock NMC/state council verification returning an automatic rule decision + audit."""
    actor = load_actor_context(db, user_id=current_user.id)
    decision = can_review_exceptions(actor)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="admin:verify_doctor_mock",
        object_type="doctor_verification",
        object_id=body.registration_number.strip(),
        ip_hash=_ip_hash(request),
    )
    if not get_settings().demo_mode:
        raise AppError("DEMO_ONLY", "errors.policy_denied", status_code=403)

    reg = body.registration_number.strip().upper()
    council = body.state_council.strip().upper()
    entry = MOCK_REGISTRY.get(reg)
    if entry and entry["council"] == council:
        outcome = "approved"
        rule_id = "doc.verify.auto_match"
        matched_name = entry["name"]
    elif reg.startswith(("NMC-", "TSMC-")):
        outcome = "approved"
        rule_id = "doc.verify.prefix_match"
        matched_name = f"Mock Registry Match ({council})"
    else:
        outcome = "manual_review"
        rule_id = "doc.verify.no_match"
        matched_name = None

    db.commit()
    return {
        "prototype_label": "Prototype — mock registry",
        "registration_number": reg,
        "state_council": council,
        "decision": outcome,
        "rule_id": rule_id,
        "matched_name": matched_name,
    }


@router.post(
    "/admin/reset-demo",
    dependencies=[Depends(require_csrf)],
)
@requires_policy("can_review_exceptions")
def admin_reset_demo(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Reset synthetic demo data from the admin console (demo/development mode only)."""
    actor = load_actor_context(db, user_id=current_user.id)
    decision = can_review_exceptions(actor)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="admin:reset_demo",
        object_type="demo_data",
        object_id="reset",
        ip_hash=_ip_hash(request),
    )
    if not get_settings().demo_mode:
        raise AppError("DEMO_ONLY", "errors.policy_denied", status_code=403)

    seed_demo_data(db, reset=True)
    return {"status": "reset", "prototype_label": "Prototype — demo reset"}
