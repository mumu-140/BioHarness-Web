"""End-to-end Slice W6-A contract tests against real bioharness-receptor + FunctionModel.

Exercises the real FastAPI Web BFF (/api/runner/*) over loopback TCP against a
live bioharness-receptor headless server backed by pydantic-ai's FunctionModel
(zero external API keys, zero artificial quotas or timeouts per tests/README.md).

Research and interrupt scenarios also require public ``bioharness-host`` and
``bh-project`` CLIs on PATH and skip explicitly when absent rather than faking
owner behavior.
"""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager, contextmanager
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import shutil
import socket
import threading
import time
from typing import Any, AsyncIterator, Callable
from urllib.parse import quote

import pytest
from fastapi.testclient import TestClient

pytest.importorskip("bioharness_projects", reason="public bioharness_projects library is not installed")
pytest.importorskip("bioharness_receptor", reason="public bioharness_receptor package is not installed")
pytest.importorskip("pydantic_ai", reason="pydantic_ai FunctionModel is not installed")

from pydantic_ai.messages import ToolCallPart  # noqa: E402
from pydantic_ai.models.function import (  # noqa: E402
    AgentInfo,
    DeltaToolCall,
    DeltaToolCalls,
    FunctionModel,
)
import uvicorn  # noqa: E402

import bioharness_receptor.headless as receptor_headless  # noqa: E402
from bioharness_web.app import create_app  # noqa: E402
from bioharness_web.settings import ReceptorEndpoint, Settings  # noqa: E402
from support.w1_projects import build_project  # noqa: E402

WEB_TOKEN = "w6-contract-web-token-0123456789"
WEB_AUTH = {"Authorization": f"Bearer {WEB_TOKEN}"}
RECEPTOR_TOKEN = "w6-contract-receptor-token-0123456789"
LOOPBACK_HOST = "127.0.0.1"
SCHEME = "http"

CORE_CLI = shutil.which("bioharness-host")
PROJECT_CLI = shutil.which("bh-project")
REQUIRES_REAL_OWNERS = pytest.mark.skipif(
    not (CORE_CLI and PROJECT_CLI),
    reason="public bioharness-host and bh-project CLIs are not installed on PATH",
)

SYNTHETIC_PLAN = {
    "question_type": "ANALYZE",
    "objective": "Compare callable denominators on a synthetic 8-gene table",
    "requirements": ["Report motif-positive/callable with uncallable rows omitted"],
    "steps": [
        {
            "id": "S1",
            "kind": "ANALYSIS",
            "objective": "Count callable gene records in synthetic counts.tsv",
            "serves": ["R1"],
            "why": "Avoid denominator bias from uncallable rows",
            "method": "Synthetic TSV count",
            "deliverable": "GRF 2/3 and ERF 1/3 callable summary",
            "check": "Verify all synthetic rows are accounted for",
        }
    ],
}


class _ContractFunctionModel(FunctionModel):
    """Real pydantic-ai FunctionModel that stamps finish_reason on completion."""

    @asynccontextmanager
    async def request_stream(
        self,
        messages,
        model_settings,
        model_request_parameters,
        run_context=None,
    ):
        async with super().request_stream(
            messages, model_settings, model_request_parameters, run_context
        ) as response:
            orig_get = response._get_event_iterator

            async def _stamped_iter():
                async for event in orig_get():
                    yield event
                parts = response._parts_manager.get_parts()
                reason = "tool_call" if any(isinstance(p, ToolCallPart) for p in parts) else "stop"
                response.finish_reason = reason
                response.provider_details = {"finish_reason": reason}

            response._get_event_iterator = _stamped_iter
            yield response


class _FunctionModelRoutesProxy:
    """Wraps loaded bioharness_model_api Routes while binding open_model to FunctionModel."""

    def __init__(self, inner: Any, model: FunctionModel):
        self._inner = inner
        self._model = model

    @property
    def routes(self):
        return self._inner.routes

    def route(self, name: str, kind: str = "chat"):
        return self._inner.route(name, kind)

    @asynccontextmanager
    async def open_model(self, name: str):
        self._inner.route(name, "chat")
        yield self._model


@dataclass
class _LiveStack:
    client: TestClient
    project: Any
    receptor_url: str


@contextmanager
def _live_receptor_and_web(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    stream_function: Callable[..., AsyncIterator[str | DeltaToolCalls]],
    *,
    request_id: str | None = None,
):
    project = build_project(tmp_path / "proj-area", request_id=request_id)
    private_dir = tmp_path / "receptor-private"
    private_dir.mkdir(mode=0o700)

    key_file = private_dir / "synthetic-key"
    key_file.write_text("synthetic-unused-key\n", encoding="utf-8")
    key_file.chmod(0o600)

    routes_file = private_dir / "routes.toml"
    routes_file.write_text(
        'schema_version = 1\n'
        '[routes.contract]\n'
        'protocol = "openai"\n'
        'model = "function-contract-model"\n'
        f'base_url = "{SCHEME}://{LOOPBACK_HOST}:1/v1"\n'
        f'api_key_file = "{key_file}"\n',
        encoding="utf-8",
    )
    routes_file.chmod(0o600)

    token_file = private_dir / "receptor.token"
    token_file.write_text(RECEPTOR_TOKEN + "\n", encoding="utf-8")
    token_file.chmod(0o600)

    ledger_path = private_dir / "ledger.sqlite3"
    real_load_routes = receptor_headless.load_routes
    fn_model = _ContractFunctionModel(stream_function=stream_function)

    def _patched_load_routes(path: Path):
        return _FunctionModelRoutesProxy(real_load_routes(path), fn_model)

    monkeypatch.setattr(receptor_headless, "load_routes", _patched_load_routes)
    monkeypatch.setenv("NO_PROXY", f"{LOOPBACK_HOST},localhost")
    monkeypatch.setenv("no_proxy", f"{LOOPBACK_HOST},localhost")
    monkeypatch.setenv("BIOHARNESS_WEB_UI_PREFERENCES", str(project.preferences_file))

    receptor_app = receptor_headless.create_app(
        ledger_path=ledger_path,
        routes_path=routes_file,
        token_file=token_file,
        project_cli=PROJECT_CLI,
        core_cli=CORE_CLI,
    )

    with socket.socket() as sock:
        sock.bind((LOOPBACK_HOST, 0))
        port = sock.getsockname()[1]

    server = uvicorn.Server(
        uvicorn.Config(
            receptor_app,
            host=LOOPBACK_HOST,
            port=port,
            log_level="error",
            lifespan="on",
        )
    )
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        assert thread.is_alive(), "Receptor loopback server exited before starting"
        time.sleep(0.02)

    receptor_url = f"{SCHEME}://{LOOPBACK_HOST}:{port}"
    settings = Settings(
        service_id="w6-contract-web",
        workspaces={},
        access_token=WEB_TOKEN,
        core_cli=CORE_CLI or "bioharness-host",
        receptor=ReceptorEndpoint(receptor_url, RECEPTOR_TOKEN),
    )
    web_app = create_app(settings)
    try:
        with TestClient(web_app) as client:
            yield _LiveStack(client=client, project=project, receptor_url=receptor_url)
    finally:
        server.should_exit = True
        thread.join()


def _wait_run_terminal(client: TestClient, run_id: str) -> dict[str, Any]:
    while True:
        reply = client.get(f"/api/runner/runs/{run_id}", headers=WEB_AUTH)
        assert reply.status_code == 200, reply.text
        data = reply.json()["data"]
        if data["run"]["state"] != "RUNNING":
            return data
        time.sleep(0.03)


def _parse_sse(raw: str) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    block: dict[str, str] = {}
    for line in raw.splitlines():
        if not line:
            if block:
                events.append(
                    {
                        "id": int(block["id"]) if "id" in block else None,
                        "event": block.get("event"),
                        "data": json.loads(block["data"]) if "data" in block else None,
                    }
                )
                block = {}
            continue
        if ":" in line:
            key, val = line.split(":", 1)
            block[key.strip()] = val.lstrip()
    if block:
        events.append(
            {
                "id": int(block["id"]) if "id" in block else None,
                "event": block.get("event"),
                "data": json.loads(block["data"]) if "data" in block else None,
            }
        )
    return events


def test_w6_contract_chat_start_sse_continue_and_ledger(tmp_path, monkeypatch):
    turn_counter = {"n": 0}

    async def chat_stream(messages, _info: AgentInfo):
        turn_counter["n"] += 1
        n = turn_counter["n"]
        yield f"Turn {n} "
        yield "synthetic answer."

    with _live_receptor_and_web(tmp_path, monkeypatch, chat_stream) as stack:
        client = stack.client

        # /api/runner/info returns D-9 safe metadata from live Receptor
        info = client.get("/api/runner/info", headers=WEB_AUTH)
        assert info.status_code == 200, info.text
        info_body = info.json()
        assert info_body["projection"] == {"kind": "browser_safe_metadata"}
        assert info_body["data"]["routes"] == [
            {"name": "contract", "protocol": "openai", "model": "function-contract-model"}
        ]
        assert info_body["data"]["capabilities"]["events_sse"] is True

        # Start chat turn 1 and verify idempotent replay returns 200 with same run_id
        payload1 = {"mode": "chat", "route": "contract", "user_message": "Summarize motif conservation"}
        r_start = client.post(
            "/api/runner/runs",
            headers={**WEB_AUTH, "Idempotency-Key": "contract-chat-turn-1"},
            json=payload1,
        )
        assert r_start.status_code == 202, r_start.text
        run1 = r_start.json()["data"]["run_id"]
        conv_id = r_start.json()["data"]["conversation_id"]

        r_replay = client.post(
            "/api/runner/runs",
            headers={**WEB_AUTH, "Idempotency-Key": "contract-chat-turn-1"},
            json=payload1,
        )
        assert r_replay.status_code == 200, r_replay.text
        assert r_replay.json()["data"]["duplicate"] is True
        assert r_replay.json()["data"]["run_id"] == run1

        # Wait for turn 1 completion and verify SSE event stream through Web BFF
        status1 = _wait_run_terminal(client, run1)
        assert status1["run"]["state"] == "FINISHED", status1

        sse1 = client.get(f"/api/runner/runs/{run1}/events", headers=WEB_AUTH)
        assert sse1.status_code == 200
        assert sse1.headers["content-type"].startswith("text/event-stream")
        events1 = _parse_sse(sse1.text)
        types1 = [e["event"] for e in events1]
        assert "run.started" in types1
        assert "model.delta" in types1
        assert "assistant.message" in types1
        assert "run.ended" in types1
        ended1 = next(e["data"] for e in events1 if e["event"] == "run.ended")
        assert ended1["data"]["reason"] == "FINISHED"
        assert ended1["data"]["request_open"] is None

        # Continue conversation with turn 2
        r_cont = client.post(
            f"/api/runner/runs/{run1}/continue",
            headers={**WEB_AUTH, "Idempotency-Key": "contract-chat-turn-2"},
            json={"conversation_id": conv_id, "user_message": "Retain negative controls as well"},
        )
        assert r_cont.status_code == 202, r_cont.text
        run2 = r_cont.json()["data"]["run_id"]
        assert run2 != run1

        status2 = _wait_run_terminal(client, run2)
        assert status2["run"]["state"] == "FINISHED", status2

        ledger = client.get(f"/api/runner/conversations/{conv_id}/ledger", headers=WEB_AUTH)
        assert ledger.status_code == 200, ledger.text
        ledger_data = ledger.json()["data"]
        assert ledger_data["conversation"]["mode"] == "chat"
        assert len(ledger_data["runs"]) == 2
        assistant_msgs = [e["data"]["text"] for e in ledger_data["events"] if e["type"] == "assistant.message"]
        assert assistant_msgs == ["Turn 1 synthetic answer.", "Turn 2 synthetic answer."]


def test_w6_contract_sse_disconnect_does_not_cancel_and_resumes_via_last_event_id(tmp_path, monkeypatch):
    first_chunk_emitted = threading.Event()
    release_second_chunk = threading.Event()

    async def gated_stream(messages, _info: AgentInfo):
        first_chunk_emitted.set()
        yield "Part-1 "
        while not release_second_chunk.is_set():
            await asyncio.sleep(0.02)
        yield "Part-2 complete."

    with _live_receptor_and_web(tmp_path, monkeypatch, gated_stream) as stack:
        client = stack.client
        r_start = client.post(
            "/api/runner/runs",
            headers={**WEB_AUTH, "Idempotency-Key": "contract-sse-disconnect-1"},
            json={"mode": "chat", "route": "contract", "user_message": "Run must survive SSE disconnect"},
        )
        assert r_start.status_code == 202, r_start.text
        run_id = r_start.json()["data"]["run_id"]
        conv_id = r_start.json()["data"]["conversation_id"]

        # Open SSE stream through Web BFF, read until first model.delta, then disconnect early
        seen_seq: int | None = None
        seen_first_delta = False
        with client.stream("GET", f"/api/runner/runs/{run_id}/events", headers=WEB_AUTH) as resp:
            assert resp.status_code == 200
            for line in resp.iter_lines():
                if line.startswith("id: "):
                    seen_seq = int(line[4:].strip())
                elif line == "event: model.delta":
                    seen_first_delta = True
                    break

        assert first_chunk_emitted.is_set()
        assert seen_first_delta is True
        assert seen_seq is not None

        # Let Receptor finish after downstream browser disconnected
        release_second_chunk.set()
        terminal = _wait_run_terminal(client, run_id)
        assert terminal["run"]["state"] == "FINISHED", terminal

        # Reconnect with Last-Event-ID and verify missed events arrive without repeating earlier ones
        resumed = client.get(
            f"/api/runner/runs/{run_id}/events",
            headers={**WEB_AUTH, "Last-Event-ID": str(seen_seq)},
        )
        assert resumed.status_code == 200, resumed.text
        resumed_events = _parse_sse(resumed.text)
        resumed_types = [e["event"] for e in resumed_events]
        assert "run.started" not in resumed_types
        assert all(e["id"] > seen_seq for e in resumed_events if e["id"] is not None)
        assert "model.delta" in resumed_types
        assert "assistant.message" in resumed_types
        assert "run.ended" in resumed_types

        ledger = client.get(f"/api/runner/conversations/{conv_id}/ledger", headers=WEB_AUTH).json()["data"]
        final_msg = next(e["data"]["text"] for e in ledger["events"] if e["type"] == "assistant.message")
        assert final_msg == "Part-1 Part-2 complete."


@REQUIRES_REAL_OWNERS
def test_w6_contract_research_begin_link_plan_deliver_ledger_and_sources(tmp_path, monkeypatch):
    evidence_holder: dict[str, Path] = {}
    step_counter = {"n": 0}

    async def research_stream(messages, _info: AgentInfo):
        step_counter["n"] += 1
        turn = step_counter["n"]
        if turn == 1:
            yield {
                0: DeltaToolCall(
                    name="science_plan",
                    json_args=json.dumps({"plan": SYNTHETIC_PLAN}),
                    tool_call_id="call-plan-1",
                )
            }
        elif turn == 2:
            yield {
                0: DeltaToolCall(
                    name="science_submit",
                    json_args=json.dumps(
                        {
                            "step_id": "S1",
                            "summary": "GRF 2/3, ERF 1/3 callable from synthetic records",
                            "evidence": [{"path": str(evidence_holder["path"])}],
                            "method_used": "Synthetic grouped callable denominator count",
                            "parameters_used": {"unit": "gene", "uncallable": "excluded"},
                        }
                    ),
                    tool_call_id="call-submit-1",
                )
            }
        elif turn == 3:
            yield {
                0: DeltaToolCall(
                    name="science_deliver",
                    json_args=json.dumps(
                        {"answer": "GRF 2/3 callable, ERF 1/3 callable; synthetic fixture only."}
                    ),
                    tool_call_id="call-deliver-1",
                )
            }
        else:
            yield "Delivered synthetic callable denominator summary: GRF 2/3 and ERF 1/3."

    with _live_receptor_and_web(tmp_path, monkeypatch, research_stream, request_id=None) as stack:
        client = stack.client
        project = stack.project
        artifact = project.root / "counts.tsv"
        artifact.write_text("family\tgene\tstatus\nGRF\tg1\tpos\nGRF\tg2\tpos\nGRF\tg3\tneg\n", encoding="utf-8")
        evidence_holder["path"] = artifact

        # Start research run without request_id -> Receptor performs real science_begin + request.link
        r_start = client.post(
            "/api/runner/runs",
            headers={**WEB_AUTH, "Idempotency-Key": "contract-research-1"},
            json={
                "mode": "research",
                "route": "contract",
                "project_root": str(project.root),
                "cell_id": project.entry_cell_id,
                "user_message": "On synthetic genes, report motif-positive / callable.",
                "save_t3": True,
            },
        )
        assert r_start.status_code == 202, r_start.text
        run_id = r_start.json()["data"]["run_id"]
        conv_id = r_start.json()["data"]["conversation_id"]

        terminal = _wait_run_terminal(client, run_id)
        assert terminal["run"]["state"] == "FINISHED", terminal
        request_id = terminal["request_id"]
        assert isinstance(request_id, str) and request_id.startswith("sci-")

        # Verify SSE stream contains Core tool results, hook results, assistant message, and run.ended
        sse = client.get(f"/api/runner/runs/{run_id}/events", headers=WEB_AUTH)
        assert sse.status_code == 200
        events = _parse_sse(sse.text)
        core_tools = [
            e["data"]["data"]["tool"]
            for e in events
            if e["event"] == "tool.result" and e["data"]["data"].get("server") == "core"
        ]
        assert {"science_begin", "science_plan", "science_submit", "science_deliver", "science_now"} <= set(core_tools)
        assert any(e["event"] == "hook.result" for e in events)
        assert any(e["event"] == "assistant.message" for e in events)
        assert any(e["event"] == "run.ended" and e["data"]["data"]["reason"] == "FINISHED" for e in events)

        # Verify ledger read through Web BFF and fetch retained Core source bytes via /api/runner/sources
        ledger_resp = client.get(f"/api/runner/conversations/{conv_id}/ledger", headers=WEB_AUTH)
        assert ledger_resp.status_code == 200, ledger_resp.text
        ledger_data = ledger_resp.json()["data"]
        assert ledger_data["conversation"]["mode"] == "research"
        assert ledger_data["conversation"]["request_id"] == request_id

        deliver_event = next(
            e
            for e in ledger_data["events"]
            if e["type"] == "tool.result" and e["data"].get("tool") == "science_deliver"
        )
        source_ref = deliver_event["data"]["result_ref"]
        assert isinstance(source_ref, dict) and "sha256" in source_ref

        src_resp = client.get(
            "/api/runner/sources",
            headers=WEB_AUTH,
            params={
                "conversation_id": conv_id,
                "ref": json.dumps(source_ref, ensure_ascii=False, separators=(",", ":")),
            },
        )
        assert src_resp.status_code == 200, src_resp.text
        assert src_resp.headers["x-bh-source-sha256"] == source_ref["sha256"]
        assert src_resp.headers["x-bh-complete"] == "true"
        assert hashlib.sha256(src_resp.content).hexdigest() == source_ref["sha256"]
        deliver_payload = json.loads(src_resp.content)
        assert deliver_payload["ok"] is True
        assert deliver_payload["request_id"] == request_id

        # Cross-check authoritative Projects ownership and Core now through W1/W3 BFF routes
        encoded_root = quote(str(project.root), safe="")
        owner_resp = client.get(
            f"/api/projects/{encoded_root}/requests/{request_id}/owner",
            headers=WEB_AUTH,
        )
        assert owner_resp.status_code == 200, owner_resp.text
        assert owner_resp.json()["data"]["cell_id"] == project.entry_cell_id

        core_now = client.get(
            f"/api/requests/{request_id}",
            params={"root": str(project.root)},
            headers=WEB_AUTH,
        )
        assert core_now.status_code == 200, core_now.text
        core_data = core_now.json()["data"]
        assert core_data["phase"] == "DELIVERED"
        assert core_data["must_not_stop"] is False


@REQUIRES_REAL_OWNERS
def test_w6_contract_research_interrupt_preserves_open_core_request(tmp_path, monkeypatch):
    model_entered = threading.Event()

    async def stalling_research_stream(messages, _info: AgentInfo):
        model_entered.set()
        yield "Starting analysis..."
        await asyncio.Event().wait()

    with _live_receptor_and_web(tmp_path, monkeypatch, stalling_research_stream, request_id=None) as stack:
        client = stack.client
        project = stack.project

        r_start = client.post(
            "/api/runner/runs",
            headers={**WEB_AUTH, "Idempotency-Key": "contract-research-interrupt-1"},
            json={
                "mode": "research",
                "route": "contract",
                "project_root": str(project.root),
                "cell_id": project.entry_cell_id,
                "user_message": "Hold after begin so explicit interrupt can be verified.",
            },
        )
        assert r_start.status_code == 202, r_start.text
        run_id = r_start.json()["data"]["run_id"]
        conv_id = r_start.json()["data"]["conversation_id"]

        # Wait until Receptor has completed science_begin + request.link and entered the model turn
        while not model_entered.is_set():
            snap = client.get(f"/api/runner/runs/{run_id}", headers=WEB_AUTH).json()["data"]
            assert snap["run"]["state"] == "RUNNING", f"run exited before entering model: {snap}"
            time.sleep(0.02)

        r_int = client.post(f"/api/runner/runs/{run_id}/interrupt", headers=WEB_AUTH)
        assert r_int.status_code == 200, r_int.text
        assert r_int.json()["data"]["cancel_requested"] is True

        terminal = _wait_run_terminal(client, run_id)
        assert terminal["run"]["state"] == "INTERRUPTED", terminal
        request_id = terminal["request_id"]
        assert isinstance(request_id, str) and request_id.startswith("sci-")

        # Ledger settles in-flight operations as UNKNOWN (none left STARTED) and emits INTERRUPTED run.ended
        ledger_data = client.get(
            f"/api/runner/conversations/{conv_id}/ledger",
            headers=WEB_AUTH,
        ).json()["data"]
        assert all(op["state"] != "STARTED" for op in ledger_data["operations"])
        assert any(op["kind"] == "model" and op["state"] == "UNKNOWN" for op in ledger_data["operations"])
        ended = next(e for e in ledger_data["events"] if e["type"] == "run.ended")
        assert ended["data"]["reason"] == "INTERRUPTED"
        assert ended["data"]["request_open"] is None

        # Authoritative Core state remains OPEN (NEEDS_PLAN, must_not_stop=True, not delivered)
        core_now = client.get(
            f"/api/requests/{request_id}",
            params={"root": str(project.root)},
            headers=WEB_AUTH,
        )
        assert core_now.status_code == 200, core_now.text
        core_data = core_now.json()["data"]
        assert core_data["phase"] == "NEEDS_PLAN"
        assert core_data["must_not_stop"] is True


@REQUIRES_REAL_OWNERS
def test_w6_contract_research_stop_hook_no_progress_keeps_core_request_open(tmp_path, monkeypatch):
    attempts = {"n": 0}

    async def no_progress_stream(messages, _info: AgentInfo):
        attempts["n"] += 1
        yield f"Attempt {attempts['n']}: responding without calling Core science tools."

    with _live_receptor_and_web(tmp_path, monkeypatch, no_progress_stream, request_id=None) as stack:
        client = stack.client
        project = stack.project

        r_start = client.post(
            "/api/runner/runs",
            headers={**WEB_AUTH, "Idempotency-Key": "contract-research-noprogress-1"},
            json={
                "mode": "research",
                "route": "contract",
                "project_root": str(project.root),
                "cell_id": project.entry_cell_id,
                "user_message": "Verify R5-H stop hook block and fact-based no-progress termination.",
            },
        )
        assert r_start.status_code == 202, r_start.text
        run_id = r_start.json()["data"]["run_id"]
        conv_id = r_start.json()["data"]["conversation_id"]

        terminal = _wait_run_terminal(client, run_id)
        assert terminal["run"]["state"] == "FAILED", terminal
        assert attempts["n"] == 2
        request_id = terminal["request_id"]
        assert isinstance(request_id, str) and request_id.startswith("sci-")

        # SSE stream surfaces Receptor's stop.no_progress event and FAILED run.ended
        sse = client.get(f"/api/runner/runs/{run_id}/events", headers=WEB_AUTH)
        assert sse.status_code == 200, sse.text
        events = _parse_sse(sse.text)
        no_prog = [e for e in events if e["event"] == "stop.no_progress"]
        assert len(no_prog) == 1, events
        assert no_prog[0]["data"]["data"]["phase"] == "NEEDS_PLAN"
        ended = next(e for e in events if e["event"] == "run.ended")
        assert ended["data"]["data"]["reason"] == "FAILED"
        assert ended["data"]["data"]["request_open"] is None

        # Authoritative Core state remains OPEN (NEEDS_PLAN, must_not_stop=True)
        core_now = client.get(
            f"/api/requests/{request_id}",
            params={"root": str(project.root)},
            headers=WEB_AUTH,
        )
        assert core_now.status_code == 200, core_now.text
        core_data = core_now.json()["data"]
        assert core_data["phase"] == "NEEDS_PLAN"
        assert core_data["must_not_stop"] is True

        # Ledger also records stop.no_progress under the same conversation
        ledger_events = client.get(
            f"/api/runner/conversations/{conv_id}/ledger",
            headers=WEB_AUTH,
        ).json()["data"]["events"]
        assert any(e["type"] == "stop.no_progress" for e in ledger_events)
