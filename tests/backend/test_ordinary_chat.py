"""Host-level chat regression: no Core request, no fake project, lazy ordinary files."""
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
            assert all(not spec.name.startswith("science_") for spec in kw["tools"])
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
