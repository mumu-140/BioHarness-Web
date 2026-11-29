import asyncio, json, os, socket
from pathlib import Path
import uvicorn
from bioharness_web.app import create_app
from bioharness_web.settings import Settings, ModelSettings, Workspace
from support.fake_openai import FakeOpenAI
from test_runtime import PLAN, SUBMIT, DELIVER, Script, tool
from test_native_subagent import batch, report
from bioharness_web import subagents

canvas_fixture = os.environ.get("BHWEB_R4_CANVAS_FIXTURE") == "1"


class CanvasStreamFault:
    # Fixture-only fault injection, never registered in the application.
    # Close the actual conversation SSE response, keeping the Web run and
    # all other HTTP requests untouched. Native EventSource retries the EOF.
    def __init__(self, app):
        self.app = app
        self.cut = asyncio.Event()
        self.resume = asyncio.Event()
        self.resume.set()

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path = scope["path"]
        if path == "/__fixture__/conversation-stream":
            headers = dict(scope["headers"])
            if scope["method"] != "POST" or headers.get(b"authorization") != b"Bearer r4-browser-fixture-token":
                await send({"type": "http.response.start", "status": 403, "headers": []})
                await send({"type": "http.response.body", "body": b""})
                return
            if scope["query_string"] == b"cut=1":
                self.resume.clear()
                self.cut.set()
            elif scope["query_string"] == b"cut=0":
                self.cut.clear()
                self.resume.set()
            else:
                await send({"type": "http.response.start", "status": 400, "headers": []})
                await send({"type": "http.response.body", "body": b""})
                return
            await send({"type": "http.response.start", "status": 204, "headers": []})
            await send({"type": "http.response.body", "body": b""})
            return
        if not path.startswith("/api/workspaces/pilot/conversations/") or not path.endswith("/events"):
            await self.app(scope, receive, send)
            return
        # Hold retry requests before headers while the SSE path is down.
        # Returning a 200/EOF repeatedly would fire onopen during the fault.
        while self.cut.is_set():
            await self.resume.wait()
        started = False
        ended = False
        lock = asyncio.Lock()

        async def send_stream(message):
            nonlocal started, ended
            async with lock:
                if ended:
                    return
                await send(message)
                if message["type"] == "http.response.start":
                    started = True
                elif message["type"] == "http.response.body" and not message.get("more_body", False):
                    ended = True

        stream = asyncio.create_task(self.app(scope, receive, send_stream))
        fault = asyncio.create_task(self.cut.wait())
        try:
            await asyncio.wait({stream, fault}, return_when=asyncio.FIRST_COMPLETED)
            if fault.done() and not stream.done():
                async with lock:
                    if not ended:
                        if not started:
                            await send({"type": "http.response.start", "status": 200,
                                        "headers": [(b"content-type", b"text/event-stream")]})
                        await send({"type": "http.response.body", "body": b"retry: 500\n\n", "more_body": False})
                        ended = True
            elif stream.done():
                stream.result()
        finally:
            for task in (stream, fault):
                if not task.done():
                    task.cancel()
            await asyncio.gather(stream, fault, return_exceptions=True)


class CanvasScript:
    def __init__(self):
        self.parent = 0

    def __call__(self, messages, tools):
        if "You are a bounded research delegate" in messages[0]["content"]:
            context = json.loads(next(m["content"] for m in messages if m["role"] == "user"))
            task = context["assigned_task"]["task"]
            if task == "Canvas: failed report":
                return {"text": "Invalid candidate fixture."}
            return {"text": report(task + " candidate."), "delay": 0.85 if task == "Canvas: slow review" else 0.005}
        self.parent += 1
        if self.parent == 1:
            return tool("science_plan", {"plan": PLAN})
        if self.parent == 2:
            return tool(subagents.NAME, batch("Canvas: evidence", "Canvas: method",
                                               "Canvas: failed report", "Canvas: slow review"))
        if self.parent == 3:
            return tool("science_submit", SUBMIT)
        if self.parent == 4:
            return tool("science_deliver", DELIVER)
        return {"text": "Synthetic canvas fixture completed."}

root = Path(os.environ["FIXTURE_DIR"])
ws = root / "workspace"
ws.mkdir(exist_ok=True)
secondary = root / "secondary"
secondary.mkdir(exist_ok=True)
with FakeOpenAI(CanvasScript() if canvas_fixture else Script(tool("science_plan", {"plan": PLAN}), tool("science_submit", SUBMIT))) as provider:
    settings = Settings(service_id="r4-composer-fixture", access_token="r4-browser-fixture-token",
                        workspaces={"pilot": Workspace("pilot", ws, (ws,)),
                                    "secondary": Workspace("secondary", secondary, (secondary,))},
                        model=ModelSettings(provider.base_url, "not-a-live-key", "fake-model"),
                        ledger_path=root / "ledger.sqlite3", subagents_enabled=True,
                        subagent_efforts={f"{provider.base_url.rstrip('/')}|fake-model": ("low", "high")},
                        max_model_turns_per_run=8 if canvas_fixture else 1)
    app = create_app(settings, static_dir=Path.cwd() / "ui/client/dist")
    srv = socket.socket()
    srv.bind(("127.0.0.1", 0))
    (root / "port").write_text(str(srv.getsockname()[1]))
    uvicorn.Server(uvicorn.Config(CanvasStreamFault(app) if canvas_fixture else app, log_level="warning")).run(sockets=[srv])
