"""Core-guided chat, lazy files, and the same scientific mainline in scratch."""
from dataclasses import replace
import hashlib
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from bioharness_web.app import create_app
from bioharness_web.provider import Turn
from bioharness_web.settings import CHAT_ROUTE, ModelSettings

from conftest import TOKEN

AUTH = {"Authorization": f"Bearer {TOKEN}"}
CHAT = f"/api/workspaces/{CHAT_ROUTE}"


@pytest.fixture
def host(settings, tmp_path):
    root = tmp_path / "ordinary"
    root.mkdir()
    configured = replace(settings, scratch_root=root,
                         model=ModelSettings(base_url="http://127.0.0.1:9/v1",
                                             api_key="fixture", name="fixture"),
                         ledger_path=tmp_path / "ledger.sqlite3",
                         workspaces={"pilot": replace(settings.workspaces["pilot"], history_only=True)})
    app = create_app(configured)
    runtime = app.state.runtime
    runtime.core.call = AsyncMock(side_effect=AssertionError("ordinary chat called Core"))
    return app, runtime, root


def test_lazy_chat_files_and_no_core(host):
    app, runtime, root = host
    with TestClient(app) as client:
        meta = client.get("/api/meta", headers=AUTH).json()
        assert meta["ordinary_chat"]["route"] == CHAT_ROUTE
        assert CHAT_ROUTE not in meta["workspaces"]
        assert client.get(CHAT + "/inputs", headers=AUTH).json()["files"] == []
        # Exercise a complete ordinary turn through the real Runtime and Ledger.
        async def model_turn(**kw):
            assert [spec.name for spec in kw["tools"] if spec.name.startswith("science_")] == ["science_begin"]
            assert "# Research rules of BioHarness Core" in kw["instructions"]
            assert "原始问题" in kw["instructions"]
            await kw["on_text"]("hello")
            return Turn("hello", [], "fixture", "stop")
        runtime.model.turn = model_turn
        runtime.model.snapshot = lambda: runtime.model
        created = client.post(CHAT + "/conversations", headers=AUTH, json={"text": "hello"})
        assert created.status_code == 201, created.text
        body = created.json()
        cid = body["conversation"]["id"]
        # Synchronize with the actual run via the existing task, not a model budget.
        async def wait():
            import asyncio
            await asyncio.gather(*tuple(runtime._tasks.values()))
        client.portal.call(wait)
        assert runtime.ledger.run(body["run_id"])["state"] == "FINISHED"
        assert runtime.ledger.conversation(cid)["request_id"] is None
        assert list(root.iterdir()) == []
        runtime.core.call.assert_not_called()

        empty = client.post(CHAT + "/conversations", headers=AUTH, json={}).json()
        second = empty["conversation"]["id"]
        assert list(root.iterdir()) == []
        payload = b"gene,value\na,1\n"
        response = client.post(CHAT + "/inputs", params={"conversation_id": cid},
                               headers={**AUTH, "X-BioHarness-Filename": "data.csv"}, content=payload)
        assert response.status_code == 201, response.text
        assert response.json()["sha256"] == hashlib.sha256(payload).hexdigest()
        assert (root / cid / "README.md").is_file()
        assert (root / cid / "inputs" / "data.csv").read_bytes() == payload
        assert not (root / cid / ".bioharness").exists()
        assert not (root / second).exists()
        assert client.get(CHAT + "/inputs", params={"conversation_id": second}, headers=AUTH).json()["files"] == []
        assert client.post(CHAT + "/inputs", params={"conversation_id": cid},
                           headers={**AUTH, "X-BioHarness-Filename": "data.csv"}, content=b"changed").status_code == 409
        assert (root / cid / "inputs" / "data.csv").read_bytes() == payload
        assert client.post("/api/workspaces/pilot/conversations", headers=AUTH,
                           json={"text": "new science"}).json()["detail"]["code"] == "HISTORY_ONLY"
        assert client.post(CHAT + "/conversations", headers=AUTH,
                           json={"request_id": "old-request"}).status_code == 422
        runtime.core.call.assert_not_called()


def test_scientific_chat_reuses_core_cycle_and_continuation(tmp_path):
    # Real Core public CLI and real Web provider transport; only model choices
    # are scripted. No separate chat-science state machine.
    from contract.test_runtime import AUTH, DELIVER, Harness, PLAN, SUBMIT, Script, tool, finished

    scratch = tmp_path / "scratch"
    scratch.mkdir()
    question = "Please explain a count table, keeping the original wording. (fixture)"
    ask = {"kind": "QUESTION_FOR_USER", "question_for_user": "Which organism? (fixture)"}
    script = Script(
        tool("science_begin", {"question": "This model paraphrase must NOT replace the native user message."}),
        tool("science_plan", {"plan": PLAN}),
        tool("science_deliver", ask),
        {"text": "Which organism?"},
    )
    with Harness(tmp_path, script, scratch_root=scratch) as h:
        h.url = CHAT + "/conversations"
        response = h.post(text=question)
        assert response.status_code == 201, response.text
        cid = response.json()["conversation"]["id"]
        rid = h.wait(cid)["conversation"]["request_id"]
        assert rid, h.events(cid)
        assert (scratch / cid / ".bioharness").is_dir()
        assert not (h.workspace / ".bioharness").exists()
        now = h.client.get(CHAT + "/views/now", params={"request_id": rid}, headers=AUTH)
        assert now.status_code == 200, now.text
        data = now.json()["data"]
        assert data["question"] == question
        assert data["action"] == "WAIT_FOR_USER"
        assert len([e for e in h.events(cid) if e["type"] == "operation.started"
                    and e["data"].get("name") == "science_begin"]) == 1

        # A different conversation has neither Core state nor access via a
        # guessed request ID. Real directory is recovered only by explicit id.
        assert h.client.get(CHAT + "/views/now", params={"request_id": "unknown"}, headers=AUTH).status_code == 404
        other = h.post().json()["conversation"]["id"]
        assert not (scratch / other).exists()
        attached = h.client.put(f"{h.url}/{other}/request", headers=AUTH, json={"request_id": rid})
        assert attached.status_code == 422, attached.text
        assert not (scratch / other).exists()

        # Resume the same scientific request, not the unbound chat branch.
        h.provider.script = Script(tool("science_submit", SUBMIT), tool("science_deliver", DELIVER))
        assert h.post(f"/{cid}/runs", text="Arabidopsis (fixture reply)").status_code == 202
        assert h.wait(cid)["conversation"]["request_id"] == rid
        now = h.client.get(CHAT + "/views/now", params={"request_id": rid}, headers=AUTH)
        assert now.json()["data"]["phase"] == "DELIVERED", h.events(cid)
        assert len([e for e in h.events(cid) if e["type"] == "operation.started"
                    and e["data"].get("name") == "science_begin"]) == 1
        assert all(e["state"] == "FINISHED" for e in finished(h.events(cid)))


def test_greeting_continues_when_core_rules_cannot_be_read(host):
    """An unavailable Core does not fail ordinary chat; research entry is withheld honestly."""
    from bioharness_web.cli import ToolError

    app, runtime, root = host
    runtime.core.rules = AsyncMock(side_effect=ToolError("TOOL_NOT_FOUND", "no Core CLI (fixture)"))
    seen = {}

    async def model_turn(**kw):
        seen["tools"] = [spec.name for spec in kw["tools"]]
        seen["instructions"] = kw["instructions"]
        await kw["on_text"]("hello")
        return Turn("hello", [], "fixture", "stop")

    runtime.model.turn = model_turn
    runtime.model.snapshot = lambda: runtime.model
    with TestClient(app) as client:
        created = client.post(CHAT + "/conversations", headers=AUTH, json={"text": "hello"})
        assert created.status_code == 201, created.text
        body = created.json()

        async def wait():
            import asyncio
            await asyncio.gather(*tuple(runtime._tasks.values()))
        client.portal.call(wait)
        assert runtime.ledger.run(body["run_id"])["state"] == "FINISHED"
        cid = body["conversation"]["id"]
        assert runtime.ledger.conversation(cid)["request_id"] is None
        # No research entry is offered while Core's rules are unreadable, and the
        # model is told to say so rather than do unrecorded science.
        assert "science_begin" not in seen["tools"]
        assert "research cannot start" in seen["instructions"]
        notices = [e["data"] for e in runtime.ledger.events(cid) if e["type"] == "notice"]
        assert any(n.get("code") == "CORE_RULES_UNAVAILABLE" and "TOOL_NOT_FOUND" in n["text"]
                   for n in notices), notices
        assert list(root.iterdir()) == []
        runtime.core.call.assert_not_called()


def test_begin_candidates_never_return_server_paths(host):
    app, runtime, root = host
    with TestClient(app) as client:
        cid = client.post(CHAT + "/conversations", headers=AUTH, json={}).json()["conversation"]["id"]
        private = root / cid
        runtime.begin_candidates = AsyncMock(return_value=(
            [{"request_id": "req-1", "question": f"analyse {private}/inputs/data.csv",
              "question_match": "EXACT",
              "evidence": [{"kind": "file", "source": "/srv/private/elsewhere/table.tsv"}]}],
            {"listed": 1, "may_be_incomplete": False, "source_message": f"Core store at {private}/.bioharness"},
        ))
        response = client.get(f"{CHAT}/conversations/{cid}", headers=AUTH)
        assert response.status_code == 200, response.text
        text = response.text
        assert str(root) not in text and "/srv/private" not in text
        body = response.json()
        assert body["begin_candidates"][0]["question"] == "analyse $WORKSPACE/inputs/data.csv"
        assert body["open_listing"]["source_message"] == "Core store at $WORKSPACE/.bioharness"
