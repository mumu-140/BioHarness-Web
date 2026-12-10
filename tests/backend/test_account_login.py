"""Local Web account authentication: strong verifier, cookie and legacy-mode isolation."""
import dataclasses

import pytest
from fastapi.testclient import TestClient

from bioharness_web.app import SESSION_COOKIE, _session_value, create_app
from bioharness_web.auth_password import (
    SESSION_LIFETIME_SECONDS, hash_password, make_session_cookie,
    password_hash_valid, valid_session_cookie, verify_password,
)
from bioharness_web.sources import Sources
from bioharness_web.settings import Settings
from conftest import TOKEN


@pytest.fixture
def password_mode(settings, fake_runner):
    password = "Synthetic-test-strong-password-2026!"
    verifier = hash_password(password)
    configured = dataclasses.replace(settings, login_username="researcher",
                                     login_password_hash=verifier)
    return configured, password, TestClient(create_app(configured, sources=Sources(configured, fake_runner)))


def test_salted_scrypt_verifier_and_rotation_invalidate_browser_cookie():
    password = "Synthetic-test-strong-password-2026!"
    one = hash_password(password)
    other = hash_password(password)
    assert password_hash_valid(one)
    assert one != other
    assert verify_password(password, one)
    assert not verify_password("not-it", one)
    assert not verify_password("", one)
    cookie = make_session_cookie(TOKEN, one, now=1_800_000_000)
    assert valid_session_cookie(cookie, TOKEN, one, now=1_800_000_000)
    assert not valid_session_cookie(cookie, TOKEN, other, now=1_800_000_000)
    assert not valid_session_cookie(cookie, "changed-secret-0123456789", one, now=1_800_000_000)
    assert not valid_session_cookie(cookie, TOKEN, one,
                                    now=1_800_000_000 + SESSION_LIFETIME_SECONDS)
    assert not valid_session_cookie(cookie + "0", TOKEN, one, now=1_800_000_000)
    assert not valid_session_cookie("v2.invalid", TOKEN, one)
    with pytest.raises(ValueError, match="12-1000"):
        hash_password("weak")


def test_account_mode_rejects_legacy_login_and_password_mismatch(password_mode):
    settings, password, client = password_mode
    assert client.post("/api/session", json={"token": TOKEN}).status_code == 401
    assert client.post("/api/session", json={"username": "researcher", "password": "bad"}).status_code == 401
    assert client.post("/api/session", json={"username": "wrong", "password": password}).status_code == 401
    assert client.get("/api/meta").status_code == 401
    response = client.post("/api/session", json={"username": "researcher", "password": password})
    assert response.status_code == 204
    assert "HttpOnly" in response.headers["set-cookie"]
    assert "SameSite=strict" in response.headers["set-cookie"]
    assert f"Max-Age={SESSION_LIFETIME_SECONDS}" in response.headers["set-cookie"]
    assert response.headers["cache-control"] == "no-store"
    assert password not in response.text + response.headers["set-cookie"]
    assert TOKEN not in response.text + response.headers["set-cookie"]
    assert client.get("/api/meta").status_code == 200

    legacy = TestClient(create_app(settings))
    legacy.cookies.set(SESSION_COOKIE, _session_value(TOKEN))
    assert legacy.get("/api/meta").status_code == 401
    assert legacy.get("/api/meta", headers={"Authorization": f"Bearer {TOKEN}"}).status_code == 200


def test_credential_check_is_rate_limited_without_exposing_username(password_mode):
    _settings, _password, client = password_mode
    for _ in range(12):
        denied = client.post("/api/session", json={"username": "no-user", "password": "wrong"})
        assert denied.status_code == 401
        assert "researcher" not in denied.text
    blocked = client.post("/api/session", json={"username": "no-user", "password": "wrong"})
    assert blocked.status_code == 429


def test_web_account_configuration_pair_and_hash_must_be_valid(tmp_path):
    env = {"BIOHARNESS_WEB_WORKSPACES": '{"pilot": "' + str(tmp_path) + '"}',
           "BIOHARNESS_WEB_ACCESS_TOKEN": TOKEN}
    for extra in [
        {"BIOHARNESS_WEB_LOGIN_USERNAME": "researcher"},
        {"BIOHARNESS_WEB_LOGIN_PASSWORD_HASH": hash_password("Valid-test-password-2026!")},
        {"BIOHARNESS_WEB_LOGIN_USERNAME": "researcher", "BIOHARNESS_WEB_LOGIN_PASSWORD_HASH": "plaintext"},
        {"BIOHARNESS_WEB_LOGIN_USERNAME": "../bad", "BIOHARNESS_WEB_LOGIN_PASSWORD_HASH": hash_password("Valid-test-password-2026!")},
    ]:
        with pytest.raises(ValueError):
            Settings.from_env({**env, **extra})
    approved = Settings.from_env({
        **env,
        "BIOHARNESS_WEB_LOGIN_USERNAME": "researcher",
        "BIOHARNESS_WEB_LOGIN_PASSWORD_HASH": hash_password("Valid-test-password-2026!"),
    })
    assert approved.login_username == "researcher"
