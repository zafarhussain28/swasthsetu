"""Authentication and session endpoints (login, refresh, logout, OTP, /me)."""

from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.auth.captcha import verify_captcha
from app.auth.cookies import (
    REFRESH_COOKIE,
    clear_auth_cookies,
    get_current_user,
    require_csrf,
    set_auth_cookies,
)
from app.auth.otp import request_otp, verify_otp
from app.auth.passwords import hash_token, verify_password
from app.auth.rate_limit import check_login_allowed, record_login_attempt
from app.auth.tokens import (
    create_access_token,
    issue_refresh_token,
    revoke_refresh_family,
    rotate_refresh_token,
)
from app.db import get_db
from app.errors import AppError
from app.models.enums import AccountStatus, Role
from app.models.governance import AuditEvent
from app.models.identity import RefreshToken, User
from app.policy.dependencies import requires_policy

router = APIRouter(tags=["auth"])


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class LoginRequest(_StrictModel):
    identifier: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=1, max_length=256)
    device_id: str | None = Field(default=None, max_length=128)


class UserSummary(_StrictModel):
    id: str
    role: str
    name: str
    lang_pref: str
    status: str


class AuthResponse(_StrictModel):
    user: UserSummary
    csrf_token: str


class OtpRequestBody(_StrictModel):
    target: str = Field(min_length=3, max_length=320)
    channel: str = Field(pattern="^(email|sms_sim)$")
    purpose: str = Field(pattern="^(login|register|step_up|activate)$")
    captcha_token: str | None = Field(default=None, max_length=2048)


class OtpVerifyBody(_StrictModel):
    target: str = Field(min_length=3, max_length=320)
    purpose: str = Field(pattern="^(login|register|step_up|activate)$")
    code: str = Field(min_length=6, max_length=6)


class StepUpUnlockBody(_StrictModel):
    target: str = Field(min_length=3, max_length=320)
    code: str = Field(min_length=6, max_length=6)


class MessageResponse(_StrictModel):
    status: str


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _user_summary(user: User) -> UserSummary:
    return UserSummary(
        id=str(user.id),
        role=user.role.value if isinstance(user.role, Role) else str(user.role),
        name=user.name,
        lang_pref=str(user.lang_pref.value if hasattr(user.lang_pref, "value") else user.lang_pref),
        status=str(user.status),
    )


def _find_user_by_identifier(db: Session, identifier: str) -> User | None:
    ident = identifier.strip()
    return db.execute(
        select(User).where(or_(User.email == ident.lower(), User.phone == ident))
    ).scalar_one_or_none()


@router.post("/auth/login", response_model=AuthResponse)
def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
) -> AuthResponse:
    """Authenticate with email/phone + argon2id password and issue httpOnly cookies."""
    now = datetime.now(UTC)
    ip_addr = _client_ip(request)
    ip_h = hash_token(ip_addr)

    check_login_allowed(db, identifier=body.identifier, ip_address=ip_addr, now=now)
    user = _find_user_by_identifier(db, body.identifier)

    if (
        user is None
        or not user.password_hash
        or not verify_password(body.password, user.password_hash)
    ):
        record_login_attempt(
            db, identifier=body.identifier, ip_address=ip_addr, succeeded=False, now=now
        )
        db.add(
            AuditEvent(
                actor_id=user.id if user else None,
                actor_role=str(user.role.value if user and hasattr(user.role, "value") else "anon"),
                action="auth_login",
                object_type="user",
                object_id=str(user.id) if user else hash_token(body.identifier),
                outcome="denied",
                ip_hash=ip_h,
            )
        )
        db.commit()
        raise AppError("AUTH_INVALID_CREDENTIALS", "errors.invalid_credentials", status_code=401)

    if user.status != AccountStatus.APPROVED.value:
        db.add(
            AuditEvent(
                actor_id=user.id,
                actor_role=user.role.value if isinstance(user.role, Role) else str(user.role),
                action="auth_login",
                object_type="user",
                object_id=str(user.id),
                outcome="denied",
                rule_id="auth.account_not_active",
                ip_hash=ip_h,
            )
        )
        db.commit()
        raise AppError("ACCOUNT_NOT_ACTIVE", "errors.account_not_active", status_code=403)

    record_login_attempt(
        db, identifier=body.identifier, ip_address=ip_addr, succeeded=True, now=now
    )
    user.last_login_at = now
    if body.device_id and body.device_id not in user.device_ids:
        user.device_ids = [*user.device_ids, body.device_id]

    access_jwt = create_access_token(user_id=user.id, role=Role(user.role), now=now)
    raw_refresh, _ = issue_refresh_token(db, user_id=user.id, now=now)
    db.add(
        AuditEvent(
            actor_id=user.id,
            actor_role=user.role.value if isinstance(user.role, Role) else str(user.role),
            action="auth_login",
            object_type="user",
            object_id=str(user.id),
            outcome="allowed",
            ip_hash=ip_h,
        )
    )
    db.commit()

    csrf = set_auth_cookies(response, access_jwt=access_jwt, raw_refresh=raw_refresh)
    return AuthResponse(user=_user_summary(user), csrf_token=csrf)


@router.post("/auth/refresh", response_model=AuthResponse, dependencies=[Depends(require_csrf)])
def refresh(
    request: Request,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
    refresh_cookie: Annotated[str | None, Cookie(alias=REFRESH_COOKIE)] = None,
) -> AuthResponse:
    """Rotate refresh cookie and issue a fresh access cookie."""
    if not refresh_cookie:
        raise AppError("AUTH_INVALID_TOKEN", "errors.invalid_token", status_code=401)
    ip_h = hash_token(_client_ip(request))
    user, access_jwt, new_refresh = rotate_refresh_token(
        db, raw_refresh=refresh_cookie, ip_hash=ip_h
    )
    db.commit()
    csrf = set_auth_cookies(response, access_jwt=access_jwt, raw_refresh=new_refresh)
    return AuthResponse(user=_user_summary(user), csrf_token=csrf)


@router.post("/auth/logout", response_model=MessageResponse, dependencies=[Depends(require_csrf)])
def logout(
    request: Request,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
    refresh_cookie: Annotated[str | None, Cookie(alias=REFRESH_COOKIE)] = None,
) -> MessageResponse:
    """Revoke active session token family and clear auth cookies."""
    if refresh_cookie:
        row = db.execute(
            select(RefreshToken).where(RefreshToken.token_hash == hash_token(refresh_cookie))
        ).scalar_one_or_none()
        if row is not None:
            revoke_refresh_family(db, family_id=row.family_id)
            db.add(
                AuditEvent(
                    actor_id=row.user_id,
                    actor_role="user",
                    action="auth_logout",
                    object_type="user",
                    object_id=str(row.user_id),
                    outcome="allowed",
                    ip_hash=hash_token(_client_ip(request)),
                )
            )
            db.commit()
    clear_auth_cookies(response)
    return MessageResponse(status="logged_out")


@router.post("/auth/otp/request", response_model=MessageResponse)
def otp_request(
    body: OtpRequestBody,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> MessageResponse:
    """Request a rate-limited, CAPTCHA-gated OTP challenge."""
    ip_addr = _client_ip(request)
    verify_captcha(body.captcha_token, remote_ip=ip_addr)
    request_otp(db, target=body.target, channel=body.channel, purpose=body.purpose)
    db.commit()
    return MessageResponse(status="otp_sent")


@router.post("/auth/otp/verify", response_model=AuthResponse)
def otp_verify(
    body: OtpVerifyBody,
    request: Request,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
) -> AuthResponse:
    """Verify OTP and issue session for approved user."""
    now = datetime.now(UTC)
    ip_h = hash_token(_client_ip(request))
    verify_otp(db, target=body.target, purpose=body.purpose, code=body.code, now=now)

    user = _find_user_by_identifier(db, body.target)
    if user is None or user.status != AccountStatus.APPROVED.value:
        db.commit()
        raise AppError("ACCOUNT_NOT_ACTIVE", "errors.account_not_active", status_code=403)

    user.last_login_at = now
    access_jwt = create_access_token(user_id=user.id, role=Role(user.role), now=now)
    raw_refresh, _ = issue_refresh_token(db, user_id=user.id, now=now)
    db.add(
        AuditEvent(
            actor_id=user.id,
            actor_role=user.role.value if isinstance(user.role, Role) else str(user.role),
            action="auth_otp_login",
            object_type="user",
            object_id=str(user.id),
            outcome="allowed",
            ip_hash=ip_h,
        )
    )
    db.commit()
    csrf = set_auth_cookies(response, access_jwt=access_jwt, raw_refresh=raw_refresh)
    return AuthResponse(user=_user_summary(user), csrf_token=csrf)


@router.post("/auth/unlock-step-up", response_model=MessageResponse)
def unlock_step_up(
    body: StepUpUnlockBody,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> MessageResponse:
    """Clear brute-force lockout after verifying a step-up OTP."""
    now = datetime.now(UTC)
    ip_addr = _client_ip(request)
    verify_otp(db, target=body.target, purpose="step_up", code=body.code, now=now)
    record_login_attempt(db, identifier=body.target, ip_address=ip_addr, succeeded=True, now=now)
    db.add(
        AuditEvent(
            actor_id=None,
            actor_role="user",
            action="auth_step_up_unlock",
            object_type="user",
            object_id=hash_token(body.target.strip().lower()),
            outcome="allowed",
            ip_hash=hash_token(ip_addr),
        )
    )
    db.commit()
    return MessageResponse(status="unlocked")


@router.get("/me", response_model=UserSummary)
@requires_policy("can_view_own_status")
def me(current_user: Annotated[User, Depends(get_current_user)]) -> UserSummary:
    """Return current authenticated user's minimal profile."""
    return _user_summary(current_user)
