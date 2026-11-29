"""Login rate limiting, brute-force lockout, and OTP request throttling (T-014)."""

from datetime import UTC, datetime, timedelta

from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from app.auth.passwords import hash_token
from app.errors import AppError
from app.models.identity import LoginAttempt, OtpChallenge

LOCKOUT_THRESHOLD = 5
LOCKOUT_WINDOW_MINUTES = 15
IP_RATE_LIMIT_PER_MIN = 30
OTP_REQUEST_LIMIT_PER_15M = 5


def check_login_allowed(
    db: Session,
    *,
    identifier: str,
    ip_address: str,
    now: datetime | None = None,
) -> None:
    """Enforce per-IP rate limit and 5-failure/15m account lockout."""
    current_time = now or datetime.now(UTC)
    id_hash = hash_token(identifier.strip().lower())
    ip_hash = hash_token(ip_address)

    ip_cutoff = current_time - timedelta(minutes=1)
    ip_count = db.execute(
        select(func.count())
        .select_from(LoginAttempt)
        .where(LoginAttempt.ip_hash == ip_hash, LoginAttempt.created_at >= ip_cutoff)
    ).scalar_one()
    if ip_count >= IP_RATE_LIMIT_PER_MIN:
        raise AppError("RATE_LIMITED", "errors.rate_limited", status_code=429)

    window_start = current_time - timedelta(minutes=LOCKOUT_WINDOW_MINUTES)
    last_success_time = db.execute(
        select(LoginAttempt.created_at)
        .where(
            LoginAttempt.identifier_hash == id_hash,
            LoginAttempt.succeeded.is_(True),
            LoginAttempt.created_at >= window_start,
        )
        .order_by(desc(LoginAttempt.created_at))
        .limit(1)
    ).scalar_one_or_none()

    effective_start = max(window_start, last_success_time) if last_success_time else window_start
    fail_count = db.execute(
        select(func.count())
        .select_from(LoginAttempt)
        .where(
            LoginAttempt.identifier_hash == id_hash,
            LoginAttempt.succeeded.is_(False),
            LoginAttempt.created_at >= effective_start,
        )
    ).scalar_one()

    if fail_count >= LOCKOUT_THRESHOLD:
        raise AppError("ACCOUNT_LOCKED", "errors.account_locked", status_code=429)


def record_login_attempt(
    db: Session,
    *,
    identifier: str,
    ip_address: str,
    succeeded: bool,
    now: datetime | None = None,
) -> None:
    """Record a login attempt (hashed identifier and IP, zero PHI)."""
    current_time = now or datetime.now(UTC)
    db.add(
        LoginAttempt(
            identifier_hash=hash_token(identifier.strip().lower()),
            ip_hash=hash_token(ip_address),
            succeeded=succeeded,
            created_at=current_time,
        )
    )
    db.flush()


def check_otp_rate_limit(
    db: Session,
    *,
    target: str,
    purpose: str,
    now: datetime | None = None,
) -> None:
    """Limit OTP requests per target within a 15-minute window."""
    current_time = now or datetime.now(UTC)
    target_hash = hash_token(target.strip().lower())
    cutoff = current_time - timedelta(minutes=15)
    recent = db.execute(
        select(func.count())
        .select_from(OtpChallenge)
        .where(
            OtpChallenge.target_hash == target_hash,
            OtpChallenge.purpose == purpose,
            OtpChallenge.created_at >= cutoff,
        )
    ).scalar_one()
    if recent >= OTP_REQUEST_LIMIT_PER_15M:
        raise AppError("RATE_LIMITED", "errors.rate_limited", status_code=429)
