"""OTP challenge generation, hashed persistence, simulated sink, and SMTP hook (T-014)."""

import secrets
import smtplib
from datetime import UTC, datetime, timedelta
from email.message import EmailMessage

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.auth.passwords import constant_time_equals, hash_token
from app.auth.rate_limit import check_otp_rate_limit
from app.config import get_settings
from app.errors import AppError
from app.models.identity import OtpChallenge

OTP_EXPIRY_MINUTES = 10
OTP_MAX_ATTEMPTS = 5

# Dev/demo-only sink for SIMULATED_OTP=true (never logged in production logs)
_SIMULATED_OTP_SINK: dict[str, str] = {}


def get_last_simulated_otp(target: str) -> str | None:
    """Retrieve the last simulated OTP for a target (dev/test use only)."""
    return _SIMULATED_OTP_SINK.get(target.strip().lower())


def _otp_digest(*, target: str, purpose: str, code: str) -> str:
    return hash_token(f"{purpose}:{target.strip().lower()}:{code.strip()}")


def _send_smtp_otp(*, recipient_email: str, code: str) -> None:
    settings = get_settings()
    if not settings.smtp_host:
        raise AppError("SMTP_NOT_CONFIGURED", "errors.otp_delivery_failed", status_code=503)
    msg = EmailMessage()
    msg["Subject"] = "SwasthSetu verification code"
    msg["From"] = settings.smtp_from
    msg["To"] = recipient_email
    msg.set_content(f"Your SwasthSetu verification code is: {code} (valid 10 minutes).")
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as server:
        server.starttls()
        if settings.smtp_user:
            server.login(settings.smtp_user, settings.smtp_pass)
        server.send_message(msg)


def request_otp(
    db: Session,
    *,
    target: str,
    channel: str,
    purpose: str,
    now: datetime | None = None,
) -> None:
    """Issue a 6-digit OTP challenge; stores only SHA-256 hash in otp_challenges."""
    current_time = now or datetime.now(UTC)
    normalized = target.strip().lower()
    check_otp_rate_limit(db, target=normalized, purpose=purpose, now=current_time)

    code = f"{secrets.randbelow(1_000_000):06d}"
    challenge = OtpChallenge(
        target_hash=hash_token(normalized),
        channel=channel,
        code_hash=_otp_digest(target=normalized, purpose=purpose, code=code),
        purpose=purpose,
        attempts=0,
        expires_at=current_time + timedelta(minutes=OTP_EXPIRY_MINUTES),
        created_at=current_time,
    )
    db.add(challenge)
    db.flush()

    settings = get_settings()
    if settings.simulated_otp or channel == "sms_sim":
        _SIMULATED_OTP_SINK[normalized] = code
    elif channel == "email":
        _send_smtp_otp(recipient_email=target.strip(), code=code)
    else:
        raise AppError("UNSUPPORTED_OTP_CHANNEL", "errors.otp_delivery_failed", status_code=400)


def verify_otp(
    db: Session,
    *,
    target: str,
    purpose: str,
    code: str,
    now: datetime | None = None,
) -> None:
    """Verify an OTP challenge with attempt limits and single-use consumption."""
    current_time = now or datetime.now(UTC)
    normalized = target.strip().lower()
    target_hash = hash_token(normalized)

    challenge = db.execute(
        select(OtpChallenge)
        .where(
            OtpChallenge.target_hash == target_hash,
            OtpChallenge.purpose == purpose,
            OtpChallenge.consumed_at.is_(None),
        )
        .order_by(desc(OtpChallenge.created_at))
        .limit(1)
        .with_for_update()
    ).scalar_one_or_none()

    if challenge is None:
        raise AppError("OTP_INVALID", "errors.otp_invalid", status_code=401)
    if challenge.expires_at <= current_time:
        raise AppError("OTP_EXPIRED", "errors.otp_expired", status_code=401)
    if challenge.attempts >= OTP_MAX_ATTEMPTS:
        raise AppError("OTP_ATTEMPTS_EXCEEDED", "errors.otp_locked", status_code=429)

    expected_digest = _otp_digest(target=normalized, purpose=purpose, code=code)
    if not constant_time_equals(challenge.code_hash, expected_digest):
        challenge.attempts += 1
        db.commit()
        raise AppError("OTP_INVALID", "errors.otp_invalid", status_code=401)

    challenge.consumed_at = current_time
    db.flush()
