"""Operational project-directory selection uses real POSIX filesystem fixtures.

The test project is synthetic and the real research datasets are never touched.
"""
import hashlib
import json
from dataclasses import replace
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from bioharness_web.app import create_app
from bioharness_web.settings import Settings

from conftest import TOKEN

NODE = "node_" + "a" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def configured(tmp_path, *, root=True):
    allowed = tmp_path / "approved"
    if not allowed.exists():
        allowed.mkdir()
    static = tmp_path / "static"
    if not static.exists():
        static.mkdir()
    env = {
        "BIOHARNESS_WEB_LOCAL_NODE_ID": NODE,
        "BIOHARNESS_WEB_WORKSPACES": json.dumps({"static":str(static)}),
        "BIOHARNESS_WEB_IMPORT_ROOTS": json.dumps({"projects":str(allowed)} if root else {}),
        "BIOHARNESS_WEB_MODEL_BASE_URL": "http://127.0.0.1:9/v1",
        "BIOHARNESS_WEB_MODEL_API_KEY": "synthetic-fixture-key",
        "BIOHARNESS_WEB_MODEL_NAME": "fixture-model",
        "BIOHARNESS_WEB_LEDGER": str(tmp_path / "operations.sqlite3"),
        "BIOHARNESS_WEB_ACCESS_TOKEN": TOKEN,
    }
    return Settings.from_env(env), allowed


def call(client, method, path, data=None, auth=True):
    return client.request(method, path, headers=AUTH if auth else {}, json=data)


def test_readonly_list_and_import_idempotent_no_science_state(tmp_path):
    settings, parent = configured(tmp_path)
    project=parent/"PPGR";project.mkdir()
    f=project/"README.md";f.write_bytes(b"preserve the verified original")
    (parent/"data.tsv").write_text("data")
    (parent/".hidden").mkdir()
    (parent/"alias").symlink_to(project,target_is_directory=True)
    before=hashlib.sha256(f.read_bytes()).hexdigest()
    with TestClient(create_app(settings)) as client:
        assert call(client,"GET","/api/workspace-directories/roots",auth=False).status_code==401
        assert call(client,"GET","/api/workspace-directories/roots").json()=={
            "roots":[{"id":"projects","status":"available"}]}
        listing=call(client,"GET","/api/workspace-directories/candidates?root_id=projects")
        assert listing.status_code==200
        assert listing.json()=={"root_id":"projects",
                                "candidates":[{"name":"PPGR","connected":False}],
                                "partial":False,"truncated":False}
        selected={"root_id":"projects","directory_name":"PPGR"}
        response=call(client,"POST","/api/workspace-directories/import",selected)
        assert response.status_code==201,response.text
        data=response.json();wid=data["workspace_id"]
        assert wid.startswith("loc-") and data["created"] is False
        assert data["missing_documents"]==["PROJECT_BRIEF.md","AGENTS.md"]
        assert call(client,"POST","/api/workspace-directories/import",selected).json()["already_connected"]
        meta=call(client,"GET","/api/meta").json()
        assert meta["workspace_details"][wid]["display_name"]=="PPGR"
        assert meta["workspace_details"][wid]["location_status"]=="available"
        assert str(project) not in json.dumps(meta) and NODE not in json.dumps(meta)
        listed=call(client,"GET","/api/workspace-directories/candidates?root_id=projects").json()
        assert listed["candidates"]==[{"name":"PPGR","connected":True}]
        for name in ("../outside","/absolute",".bioharness","PPGR/../outside","PPGR\\test"):
            denied=call(client,"POST","/api/workspace-directories/import",
                        {"root_id":"projects","directory_name":name})
            assert denied.status_code==422,denied.text
        assert call(client,"POST","/api/workspace-directories/import",
                    {"root_id":"wrong","directory_name":"PPGR"}).status_code==404
    assert hashlib.sha256(f.read_bytes()).hexdigest()==before
    assert not (project/".bioharness").exists()
    assert sorted(p.name for p in project.iterdir())==["README.md"]
    # No new directory service: exact connection data stays in the existing host ledger.
    restarted, _=configured(tmp_path)
    with TestClient(create_app(restarted)) as client:
        meta=call(client,"GET","/api/meta").json()
        assert wid in meta["workspaces"]
        assert meta["workspace_details"][wid]["location_status"]=="available"
        assert call(client,"POST","/api/workspace-directories/import",selected).json()["workspace_id"]==wid


def test_empty_project_init_is_opt_in_and_collision_safe(tmp_path):
    settings,parent=configured(tmp_path)
    old=parent/"occupied";old.mkdir()
    (old/"AGENTS.md").write_bytes(b"old agency instructions")
    with TestClient(create_app(settings)) as client:
        conflict=call(client,"POST","/api/workspace-directories/create",
                      {"root_id":"projects","directory_name":"occupied"})
        assert conflict.status_code==409
        assert (old/"AGENTS.md").read_bytes()==b"old agency instructions"
        name="木质组学 84K"
        result=call(client,"POST","/api/workspace-directories/create",
                    {"root_id":"projects","directory_name":name})
        assert result.status_code==201,result.text
        d=result.json();wid=d["workspace_id"]
        assert d["created"] is True and d["missing_documents"]==[]
        project=parent/name
        assert {x.name for x in project.iterdir()}=={"README.md","AGENTS.md","PROJECT_BRIEF.md"}
        assert not (project/".git").exists() and not (project/".bioharness").exists()
        assert "To be supplied" in (project/"PROJECT_BRIEF.md").read_text()
        first={x.name:hashlib.sha256(x.read_bytes()).hexdigest() for x in project.iterdir()}
        assert call(client,"POST","/api/workspace-directories/create",
                    {"root_id":"projects","directory_name":name}).status_code==409
        existing=call(client,"POST","/api/workspace-directories/import",
                      {"root_id":"projects","directory_name":name})
        assert existing.json()["workspace_id"]==wid and existing.json()["already_connected"]
        assert first=={x.name:hashlib.sha256(x.read_bytes()).hexdigest() for x in project.iterdir()}
    restarted,_=configured(tmp_path)
    with TestClient(create_app(restarted)) as client:
        assert wid in call(client,"GET","/api/meta").json()["workspaces"]


def test_root_revoke_and_directory_replacement_never_redirect_previous_binding(tmp_path):
    settings,parent=configured(tmp_path)
    project=parent/"PPGR";project.mkdir()
    (project/"data.bin").write_bytes(b"original")
    with TestClient(create_app(settings)) as client:
        data=call(client,"POST","/api/workspace-directories/import",
                  {"root_id":"projects","directory_name":"PPGR"}).json()
        wid=data["workspace_id"]
    project.rename(parent/"moved")
    project.symlink_to(parent/"moved",target_is_directory=True)
    with TestClient(create_app(settings)) as client:
        meta=call(client,"GET","/api/meta").json()
        assert meta["workspace_details"][wid]["location_status"]=="unavailable"
        assert call(client,"POST",f"/api/workspaces/{wid}/conversations",
                    {"text":"synthetic question"}).status_code==503
        assert call(client,"POST","/api/workspace-directories/import",
                    {"root_id":"projects","directory_name":"PPGR"}).status_code==409
    project.unlink()
    project.mkdir()
    (project/"data.bin").write_bytes(b"fake replacement")
    with TestClient(create_app(configured(tmp_path)[0])) as client:
        meta=call(client,"GET","/api/meta").json()
        assert meta["workspace_details"][wid]["location_status"]=="unavailable"
        assert call(client,"POST","/api/workspace-directories/import",
                    {"root_id":"projects","directory_name":"PPGR"}).status_code==409
    # The former root can be revoked without deleting the technical association.
    no_root,_=configured(tmp_path,root=False)
    with TestClient(create_app(no_root)) as client:
        meta=call(client,"GET","/api/meta").json()
        assert wid in meta["workspaces"]
        assert meta["workspace_details"][wid]["location_status"]=="unavailable"
        # Removing the approved-parent configuration removes the mutation routes.
        assert call(client,"GET","/api/workspace-directories/roots").status_code==404
        assert call(client,"POST",f"/api/workspaces/{wid}/conversations",
                    {"text":"synthetic question"}).status_code==503


def test_partial_initialization_is_disclosed_and_never_auto_deleted(tmp_path, monkeypatch):
    import os
    from bioharness_web import project_directories
    settings,parent=configured(tmp_path)
    actual_open=os.open

    def fail_second_template(path, flags, *args, **kwargs):
        if path=="PROJECT_BRIEF.md" and kwargs.get("dir_fd") is not None:
            raise PermissionError("synthetic second-file failure")
        return actual_open(path,flags,*args,**kwargs)

    with TestClient(create_app(settings)) as client:
        with monkeypatch.context() as patch:
            patch.setattr(project_directories.os,"open",fail_second_template)
            broken=call(client,"POST","/api/workspace-directories/create",
                        {"root_id":"projects","directory_name":"partial-test"})
        assert broken.status_code==503,broken.text
        assert broken.json()["detail"]["code"]=="INITIALIZATION_PARTIAL"
        dest=parent/"partial-test"
        assert (dest/"README.md").exists()
        assert not (dest/"PROJECT_BRIEF.md").exists()
        assert not (dest/"AGENTS.md").exists()
        assert not (dest/".bioharness").exists()
        meta=call(client,"GET","/api/meta").json()
        assert len(meta["workspaces"])==1  # existing static workspace only
        imported=call(client,"POST","/api/workspace-directories/import",
                      {"root_id":"projects","directory_name":"partial-test"})
        assert imported.status_code==201
        assert imported.json()["missing_documents"]==["PROJECT_BRIEF.md","AGENTS.md"]
        assert not (dest/"PROJECT_BRIEF.md").exists()


def test_approved_root_symlink_disappearing_parent_and_static_identity(tmp_path):
    settings,parent=configured(tmp_path)
    old=parent/"existing";old.mkdir()
    static=tmp_path/"static"
    assert static.exists()
    with TestClient(create_app(settings)) as client:
        assert call(client,"POST","/api/workspace-directories/import",
                    {"root_id":"projects","directory_name":"existing"}).status_code==201
    parent.rename(tmp_path/"other-location")
    parent.symlink_to(tmp_path/"other-location",target_is_directory=True)
    with TestClient(create_app(configured(tmp_path)[0])) as client:
        assert call(client,"GET","/api/workspace-directories/roots").json()=={
            "roots":[{"id":"projects","status":"unavailable"}]}
        assert call(client,"GET","/api/workspace-directories/candidates?root_id=projects").status_code==503
        assert call(client,"POST","/api/workspace-directories/create",
                    {"root_id":"projects","directory_name":"new"}).status_code==503
        assert not (tmp_path/"other-location"/"new").exists()


@pytest.mark.parametrize("bad", [
    "../relative","/",".","//other/dir","/tmp/.bioharness","not-a-path",123,
])
def test_import_roots_reject_malformed_or_private_parents(tmp_path,bad):
    cfg,_=configured(tmp_path)
    from bioharness_web.settings import parse_import_roots
    import json
    with pytest.raises(ValueError):
        parse_import_roots(json.dumps({"bad":bad}))
