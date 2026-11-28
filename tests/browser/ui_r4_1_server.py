import os, socket
from pathlib import Path
import uvicorn
from bioharness_web.app import create_app
from bioharness_web.settings import Settings, ModelSettings, Workspace
from support.fake_openai import FakeOpenAI
from test_runtime import PLAN, SUBMIT, Script, tool
root = Path(os.environ["FIXTURE_DIR"])
ws = root / "workspace"
ws.mkdir(exist_ok=True)
secondary = root / "secondary"
secondary.mkdir(exist_ok=True)
with FakeOpenAI(Script(tool("science_plan", {"plan": PLAN}), tool("science_submit", SUBMIT))) as provider:
    settings = Settings(service_id="r4-composer-fixture", access_token="r4-browser-fixture-token",
                        workspaces={"pilot": Workspace("pilot", ws, (ws,)),
                                    "secondary": Workspace("secondary", secondary, (secondary,))},
                        model=ModelSettings(provider.base_url, "not-a-live-key", "fake-model"),
                        ledger_path=root / "ledger.sqlite3", subagents_enabled=True,
                        subagent_efforts={f"{provider.base_url.rstrip('/')}|fake-model": ("low", "high")},
                        max_model_turns_per_run=1)
    app = create_app(settings, static_dir=Path.cwd() / "ui/client/dist")
    srv = socket.socket()
    srv.bind(("127.0.0.1", 0))
    (root / "port").write_text(str(srv.getsockname()[1]))
    uvicorn.Server(uvicorn.Config(app, log_level="warning")).run(sockets=[srv])
