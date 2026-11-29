import json, os, socket
from pathlib import Path
import uvicorn
from bioharness_web.app import create_app
from bioharness_web.settings import Settings, ModelSettings, Workspace
from support.fake_openai import FakeOpenAI
from test_runtime import PLAN, SUBMIT, DELIVER, Script, tool
from test_native_subagent import batch, report
from bioharness_web import subagents

canvas_fixture = os.environ.get("BHWEB_R4_CANVAS_FIXTURE") == "1"


class CanvasScript:
    def __init__(self):
        self.parent = 0

    def __call__(self, messages, tools):
        if "You are a bounded research delegate" in messages[0]["content"]:
            context = json.loads(next(m["content"] for m in messages if m["role"] == "user"))
            task = context["assigned_task"]["task"]
            if task == "Canvas: failed report":
                return {"text": "Invalid candidate fixture."}
            return {"text": report(task + " candidate."), "delay": 0.15 if task == "Canvas: slow review" else 0.005}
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
    uvicorn.Server(uvicorn.Config(app, log_level="warning")).run(sockets=[srv])
