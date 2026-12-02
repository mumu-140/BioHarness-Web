"""Actual public Core + Governance historical evidence through Web HTTP.

All scientific content is a synthetic engineering fixture.
"""
import hashlib
import shutil
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from bioharness_web.app import create_app
from bioharness_web.settings import Settings, Workspace
from conftest import TOKEN
from synthetic_workspace import build, TABLE
from test_public_cli import state_files



def _governance_has_include_content() -> bool:
    """Project Governance >= 0.1.3 offers the public include_content evidence option."""
    command = shutil.which("bioharness-governance")
    if not command:
        return False
    try:
        shown = subprocess.run([command, "evidence", "--help"], capture_output=True, text=True)
    except OSError:
        return False
    return "--include-content" in (shown.stdout + shown.stderr)


pytestmark = [
    pytest.mark.skipif(
        not (shutil.which("bioharness-host") and shutil.which("bioharness-governance")),
        reason="installed public Core and Governance CLIs required"),
    pytest.mark.skipif(
        not _governance_has_include_content(),
        reason="installed Project Governance lacks the include_content evidence contract (< 0.1.3)"),
]

AUTH={"Authorization":f"Bearer {TOKEN}"}


def test_recorded_text_survives_live_source_changes_and_never_replaces_it(tmp_path):
    fixture=(tmp_path/"real-public-core-fixture").resolve()
    ids=build(fixture)
    settings=Settings(service_id="real-contract",access_token=TOKEN,
                      workspaces={"pilot":Workspace("pilot",fixture,(fixture,))})
    with TestClient(create_app(settings)) as client:
        route=client.get("/api/workspaces/pilot/views/routes",headers=AUTH,
                         params={"scope_id":"fixture-project"})
        assert route.status_code==200,route.text
        rows=route.json()["data"]["attempts"]
        anchor={k:rows[0]["evidence"][0][k]
                for k in ("request_id","submission_index","evidence_id","sha256")}
        assert anchor["sha256"]==hashlib.sha256(TABLE.encode()).hexdigest()
        url="/api/workspaces/pilot/evidence-history"
        current="/api/workspaces/pilot/evidence-preview"
        original=client.get(url,headers=AUTH,params=anchor)
        assert original.status_code==200,original.text
        assert original.json()["content_status"]=="AVAILABLE"
        assert original.json()["content"]==TABLE
        saved=state_files(fixture)
        (fixture/"inputs.tsv").write_text("changed\tnew\n",encoding="utf-8")
        live=client.get(current,headers=AUTH,params=anchor)
        assert live.status_code==200 and live.json()["ok"]
        assert live.json()["preview"]["current_file_identity"]=="DIFFERS_FROM_RECORD"
        recovery=client.get(url,headers=AUTH,params=anchor)
        assert recovery.status_code==200 and recovery.json()["content"]==TABLE
        assert recovery.json()["snapshot_integrity"]=="MATCH"
        assert "changed" not in recovery.text
        assert {p:d for p,d in state_files(fixture).items() if p.startswith(".bioharness/")}=={
            p:d for p,d in saved.items() if p.startswith(".bioharness/")}
        refusal=client.get(url,headers=AUTH,params={**anchor,"sha256":"0"*64})
        assert refusal.status_code==200 and refusal.json()["ok"] is False
