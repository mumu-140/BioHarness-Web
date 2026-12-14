"""W1 BFF read adapters: contract tests against a real Projects fixture.

Projects is the real public library (fixture built in tmp). Core is a stand-in
``bioharness-host`` executable that answers with the recorded simulation shape
(transcript.jsonl step 05f); the real Core is exercised in
tests/contract/test_w1_real_owners.py. Hub management reads are served from the
recorded simulation answers (steps 07m-*); ``tools/list`` uses the isolated HTTP
MCP fixture. Shapes are compared with docs/design/simulation/transcript.jsonl.
"""
from __future__ import annotations

import ast
import builtins
import io
import json
import os
import pathlib
import sqlite3
import sys
import textwrap
from pathlib import Path
from urllib.parse import quote

import httpx2
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

pytest.importorskip("bioharness_projects", reason="W1 needs the public bioharness_projects library")

import bioharness_projects  # noqa: E402

from bioharness_web.app import create_app  # noqa: E402
from bioharness_web.bff import create_bff_router  # noqa: E402
from bioharness_web.bff.invalidation import invalidation_stream  # noqa: E402
from bioharness_web.bff.preferences import Preferences  # noqa: E402
from bioharness_web.cli import CliRunner  # noqa: E402
from bioharness_web.settings import HubEndpoint, Settings, Workspace  # noqa: E402

from support.w1_projects import REQUEST_ID, build_project  # noqa: E402

TOKEN = "test-access-token-0123456789"
REPO = Path(__file__).resolve().parents[2]
BFF = REPO / "backend" / "bioharness_web" / "bff"
TRANSCRIPT = REPO / "docs" / "design" / "simulation" / "transcript.jsonl"
AUTH = {"Authorization": "Bearer " + TOKEN}


def transcript(step: str) -> dict:
    for line in TRANSCRIPT.read_text(encoding="utf-8").splitlines():
        record = json.loads(line)
        if record["step"] == step:
            return record
    raise KeyError(step)


def recorded_json(step: str):
    record = transcript(step)
    return json.loads(record["stdout"])


def keys(value) -> set:
    return set(value) if isinstance(value, dict) else set()


# --------------------------------------------------------------- fixtures
@pytest.fixture
def project(tmp_path):
    return build_project(tmp_path)


def fake_core(tmp_path: Path, answer: dict) -> Path:
    """A stand-in bioharness-host: prints `answer` (read from a file next to it) for `now`."""
    state = tmp_path / "core-answer.json"
    state.write_text(json.dumps(answer, ensure_ascii=False))
    calls = tmp_path / "core-calls.jsonl"
    script = tmp_path / "bioharness-host"
    script.write_text(textwrap.dedent(f"""\
        #!{sys.executable}
        import json, sys
        with open({str(calls)!r}, "a") as log:
            log.write(json.dumps(sys.argv[1:]) + "\\n")
        answer = json.load(open({str(state)!r}))
        print(json.dumps(answer, ensure_ascii=False, indent=2))
        sys.exit(0 if answer.get("ok") else 1)
        """))
    script.chmod(0o755)
    return script


def core_answer(request_id: str = REQUEST_ID, phase: str = "NEEDS_PLAN") -> dict:
    answer = recorded_json("05f-core-now")
    answer["request_id"] = request_id
    answer["phase"] = phase
    return answer


@pytest.fixture
def app_for(tmp_path, monkeypatch):
    def make(project, core_cli: Path | None = None, **extra):
        monkeypatch.setenv("BIOHARNESS_WEB_UI_PREFERENCES", str(project.preferences_file))
        ws = (tmp_path / "web-ws").resolve()
        ws.mkdir(exist_ok=True)
        settings = Settings(service_id="test-service",
                            workspaces={"pilot": Workspace("pilot", ws, (ws,))},
                            access_token=TOKEN, poll_interval_seconds=1.0,
                            core_cli=str(core_cli or fake_core(tmp_path, core_answer())), **extra)
        return TestClient(create_app(settings))
    return make


def enc(path: Path) -> str:
    return quote(str(path), safe="")


@pytest.fixture
def no_private_reads(monkeypatch):
    """Fail when Web code (not an owner library) opens anything under .bioharness."""
    violations: list[str] = []

    def web_without_owner() -> bool:
        frame = sys._getframe(2)
        web = False
        while frame is not None:
            name = frame.f_globals.get("__name__", "")
            if name.startswith(("bioharness_projects", "bioharness_host", "bioharness.")) or name == "bioharness":
                return False
            if name.startswith("bioharness_web"):
                web = True
            frame = frame.f_back
        return web

    def private(path) -> bool:
        text = os.fsdecode(path) if isinstance(path, (str, bytes, os.PathLike)) else ""
        return ".bioharness" in text or text.endswith(("project.db", "project.db-wal", "project.db-shm"))

    def guard(original):
        def wrapper(path, *args, **kwargs):
            if private(path) and web_without_owner():
                violations.append(os.fsdecode(path))
            return original(path, *args, **kwargs)
        return wrapper

    def guard_method(original):
        def wrapper(self, *args, **kwargs):
            if private(self) and web_without_owner():
                violations.append(str(self))
            return original(self, *args, **kwargs)
        return wrapper

    monkeypatch.setattr(builtins, "open", guard(builtins.open))
    monkeypatch.setattr(io, "open", guard(io.open))
    monkeypatch.setattr(os, "open", guard(os.open))
    monkeypatch.setattr(sqlite3, "connect", guard(sqlite3.connect))
    for name in ("open", "read_text", "read_bytes"):
        monkeypatch.setattr(pathlib.Path, name, guard_method(getattr(pathlib.Path, name)))
    yield violations
    assert violations == [], f"Web opened owner-private files: {violations}"


# --------------------------------------------------------------- the guard itself
def test_private_read_guard_detects_a_web_side_read(tmp_path, no_private_reads):
    target = tmp_path / ".bioharness" / "project.db"
    target.parent.mkdir()
    target.write_bytes(b"")
    namespace = {"__name__": "bioharness_web.deliberate_violation"}
    exec("def peek(p):\n    with open(p, 'rb') as f:\n        return f.read()\n", namespace)
    namespace["peek"](str(target))
    assert no_private_reads == [str(target)]
    no_private_reads.clear()


# --------------------------------------------------------------- Projects reads
def test_projects_reads_match_recorded_shapes(project, app_for, no_private_reads):
    client = app_for(project)
    r = client.get("/api/ui-preferences", headers=AUTH)
    assert r.status_code == 200
    assert r.json()["scan_roots"] == [str(project.scan_root)]
    assert r.json()["source"] == {"owner": "web", "kind": "ui-preferences", "configured": True, "present": True}

    found = client.get("/api/projects", headers=AUTH).json()
    assert found["source"] == {"owner": "bioharness-projects", "interface": "ProjectStore.discover"}
    assert keys(found["data"]) == keys(recorded_json("02a-discover"))
    assert found["data"]["projects"] == [{"root": str(project.root), "store": "sqlite"}]

    located = client.get("/api/projects/locate", params={"path": str(project.root / "data")}, headers=AUTH).json()
    assert located["data"] == {"root": str(project.root)} and located["within_scan_roots"] is True
    assert keys(located["data"]) == keys(recorded_json("02b-locate"))

    manifest = client.get(f"/api/projects/{enc(project.root)}/manifest", headers=AUTH).json()
    assert keys(manifest["data"]) == keys(recorded_json("02c-project"))
    assert manifest["data"]["entry_cell_id"] == project.entry_cell_id

    cells = client.get(f"/api/projects/{enc(project.root)}/cells", headers=AUTH).json()["data"]
    assert [c["cell_id"] for c in cells] == [project.entry_cell_id, project.child_cell_id]
    assert all(keys(c) == keys(recorded_json("02d-cell-list")[0]) for c in cells)

    cell = client.get(f"/api/projects/{enc(project.root)}/cells/{project.child_cell_id}", headers=AUTH).json()
    assert cell["data"] == cells[1]

    entered = client.get(f"/api/projects/{enc(project.root)}/cells/{project.entry_cell_id}/enter",
                         headers=AUTH).json()["data"]
    assert keys(entered) == keys(recorded_json("03a-enter"))
    assert entered["handoff_text"] == "# handoff\nsynthetic\n"
    assert entered["damaged_records"] == [] and entered["warnings"] == []

    h = project.handoff
    record = client.get(f"/api/projects/{enc(project.root)}/records/{h['cell_id']}/{h['record_id']}",
                        params={"sha256": h["sha256"]}, headers=AUTH).json()
    assert record["data"] == {"ref": h, "text": "# handoff\nsynthetic\n"}


def test_root_accepted_with_literal_slashes_too(project, app_for):
    client = app_for(project)
    r = client.get(f"/api/projects{project.root}/manifest", headers=AUTH)
    assert r.status_code == 200 and r.json()["root"] == str(project.root)


def test_graph_has_parent_edges_only_and_ref_edges_unavailable(project, app_for, no_private_reads):
    client = app_for(project)
    graph = client.get(f"/api/projects/{enc(project.root)}/graph", headers=AUTH).json()
    data = graph["data"]
    assert graph["source"]["interface"] == "ProjectStore.list_cells"
    assert data["entry_cell_id"] == project.entry_cell_id
    assert [n["cell_id"] for n in data["nodes"]] == [project.entry_cell_id, project.child_cell_id]
    assert data["edges"] == [{"src": project.entry_cell_id, "dst": project.child_cell_id, "kind": "parent",
                              "source_field": "CellManifest.parent_cell_id"}]
    assert data["unavailable"] == [{"part": "ref_edges", "gap": "G42", "owner": "bioharness-projects",
                                    "reason": "Projects publishes no read of reference edges; Web does not derive them"}]
    # The child links a parent record, yet no ref edge appears (no derivation from record_refs, G42).
    child = data["nodes"][1]
    assert child["record_refs"] and all(e["kind"] == "parent" for e in data["edges"])
    # Same edges as the public cell_graph() (transcript.jsonl step 13g).
    with bioharness_projects.ProjectStore.open(project.root) as store:
        public_edges = sorted((u, v) for u, v in store.cell_graph().edges())
    assert public_edges == [(e["src"], e["dst"]) for e in data["edges"]]


def test_projects_refusals_pass_through_verbatim(project, app_for, tmp_path):
    client = app_for(project)
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    r = client.get(f"/api/projects/{enc(outside)}/manifest", headers=AUTH)
    assert r.status_code == 403 and r.json()["detail"]["code"] == "OUTSIDE_SCAN_ROOTS"
    link = project.scan_root / "escape"
    link.symlink_to(outside)
    r = client.get(f"/api/projects/{enc(link)}/manifest", headers=AUTH)
    assert r.status_code == 403 and r.json()["detail"]["code"] == "OUTSIDE_SCAN_ROOTS"
    r = client.get(f"/api/projects/{enc(project.root / 'data')}/manifest", headers=AUTH)
    assert r.status_code == 422 and r.json()["detail"]["code"] == "NOT_A_PROJECT_ROOT"
    plain = project.scan_root / "plain"
    plain.mkdir()
    r = client.get(f"/api/projects/{enc(plain)}/cells", headers=AUTH)
    assert r.status_code == 404 and r.json()["detail"]["origin"] == "bioharness-projects"
    assert r.json()["detail"]["owner"]["exception"] == "ProjectNotFound"
    missing = "00000000-0000-4000-8000-000000000000"
    r = client.get(f"/api/projects/{enc(project.root)}/cells/{missing}", headers=AUTH)
    assert r.status_code == 404
    assert r.json()["detail"]["owner"] == {"exception": "CellNotFound", "message": "Cell does not exist"}
    h = project.handoff
    r = client.get(f"/api/projects/{enc(project.root)}/records/{h['cell_id']}/{h['record_id']}",
                   params={"sha256": "0" * 64}, headers=AUTH)
    assert r.status_code == 409 and r.json()["detail"]["origin"] == "bioharness-projects"
    assert r.json()["detail"]["owner"]["exception"] == "RecordRefDigestMismatch"
    assert client.get("/api/projects", headers={}).status_code == 401


def test_no_scan_roots_configured_means_nothing_discovered(tmp_path, monkeypatch):
    monkeypatch.delenv("BIOHARNESS_WEB_UI_PREFERENCES", raising=False)
    ws = (tmp_path / "ws").resolve()
    ws.mkdir()
    client = TestClient(create_app(Settings(service_id="s", workspaces={"pilot": Workspace("pilot", ws, (ws,))},
                                            access_token=TOKEN)))
    prefs = client.get("/api/ui-preferences", headers=AUTH).json()
    assert prefs["scan_roots"] == [] and prefs["source"]["configured"] is False
    found = client.get("/api/projects", headers=AUTH).json()
    assert found["data"] == {"projects": [], "scan_errors": {}} and found["scan_roots"] == []
    assert client.get("/api/projects/locate", params={"path": str(ws)}, headers=AUTH).status_code == 403


def test_invalid_scan_roots_are_reported_not_used(tmp_path):
    good = (tmp_path / "good").resolve()
    good.mkdir()
    prefs = tmp_path / "p.json"
    prefs.write_text(json.dumps({"schema_version": 1, "scan_roots": [
        str(good), "relative", "/", str(Path.home()), str(tmp_path / "missing")]}))
    public = Preferences(prefs).scan_roots().public()
    assert public["scan_roots"] == [str(good)]
    assert [item["value"] for item in public["invalid_scan_roots"]] == [
        "relative", "/", str(Path.home()), str(tmp_path / "missing")]


# --------------------------------------------------------------- Core now
def test_core_now_requires_explicit_owned_request_and_is_verbatim(project, app_for, tmp_path, no_private_reads):
    client = app_for(project)
    r = client.get(f"/api/requests/{REQUEST_ID}", params={"root": str(project.root)}, headers=AUTH)
    assert r.status_code == 200
    body = r.json()
    assert body["source"] == {"owner": "core", "interface": "bioharness-host now"}
    assert body["ok"] is True and body["error"] is None
    assert body["owner_cell_id"] == project.entry_cell_id
    assert body["data"] == core_answer()
    assert keys(body["data"]) == keys(recorded_json("05f-core-now"))
    assert len(body["content_sha256"]) == 64
    calls = [json.loads(line) for line in (tmp_path / "core-calls.jsonl").read_text().splitlines()]
    assert calls == [["now", f"--workspace={project.root}", REQUEST_ID]]

    # A request no Cell of this Project owns: Core is not asked.
    r = client.get("/api/requests/sci-unlinked", params={"root": str(project.root)}, headers=AUTH)
    assert r.status_code == 404 and r.json()["detail"]["code"] == "REQUEST_NOT_IN_PROJECT"
    assert len((tmp_path / "core-calls.jsonl").read_text().splitlines()) == 1
    # No request id, a flag-like id, no root: refused before any owner call.
    assert client.get("/api/requests/", params={"root": str(project.root)}, headers=AUTH).status_code == 404
    assert client.get("/api/requests/--full", params={"root": str(project.root)}, headers=AUTH).status_code == 422
    assert client.get(f"/api/requests/{REQUEST_ID}", headers=AUTH).status_code == 422


def test_core_refusal_is_passed_verbatim(project, app_for, tmp_path):
    refusal = recorded_json("10e-now-unreadable")
    assert refusal["ok"] is False
    client = app_for(project, core_cli=fake_core(tmp_path, refusal))
    body = client.get(f"/api/requests/{REQUEST_ID}", params={"root": str(project.root)}, headers=AUTH).json()
    assert body["ok"] is False and body["data"] is None
    assert body["error"] == {"origin": "core", "owner": refusal["error"]}


# --------------------------------------------------------------- invalidation SSE
async def _events(agen, count):
    out = []
    while len(out) < count:
        chunk = await agen.__anext__()
        if chunk.startswith("event:"):
            name, data = chunk.split("\n")[0][7:], json.loads(chunk.split("\n")[1][6:])
            out.append((name, data))
    return out


async def test_invalidation_stream_pushes_hashes_only_and_sees_changes(project, tmp_path):
    from bioharness_web.bff.core_now import CoreNow
    from bioharness_web.bff.projects import ProjectsAdapter
    from bioharness_projects import ProjectStore

    script = fake_core(tmp_path, core_answer())
    projects = ProjectsAdapter(Preferences(project.preferences_file))
    core = CoreNow(CliRunner(), str(script), projects)
    stream = invalidation_stream(projects, core, project.root, [REQUEST_ID], interval=0.05)
    first = await _events(stream, 2)
    assert {(e[0], e[1]["owner"], e[1]["part"]) for e in first} == {
        ("invalidate", "bioharness-projects", "project"), ("invalidate", "core", "now")}
    for _, data in first:  # an invalidation carries no owner data
        assert set(data) <= {"owner", "part", "root", "request_id", "content_sha256", "observed_at"}

    with ProjectStore.open(project.root) as store:  # change through the public library
        store.save_record(project.child_cell_id, "note")
    changed = await _events(stream, 1)
    assert changed[0][1]["part"] == "project"
    assert changed[0][1]["content_sha256"] != next(d for _, d in first if d["part"] == "project")["content_sha256"]

    (tmp_path / "core-answer.json").write_text(json.dumps(core_answer(phase="WORKING")))
    changed = await _events(stream, 1)
    assert changed[0][1]["part"] == "now" and changed[0][1]["request_id"] == REQUEST_ID
    await stream.aclose()


async def test_invalidation_stream_reports_stale_once_and_keeps_going(project, tmp_path):
    from bioharness_web.bff.core_now import CoreNow
    from bioharness_web.bff.projects import ProjectsAdapter

    projects = ProjectsAdapter(Preferences(project.preferences_file))
    core = CoreNow(CliRunner(), str(tmp_path / "no-such-host"), projects)
    stream = invalidation_stream(projects, core, project.root, [REQUEST_ID], interval=0.01)
    got = await _events(stream, 2)
    assert ("source.stale", "now") in {(name, data["part"]) for name, data in got}
    stale = next(data for name, data in got if name == "source.stale")
    assert stale["code"] == "TOOL_UNAVAILABLE"
    await stream.aclose()


def test_stream_route_refuses_unowned_request(project, app_for):
    client = app_for(project)
    r = client.get(f"/api/projects/{enc(project.root)}/stream", params={"request_id": "sci-unlinked"},
                   headers=AUTH)
    assert r.status_code == 404 and r.json()["detail"]["code"] == "REQUEST_NOT_IN_PROJECT"


# --------------------------------------------------------------- Hub reads
def _recorded_management():
    return {f"/management/v1/{view}": transcript(f"07m-mgmt-{view}")["stdout"].encode()
            for view in ("status", "probe", "cli-bindings", "core-config")}


def _hub_app(tmp_path, endpoint: HubEndpoint, handler) -> TestClient:
    ws = (tmp_path / "hub-ws").resolve()
    ws.mkdir(exist_ok=True)
    settings = Settings(service_id="s", workspaces={"pilot": Workspace("pilot", ws, (ws,))},
                        access_token=TOKEN, module_hubs={"pilot": endpoint})
    app = FastAPI()
    app.include_router(create_bff_router(settings, CliRunner(), preferences=Preferences(None),
                                         hub_transport=httpx2.MockTransport(handler) if handler else None))
    return TestClient(app)


MCP_TOKEN = "fixture-mcp-token-0123456789"
MGMT_TOKEN = "fixture-management-token-0123456789"


def test_hub_management_browser_projection_withholds_private_paths(tmp_path):
    recorded = _recorded_management()
    seen = []

    def handler(request):
        seen.append((request.url.path, request.headers.get("authorization")))
        return httpx2.Response(200, content=recorded[request.url.path])

    endpoint = HubEndpoint("http://127.0.0.1:18781/mcp", MCP_TOKEN,
                           manager_workspace_id="ws-dd854f7837b92be00fc9703e", management_token=MGMT_TOKEN)
    client = _hub_app(tmp_path, endpoint, handler)
    for view in ("status", "probe", "cli-bindings", "core-config"):
        body = client.get(f"/api/modules/{view}", params={"workspace": "pilot"}).json()
        assert body["source"] == {"owner": "modules-hub", "interface": f"GET /management/v1/{view}"}
        original = json.loads(recorded[f"/management/v1/{view}"])
        if view in ("status", "probe"):
            assert body["data"] == original
            assert "projection" not in body
        else:
            from bioharness_web.bff.common import content_sha256
            assert body["content_sha256"] == content_sha256(original)
            assert body["projection"]["kind"] == "browser_safe_metadata"
            assert "<sim-root>" not in json.dumps(body)
            assert body["data"]["workspace_id"] == original["workspace_id"]
            assert body["data"]["generation"] == original["generation"]
    assert seen == [(f"/management/v1/{v}", "Bearer " + MGMT_TOKEN)
                    for v in ("status", "probe", "cli-bindings", "core-config")]
    cli = client.get("/api/modules/cli-bindings", params={"workspace": "pilot"}).json()
    assert len(cli["data"]["entries"]) == 2
    for entry in cli["data"]["entries"]:
        assert "release_root" not in entry
        assert "argv" not in entry
        assert "entrypoint" not in entry
        assert {"installation_id", "module", "version", "revision", "sha256", "actions"} <= set(entry)
    # Core path is not needed for status/drift; the file is never opened.
    assert set(client.get("/api/modules/core-config", params={"workspace": "pilot"}).json()["data"]) == {
        "schema_version", "workspace_id", "generation", "present", "sha256"}


def test_hub_management_drops_unknown_path_fields_and_private_error_payload(tmp_path):
    raw = {
        "schema_version": 1, "workspace_id": "workspace-a", "generation": 7,
        "private_appendix": {"root": "/srv/private/research"},
        "entries": [{
            "installation_id": "sample", "module": "sample", "version": "1",
            "release_root": "/srv/release/sample",
            "entrypoint": "/srv/release/sample/bin/tool",
            "argv": ["/srv/release/sample/bin/tool", "--input=/srv/private/research"],
            "unexpected_path": "/opt/secret",
            "sha256": ["0" * 64], "actions": ["search"]
        }]
    }

    def handler(request):
        if request.url.path.endswith("core-config"):
            return httpx2.Response(409, json={"error": {"code": "REFUSED",
                                              "message": "private file /srv/private/research"}})
        return httpx2.Response(200, json=raw)

    endpoint = HubEndpoint("http://127.0.0.1:18781/mcp", MCP_TOKEN,
                           manager_workspace_id="ws-x", management_token=MGMT_TOKEN)
    client = _hub_app(tmp_path, endpoint, handler)
    projected = client.get("/api/modules/cli-bindings", params={"workspace": "pilot"})
    assert projected.status_code == 200
    for private in ("/srv/private/research", "/srv/release/sample", "/opt/secret"):
        assert private not in projected.text
    assert projected.json()["data"]["entries"][0]["installation_id"] == "sample"
    assert "private_appendix" not in projected.json()["data"]

    refused = client.get("/api/modules/core-config", params={"workspace": "pilot"})
    assert refused.status_code == 409
    assert "/srv/private/research" not in refused.text
    assert "owner" not in refused.json()["detail"]


def test_hub_status_rejects_file_uri_path_but_not_https_link(tmp_path):
    endpoint = HubEndpoint("http://127.0.0.1:18781/mcp", MCP_TOKEN,
                           manager_workspace_id="ws-x", management_token=MGMT_TOKEN)

    def uri_response(request):
        return httpx2.Response(200, json={"resource": "file:///srv/private/research/config.toml"})

    denied = _hub_app(tmp_path, endpoint, uri_response).get(
        "/api/modules/status", params={"workspace": "pilot"})
    assert denied.status_code == 502
    assert denied.json()["detail"]["code"] == "HUB_PRIVATE_PATH_IN_RESPONSE"
    assert "/srv/private/research" not in denied.text

    def https_response(request):
        return httpx2.Response(200, json={"docs": "https://example.org/docs/api"})

    allowed = _hub_app(tmp_path, endpoint, https_response).get(
        "/api/modules/status", params={"workspace": "pilot"})
    assert allowed.status_code == 200
    assert allowed.json()["data"] == {"docs": "https://example.org/docs/api"}


def test_hub_errors_and_credentials(tmp_path):
    endpoint = HubEndpoint("http://127.0.0.1:18781/mcp", MCP_TOKEN,
                           manager_workspace_id="ws-x", management_token=MGMT_TOKEN)

    def refusing(request):
        return httpx2.Response(409, json={"error": {"code": "STALE", "message": "owner words"}})
    r = _hub_app(tmp_path, endpoint, refusing).get("/api/modules/status", params={"workspace": "pilot"})
    assert r.status_code == 409
    assert r.json()["detail"]["owner"] == {"error": {"code": "STALE", "message": "owner words"}}

    def reflecting(request):
        return httpx2.Response(200, json={"echo": MGMT_TOKEN})
    r = _hub_app(tmp_path, endpoint, reflecting).get("/api/modules/probe", params={"workspace": "pilot"})
    assert r.status_code == 502 and MGMT_TOKEN not in r.text

    def unreachable(request):
        raise httpx2.ConnectError("refused")
    r = _hub_app(tmp_path, endpoint, unreachable).get("/api/modules/status", params={"workspace": "pilot"})
    assert r.status_code == 502 and r.json()["detail"]["code"] == "HUB_UNREACHABLE"

    plain = HubEndpoint("http://127.0.0.1:18781/mcp", MCP_TOKEN)
    r = _hub_app(tmp_path, plain, refusing).get("/api/modules/status", params={"workspace": "pilot"})
    assert r.status_code == 503 and r.json()["detail"]["code"] == "MANAGER_UNCONFIGURED"
    r = _hub_app(tmp_path, plain, refusing).get("/api/modules/status", params={"workspace": "nope"})
    assert r.status_code == 404


def test_hub_catalog_lists_tools_over_http_mcp(tmp_path):
    from support.hub_fixture import http_hub
    with http_hub(tmp_path / "trace.jsonl") as endpoint:
        body = _hub_app(tmp_path, endpoint, None).get("/api/modules/catalog", params={"workspace": "pilot"})
    assert body.status_code == 200, body.text
    data = body.json()
    assert data["source"] == {"owner": "modules-hub", "interface": "POST /mcp tools/list"}
    pages = data["data"]["pages"]
    assert len(pages) >= 1 and pages[0]["tools"]
    assert {"name", "inputSchema"} <= set(pages[0]["tools"][0])


# --------------------------------------------------------------- boundary checks
def test_router_is_read_only():
    settings = Settings(service_id="s", workspaces={}, access_token=TOKEN)
    router = create_bff_router(settings, CliRunner(), preferences=Preferences(None))
    methods = {method for route in router.routes for method in route.methods}
    assert methods == {"GET"}
    paths = sorted(route.path for route in router.routes)
    assert paths == sorted([
        "/api/ui-preferences", "/api/projects", "/api/projects/locate",
        "/api/projects/{root:path}/manifest", "/api/projects/{root:path}/cells",
        "/api/projects/{root:path}/graph", "/api/projects/{root:path}/cells/{cell_id}",
        "/api/projects/{root:path}/cells/{cell_id}/enter",
        "/api/projects/{root:path}/records/{cell_id}/{record_id}", "/api/projects/{root:path}/stream",
        "/api/requests/{request_id}", "/api/modules/catalog", "/api/modules/status",
        "/api/modules/probe", "/api/modules/cli-bindings", "/api/modules/core-config"])


def test_w1_writes_are_not_routed(project, app_for):
    client = app_for(project)
    root = enc(project.root)
    for method, path in [("POST", "/api/projects"), ("POST", f"/api/projects/{root}/cells"),
                         ("PUT", f"/api/projects/{root}/cells/{project.entry_cell_id}/capabilities"),
                         ("POST", f"/api/projects/{root}/cells/{project.entry_cell_id}/records"),
                         ("PUT", "/api/ui-preferences"), ("POST", "/api/modules/probe")]:
        assert client.request(method, path, headers=AUTH).status_code in (404, 405), (method, path)


def _bff_sources():
    return {path.name: ast.parse(path.read_text(encoding="utf-8")) for path in sorted(BFF.glob("*.py"))}


def _code_strings(tree):
    """String constants that are not docstrings."""
    docstrings = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and node.body:
            first = node.body[0]
            if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant):
                docstrings.add(id(first.value))
    return [n.value for n in ast.walk(tree)
            if isinstance(n, ast.Constant) and isinstance(n.value, str) and id(n) not in docstrings]


def test_bff_uses_only_public_owner_names():
    exported = set(bioharness_projects.__all__)
    for name, tree in _bff_sources().items():
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom):
                module = node.module or ""
                assert not module.startswith(("bioharness_projects", "bioharness_host", "bioharness_integration")) \
                    and module.split(".")[0] != "bioharness", (name, module)
                assert not any(alias.name.startswith("_") for alias in node.names), (name, module)
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name in ("bioharness_projects", "asyncio", "hashlib", "json", "logging",
                                          "os", "httpx2", "re"), (name, alias.name)
            if isinstance(node, ast.Attribute):
                if isinstance(node.value, ast.Name) and node.value.id == "lib":
                    assert node.attr in exported, (name, node.attr)
                if isinstance(node.value, ast.Name) and node.value.id in ("s", "store"):
                    assert not node.attr.startswith("_"), (name, node.attr)
                    assert node.attr != "record_refs", (name, node.attr)
                assert node.attr not in ("derived_edges", "snapshot", "db", "cells_dir", "meta"), (name, node.attr)


def test_bff_names_no_owner_store_file():
    # The one allowed mention: scan roots refuse a directory inside owner metadata.
    allowed = {("preferences.py", ".bioharness")}
    for name, tree in _bff_sources().items():
        for value in _code_strings(tree):
            if (name, value) in allowed:
                continue
            for forbidden in (".bioharness", "project.db", "user-overrides", "derived_edges", "record_refs",
                              "config.toml", "hook-errors"):
                assert forbidden not in value, (name, forbidden, value)
