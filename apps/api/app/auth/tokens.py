"""JWT access tokens and rotating refresh tokens with family reuse detection."""

import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.auth.passwords import hash_token
from app.config import get_settings
from app.errors import AppError
from app.models.enums import AccountStatus, Role
from app.models.governance import AuditEvent
from app.models.identity import RefreshToken, User


def create_access_token(
    *,
    user_id: uuid.UUID,
    role: Role,
    now: datetime | None = None,
) -> str:
    """Mint a short-lived (15 min) HS256 JWT access token."""
    settings = get_settings()
    issued_at = now or datetime.now(UTC)
    expires_at = issued_at + timedelta(minutes=settings.jwt_access_minutes)
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "role": role.value,
        "jti": str(uuid.uuid4()),
        "iss": "swasthsetu",
        "iat": int(issued_at.timestamp()),
        "exp": int(expires_at.timestamp()),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256")


def decode_access_token(token: str, *, now: datetime | None = None) -> dict[str, Any]:
    """Verify signature and expiration of an access JWT."""
    settings = get_settings()
    try:
        claims = jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=["HS256"],
            issuer="swasthsetu",
            options={"require": ["sub", "exp", "iss"], "verify_exp": now is None},
        )
        if now is not None and int(claims["exp"]) <= int(now.timestamp()):
            raise jwt.ExpiredSignatureError("Token expired")
        return dict(claims)
    except jwt.ExpiredSignatureError as exc:
        raise AppError("TOKEN_EXPIRED", "errors.token_expired", status_code=401) from exc
    except jwt.InvalidTokenError as exc:
        raise AppError("AUTH_INVALID_TOKEN", "errors.invalid_token", status_code=401) from exc


def issue_refresh_token(
    db: Session,
    *,
    user_id: uuid.UUID,
    family_id: uuid.UUID | None = None,
    now: datetime | None = None,
) -> tuple[str, RefreshToken]:
    """Create and persist a hashed opaque refresh token in a token family."""
    settings = get_settings()
    current_time = now or datetime.now(UTC)
    raw = secrets.token_urlsafe(48)
    fam = family_id or uuid.uuid4()
    row = RefreshToken(
        user_id=user_id,
        family_id=fam,
        token_hash=hash_token(raw),
        expires_at=current_time + timedelta(days=settings.jwt_refresh_days),
    )
    db.add(row)
    db.flush()
    return raw, row


def revoke_refresh_family(
    db: Session,
    *,
    family_id: uuid.UUID,
    now: datetime | None = None,
) -> None:
    """Revoke every refresh token in a family."""
    current_time = now or datetime.now(UTC)
    db.execute(
        update(RefreshToken)
        .where(RefreshToken.family_id == family_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=current_time)
    )
    db.flush()


def rotate_refresh_token(
    db: Session,
    *,
    raw_refresh: str,
    ip_hash: str | None = None,
    now: datetime | None = None,
) -> tuple[User, str, str]:
    """Rotate refresh token; revoke entire family and audit if token reuse is detected."""
    current_time = now or datetime.now(UTC)
    token_hash = hash_token(raw_refresh)
    token_row = db.execute(
        select(RefreshToken).where(RefreshToken.token_hash == token_hash).with_for_update()
    ).scalar_one_or_none()

    if token_row is None:
        raise AppError("AUTH_INVALID_TOKEN", "errors.invalid_token", status_code=401)

    if token_row.revoked_at is not None or token_row.replaced_by_id is not None:
        revoke_refresh_family(db, family_id=token_row.family_id, now=current_time)
        db.add(
            AuditEvent(
                actor_id=token_row.user_id,
                actor_role="unknown",
                action="refresh_token_reuse_detected",
                object_type="user",
                object_id=str(token_row.user_id),
                outcome="denied",
                rule_id="auth.refresh_reuse",
                ip_hash=ip_hash,
            )
        )
        db.commit()
        raise AppError("TOKEN_REUSE_DETECTED", "errors.session_revoked", status_code=401)

    if token_row.expires_at <= current_time:
        raise AppError("TOKEN_EXPIRED", "errors.token_expired", status_code=401)

    user = db.execute(select(User).where(User.id == token_row.user_id)).scalar_one_or_none()
    if user is None or user.status != AccountStatus.APPROVED.value:
        revoke_refresh_family(db, family_id=token_row.family_id, now=current_time)
        db.commit()
        raise AppError("ACCOUNT_NOT_ACTIVE", "errors.account_not_active", status_code=403)

    new_raw, new_row = issue_refresh_token(
        db,
        user_id=user.id,
        family_id=token_row.family_id,
        now=current_time,
    )
    token_row.revoked_at = current_time
    token_row.replaced_by_id = new_row.id

    access_jwt = create_access_token(user_id=user.id, role=Role(user.role), now=current_time)
    return user, access_jwt, new_raw
