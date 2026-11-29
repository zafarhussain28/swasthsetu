"""Auth, JWT rotation/reuse detection, CSRF, OTP, lockout, and CAPTCHA tests (T-013/T-014)."""

import uuid
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import text

from app.auth.otp import get_last_simulated_otp
from app.auth.passwords import hash_password, verify_password
from app.auth.tokens import create_access_token, decode_access_token
from app.db import SessionLocal
from app.models.enums import AccountStatus, Role


def _seed_user(
    *,
    role: Role = Role.WORKER,
    status: AccountStatus = AccountStatus.APPROVED,
    password: str = "StrongPass!2026",
) -> tuple[uuid.UUID, str, str]:
    uid_hex = uuid.uuid4().hex[:8]
    email = f"{role.value}-{uid_hex}@demo.local"
    phone = f"+9195{uuid.uuid4().int % 100000000:08d}"
    with SessionLocal() as db:
        user_id = db.execute(
            text(
                "INSERT INTO users (role, name, email, phone, password_hash, status) "
                "VALUES (:role, :name, :email, :phone, :pw, :status) RETURNING id"
            ),
            {
                "role": role.value,
                "name": f"Test {role.value}",
                "email": email,
                "phone": phone,
                "pw": hash_password(password),
                "status": status.value,
            },
        ).scalar_one()
        db.commit()
    return user_id, email, phone


def test_argon2id_password_hashing_and_jwt_expiry() -> None:
    """Passwords use argon2id and access JWTs encode 15m expiry."""
    hashed = hash_password("SecretRural!99")
    assert hashed.startswith("$argon2id$")
    assert verify_password("SecretRural!99", hashed) is True
    assert verify_password("WrongPass", hashed) is False

    uid = uuid.uuid4()
    now = datetime(2026, 11, 28, 12, 0, 0, tzinfo=UTC)
    token = create_access_token(user_id=uid, role=Role.DOCTOR, now=now)
    claims = decode_access_token(token, now=now + timedelta(minutes=5))
    assert claims["sub"] == str(uid)
    assert claims["role"] == "doctor"

    # Expired after 15 minutes
    import pytest

    from app.errors import AppError

    with pytest.raises(AppError) as exc:
        decode_access_token(token, now=now + timedelta(minutes=16))
    assert exc.value.status_code == 401


def test_login_csrf_refresh_rotation_reuse_detection_and_logout(client: TestClient) -> None:
    """Login -> /me -> CSRF enforced -> refresh rotates -> reuse revokes entire family."""
    user_id, email, _phone = _seed_user(role=Role.DOCTOR, status=AccountStatus.APPROVED)

    login_res = client.post(
        "/api/v1/auth/login",
        json={"identifier": email, "password": "StrongPass!2026"},
    )
    assert login_res.status_code == 200
    assert login_res.json()["user"]["id"] == str(user_id)
    assert "swasthsetu_access" in client.cookies
    assert "swasthsetu_refresh" in client.cookies
    csrf_token = client.cookies.get("swasthsetu_csrf")
    assert csrf_token

    # /me succeeds with httpOnly access cookie
    me_res = client.get("/api/v1/me")
    assert me_res.status_code == 200
    assert me_res.json()["id"] == str(user_id)

    # Refresh without CSRF header fails with 403
    no_csrf = client.post("/api/v1/auth/refresh")
    assert no_csrf.status_code == 403

    old_refresh = client.cookies.get("swasthsetu_refresh")
    assert old_refresh is not None

    # Valid refresh rotates token
    ref_res = client.post(
        "/api/v1/auth/refresh",
        headers={"X-CSRF-Token": csrf_token},
    )
    assert ref_res.status_code == 200
    new_refresh = client.cookies.get("swasthsetu_refresh")
    new_csrf = client.cookies.get("swasthsetu_csrf")
    assert new_refresh and new_refresh != old_refresh
    assert new_csrf

    # Replay old refresh token -> reuse detected -> entire family revoked
    client.cookies.set("swasthsetu_refresh", old_refresh)
    reuse_res = client.post(
        "/api/v1/auth/refresh",
        headers={"X-CSRF-Token": new_csrf},
    )
    assert reuse_res.status_code == 401
    assert reuse_res.json()["error"]["code"] == "TOKEN_REUSE_DETECTED"

    # Even the previously valid new_refresh in the same family is now revoked!
    client.cookies.set("swasthsetu_refresh", new_refresh)
    after_res = client.post(
        "/api/v1/auth/refresh",
        headers={"X-CSRF-Token": new_csrf},
    )
    assert after_res.status_code == 401

    # Audit log recorded reuse detection
    with SessionLocal() as db:
        reuse_audit = db.execute(
            text(
                "SELECT count(*) FROM audit_events "
                "WHERE action = 'refresh_token_reuse_detected' AND object_id = :uid"
            ),
            {"uid": str(user_id)},
        ).scalar_one()
        assert reuse_audit >= 1

    # Fresh login + logout revokes session and clears cookies
    client.cookies.clear()
    login2 = client.post(
        "/api/v1/auth/login",
        json={"identifier": email, "password": "StrongPass!2026"},
    )
    assert login2.status_code == 200
    csrf2 = client.cookies.get("swasthsetu_csrf") or ""
    logout_res = client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": csrf2})
    assert logout_res.status_code == 200
    assert client.get("/api/v1/me").status_code == 401


def test_otp_hashed_storage_attempts_and_patient_login(client: TestClient) -> None:
    """OTP codes are stored hashed, rate-limited, attempt-limited, and authenticate patient."""
    _user_id, _email, phone = _seed_user(role=Role.PATIENT, status=AccountStatus.APPROVED)

    # Bot CAPTCHA rejected
    bad_cap = client.post(
        "/api/v1/auth/otp/request",
        json={
            "target": phone,
            "channel": "sms_sim",
            "purpose": "login",
            "captcha_token": "bot-fail",
        },
    )
    assert bad_cap.status_code == 403

    req = client.post(
        "/api/v1/auth/otp/request",
        json={
            "target": phone,
            "channel": "sms_sim",
            "purpose": "login",
            "captcha_token": "demo-pass",
        },
    )
    assert req.status_code == 200
    raw_otp = get_last_simulated_otp(phone)
    assert raw_otp is not None and len(raw_otp) == 6

    # Verify DB stores hash, not raw OTP
    with SessionLocal() as db:
        stored_hash = db.execute(
            text("SELECT code_hash FROM otp_challenges ORDER BY created_at DESC LIMIT 1")
        ).scalar_one()
        assert stored_hash != raw_otp
        assert len(stored_hash) == 64

    # Wrong code fails; valid code succeeds once
    bad_ver = client.post(
        "/api/v1/auth/otp/verify",
        json={"target": phone, "purpose": "login", "code": "000000"},
    )
    assert bad_ver.status_code == 401

    good_ver = client.post(
        "/api/v1/auth/otp/verify",
        json={"target": phone, "purpose": "login", "code": raw_otp},
    )
    assert good_ver.status_code == 200
    assert good_ver.json()["user"]["role"] == "patient"

    # Replay same OTP fails
    replay_ver = client.post(
        "/api/v1/auth/otp/verify",
        json={"target": phone, "purpose": "login", "code": raw_otp},
    )
    assert replay_ver.status_code == 401


def test_brute_force_lockout_and_step_up_unlock(client: TestClient) -> None:
    """5 failed logins lock the account (429) until step-up OTP unlocks it."""
    _user_id, email, _phone = _seed_user(role=Role.WORKER, status=AccountStatus.APPROVED)

    for _ in range(5):
        r = client.post(
            "/api/v1/auth/login",
            json={"identifier": email, "password": "WrongPassword!"},
        )
        assert r.status_code == 401

    # 6th attempt even with CORRECT password is locked out (429)
    locked = client.post(
        "/api/v1/auth/login",
        json={"identifier": email, "password": "StrongPass!2026"},
    )
    assert locked.status_code == 429
    assert locked.json()["error"]["code"] == "ACCOUNT_LOCKED"

    # Step-up OTP request + verify unlocks
    otp_req = client.post(
        "/api/v1/auth/otp/request",
        json={
            "target": email,
            "channel": "email",
            "purpose": "step_up",
            "captcha_token": "demo-pass",
        },
    )
    assert otp_req.status_code == 200
    code = get_last_simulated_otp(email)
    assert code is not None

    unlock = client.post(
        "/api/v1/auth/unlock-step-up",
        json={"target": email, "code": code},
    )
    assert unlock.status_code == 200

    ok_login = client.post(
        "/api/v1/auth/login",
        json={"identifier": email, "password": "StrongPass!2026"},
    )
    assert ok_login.status_code == 200


def test_pending_and_suspended_accounts_cannot_login(client: TestClient) -> None:
    """Pending or suspended accounts are denied login."""
    _uid, email_pend, _ = _seed_user(role=Role.DOCTOR, status=AccountStatus.PENDING)
    r1 = client.post(
        "/api/v1/auth/login",
        json={"identifier": email_pend, "password": "StrongPass!2026"},
    )
    assert r1.status_code == 403

    _uid2, email_susp, _ = _seed_user(role=Role.WORKER, status=AccountStatus.SUSPENDED)
    r2 = client.post(
        "/api/v1/auth/login",
        json={"identifier": email_susp, "password": "StrongPass!2026"},
    )
    assert r2.status_code == 403
