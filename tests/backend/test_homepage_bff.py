"""Tests for thin homepage BFF endpoints: Projects display categories & Receptor probe."""
from __future__ import annotations

import json
import os
from pathlib import Path
from urllib.parse import quote
from uuid import uuid4

import httpx2
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

pytest.importorskip("bioharness_projects", reason="Homepage BFF needs the public bioharness_projects library")
import bioharness_projects  # noqa: E402

from bioharness_web.app import create_app  # noqa: E402
from bioharness_web.bff import create_homepage_router  # noqa: E402
from bioharness_web.bff.common import content_sha256  # noqa: E402
from bioharness_web.bff.preferences import Preferences  # noqa: E402
from bioharness_web.bff.projects import ProjectsAdapter  # noqa: E402
from bioharness_web.settings import ReceptorEndpoint, Settings  # noqa: E402
from support.w1_projects import build_project  # noqa: E402

TOKEN = "homepage-test-token-0123456789"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
RUNNER_TOKEN = "receptor-loopback-token-0123456789"
LOOPBACK_HOST = "127.0.0.1"
TEST_PORT = 19876
SCHEME = "http"
RUNNER_BASE = f"{SCHEME}://{LOOPBACK_HOST}:{TEST_PORT}"


def _enc(path: Path) -> str:
    return quote(str(path), safe="")


@pytest.fixture
def project(tmp_path):
    return build_project(tmp_path)


def _client_for(project, monkeypatch, *, receptor: ReceptorEndpoint | None = None):
    prefs = project.scan_root.parent / "ui-prefs.json"
    prefs.write_text(json.dumps({"schema_version": 1, "scan_roots": [str(project.scan_root)]}), encoding="utf-8")
    monkeypatch.setenv("BIOHARNESS_WEB_UI_PREFERENCES", str(prefs))
    settings = Settings(service_id="homepage-test", workspaces={}, access_token=TOKEN, receptor=receptor)
    return TestClient(create_app(settings))


@pytest.mark.skipif(
    not hasattr(bioharness_projects.ProjectStore, "get_display"),
    reason="installed bioharness_projects does not expose display categories",
)
def test_projects_display_categories_roundtrip_and_idempotency(project, monkeypatch):
    client = _client_for(project, monkeypatch)
    root = _enc(project.root)

    # Empty read never creates extra state
    r = client.get(f"/api/projects/{root}/display", headers=AUTH)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["source"] == {"owner": "bioharness-projects", "interface": "ProjectStore.get_display"}
    assert body["data"]["categories"] == []
    assert body["data"]["assignments"] == []

    # Create top-level category with deterministic op_id and verify idempotent replay
    op_create = str(uuid4())
    r1 = client.post(
        f"/api/projects/{root}/display/categories",
        headers=AUTH,
        json={"name": "Sequence Analysis", "parent_category_id": None, "op_id": op_create},
    )
    assert r1.status_code == 201, r1.text
    cat1 = r1.json()["data"]
    assert cat1["name"] == "Sequence Analysis"
    assert cat1["parent_category_id"] is None

    r1_replay = client.post(
        f"/api/projects/{root}/display/categories",
        headers=AUTH,
        json={"name": "Sequence Analysis", "parent_category_id": None, "op_id": op_create},
    )
    assert r1_replay.status_code == 201
    assert r1_replay.json()["data"]["category_id"] == cat1["category_id"]

    # Create level-2 subcategory
    r2 = client.post(
        f"/api/projects/{root}/display/categories",
        headers=AUTH,
        json={"name": "Motif Scan", "parent_category_id": cat1["category_id"]},
    )
    assert r2.status_code == 201, r2.text
    cat2 = r2.json()["data"]
    assert cat2["parent_category_id"] == cat1["category_id"]

    # Level-3 category is refused by Projects owner -> 422 verbatim
    r3 = client.post(
        f"/api/projects/{root}/display/categories",
        headers=AUTH,
        json={"name": "Level 3 Illegal", "parent_category_id": cat2["category_id"]},
    )
    assert r3.status_code == 422
    assert r3.json()["detail"]["origin"] == "bioharness-projects"
    assert r3.json()["detail"]["owner"]["exception"] == "DisplayInvalid"

    # Rename category
    rr = client.patch(
        f"/api/projects/{root}/display/categories/{cat1['category_id']}",
        headers=AUTH,
        json={"name": "Structure & Sequence"},
    )
    assert rr.status_code == 200, rr.text
    assert rr.json()["data"]["name"] == "Structure & Sequence"

    # Assign direct child of entry Cell; entry Cell itself must be refused (422)
    ra_bad = client.put(
        f"/api/projects/{root}/display/cells/{project.entry_cell_id}/category",
        headers=AUTH,
        json={"category_id": cat2["category_id"]},
    )
    assert ra_bad.status_code == 422

    ra_ok = client.put(
        f"/api/projects/{root}/display/cells/{project.child_cell_id}/category",
        headers=AUTH,
        json={"category_id": cat2["category_id"]},
    )
    assert ra_ok.status_code == 200, ra_ok.text

    # Verify display read reflects owner truth
    rd = client.get(f"/api/projects/{root}/display", headers=AUTH)
    assert rd.status_code == 200
    assert len(rd.json()["data"]["categories"]) == 2
    assert rd.json()["data"]["assignments"] == [
        {"cell_id": project.child_cell_id, "category_id": cat2["category_id"]}
    ]

    # Dissolve level-2 category promotes assignment to level-1
    rdel = client.delete(
        f"/api/projects/{root}/display/categories/{cat2['category_id']}",
        headers=AUTH,
    )
    assert rdel.status_code == 200, rdel.text
    rd2 = client.get(f"/api/projects/{root}/display", headers=AUTH)
    assert rd2.json()["data"]["assignments"] == [
        {"cell_id": project.child_cell_id, "category_id": cat1["category_id"]}
    ]

    # Unassign child cell
    runassign = client.put(
        f"/api/projects/{root}/display/cells/{project.child_cell_id}/category",
        headers=AUTH,
        json={"category_id": None},
    )
    assert runassign.status_code == 200
    assert client.get(f"/api/projects/{root}/display", headers=AUTH).json()["data"]["assignments"] == []


@pytest.mark.skipif(
    not hasattr(bioharness_projects.ProjectStore, "get_display"),
    reason="installed bioharness_projects does not expose display categories",
)
@pytest.mark.anyio
async def test_state_sha256_changes_when_display_changes(project):
    prefs_file = project.scan_root.parent / "ui-prefs.json"
    prefs_file.write_text(json.dumps({"schema_version": 1, "scan_roots": [str(project.scan_root)]}), encoding="utf-8")
    adapter = ProjectsAdapter(Preferences(prefs_file))
    before = await adapter.state_sha256(project.root)
    await adapter.create_category(str(project.root), "New Display Group")
    after = await adapter.state_sha256(project.root)
    assert after != before


def test_runner_info_unconfigured_returns_503(project, monkeypatch):
    client = _client_for(project, monkeypatch, receptor=None)
    r = client.get("/api/runner/info", headers=AUTH)
    assert r.status_code == 503
    assert r.json()["detail"]["code"] == "RUNNER_UNCONFIGURED"
    assert client.get("/api/runner/info").status_code == 401


def _runner_app(endpoint: ReceptorEndpoint | None, handler) -> TestClient:
    settings = Settings(service_id="runner-test", workspaces={}, access_token=TOKEN, receptor=endpoint)
    app = FastAPI()
    app.include_router(
        create_homepage_router(
            settings,
            preferences=Preferences(None),
            runner_transport=httpx2.MockTransport(handler) if handler else None,
        )
    )
    return TestClient(app)


def test_runner_info_d9_projection_and_security_guards():
    endpoint = ReceptorEndpoint(RUNNER_BASE, RUNNER_TOKEN)
    raw_owner = {
        "version": "0.1.0.dev10",
        "service": "headless",
        "transport": "loopback-http-sse",
        "routes": [
            {
                "name": "research-primary",
                "protocol": "openai",
                "model": "gpt-6.2-astra",
                "base_url": f"{SCHEME}s://gateway.example/v1",
                "api_key_file": "/srv/private/keys/provider.key",
            }
        ],
        "tools": {"core": ["science_now", "science_plan"], "hub": "scoped per run"},
        "capabilities": {"chat": True, "research": True, "events_sse": True, "ledger": True},
        "organization": {"mode": "solo"},
        "internal_ledger_path": "/srv/private/receptor/ledger.sqlite",
    }

    def ok_handler(request):
        assert request.headers["authorization"] == f"Bearer {RUNNER_TOKEN}"
        assert request.url.path == "/v1/info"
        return httpx2.Response(200, json=raw_owner)

    r = _runner_app(endpoint, ok_handler).get("/api/runner/info")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["source"] == {"owner": "bioharness-receptor", "interface": "GET /v1/info"}
    assert body["projection"] == {"kind": "browser_safe_metadata"}
    assert body["content_sha256"] == content_sha256(raw_owner)
    assert body["data"]["routes"] == [
        {"name": "research-primary", "protocol": "openai", "model": "gpt-6.2-astra"}
    ]
    assert "/srv/private" not in json.dumps(body)
    assert "api_key_file" not in json.dumps(body)
    assert "internal_ledger_path" not in json.dumps(body)

    # Credential reflection fails closed
    def leak_token(_request):
        return httpx2.Response(200, json={"version": RUNNER_TOKEN})

    r_leak = _runner_app(endpoint, leak_token).get("/api/runner/info")
    assert r_leak.status_code == 502
    assert r_leak.json()["detail"]["code"] == "RUNNER_CREDENTIAL_REFLECTED"

    # Host path inside projected field fails closed (D-9)
    def leak_path(_request):
        return httpx2.Response(200, json={"version": "/srv/private/secret", "routes": []})

    r_path = _runner_app(endpoint, leak_path).get("/api/runner/info")
    assert r_path.status_code == 502
    assert r_path.json()["detail"]["code"] == "RUNNER_PRIVATE_PATH_IN_RESPONSE"

    # Unreachable Receptor -> 502 RUNNER_UNREACHABLE
    def down(_request):
        raise httpx2.ConnectError("connection refused")

    r_down = _runner_app(endpoint, down).get("/api/runner/info")
    assert r_down.status_code == 502
    assert r_down.json()["detail"]["code"] == "RUNNER_UNREACHABLE"


def test_settings_from_env_parses_receptor_and_enforces_token_security(tmp_path):
    ws_dir = tmp_path / "ws"
    ws_dir.mkdir()
    tok = tmp_path / "receptor.token"
    tok.write_text(RUNNER_TOKEN + "\n", encoding="utf-8")
    os.chmod(tok, 0o600)

    env = {
        "BIOHARNESS_WEB_ACCESS_TOKEN": TOKEN,
        "BIOHARNESS_WEB_WORKSPACES": json.dumps({"demo": str(ws_dir)}),
        "BIOHARNESS_WEB_RECEPTOR_URL": RUNNER_BASE + "/",
        "BIOHARNESS_WEB_RECEPTOR_TOKEN_FILE": str(tok),
    }
    s = Settings.from_env(env)
    assert s.receptor is not None
    assert s.receptor.url == RUNNER_BASE
    assert s.receptor.token == RUNNER_TOKEN

    # Non-loopback URL must be rejected
    bad_host = "192.0.2.10"
    bad_env = dict(env, BIOHARNESS_WEB_RECEPTOR_URL=f"{SCHEME}://{bad_host}:{TEST_PORT}")
    with pytest.raises(ValueError, match="Receptor"):
        Settings.from_env(bad_env)

    # Half-configured must be rejected
    half_env = dict(env)
    half_env.pop("BIOHARNESS_WEB_RECEPTOR_TOKEN_FILE")
    with pytest.raises(ValueError, match="configured together"):
        Settings.from_env(half_env)
