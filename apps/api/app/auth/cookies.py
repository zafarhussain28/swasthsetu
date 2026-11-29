"""Cookie helpers, CSRF double-submit verification, and DB-backed user dependency."""

import secrets
import uuid
from typing import Annotated

from fastapi import Cookie, Depends, Header, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.passwords import constant_time_equals
from app.auth.tokens import decode_access_token
from app.config import get_settings
from app.db import get_db
from app.errors import AppError
from app.models.enums import AccountStatus
from app.models.identity import User

ACCESS_COOKIE = "swasthsetu_access"
REFRESH_COOKIE = "swasthsetu_refresh"
CSRF_COOKIE = "swasthsetu_csrf"


def set_auth_cookies(
    response: Response,
    *,
    access_jwt: str,
    raw_refresh: str,
) -> str:
    """Attach httpOnly access/refresh cookies and SameSite CSRF cookie."""
    settings = get_settings()
    csrf_token = secrets.token_urlsafe(24)

    response.set_cookie(
        key=ACCESS_COOKIE,
        value=access_jwt,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=settings.jwt_access_minutes * 60,
        path="/",
    )
    response.set_cookie(
        key=REFRESH_COOKIE,
        value=raw_refresh,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=settings.jwt_refresh_days * 86400,
        path="/api/v1/auth",
    )
    response.set_cookie(
        key=CSRF_COOKIE,
        value=csrf_token,
        httponly=False,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=settings.jwt_refresh_days * 86400,
        path="/",
    )
    return csrf_token


def clear_auth_cookies(response: Response) -> None:
    """Delete all auth and CSRF cookies."""
    response.delete_cookie(ACCESS_COOKIE, path="/")
    response.delete_cookie(REFRESH_COOKIE, path="/api/v1/auth")
    response.delete_cookie(CSRF_COOKIE, path="/")


def require_csrf(
    csrf_cookie: Annotated[str | None, Cookie(alias=CSRF_COOKIE)] = None,
    csrf_header: Annotated[str | None, Header(alias="X-CSRF-Token")] = None,
) -> None:
    """Enforce double-submit CSRF token on cookie-authenticated mutations."""
    if not csrf_cookie or not csrf_header or not constant_time_equals(csrf_cookie, csrf_header):
        raise AppError("CSRF_INVALID", "errors.csrf_invalid", status_code=403)


def get_current_user(
    db: Annotated[Session, Depends(get_db)],
    access_cookie: Annotated[str | None, Cookie(alias=ACCESS_COOKIE)] = None,
) -> User:
    """Authenticate caller from access cookie and verify live DB account status."""
    if not access_cookie:
        raise AppError("AUTH_REQUIRED", "errors.auth_required", status_code=401)
    claims = decode_access_token(access_cookie)
    try:
        user_id = uuid.UUID(str(claims["sub"]))
    except ValueError as exc:
        raise AppError("AUTH_INVALID_TOKEN", "errors.invalid_token", status_code=401) from exc

    user = db.execute(select(User).where(User.id == user_id)).scalar_one_or_none()
    if user is None:
        raise AppError("AUTH_INVALID_TOKEN", "errors.invalid_token", status_code=401)
    if user.status != AccountStatus.APPROVED.value:
        raise AppError("ACCOUNT_NOT_ACTIVE", "errors.account_not_active", status_code=403)
    return user
