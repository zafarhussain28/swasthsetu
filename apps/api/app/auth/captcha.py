"""Bot protection hook (Cloudflare Turnstile in production, mockable in dev/demo)."""

import httpx

from app.config import get_settings
from app.errors import AppError

TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"


def verify_captcha(token: str | None, *, remote_ip: str | None = None) -> None:
    """Validate CAPTCHA token via Turnstile when configured, or dev/demo check."""
    settings = get_settings()
    cleaned = (token or "").strip()
    if not cleaned or cleaned == "bot-fail":
        raise AppError("CAPTCHA_FAILED", "errors.captcha_failed", status_code=403)

    if not settings.turnstile_secret_key:
        if settings.app_env == "production":
            raise AppError("CAPTCHA_NOT_CONFIGURED", "errors.captcha_failed", status_code=503)
        return

    payload = {"secret": settings.turnstile_secret_key, "response": cleaned}
    if remote_ip:
        payload["remoteip"] = remote_ip
    try:
        res = httpx.post(TURNSTILE_VERIFY_URL, data=payload, timeout=5.0)
        res.raise_for_status()
        body = res.json()
        if not bool(body.get("success", False)):
            raise AppError("CAPTCHA_FAILED", "errors.captcha_failed", status_code=403)
    except AppError:
        raise
    except httpx.HTTPError as exc:
        raise AppError("CAPTCHA_UNAVAILABLE", "errors.captcha_failed", status_code=503) from exc
