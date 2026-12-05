"""Doctor priority queue, claim lock, and immutable prescription endpoints (S2/S3)."""

import hashlib
import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import case, or_, select
from sqlalchemy.orm import Session

from app.auth.cookies import get_current_user, require_csrf
from app.auth.passwords import hash_token
from app.db import get_db
from app.episodes.service import apply_transition
from app.episodes.state_machine import EpisodeEventType, TransitionContext
from app.models.enums import EpisodeStatus, Role, TaskStatus, TaskType
from app.models.episodes import CareEpisode, TriageResult
from app.models.identity import DoctorProfile, User, WorkerProfile
from app.models.patients import Patient
from app.models.treatment import Facility, Message, PrescriptionVersion, Task
from app.policy.checks import can_claim_case, can_prescribe, can_view_queue
from app.policy.dependencies import enforce_and_audit, requires_policy
from app.policy.loader import load_actor_context, load_episode_context

router = APIRouter(tags=["doctor"])


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PrescriptionSubmitRequest(_StrictModel):
    body_text: str = Field(min_length=3, max_length=4000)
    test_name: str | None = Field(default=None, max_length=120)
    follow_up_date: str | None = Field(default=None, max_length=32)


def _ip_hash(request: Request) -> str:
    host = request.client.host if request.client else "unknown"
    return hash_token(host)


@router.get("/doctor/queue")
@requires_policy("can_view_queue")
def get_doctor_queue(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Return active episodes routed to this doctor/PHC, sorted RED first then oldest."""
    actor = load_actor_context(db, user_id=current_user.id)
    decision = can_view_queue(actor)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="doctor:queue",
        object_type="doctor_queue",
        object_id=str(actor.user_id),
        ip_hash=_ip_hash(request),
    )

    priority_order = case(
        (CareEpisode.current_level == "RED", 0),
        (CareEpisode.current_level == "YELLOW", 1),
        else_=2,
    )

    ownership_filters = [
        CareEpisode.assigned_doctor_id == actor.user_id,
        CareEpisode.claimed_by == actor.user_id,
    ]
    if actor.doctor_facility_id is not None:
        ownership_filters.append(WorkerProfile.phc_id == actor.doctor_facility_id)

    stmt = (
        select(CareEpisode, Patient)
        .join(Patient, Patient.id == CareEpisode.patient_id)
        .outerjoin(WorkerProfile, WorkerProfile.user_id == Patient.assigned_worker_id)
        .where(
            CareEpisode.status.notin_(
                [EpisodeStatus.CLOSED.value, EpisodeStatus.CANCELLED.value]
            ),
            or_(*ownership_filters),
        )
        .order_by(priority_order.asc(), CareEpisode.created_at.asc())
    )
    rows = db.execute(stmt).all()

    items: list[dict[str, Any]] = []
    for ep, pt in rows:
        latest_triage = db.execute(
            select(TriageResult)
            .where(TriageResult.episode_id == ep.id)
            .order_by(TriageResult.created_at.desc())
            .limit(1)
        ).scalar_one_or_none()
        items.append(
            {
                "episode_id": str(ep.id),
                "patient_id": str(pt.id),
                "patient_name": pt.name,
                "short_code": pt.short_code,
                "age_summary": f"{pt.age_years or 0}y",
                "sex": pt.sex,
                "pathway": str(ep.pathway.value if hasattr(ep.pathway, "value") else ep.pathway),
                "current_level": str(
                    ep.current_level.value
                    if hasattr(ep.current_level, "value")
                    else ep.current_level
                ),
                "status": str(ep.status),
                "is_emergency": ep.is_emergency,
                "claimed_by": str(ep.claimed_by) if ep.claimed_by else None,
                "claim_expires_at": (
                    ep.claim_expires_at.isoformat() if ep.claim_expires_at else None
                ),
                "news2_score": latest_triage.news2_score if latest_triage else None,
                "fired_rules": list(latest_triage.fired_rules) if latest_triage else [],
                "created_at": ep.created_at.isoformat(),
            }
        )

    db.commit()
    return {"items": items}


@router.post(
    "/episodes/{episode_id}/claim",
    dependencies=[Depends(require_csrf)],
)
@requires_policy("can_claim_case")
def claim_episode_case(
    episode_id: uuid.UUID,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Acquire or refresh a doctor's claim lock via the Care Episode state machine."""
    actor = load_actor_context(db, user_id=current_user.id)
    ep_ctx = load_episode_context(db, episode_id=episode_id, actor=actor)
    decision = can_claim_case(actor, ep_ctx)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="episode:claim",
        object_type="care_episode",
        object_id=str(episode_id),
        ip_hash=_ip_hash(request),
    )

    now = datetime.now(UTC)
    ep = db.execute(select(CareEpisode).where(CareEpisode.id == episode_id)).scalar_one()

    # If episode landed in TRIAGED (pre-routing), route_standard -> AWAITING_REVIEW first
    if ep.status == EpisodeStatus.TRIAGED.value:
        apply_transition(
            db,
            episode_id=ep.id,
            expected_from_state=EpisodeStatus.TRIAGED,
            event=EpisodeEventType.ROUTE_STANDARD,
            actor_id=actor.user_id,
            actor_role="system",
            client_event_id=uuid.uuid4(),
            ctx=TransitionContext(actor_id=actor.user_id, actor_role="system", now=now),
            authorize=lambda _aid, _role, _ep, _ev: None,
            now_fn=lambda: now,
        )
        db.refresh(ep)

    result = apply_transition(
        db,
        episode_id=ep.id,
        expected_from_state=EpisodeStatus(ep.status),
        event=EpisodeEventType.DOCTOR_CLAIM,
        actor_id=actor.user_id,
        actor_role=Role.DOCTOR.value,
        client_event_id=uuid.uuid4(),
        ctx=TransitionContext(
            actor_id=actor.user_id,
            actor_role=Role.DOCTOR.value,
            now=now,
            doctor_approved=actor.doctor_approved,
            doctor_on_duty=actor.doctor_on_duty,
            claimed_by=ep.claimed_by,
            claim_expires_at=ep.claim_expires_at,
        ),
        authorize=lambda _aid, _role, _ep, _ev: None,
        now_fn=lambda: now,
    )
    db.commit()
    db.refresh(ep)
    return {
        "episode_id": str(ep.id),
        "status": result.to_state.value,
        "claimed_by": str(ep.claimed_by) if ep.claimed_by else None,
        "claim_expires_at": ep.claim_expires_at.isoformat() if ep.claim_expires_at else None,
    }


def _build_prescription_messages(
    *,
    body_text: str,
    footer_text: str,
    test_name: str | None,
    follow_up_date: str | None,
) -> tuple[str, str, str]:
    test_en = f"Recommended test: {test_name}." if test_name else ""
    test_hi = f"अनुशंसित जांच: {test_name}।" if test_name else ""
    test_te = f"సూచించిన పరీక్ష: {test_name}." if test_name else ""

    fu_en = f"Follow-up date: {follow_up_date}." if follow_up_date else ""
    fu_hi = f"अगली जांच तिथि: {follow_up_date}।" if follow_up_date else ""
    fu_te = f"తదుపరి సందర్శన తేదీ: {follow_up_date}." if follow_up_date else ""

    rendered_en = "\n".join(
        part
        for part in [
            "[Prototype — Draft translation, pending native review]",
            "Your doctor has sent a care plan.",
            test_en,
            fu_en,
            "--- Doctor's Verbatim Prescription ---",
            body_text,
            f"Signed: {footer_text}",
        ]
        if part
    )
    rendered_hi = "\n".join(
        part
        for part in [
            "[प्रोटोटाइप — मसौदा अनुवाद, मूल समीक्षा लंबित]",
            "आपके डॉक्टर ने उपचार योजना भेजी है।",
            test_hi,
            fu_hi,
            "--- डॉक्टर का मूल पर्चा (अपरिवर्तित) ---",
            body_text,
            f"हस्ताक्षर: {footer_text}",
        ]
        if part
    )
    rendered_te = "\n".join(
        part
        for part in [
            "[ప్రోటోటైప్ — డ్రాఫ్ట్ అనువాదం, స్థానిక సమీక్ష పెండింగ్‌లో ఉంది]",
            "మీ డాక్టర్ చికిత్స ప్రణాళికను పంపారు.",
            test_te,
            fu_te,
            "--- డాక్టర్ అసలు ప్రిస్క్రిప్షన్ (మార్పు లేదు) ---",
            body_text,
            f"సంతకం: {footer_text}",
        ]
        if part
    )
    return rendered_en, rendered_hi, rendered_te


@router.post(
    "/episodes/{episode_id}/prescriptions",
    dependencies=[Depends(require_csrf)],
)
@requires_policy("can_prescribe")
def submit_prescription(
    episode_id: uuid.UUID,
    body: PrescriptionSubmitRequest,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    """Create immutable verbatim PrescriptionVersion (SHA-256), tasks, and EN/HI/TE messages."""
    actor = load_actor_context(db, user_id=current_user.id)
    ep_ctx = load_episode_context(db, episode_id=episode_id, actor=actor)
    decision = can_prescribe(actor, ep_ctx)
    enforce_and_audit(
        db,
        decision=decision,
        actor=actor,
        action="episode:prescribe",
        object_type="care_episode",
        object_id=str(episode_id),
        ip_hash=_ip_hash(request),
    )

    now = datetime.now(UTC)
    ep = db.execute(select(CareEpisode).where(CareEpisode.id == episode_id)).scalar_one()
    pt = db.execute(select(Patient).where(Patient.id == ep.patient_id)).scalar_one()
    doc_prof = db.execute(
        select(DoctorProfile).where(DoctorProfile.user_id == actor.user_id)
    ).scalar_one()

    prev = db.execute(
        select(PrescriptionVersion)
        .where(PrescriptionVersion.episode_id == ep.id)
        .order_by(PrescriptionVersion.version_no.desc())
        .limit(1)
    ).scalar_one_or_none()
    version_no = (prev.version_no + 1) if prev else 1

    # Verbatim storage & SHA-256 hash: never mutate body_text
    rx_sha256 = hashlib.sha256(body.body_text.encode("utf-8")).hexdigest()
    footer_snapshot = {
        "doctor_name": current_user.name,
        "qualification": doc_prof.qualification,
        "reg_number": doc_prof.reg_number,
        "council": doc_prof.council,
        "signed_at": now.isoformat(),
    }

    pv = PrescriptionVersion(
        episode_id=ep.id,
        version_no=version_no,
        body_text=body.body_text,
        structured={
            "test_name": body.test_name,
            "follow_up_date": body.follow_up_date,
        },
        doctor_id=actor.user_id,
        footer_snapshot=footer_snapshot,
        sha256=rx_sha256,
        supersedes_id=prev.id if prev else None,
    )
    db.add(pv)
    db.flush()

    has_tasks = bool((body.test_name and body.test_name.strip()) or body.follow_up_date)
    trans_res = apply_transition(
        db,
        episode_id=ep.id,
        expected_from_state=EpisodeStatus(ep.status),
        event=EpisodeEventType.PRESCRIPTION_SUBMITTED,
        actor_id=actor.user_id,
        actor_role=Role.DOCTOR.value,
        client_event_id=uuid.uuid4(),
        ctx=TransitionContext(
            actor_id=actor.user_id,
            actor_role=Role.DOCTOR.value,
            now=now,
            doctor_approved=actor.doctor_approved,
            claimed_by=ep.claimed_by,
            claim_expires_at=ep.claim_expires_at,
            has_prescription_body=True,
            has_structured_tasks=has_tasks,
            explicit_no_further_steps=not has_tasks,
            no_further_steps_reason="Supportive care only" if not has_tasks else None,
        ),
        authorize=lambda _aid, _role, _ep, _ev: None,
        now_fn=lambda: now,
    )

    created_tasks: list[dict[str, Any]] = []
    if body.test_name and body.test_name.strip():
        # Prefer seeded unavailable lab (fac-lab-02) if present for S5 recovery demo
        preferred_lab = db.execute(
            select(Facility).where(Facility.type == "lab", Facility.available.is_(False)).limit(1)
        ).scalar_one_or_none()
        if preferred_lab is None:
            preferred_lab = db.execute(
                select(Facility).where(Facility.type == "lab").limit(1)
            ).scalar_one_or_none()
        test_task = Task(
            episode_id=ep.id,
            type=TaskType.GET_TEST.value,
            owner_role="patient",
            owner_user_id=pt.user_id or ep.opened_by,
            facility_id=preferred_lab.id if preferred_lab else None,
            due_at=now + timedelta(days=2),
            status=TaskStatus.OPEN.value,
            evidence={"test_name": body.test_name.strip()},
            created_by=f"doctor:{actor.user_id}",
        )
        db.add(test_task)
        db.flush()
        created_tasks.append({"id": str(test_task.id), "type": test_task.type})

    if body.follow_up_date:
        try:
            fu_dt = datetime.fromisoformat(body.follow_up_date).replace(tzinfo=UTC)
        except ValueError:
            fu_dt = now + timedelta(days=3)
        fu_task = Task(
            episode_id=ep.id,
            type=TaskType.FOLLOW_UP_VISIT.value,
            owner_role="worker",
            owner_user_id=ep.opened_by,
            due_at=fu_dt,
            status=TaskStatus.OPEN.value,
            evidence={"follow_up_date": body.follow_up_date},
            created_by=f"doctor:{actor.user_id}",
        )
        db.add(fu_task)
        db.flush()
        created_tasks.append({"id": str(fu_task.id), "type": fu_task.type})

    footer_text = (
        f"{current_user.name} ({doc_prof.qualification}, Reg: {doc_prof.reg_number}, "
        f"{doc_prof.council})"
    )
    en_txt, hi_txt, te_txt = _build_prescription_messages(
        body_text=body.body_text,
        footer_text=footer_text,
        test_name=body.test_name.strip() if body.test_name else None,
        follow_up_date=body.follow_up_date,
    )
    for recipient, channel in (("worker", "inbox"), ("patient", "patient_page")):
        db.add(
            Message(
                episode_id=ep.id,
                template_id="prescription_care_plan_v1",
                variables={
                    "test_name": body.test_name,
                    "follow_up_date": body.follow_up_date,
                    "_review": "pending",
                },
                rendered_en=en_txt,
                rendered_hi=hi_txt,
                rendered_te=te_txt,
                prescription_version_id=pv.id,
                recipient=recipient,
                channel=channel,
                delivered_at=now,
            )
        )

    db.commit()
    return {
        "prescription": {
            "id": str(pv.id),
            "version_no": pv.version_no,
            "body_text": pv.body_text,
            "sha256": pv.sha256,
            "structured": pv.structured,
            "footer_snapshot": pv.footer_snapshot,
            "created_at": pv.created_at.isoformat(),
        },
        "episode_status": trans_res.to_state.value,
        "tasks": created_tasks,
        "messages": {
            "rendered_en": en_txt,
            "rendered_hi": hi_txt,
            "rendered_te": te_txt,
        },
    }
