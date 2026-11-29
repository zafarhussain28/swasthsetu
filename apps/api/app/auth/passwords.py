"""Argon2id password hashing and SHA-256 token/OTP hashing."""

import hashlib
import hmac

from argon2 import PasswordHasher, Type
from argon2.exceptions import VerifyMismatchError

_HASHER = PasswordHasher(type=Type.ID)


def hash_password(password: str) -> str:
    """Hash a plaintext password using argon2id."""
    return _HASHER.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Verify a plaintext password against an argon2id hash."""
    try:
        return _HASHER.verify(password_hash, password)
    except VerifyMismatchError:
        return False


def hash_token(raw_value: str) -> str:
    """Return a SHA-256 hex digest for storing tokens, OTPs, and IP hashes safely."""
    return hashlib.sha256(raw_value.encode("utf-8")).hexdigest()


def constant_time_equals(a: str, b: str) -> bool:
    """Constant-time string comparison."""
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))
