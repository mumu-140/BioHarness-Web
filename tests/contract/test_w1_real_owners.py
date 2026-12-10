"""W1 against the real owner interfaces: Projects library and CLI, Core Host CLI.

Runs only where the pinned owners are installed (``bh-project`` and
``bioharness-host`` on PATH, ``bioharness_projects`` importable); otherwise it is
skipped with that reason and is not evidence. The Hub part of the real-interface
verification is the sandbox evidence run (docs/design/w1-sandbox-evidence.md), not this test.
"""
from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
from urllib.parse import quote

import pytest
from fastapi.testclient import TestClient

pytest.importorskip("bioharness_projects", reason="the public bioharness_projects library is not installed")
CORE = shutil.which("bioharness-host")
PROJECT_CLI = shutil.which("bh-project")
pytestmark = pytest.mark.skipif(not (CORE and PROJECT_CLI),
                                reason="public bioharness-host and bh-project CLIs are not installed")

from bioharness_web.app import create_app  # noqa: E402
from bioharness_web.bff.core_now import CoreNow  # noqa: E402
from bioharness_web.bff.invalidation import invalidation_stream  # noqa: E402
from bioharness_web.bff.preferences import Preferences  # noqa: E402
from bioharness_web.bff.projects import ProjectsAdapter  # noqa: E402
from bioharness_web.cli import CliRunner  # noqa: E402
from bioharness_web.settings import Settings, Workspace  # noqa: E402

from support.w1_projects import build_project  # noqa: E402

TOKEN = "test-access-token-0123456789"
AUTH = {"Authorization": "Bearer " + TOKEN}


def _begin(root) -> str:
    """A real Core request begun through the public Host CLI, as the Runner would."""
    out = subprocess.run([CORE, "call", f"--workspace={root}", "science_begin", "-"],
                         input=json.dumps({"question": "Is the synthetic motif associated with binding?"}),
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)["request_id"]


async def _next_event(stream):
    while True:
        chunk = await stream.__anext__()
        if chunk.startswith("event:"):
            lines = chunk.split("\n")
            return lines[0][7:], json.loads(lines[1][6:])


def test_w1_reads_real_projects_and_core(tmp_path, monkeypatch):
    from bioharness_projects import ProjectStore

    project = build_project(tmp_path, request_id=None)
    request_id = _begin(project.root)
    with ProjectStore.open(project.root) as store:
        store.link_request(project.entry_cell_id, request_id)
    monkeypatch.setenv("BIOHARNESS_WEB_UI_PREFERENCES", str(project.preferences_file))
    ws = (tmp_path / "web-ws").resolve()
    ws.mkdir()
    client = TestClient(create_app(Settings(service_id="s", workspaces={"pilot": Workspace("pilot", ws, (ws,))},
                                            access_token=TOKEN, core_cli=CORE)))
    graph = client.get(f"/api/projects/{quote(str(project.root), safe='')}/graph", headers=AUTH).json()["data"]
    assert [(e["src"], e["dst"], e["kind"]) for e in graph["edges"]] == [
        (project.entry_cell_id, project.child_cell_id, "parent")]
    assert graph["unavailable"][0]["gap"] == "G42"

    now = client.get(f"/api/requests/{request_id}", params={"root": str(project.root)}, headers=AUTH).json()
    assert now["ok"] is True and now["data"]["request_id"] == request_id
    assert now["data"]["phase"] == "NEEDS_PLAN" and now["data"]["must_not_stop"] is True
    again = client.get(f"/api/requests/{request_id}", params={"root": str(project.root)}, headers=AUTH).json()
    assert again["content_sha256"] == now["content_sha256"]  # an unchanged request hashes the same (G21)


async def test_w1_invalidation_after_bh_project_change(tmp_path):
    project = build_project(tmp_path, request_id=None)
    projects = ProjectsAdapter(Preferences(project.preferences_file))
    core = CoreNow(CliRunner(), CORE, projects)
    stream = invalidation_stream(projects, core, project.root, [], interval=0.05)
    name, first = await _next_event(stream)
    assert name == "invalidate" and first["part"] == "project"
    note = tmp_path / "note.md"
    note.write_text("cli change\n")
    await asyncio.to_thread(subprocess.run, [PROJECT_CLI, "--root", str(project.root), "record",
                                             project.child_cell_id, "--file", str(note)],
                            check=True, capture_output=True, env={**os.environ})
    name, changed = await _next_event(stream)
    assert name == "invalidate" and changed["part"] == "project"
    assert changed["content_sha256"] != first["content_sha256"]
    await stream.aclose()
