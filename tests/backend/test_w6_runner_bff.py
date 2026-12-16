"""Tests for Slice W6-A thin Receptor BFF proxy routes (/api/runner/*)."""
from __future__ import annotations

import json
from typing import Any

import httpx2
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

pytest.importorskip("bioharness_projects", reason="W6 runner confinement needs bioharness_projects")

from bioharness_web.app import create_app  # noqa: E402
from bioharness_web.bff import create_w6_runner_router  # noqa: E402
from bioharness_web.bff.preferences import Preferences  # noqa: E402
from bioharness_web.bff.runner import RunnerReader  # noqa: E402
from bioharness_web.settings import ReceptorEndpoint, Settings  # noqa: E402
from support.w1_projects import build_project  # noqa: E402

TOKEN = "w6-web-test-token-0123456789"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
RUNNER_TOKEN = "receptor-loopback-test-token-0123456789"
LOOPBACK_HOST = "127.0.0.1"
TEST_PORT = 19877
SCHEME = "http"
FILE_SCHEME = "file"
RUNNER_BASE = f"{SCHEME}://{LOOPBACK_HOST}:{TEST_PORT}"


@pytest.fixture
def project(tmp_path):
    return build_project(tmp_path)


def _prefs_for(project) -> Preferences:
    prefs_file = project.scan_root.parent / "ui-prefs.json"
    prefs_file.write_text(
        json.dumps({"schema_version": 1, "scan_roots": [str(project.scan_root)]}),
        encoding="utf-8",
    )
    return Preferences(prefs_file)


def _w6_client(
    project,
    handler,
    *,
    receptor: ReceptorEndpoint | None = ReceptorEndpoint(RUNNER_BASE, RUNNER_TOKEN),
) -> TestClient:
    settings = Settings(service_id="w6-test", workspaces={}, access_token=TOKEN, receptor=receptor)
    app = FastAPI()
    app.include_router(
        create_w6_runner_router(
            settings,
            preferences=_prefs_for(project),
            runner_transport=httpx2.MockTransport(handler) if handler is not None else None,
        )
    )
    return TestClient(app)


def test_app_w6_routes_require_auth_and_report_unconfigured(project, monkeypatch):
    prefs = _prefs_for(project)
    monkeypatch.setenv("BIOHARNESS_WEB_UI_PREFERENCES", str(prefs.file))
    settings = Settings(service_id="w6-app-test", workspaces={}, access_token=TOKEN, receptor=None)
    client = TestClient(create_app(settings))

    # Every W6 route rejects unauthenticated requests with 401
    assert client.post("/api/runner/runs", json={"mode": "chat", "user_message": "hi", "route": "r1"}).status_code == 401
    assert client.post("/api/runner/runs/run-1/continue", json={"user_message": "next"}).status_code == 401
    assert client.get("/api/runner/runs/run-1").status_code == 401
    assert client.post("/api/runner/runs/run-1/interrupt").status_code == 401
    assert client.get("/api/runner/runs/run-1/events").status_code == 401
    assert client.get("/api/runner/conversations/conv-1/events").status_code == 401
    assert client.get("/api/runner/conversations/conv-1/ledger").status_code == 401
    assert client.get("/api/runner/sources", params={"conversation_id": "conv-1", "ref": "{}"}).status_code == 401

    # Authenticated requests return 503 RUNNER_UNCONFIGURED when receptor is absent
    r_start = client.post(
        "/api/runner/runs",
        headers={**AUTH, "Idempotency-Key": "idem-unconf-1"},
        json={"mode": "chat", "user_message": "hi", "route": "r1"},
    )
    assert r_start.status_code == 503
    assert r_start.json()["detail"]["code"] == "RUNNER_UNCONFIGURED"
    assert client.get("/api/runner/runs/run-1", headers=AUTH).status_code == 503
    assert client.get("/api/runner/conversations/conv-1/ledger", headers=AUTH).status_code == 503


def test_start_run_chat_happy_path_idempotent_replay_and_conflict(project):
    calls: list[dict[str, Any]] = []

    def handler(request: httpx2.Request):
        assert request.headers["authorization"] == f"Bearer {RUNNER_TOKEN}"
        assert request.url.path == "/v1/runs/start"
        body = json.loads(request.content)
        key = request.headers["idempotency-key"]
        calls.append({"key": key, "body": body})
        if key == "idem-replay":
            return httpx2.Response(
                200,
                json={
                    "run_id": "run-abc",
                    "conversation_id": "conv-abc",
                    "state": "accepted",
                    "duplicate": True,
                    "run_state": "FINISHED",
                },
            )
        if key == "idem-conflict":
            return httpx2.Response(
                409,
                json={"ok": False, "error": "unconfirmed prior intake; inspect ledger before retrying"},
            )
        return httpx2.Response(
            202,
            json={
                "run_id": "run-abc",
                "conversation_id": "conv-abc",
                "state": "accepted",
                "duplicate": False,
            },
        )

    client = _w6_client(project, handler)

    r1 = client.post(
        "/api/runner/runs",
        headers={"Idempotency-Key": "idem-fresh"},
        json={"mode": "chat", "user_message": "Explain motif conservation", "route": "research-main", "thinking": "high"},
    )
    assert r1.status_code == 202, r1.text
    assert r1.headers["cache-control"] == "no-store"
    body1 = r1.json()
    assert body1["source"] == {"owner": "bioharness-receptor", "interface": "POST /v1/runs/start"}
    assert body1["data"]["run_id"] == "run-abc"
    assert body1["data"]["duplicate"] is False
    assert calls[0]["body"] == {
        "mode": "chat",
        "user_message": "Explain motif conservation",
        "route": "research-main",
        "save_t3": True,
        "thinking": "high",
    }

    # Replay preserves 200 status and duplicate metadata
    r2 = client.post(
        "/api/runner/runs",
        headers={"Idempotency-Key": "idem-replay"},
        json={"mode": "chat", "user_message": "Explain motif conservation", "route": "research-main"},
    )
    assert r2.status_code == 200
    assert r2.json()["data"]["duplicate"] is True
    assert r2.json()["data"]["run_state"] == "FINISHED"

    # 409 conflict passes through verbatim owner error
    r3 = client.post(
        "/api/runner/runs",
        headers={"Idempotency-Key": "idem-conflict"},
        json={"mode": "chat", "user_message": "Explain motif conservation", "route": "research-main"},
    )
    assert r3.status_code == 409
    assert r3.json()["detail"]["code"] == "RUNNER_REFUSED"
    assert "inspect ledger" in r3.json()["detail"]["owner"]["error"]


def test_start_run_validation_scan_roots_and_o9_attachments_refusal(project, tmp_path):
    upstream_called = 0

    def handler(request: httpx2.Request):
        nonlocal upstream_called
        upstream_called += 1
        body = json.loads(request.content)
        return httpx2.Response(
            202,
            json={
                "run_id": "run-res-1",
                "conversation_id": "conv-res-1",
                "state": "accepted",
                "duplicate": False,
                "echo_cell": body["cell_id"],
            },
        )

    client = _w6_client(project, handler)

    # Missing Idempotency-Key
    r_nokey = client.post(
        "/api/runner/runs",
        json={"mode": "chat", "user_message": "hi", "route": "r1"},
    )
    assert r_nokey.status_code == 422
    assert r_nokey.json()["detail"]["code"] == "IDEMPOTENCY_KEY_REQUIRED"

    # Header vs body Idempotency-Key conflict
    r_mismatch = client.post(
        "/api/runner/runs",
        headers={"Idempotency-Key": "key-a"},
        json={"mode": "chat", "user_message": "hi", "route": "r1", "idempotency_key": "key-b"},
    )
    assert r_mismatch.status_code == 422
    assert r_mismatch.json()["detail"]["code"] == "IDEMPOTENCY_KEY_CONFLICT"

    # Non-empty attachments rejected per O-9 before touching Receptor
    r_att = client.post(
        "/api/runner/runs",
        headers={"Idempotency-Key": "key-att"},
        json={"mode": "chat", "user_message": "hi", "route": "r1", "attachments": [{"name": "a.fasta"}]},
    )
    assert r_att.status_code == 422
    assert r_att.json()["detail"]["code"] == "ATTACHMENTS_UNSUPPORTED_O9"

    # Chat mode cannot carry scientific scope
    r_chat_scope = client.post(
        "/api/runner/runs",
        headers={"Idempotency-Key": "key-chat-scope"},
        json={
            "mode": "chat",
            "user_message": "hi",
            "route": "r1",
            "project_root": str(project.root),
            "cell_id": project.entry_cell_id,
        },
    )
    assert r_chat_scope.status_code == 422
    assert r_chat_scope.json()["detail"]["code"] == "CHAT_SCOPE_FORBIDDEN"

    # Research mode outside scan_roots -> 403
    outside = tmp_path / "outside-project"
    outside.mkdir()
    r_out = client.post(
        "/api/runner/runs",
        headers={"Idempotency-Key": "key-out"},
        json={
            "mode": "research",
            "user_message": "Analyze dataset",
            "route": "r1",
            "project_root": str(outside),
            "cell_id": project.entry_cell_id,
        },
    )
    assert r_out.status_code == 403
    assert r_out.json()["detail"]["code"] == "OUTSIDE_SCAN_ROOTS"

    # Symlink inside scan_root pointing outside -> 403
    escape = project.scan_root / "escape-link"
    escape.symlink_to(outside)
    r_sym = client.post(
        "/api/runner/runs",
        headers={"Idempotency-Key": "key-sym"},
        json={
            "mode": "research",
            "user_message": "Analyze dataset",
            "route": "r1",
            "project_root": str(escape),
            "cell_id": project.entry_cell_id,
        },
    )
    assert r_sym.status_code == 403
    assert r_sym.json()["detail"]["code"] == "OUTSIDE_SCAN_ROOTS"

    # Subdirectory inside a Project (not root) -> 422 NOT_A_PROJECT_ROOT
    subdir = project.root / "nested-dir"
    subdir.mkdir()
    r_sub = client.post(
        "/api/runner/runs",
        headers={"Idempotency-Key": "key-sub"},
        json={
            "mode": "research",
            "user_message": "Analyze dataset",
            "route": "r1",
            "project_root": str(subdir),
            "cell_id": project.entry_cell_id,
        },
    )
    assert r_sub.status_code == 422
    assert r_sub.json()["detail"]["code"] == "NOT_A_PROJECT_ROOT"

    # Invalid cell_id with traversal -> 422 INVALID_IDENTIFIER
    r_bad_cell = client.post(
        "/api/runner/runs",
        headers={"Idempotency-Key": "key-bad-cell"},
        json={
            "mode": "research",
            "user_message": "Analyze dataset",
            "route": "r1",
            "project_root": str(project.root),
            "cell_id": "../escape",
        },
    )
    assert r_bad_cell.status_code == 422
    assert r_bad_cell.json()["detail"]["code"] == "INVALID_IDENTIFIER"
    assert upstream_called == 0

    # Valid Project root inside scan_roots succeeds and reaches Receptor
    r_ok = client.post(
        "/api/runner/runs",
        headers={"Idempotency-Key": "key-ok"},
        json={
            "mode": "research",
            "user_message": "Analyze motif evolution",
            "route": "r1",
            "project_root": str(project.root),
            "cell_id": project.entry_cell_id,
            "request_id": "sci-123456",
        },
    )
    assert r_ok.status_code == 202, r_ok.text
    assert upstream_called == 1
    assert r_ok.json()["data"]["run_id"] == "run-res-1"


def test_continue_status_and_interrupt_routes(project):
    seen: list[tuple[str, str, dict[str, Any] | None]] = []

    def handler(request: httpx2.Request):
        payload = json.loads(request.content) if request.content else None
        seen.append((request.method, request.url.path, payload))
        if request.url.path == "/v1/runs/continue":
            assert request.headers["idempotency-key"] == "idem-cont-1"
            return httpx2.Response(
                202,
                json={"run_id": "run-2", "conversation_id": "conv-1", "state": "accepted", "duplicate": False},
            )
        if request.url.path == "/v1/runs/run-2":
            return httpx2.Response(
                200,
                json={
                    "run": {"id": "run-2", "conversation_id": "conv-1", "state": "RUNNING", "cancel_requested": 0},
                    "conversation_id": "conv-1",
                    "request_id": "sci-123",
                    "organization": None,
                    "organization_native_capability": None,
                },
            )
        if request.url.path == "/v1/runs/run-2/interrupt":
            return httpx2.Response(
                200,
                json={"run_id": "run-2", "cancel_requested": True, "state": "cancellation_requested"},
            )
        return httpx2.Response(404, json={"ok": False, "error": "unknown run"})

    client = _w6_client(project, handler)

    # Whitespace-only continue message is rejected (no implicit replay)
    r_blank = client.post(
        "/api/runner/runs/run-1/continue",
        headers={"Idempotency-Key": "idem-blank"},
        json={"user_message": "   "},
    )
    assert r_blank.status_code == 422
    assert r_blank.json()["detail"]["code"] == "EMPTY_MESSAGE"

    # Invalid identifier with traversal is rejected before contacting Receptor
    r_bad_id = client.get("/api/runner/runs/..bad")
    assert r_bad_id.status_code == 422
    assert r_bad_id.json()["detail"]["code"] == "INVALID_IDENTIFIER"

    # Continue happy path
    r_cont = client.post(
        "/api/runner/runs/run-1/continue",
        headers={"Idempotency-Key": "idem-cont-1"},
        json={"user_message": "Proceed with hypothesis B", "conversation_id": "conv-1"},
    )
    assert r_cont.status_code == 202, r_cont.text
    assert r_cont.json()["data"]["run_id"] == "run-2"
    assert seen[0] == (
        "POST",
        "/v1/runs/continue",
        {"run_id": "run-1", "user_message": "Proceed with hypothesis B", "conversation_id": "conv-1"},
    )

    # Status happy path + 404 passthrough
    r_stat = client.get("/api/runner/runs/run-2")
    assert r_stat.status_code == 200
    assert r_stat.json()["data"]["run"]["state"] == "RUNNING"
    assert client.get("/api/runner/runs/run-missing").status_code == 404

    # Interrupt happy path
    r_int = client.post("/api/runner/runs/run-2/interrupt")
    assert r_int.status_code == 200
    assert r_int.json()["data"]["cancel_requested"] is True
    assert r_int.json()["data"]["state"] == "cancellation_requested"


def test_sse_events_passthrough_resume_and_handshake_errors(project):
    captured: list[dict[str, Any]] = []

    def handler(request: httpx2.Request):
        captured.append(
            {
                "path": request.url.path,
                "params": dict(request.url.params),
                "last_event_id": request.headers.get("last-event-id"),
            }
        )
        if request.url.params.get("run_id") == "run-missing":
            return httpx2.Response(404, json={"ok": False, "error": "unknown run"})
        if request.url.params.get("run_id") == "run-leak":
            body = (
                'id: 1\nevent: model.delta\ndata: {"seq":1,"text":"ok"}\n\n'
                f'id: 2\nevent: model.delta\ndata: {{"seq":2,"text":"{RUNNER_TOKEN}"}}\n\n'
            ).encode("utf-8")
            return httpx2.Response(200, headers={"content-type": "text/event-stream"}, content=body)
        sse_body = (
            'id: 4\nevent: model.delta\ndata: {"seq":4,"type":"model.delta","data":{"text":"hello"}}\n\n'
            'id: 5\nevent: run.ended\ndata: {"seq":5,"type":"run.ended","data":{"reason":"FINISHED","request_open":null}}\n\n'
        ).encode("utf-8")
        return httpx2.Response(200, headers={"content-type": "text/event-stream"}, content=sse_body)

    client = _w6_client(project, handler)

    # Handshake 404 returns real HTTP 404 JSON, not 200 text/event-stream
    r_404 = client.get("/api/runner/runs/run-missing/events")
    assert r_404.status_code == 404
    assert r_404.json()["detail"]["code"] == "RUNNER_REFUSED"

    # Invalid Last-Event-ID rejected with 422
    r_bad_lei = client.get("/api/runner/runs/run-1/events", headers={"Last-Event-ID": "not-a-number"})
    assert r_bad_lei.status_code == 422
    assert r_bad_lei.json()["detail"]["code"] == "INVALID_LAST_EVENT_ID"

    # Run SSE passthrough with Last-Event-ID and after_seq
    r_sse = client.get(
        "/api/runner/runs/run-1/events?after_seq=3",
        headers={"Last-Event-ID": "3"},
    )
    assert r_sse.status_code == 200
    assert r_sse.headers["content-type"].startswith("text/event-stream")
    assert r_sse.headers["x-accel-buffering"] == "no"
    assert "event: model.delta" in r_sse.text
    assert "event: run.ended" in r_sse.text
    assert captured[-1] == {
        "path": "/v1/events",
        "params": {"run_id": "run-1", "after_seq": "3"},
        "last_event_id": "3",
    }

    # Conversation SSE route forwards conversation_id
    r_conv_sse = client.get("/api/runner/conversations/conv-9/events", headers={"Last-Event-ID": "10"})
    assert r_conv_sse.status_code == 200
    assert captured[-1] == {
        "path": "/v1/events",
        "params": {"conversation_id": "conv-9"},
        "last_event_id": "10",
    }

    # Credential reflection inside SSE stream withholds token and emits error event
    r_leak = client.get("/api/runner/runs/run-leak/events")
    assert r_leak.status_code == 200
    assert RUNNER_TOKEN not in r_leak.text
    assert "RUNNER_CREDENTIAL_REFLECTED" in r_leak.text


@pytest.mark.anyio
async def test_sse_disconnect_closes_stream_without_calling_interrupt(project):
    requested_paths: list[str] = []
    stream_closed = False

    class _SlowEventStream(httpx2.AsyncByteStream):
        async def __aiter__(self):
            yield b'id: 1\nevent: run.started\ndata: {"seq":1,"type":"run.started"}\n\n'
            yield b'id: 2\nevent: model.delta\ndata: {"seq":2,"type":"model.delta","data":{"text":"chunk"}}\n\n'

        async def aclose(self):
            nonlocal stream_closed
            stream_closed = True

    def handler(request: httpx2.Request):
        requested_paths.append(f"{request.method} {request.url.path}")
        return httpx2.Response(
            200,
            headers={"content-type": "text/event-stream"},
            stream=_SlowEventStream(),
        )

    settings = Settings(
        service_id="w6-disconnect-test",
        workspaces={},
        access_token=TOKEN,
        receptor=ReceptorEndpoint(RUNNER_BASE, RUNNER_TOKEN),
    )
    proxy = RunnerReader(settings, preferences=_prefs_for(project), transport=httpx2.MockTransport(handler))
    stream = await proxy.open_event_stream(run_id="run-live-1")
    first_line = await anext(stream)
    assert first_line == "id: 1\n"
    # Simulate downstream browser disconnect by closing generator early
    await stream.aclose()
    assert stream_closed is True
    assert requested_paths == ["GET /v1/events"]
    assert not any("interrupt" in item for item in requested_paths)


def test_ledger_scan_roots_confinement_and_sources_safety(project, tmp_path):
    outside = tmp_path / "outside-ledger-project"
    outside.mkdir()

    def handler(request: httpx2.Request):
        if request.url.path == "/v1/ledger":
            cid = request.url.params["conversation_id"]
            if cid == "conv-outside":
                return httpx2.Response(
                    200,
                    json={
                        "conversation": {"id": cid, "mode": "research", "project_root": str(outside), "cell_id": "cell-x"},
                        "runs": [],
                        "operations": [],
                        "events": [],
                        "next_seq": 0,
                    },
                )
            if cid == "conv-outside-ws":
                return httpx2.Response(
                    200,
                    json={
                        "conversation": {"id": cid, "mode": "legacy", "workspace": str(outside), "project_root": None},
                        "runs": [],
                        "operations": [],
                        "events": [],
                        "next_seq": 0,
                    },
                )
            if cid == "conv-leak":
                return httpx2.Response(200, json={"conversation": {"id": cid, "note": RUNNER_TOKEN}})
            return httpx2.Response(
                200,
                json={
                    "conversation": {"id": cid, "mode": "research", "project_root": str(project.root), "cell_id": project.entry_cell_id},
                    "runs": [{"id": "run-1", "state": "FINISHED"}],
                    "operations": [],
                    "events": [{"seq": 1, "type": "run.started", "data": {}}],
                    "next_seq": 1,
                },
            )
        if request.url.path == "/v1/sources":
            ref = json.loads(request.url.params["ref"])
            if ref.get("kind") == "html":
                return httpx2.Response(
                    200,
                    content=b"<script>alert(1)</script>",
                    headers={
                        "content-type": "text/html; charset=utf-8",
                        "X-BH-Source-SHA256": "a" * 64,
                        "X-BH-Next-Offset": "25",
                        "X-BH-Complete": "true",
                    },
                )
            if ref.get("kind") == "leak":
                return httpx2.Response(
                    200,
                    content=f"secret={RUNNER_TOKEN}".encode("utf-8"),
                    headers={"content-type": "text/plain"},
                )
            return httpx2.Response(
                200,
                content=b'{"ok":true}',
                headers={
                    "content-type": "application/json",
                    "X-BH-Source-SHA256": "b" * 64,
                    "X-BH-Next-Offset": "11",
                    "X-BH-Complete": "true",
                },
            )
        return httpx2.Response(404, json={"ok": False, "error": "not found"})

    client = _w6_client(project, handler)

    # Authorized research ledger succeeds
    r_ok = client.get("/api/runner/conversations/conv-in/ledger?after_seq=0")
    assert r_ok.status_code == 200, r_ok.text
    assert r_ok.json()["data"]["next_seq"] == 1

    # Ledger for conversation outside scan_roots is refused (403)
    r_out = client.get("/api/runner/conversations/conv-outside/ledger")
    assert r_out.status_code == 403
    assert r_out.json()["detail"]["code"] == "OUTSIDE_SCAN_ROOTS"

    # Legacy ledger with workspace outside scan_roots is also refused (403)
    r_out_ws = client.get("/api/runner/conversations/conv-outside-ws/ledger")
    assert r_out_ws.status_code == 403
    assert r_out_ws.json()["detail"]["code"] == "OUTSIDE_SCAN_ROOTS"

    # Ledger credential reflection fails closed
    r_leak = client.get("/api/runner/conversations/conv-leak/ledger")
    assert r_leak.status_code == 502
    assert r_leak.json()["detail"]["code"] == "RUNNER_CREDENTIAL_REFLECTED"

    # Source passthrough preserves headers & bytes
    r_src = client.get(
        "/api/runner/sources",
        params={"conversation_id": "conv-in", "ref": json.dumps({"operation_id": "op-1"}), "offset": 0, "page_size": 1024},
    )
    assert r_src.status_code == 200
    assert r_src.content == b'{"ok":true}'
    assert r_src.headers["x-bh-source-sha256"] == "b" * 64
    assert r_src.headers["x-bh-next-offset"] == "11"
    assert r_src.headers["x-bh-complete"] == "true"
    assert r_src.headers["x-content-type-options"] == "nosniff"

    # Active HTML media type is neutralized to text/plain
    r_html = client.get(
        "/api/runner/sources",
        params={"conversation_id": "conv-in", "ref": json.dumps({"kind": "html"})},
    )
    assert r_html.status_code == 200
    assert r_html.headers["content-type"].startswith("text/plain")

    # Source credential reflection fails closed
    r_src_leak = client.get(
        "/api/runner/sources",
        params={"conversation_id": "conv-in", "ref": json.dumps({"kind": "leak"})},
    )
    assert r_src_leak.status_code == 502
    assert r_src_leak.json()["detail"]["code"] == "RUNNER_CREDENTIAL_REFLECTED"

    # Invalid JSON ref returns 422
    r_bad_ref = client.get(
        "/api/runner/sources",
        params={"conversation_id": "conv-in", "ref": "not-json"},
    )
    assert r_bad_ref.status_code == 422
    assert r_bad_ref.json()["detail"]["code"] == "INVALID_SOURCE_REF"


def test_d9_private_path_and_unreachable_guards(project):
    def handler(request: httpx2.Request):
        if request.url.path == "/v1/runs/run-path-in-body":
            return httpx2.Response(
                200,
                json={"run": {"id": "run-path-in-body", "reason": "failed at /srv/private/receptor/ledger.sqlite"}},
            )
        if request.url.path == "/v1/runs/run-path-in-error":
            return httpx2.Response(
                500,
                json={"ok": False, "error": f"cannot read {FILE_SCHEME}:///srv/private/secret.toml"},
            )
        if request.url.path == "/v1/runs/run-token-in-error":
            return httpx2.Response(
                500,
                json={"ok": False, "error": f"bad auth {RUNNER_TOKEN}"},
            )
        raise httpx2.ConnectError("connection refused")

    client = _w6_client(project, handler)

    # Host path in status response fails closed (D-9)
    r_path = client.get("/api/runner/runs/run-path-in-body")
    assert r_path.status_code == 502
    assert r_path.json()["detail"]["code"] == "RUNNER_PRIVATE_PATH_IN_RESPONSE"

    # Host path / file URI in upstream error body is stripped from detail.owner
    r_err_path = client.get("/api/runner/runs/run-path-in-error")
    assert r_err_path.status_code == 500
    assert "owner" not in r_err_path.json()["detail"]
    assert "/srv/private" not in r_err_path.text

    # Credential reflection in error body fails closed
    r_err_tok = client.get("/api/runner/runs/run-token-in-error")
    assert r_err_tok.status_code == 502
    assert r_err_tok.json()["detail"]["code"] == "RUNNER_CREDENTIAL_REFLECTED"
    assert RUNNER_TOKEN not in r_err_tok.text

    # Unreachable Receptor maps to 502 RUNNER_UNREACHABLE
    r_down = client.get("/api/runner/runs/run-down")
    assert r_down.status_code == 502
    assert r_down.json()["detail"]["code"] == "RUNNER_UNREACHABLE"
