"""Tests for W3 Projects thin write BFF endpoints and ProjectStore integration."""
from __future__ import annotations

import json
from pathlib import Path
from urllib.parse import quote
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

pytest.importorskip("bioharness_projects", reason="W3 Projects BFF requires installed bioharness_projects library")

from bioharness_web.app import create_app  # noqa: E402
from bioharness_web.settings import Settings  # noqa: E402
from support.w1_projects import build_project  # noqa: E402

TOKEN = "w3-projects-test-token-0123456789"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def _enc(path: Path) -> str:
    return quote(str(path), safe="")


@pytest.fixture
def project(tmp_path):
    return build_project(tmp_path)


def _client_for(project, monkeypatch):
    prefs = project.scan_root.parent / "ui-prefs.json"
    prefs.write_text(json.dumps({"schema_version": 1, "scan_roots": [str(project.scan_root)]}), encoding="utf-8")
    monkeypatch.setenv("BIOHARNESS_WEB_UI_PREFERENCES", str(prefs))
    settings = Settings(service_id="w3-projects-test", workspaces={}, access_token=TOKEN)
    return TestClient(create_app(settings))


def test_w3_create_child_cell_save_record_handoff_and_link_record(project, monkeypatch):
    client = _client_for(project, monkeypatch)
    root = _enc(project.root)
    entry_id = project.entry_cell_id

    op_cell = str(uuid4())
    r_cell = client.post(
        f"/api/projects/{root}/cells",
        headers=AUTH,
        json={
            "parent_cell_id": entry_id,
            "name": "Motif Lineage Scan",
            "question": "How does motif conservation vary across lineages?",
            "purpose": "Verify W3 child cell creation",
            "scope": "Synthetic test project",
            "capability_refs": ["cap:hmmscan", "cap:hmmscan", "cap:phylo"],
            "op_id": op_cell,
        },
    )
    assert r_cell.status_code == 201, r_cell.text
    body_cell = r_cell.json()
    assert body_cell["source"] == {"owner": "bioharness-projects", "interface": "ProjectStore.create_cell"}
    assert body_cell["data"]["parent_cell_id"] == entry_id
    assert body_cell["data"]["capability_refs"] == ["cap:hmmscan", "cap:phylo"]
    child_id = body_cell["data"]["cell_id"]

    # Idempotent replay on create_cell with same op_id
    r_cell_replay = client.post(
        f"/api/projects/{root}/cells",
        headers=AUTH,
        json={
            "parent_cell_id": entry_id,
            "name": "Motif Lineage Scan",
            "question": "How does motif conservation vary across lineages?",
            "purpose": "Verify W3 child cell creation",
            "scope": "Synthetic test project",
            "capability_refs": ["cap:hmmscan", "cap:phylo"],
            "op_id": op_cell,
        },
    )
    assert r_cell_replay.status_code == 201
    assert r_cell_replay.json()["data"]["cell_id"] == child_id

    # Save non-handoff T3 record
    r_rec1 = client.post(
        f"/api/projects/{root}/cells/{child_id}/records",
        headers=AUTH,
        json={"text": "Initial HMM alignment summary.", "handoff": False},
    )
    assert r_rec1.status_code == 201, r_rec1.text
    ref1 = r_rec1.json()["data"]
    assert ref1["cell_id"] == child_id
    assert len(ref1["sha256"]) == 64

    # Save handoff T3 record advancing last_handoff with optimistic concurrency check
    r_handoff = client.post(
        f"/api/projects/{root}/cells/{child_id}/records",
        headers=AUTH,
        json={
            "text": "Handoff summary for downstream validation.",
            "handoff": True,
            "check_expected_handoff": True,
            "expected_last_handoff": None,
        },
    )
    assert r_handoff.status_code == 201, r_handoff.text
    handoff_ref = r_handoff.json()["data"]

    # Stale expected_last_handoff triggers 409 OpConflict
    r_conflict = client.post(
        f"/api/projects/{root}/cells/{child_id}/records",
        headers=AUTH,
        json={
            "text": "Conflicting handoff write.",
            "handoff": True,
            "check_expected_handoff": True,
            "expected_last_handoff": None,
        },
    )
    assert r_conflict.status_code == 409
    assert r_conflict.json()["detail"]["code"] == "OpConflict"

    # Link record ref from child cell onto entry cell
    r_link = client.post(
        f"/api/projects/{root}/cells/{entry_id}/record-links",
        headers=AUTH,
        json={"ref": handoff_ref},
    )
    assert r_link.status_code == 201, r_link.text
    assert handoff_ref["record_id"] in [item["record_id"] for item in r_link.json()["data"]["record_refs"]]


def test_w3_set_capability_refs_and_link_pending_reconcile(project, monkeypatch):
    client = _client_for(project, monkeypatch)
    root = _enc(project.root)
    entry_id = project.entry_cell_id

    # Replace capability refs (deduplicated, order-preserving, and clearable)
    r_caps = client.put(
        f"/api/projects/{root}/cells/{entry_id}/capabilities",
        headers=AUTH,
        json={"refs": ["cap:a", "cap:b", "cap:a"]},
    )
    assert r_caps.status_code == 200, r_caps.text
    assert r_caps.json()["data"]["capability_refs"] == ["cap:a", "cap:b"]

    r_clear = client.put(
        f"/api/projects/{root}/cells/{entry_id}/capabilities",
        headers=AUTH,
        json={"refs": []},
    )
    assert r_clear.status_code == 200
    assert r_clear.json()["data"]["capability_refs"] == []

    # Simulate LINK_PENDING reconciliation idempotently using original link_op_id
    pending_req_id = "sci-20261215-w3pending01"
    link_op_id = str(uuid4())

    r_rec_1 = client.post(
        f"/api/projects/{root}/cells/{entry_id}/requests/reconcile",
        headers=AUTH,
        json={"request_id": pending_req_id, "link_op_id": link_op_id},
    )
    assert r_rec_1.status_code == 201, r_rec_1.text
    d1 = r_rec_1.json()["data"]
    assert d1["reconciled"] is True
    assert d1["already_linked"] is False
    assert pending_req_id in d1["cell"]["request_ids"]

    # Second call with same request_id & link_op_id is idempotent
    r_rec_2 = client.post(
        f"/api/projects/{root}/cells/{entry_id}/requests/reconcile",
        headers=AUTH,
        json={"request_id": pending_req_id, "link_op_id": link_op_id},
    )
    assert r_rec_2.status_code == 201, r_rec_2.text
    d2 = r_rec_2.json()["data"]
    assert d2["reconciled"] is True
    assert d2["already_linked"] is True


def test_w3_validation_404_and_auth(project, monkeypatch):
    client = _client_for(project, monkeypatch)
    root = _enc(project.root)

    # Unauthenticated request rejected
    unauth = client.post(
        f"/api/projects/{root}/cells/{project.entry_cell_id}/records",
        json={"text": "unauth write", "handoff": False},
    )
    assert unauth.status_code == 401

    # Unknown parent cell -> 404 CellNotFound
    missing_parent = str(uuid4())
    r_missing = client.post(
        f"/api/projects/{root}/cells",
        headers=AUTH,
        json={
            "parent_cell_id": missing_parent,
            "name": "Orphan Cell",
            "question": "Q?",
            "purpose": "P",
            "scope": "S",
        },
    )
    assert r_missing.status_code == 404
    assert r_missing.json()["detail"]["code"] == "CellNotFound"

    # Extra unknown field rejected by Pydantic extra="forbid"
    r_extra = client.put(
        f"/api/projects/{root}/cells/{project.entry_cell_id}/capabilities",
        headers=AUTH,
        json={"refs": ["cap:x"], "unexpected_field": True},
    )
    assert r_extra.status_code == 422
