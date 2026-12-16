"""Tests for W3 Projects thin BFF endpoints and ProjectStore integration."""
from __future__ import annotations

import json
import os
from pathlib import Path
from urllib.parse import quote
from uuid import uuid4, uuid5, NAMESPACE_URL

import pytest
from fastapi.testclient import TestClient

bp = pytest.importorskip("bioharness_projects", reason="W3 Projects BFF requires installed bioharness_projects library")

from bioharness_web.app import create_app  # noqa: E402
from bioharness_web.bff.projects import _owner_error  # noqa: E402
from bioharness_web.settings import Settings  # noqa: E402
from support.w1_projects import REQUEST_ID, build_project  # noqa: E402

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


def _set_project_db_mode(project_root: Path, mode: int) -> None:
    bh_dir = project_root / ".bioharness"
    for name in ("project.db", "project.db-wal", "project.db-shm"):
        candidate = bh_dir / name
        if candidate.exists():
            os.chmod(candidate, mode)


def test_w3_create_child_cell_save_record_handoff_and_link_record(project, monkeypatch):
    client = _client_for(project, monkeypatch)
    root = _enc(project.root)
    entry_id = project.entry_cell_id

    op_cell = str(uuid5(NAMESPACE_URL, "w3:conv-1:turn-1:create_cell"))
    create_payload = {
        "parent_cell_id": entry_id,
        "name": "Motif Lineage Scan",
        "question": "How does motif conservation vary across lineages?",
        "purpose": "Verify W3 child cell creation",
        "scope": "Synthetic test project",
        "capability_refs": ["cap:hmmscan", "cap:hmmscan", "cap:phylo"],
        "op_id": op_cell,
    }
    r_cell = client.post(f"/api/projects/{root}/cells", headers=AUTH, json=create_payload)
    assert r_cell.status_code == 201, r_cell.text
    body_cell = r_cell.json()
    assert body_cell["source"] == {"owner": "bioharness-projects", "interface": "ProjectStore.create_cell"}
    assert body_cell["data"]["parent_cell_id"] == entry_id
    # Owner deduplicates capability_refs while preserving order
    assert body_cell["data"]["capability_refs"] == ["cap:hmmscan", "cap:phylo"]
    child_id = body_cell["data"]["cell_id"]

    # Idempotent replay on create_cell with identical payload & op_id
    r_cell_replay = client.post(f"/api/projects/{root}/cells", headers=AUTH, json=create_payload)
    assert r_cell_replay.status_code == 201
    assert r_cell_replay.json()["data"]["cell_id"] == child_id

    # Reusing the same op_id with a different payload triggers 409 OpConflict from owner
    r_cell_conflict = client.post(
        f"/api/projects/{root}/cells",
        headers=AUTH,
        json={**create_payload, "name": "Different Cell Name"},
    )
    assert r_cell_conflict.status_code == 409
    assert r_cell_conflict.json()["detail"]["code"] == "OpConflict"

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

    # Link record ref from child cell onto entry cell via docs/architecture.md §4.2 route
    r_link = client.post(
        f"/api/projects/{root}/cells/{entry_id}/links",
        headers=AUTH,
        json={"ref": handoff_ref},
    )
    assert r_link.status_code == 201, r_link.text
    assert r_link.json()["source"] == {"owner": "bioharness-projects", "interface": "ProjectStore.link_record"}
    assert handoff_ref["record_id"] in [item["record_id"] for item in r_link.json()["data"]["record_refs"]]


def test_w3_set_capability_refs_and_op_idempotency(project, monkeypatch):
    client = _client_for(project, monkeypatch)
    root = _enc(project.root)
    entry_id = project.entry_cell_id

    op_caps = str(uuid5(NAMESPACE_URL, "w3:conv-1:turn-2:set_caps"))
    r_caps = client.put(
        f"/api/projects/{root}/cells/{entry_id}/capabilities",
        headers=AUTH,
        json={"refs": ["cap:a", "cap:b", "cap:a"], "op_id": op_caps},
    )
    assert r_caps.status_code == 200, r_caps.text
    assert r_caps.json()["data"]["capability_refs"] == ["cap:a", "cap:b"]

    # Replaying the exact payload succeeds idempotently; mutating payload with same op_id conflicts (409)
    r_caps_replay = client.put(
        f"/api/projects/{root}/cells/{entry_id}/capabilities",
        headers=AUTH,
        json={"refs": ["cap:a", "cap:b", "cap:a"], "op_id": op_caps},
    )
    assert r_caps_replay.status_code == 200
    assert r_caps_replay.json()["data"]["capability_refs"] == ["cap:a", "cap:b"]

    r_caps_conflict = client.put(
        f"/api/projects/{root}/cells/{entry_id}/capabilities",
        headers=AUTH,
        json={"refs": ["cap:a", "cap:b"], "op_id": op_caps},
    )
    assert r_caps_conflict.status_code == 409
    assert r_caps_conflict.json()["detail"]["code"] == "OpConflict"

    r_clear = client.put(
        f"/api/projects/{root}/cells/{entry_id}/capabilities",
        headers=AUTH,
        json={"refs": []},
    )
    assert r_clear.status_code == 200
    assert r_clear.json()["data"]["capability_refs"] == []


def test_w3_link_pending_fault_injection_and_reconcile(project, monkeypatch):
    """Fault injection (read-only project.db) reproduces LINK_PENDING and reconciles via transcript steps 18a-18d."""
    client = _client_for(project, monkeypatch)
    root = _enc(project.root)
    entry_id = project.entry_cell_id

    pending_req_id = "sci-20261215-w3pending01"
    link_op_id = str(uuid5(NAMESPACE_URL, "w3:conv-1:turn-3:link_request"))

    try:
        # Step 18a: make project.db read-only so link_request fails while Core request would remain unlinked
        _set_project_db_mode(project.root, 0o444)
        r_fail = client.post(
            f"/api/projects/{root}/cells/{entry_id}/requests",
            headers=AUTH,
            json={"request_id": pending_req_id, "op_id": link_op_id},
        )
        assert r_fail.status_code == 502, r_fail.text
        detail = r_fail.json()["detail"]
        assert detail["origin"] == "bioharness-projects"
        assert detail["code"] == "OperationalError"
        assert "readonly" in detail["message"].lower()

        # Step 18b: query operation status -> ABSENT, and request owner -> None
        r_op_absent = client.get(f"/api/projects/{root}/operations/{link_op_id}", headers=AUTH)
        assert r_op_absent.status_code == 200, r_op_absent.text
        assert r_op_absent.json()["source"] == {"owner": "bioharness-projects", "interface": "ProjectStore.find_op"}
        assert r_op_absent.json()["data"] == {"status": "ABSENT", "op_id": link_op_id}

        r_owner_none = client.get(f"/api/projects/{root}/requests/{pending_req_id}/owner", headers=AUTH)
        assert r_owner_none.status_code == 200, r_owner_none.text
        assert r_owner_none.json()["source"] == {
            "owner": "bioharness-projects",
            "interface": "ProjectStore.cell_for_request",
        }
        assert r_owner_none.json()["data"] is None
    finally:
        # Restore permissions on project.db and any SQLite -wal/-shm files
        _set_project_db_mode(project.root, 0o644)

    # Step 18c: reconcile by re-linking with the EXACT same op_id; response is owner's CellManifest verbatim
    r_link = client.post(
        f"/api/projects/{root}/cells/{entry_id}/requests",
        headers=AUTH,
        json={"request_id": pending_req_id, "op_id": link_op_id},
    )
    assert r_link.status_code == 201, r_link.text
    body_link = r_link.json()
    assert body_link["source"] == {"owner": "bioharness-projects", "interface": "ProjectStore.link_request"}
    assert body_link["data"]["cell_id"] == entry_id
    assert pending_req_id in body_link["data"]["request_ids"]

    # Step 18d: operation status is now COMMITTED with verbatim CellManifest result; owner lookup matches
    r_op_done = client.get(f"/api/projects/{root}/operations/{link_op_id}", headers=AUTH)
    assert r_op_done.status_code == 200, r_op_done.text
    op_data = r_op_done.json()["data"]
    assert op_data["status"] == "COMMITTED"
    assert op_data["op_id"] == link_op_id
    assert op_data["result"]["cell_id"] == entry_id
    assert pending_req_id in op_data["result"]["request_ids"]

    r_owner = client.get(f"/api/projects/{root}/requests/{pending_req_id}/owner", headers=AUTH)
    assert r_owner.status_code == 200, r_owner.text
    assert r_owner.json()["data"]["cell_id"] == entry_id

    # Idempotent replay with same (request_id, op_id) returns the same CellManifest
    r_replay = client.post(
        f"/api/projects/{root}/cells/{entry_id}/requests",
        headers=AUTH,
        json={"request_id": pending_req_id, "op_id": link_op_id},
    )
    assert r_replay.status_code == 201
    assert r_replay.json()["data"]["cell_id"] == entry_id

    # Reusing the same op_id with a different request_id must NOT be bypassed; owner raises 409 OpConflict
    r_op_conflict = client.post(
        f"/api/projects/{root}/cells/{entry_id}/requests",
        headers=AUTH,
        json={"request_id": "sci-20261215-different", "op_id": link_op_id},
    )
    assert r_op_conflict.status_code == 409
    assert r_op_conflict.json()["detail"]["code"] == "OpConflict"


def test_w3_negative_owner_errors_and_security_boundaries(project, monkeypatch):
    client = _client_for(project, monkeypatch)
    root = _enc(project.root)

    # 1. RequestOwned -> 409 verbatim from owner (REQUEST_ID is already owned by entry_cell_id)
    r_owned = client.post(
        f"/api/projects/{root}/cells/{project.child_cell_id}/requests",
        headers=AUTH,
        json={"request_id": REQUEST_ID, "op_id": str(uuid4())},
    )
    assert r_owned.status_code == 409, r_owned.text
    owned_detail = r_owned.json()["detail"]
    assert owned_detail["origin"] == "bioharness-projects"
    assert owned_detail["code"] == "RequestOwned"
    assert owned_detail["owner"]["exception"] == "RequestOwned"

    # 2. Record link negative cases: unregistered ref (409 InvalidProject) & wrong digest on existing ref (409)
    r_unreg = client.post(
        f"/api/projects/{root}/cells/{project.child_cell_id}/links",
        headers=AUTH,
        json={"ref": {"cell_id": project.entry_cell_id, "record_id": str(uuid4()), "sha256": "0" * 64}},
    )
    assert r_unreg.status_code == 409
    assert r_unreg.json()["detail"]["code"] == "InvalidProject"

    bad_handoff_ref = {**project.handoff, "sha256": "f" * 64}
    r_bad_sha = client.post(
        f"/api/projects/{root}/cells/{project.child_cell_id}/links",
        headers=AUTH,
        json={"ref": bad_handoff_ref},
    )
    assert r_bad_sha.status_code == 409
    assert r_bad_sha.json()["detail"]["code"] == "InvalidProject"

    # 3. RecordRefDigestMismatch & RecordRefNotRegistered -> 409 via read_record and _owner_error mapping
    r_digest_mismatch = client.get(
        f"/api/projects/{root}/records/{project.entry_cell_id}/{project.handoff['record_id']}",
        params={"sha256": "f" * 64},
        headers=AUTH,
    )
    assert r_digest_mismatch.status_code == 409
    assert r_digest_mismatch.json()["detail"]["code"] == "RecordRefDigestMismatch"

    r_not_registered = client.get(
        f"/api/projects/{root}/records/{project.entry_cell_id}/{uuid4()}",
        params={"sha256": "0" * 64},
        headers=AUTH,
    )
    assert r_not_registered.status_code == 409
    assert r_not_registered.json()["detail"]["code"] == "RecordRefNotRegistered"

    # Verify remaining owner exception mappings directly
    assert _owner_error(bp.RequestOwned("req", "cell")).status == 409
    assert _owner_error(bp.ProjectExists(project.root, "pid")).status == 409
    assert _owner_error(bp.NestedProject(project.root / "sub", project.root)).status == 409
    assert _owner_error(bp.ContainsProject(project.scan_root, [project.root])).status == 409
    assert _owner_error(bp.UnknownOperation(str(uuid4()), RuntimeError("commit failed"))).status == 502

    # 4. workdir escape attempts -> 422 from owner validated_workdir
    outside = project.scan_root.parent / "outside-dir"
    outside.mkdir(exist_ok=True)
    escape_link = project.root / "escape-link"
    escape_link.symlink_to(outside)

    for bad_workdir in ("../outside-dir", str(outside), ".bioharness", "escape-link"):
        r_wd = client.post(
            f"/api/projects/{root}/cells",
            headers=AUTH,
            json={
                "parent_cell_id": project.entry_cell_id,
                "name": "Escape Attempt",
                "question": "Q?",
                "purpose": "P",
                "scope": "S",
                "workdir": bad_workdir,
            },
        )
        assert r_wd.status_code == 422, (bad_workdir, r_wd.status_code, r_wd.text)
        assert r_wd.json()["detail"]["origin"] == "bioharness-projects"
        assert r_wd.json()["detail"]["code"] == "ValueError"

    # 5. Auth, missing parent (404), invalid op_id (422), missing required op_id (422), extra field (422)
    unauth = client.post(
        f"/api/projects/{root}/cells/{project.entry_cell_id}/records",
        json={"text": "unauth write", "handoff": False},
    )
    assert unauth.status_code == 401

    r_missing = client.post(
        f"/api/projects/{root}/cells",
        headers=AUTH,
        json={
            "parent_cell_id": str(uuid4()),
            "name": "Orphan Cell",
            "question": "Q?",
            "purpose": "P",
            "scope": "S",
        },
    )
    assert r_missing.status_code == 404
    assert r_missing.json()["detail"]["code"] == "CellNotFound"

    r_bad_op = client.get(f"/api/projects/{root}/operations/not-a-uuid", headers=AUTH)
    assert r_bad_op.status_code == 422
    assert r_bad_op.json()["detail"]["origin"] == "bioharness-projects"

    r_missing_op = client.post(
        f"/api/projects/{root}/cells/{project.entry_cell_id}/requests",
        headers=AUTH,
        json={"request_id": "sci-20261215-no-op"},
    )
    assert r_missing_op.status_code == 422

    r_extra = client.put(
        f"/api/projects/{root}/cells/{project.entry_cell_id}/capabilities",
        headers=AUTH,
        json={"refs": ["cap:x"], "unexpected_field": True},
    )
    assert r_extra.status_code == 422


def test_w3_init_project_idempotency_force_confirmation_and_boundaries(project, monkeypatch):
    client = _client_for(project, monkeypatch)
    new_root = project.scan_root / "new-motif-project"
    op_init = str(uuid5(NAMESPACE_URL, "w3:conv-2:turn-1:init_project"))

    init_payload = {
        "root": str(new_root),
        "name": "New Motif Project",
        "question": "Which motif variants preserve binding?",
        "purpose": "Initialize a fresh Project inside scan_root",
        "scope": "Synthetic motif panel",
        "expected_delivery": "Ranked candidate table",
        "workspace_template": "none",
        "op_id": op_init,
    }
    r_init = client.post("/api/projects", headers=AUTH, json=init_payload)
    assert r_init.status_code == 201, r_init.text
    body = r_init.json()
    assert body["source"] == {"owner": "bioharness-projects", "interface": "ProjectStore.init"}
    assert body["data"]["project"]["workspace_root"] == str(new_root)
    assert body["data"]["project"]["name"] == "New Motif Project"
    assert body["data"]["entry_cell"]["cell_id"] == body["data"]["project"]["entry_cell_id"]
    assert body["data"]["warnings"] == []

    # Replaying identical payload & op_id is idempotent
    r_replay = client.post("/api/projects", headers=AUTH, json=init_payload)
    assert r_replay.status_code == 201, r_replay.text
    assert r_replay.json()["data"]["project"]["project_id"] == body["data"]["project"]["project_id"]

    # Same op_id with a different payload triggers 409 OpConflict
    r_op_conflict = client.post(
        "/api/projects",
        headers=AUTH,
        json={**init_payload, "name": "Renamed Project"},
    )
    assert r_op_conflict.status_code == 409, r_op_conflict.text
    assert r_op_conflict.json()["detail"]["code"] == "OpConflict"

    # Initializing an existing Project without force triggers 409 ProjectExists
    r_exists = client.post(
        "/api/projects",
        headers=AUTH,
        json={**init_payload, "op_id": str(uuid4())},
    )
    assert r_exists.status_code == 409, r_exists.text
    assert r_exists.json()["detail"]["code"] == "ProjectExists"

    # force=true without confirm_force=true is rejected by BFF second-confirmation guard
    r_no_confirm = client.post(
        "/api/projects",
        headers=AUTH,
        json={
            "root": str(project.scan_root / "reroot-candidate"),
            "force": True,
            "confirm_force": False,
        },
    )
    assert r_no_confirm.status_code == 422, r_no_confirm.text
    assert r_no_confirm.json()["detail"]["code"] == "FORCE_CONFIRMATION_REQUIRED"

    # Nested path inside an existing Project is rejected with 409 NestedProject
    r_nested = client.post(
        "/api/projects",
        headers=AUTH,
        json={
            "root": str(project.root / "nested-subproject"),
            "name": "Nested",
            "question": "Q?",
            "purpose": "P",
            "scope": "S",
        },
    )
    assert r_nested.status_code == 409, r_nested.text
    assert r_nested.json()["detail"]["code"] == "NestedProject"

    # Path outside scan_roots is rejected with 403 OUTSIDE_SCAN_ROOTS
    outside_new = project.scan_root.parent / "outside-init-dir"
    r_outside = client.post(
        "/api/projects",
        headers=AUTH,
        json={
            "root": str(outside_new),
            "name": "Outside",
            "question": "Q?",
            "purpose": "P",
            "scope": "S",
        },
    )
    assert r_outside.status_code == 403, r_outside.text
    assert r_outside.json()["detail"]["code"] == "OUTSIDE_SCAN_ROOTS"


def test_w3_check_healthy_and_damaged_without_auto_repair(project, monkeypatch):
    client = _client_for(project, monkeypatch)
    root = _enc(project.root)

    # Healthy project check (deep=false and deep=true)
    r_ok = client.get(f"/api/projects/{root}/check", headers=AUTH)
    assert r_ok.status_code == 200, r_ok.text
    body_ok = r_ok.json()
    assert body_ok["source"] == {"owner": "bioharness-projects", "interface": "ProjectStore.check"}
    assert body_ok["data"]["damaged_t3"] == {}
    assert body_ok["data"]["orphan_t3"] == []
    assert body_ok["data"]["temp_files"] == []
    assert body_ok["data"]["stale_exports"] == []
    assert body_ok["data"]["unknown_cell_dirs"] == []
    assert body_ok["data"]["scan_errors"] == {}

    r_deep = client.get(f"/api/projects/{root}/check", params={"deep": "true"}, headers=AUTH)
    assert r_deep.status_code == 200, r_deep.text
    assert r_deep.json()["data"]["deep_checked"] >= 1

    # Tamper with registered T3 record bytes & add a temp file; check reports without auto-repairing
    t3_file = project.root / ".bioharness" / "cells" / project.entry_cell_id / "records" / f"{project.handoff['sha256']}.md"
    orig_mode = t3_file.stat().st_mode & 0o777
    original_bytes = t3_file.read_bytes()
    tampered_bytes = b"# tampered content\n"
    temp_file = project.root / ".bioharness" / "cells" / project.entry_cell_id / "records" / ".tmp-crash-test"
    temp_file.write_text("stale temp", encoding="utf-8")

    try:
        os.chmod(t3_file, 0o644)
        t3_file.write_bytes(tampered_bytes)

        r_dmg = client.get(f"/api/projects/{root}/check", params={"deep": "true"}, headers=AUTH)
        assert r_dmg.status_code == 200, r_dmg.text
        dmg_data = r_dmg.json()["data"]
        expected_key = f"{project.entry_cell_id}/{project.handoff['record_id']}"
        assert expected_key in dmg_data["damaged_t3"]
        assert f"{project.entry_cell_id}/records/.tmp-crash-test" in dmg_data["temp_files"]
        # check must never mutate/repair the damaged record bytes
        assert t3_file.read_bytes() == tampered_bytes
    finally:
        os.chmod(t3_file, 0o644)
        t3_file.write_bytes(original_bytes)
        os.chmod(t3_file, orig_mode)
