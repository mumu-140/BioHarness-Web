"""Single-account password verifier and signed short-lived browser cookies.

A local deployment provisions a random password and stores only this salted
scrypt verifier. The service access token remains an independent private API
credential and a session-signing key; it is not a browser login credential.
"""
from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import time

_SCRYPT_N = 1 << 14
_SCRYPT_R = 8
_SCRYPT_P = 1
_PASSWORD_HASH = re.compile(r"scrypt\$16384\$8\$1\$([a-f0-9]{32})\$([a-f0-9]{64})\Z")
_SESSION = re.compile(r"v2\.([0-9]{10})\.([a-zA-Z0-9_-]{22})\.([a-f0-9]{64})\Z")
SESSION_LIFETIME_SECONDS = 12 * 60 * 60


def password_hash_valid(value: str) -> bool:
    """Reject incorrect algorithms/parameters before accepting configuration."""
    return _PASSWORD_HASH.fullmatch(value) is not None


def hash_password(password: str) -> str:
    """Provisioning helper; do not call from a browser request or log input."""
    if len(password) < 12 or len(password) > 1000:
        raise ValueError("Login password must be 12-1000 characters")
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt,
                            n=_SCRYPT_N, r=_SCRYPT_R, p=_SCRYPT_P, dklen=32)
    return f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    match = _PASSWORD_HASH.fullmatch(stored)
    if match is None or len(password) > 1000:
        return False
    salt, expected = match.groups()
    actual = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt),
                             n=_SCRYPT_N, r=_SCRYPT_R, p=_SCRYPT_P, dklen=32)
    return hmac.compare_digest(actual, bytes.fromhex(expected))


def make_session_cookie(access_token: str, password_hash: str, *, now: int | None = None) -> str:
    expiration = int(time.time() if now is None else now) + SESSION_LIFETIME_SECONDS
    nonce = secrets.token_urlsafe(16)
    message = f"v2:{expiration}:{nonce}:{password_hash}".encode()
    signature = hmac.new(access_token.encode(), message, hashlib.sha256).hexdigest()
    return f"v2.{expiration}.{nonce}.{signature}"


def valid_session_cookie(value: str, access_token: str, password_hash: str,
                         *, now: int | None = None) -> bool:
    match = _SESSION.fullmatch(value)
    if match is None:
        return False
    expiration_text, nonce, signature = match.groups()
    current = int(time.time() if now is None else now)
    expiration = int(expiration_text)
    if expiration <= current or expiration > current + SESSION_LIFETIME_SECONDS:
        return False
    message = f"v2:{expiration}:{nonce}:{password_hash}".encode()
    expected = hmac.new(access_token.encode(), message, hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature, expected)
