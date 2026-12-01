"""Existing request attaches through actual public Core CLI after UI-style import."""
import hashlib
import json
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from bioharness_web.app import create_app
from conftest import TOKEN
from synthetic_workspace import core
from test_runtime import QUESTION
from test_project_locator import config as locator_config

pytestmark=pytest.mark.skipif(not shutil.which("bioharness-host"),
                              reason="installed public Core CLI required")
AUTH={"Authorization":f"Bearer {TOKEN}"}
NODE="node_"+"a"*32


def test_existing_scoped_research_request_is_attached_without_restarting_science(tmp_path):
    from bioharness_web.settings import Settings
    parent=tmp_path/"projects";parent.mkdir()
    project=parent/"PPGR";project.mkdir()
    original=project/"README.md";original.write_bytes(b"existing project reference")
    begun=core(project,"science_begin",{"question":QUESTION,
                                       "scope":{"id":"example-project","create":True}})
    rid=begun["request_id"]
    record=project/".bioharness"/"requests"/(rid+".json")
    previous=hashlib.sha256(record.read_bytes()).hexdigest()
    env={"BIOHARNESS_WEB_ACCESS_TOKEN":TOKEN,
         "BIOHARNESS_WEB_LOCAL_NODE_ID":NODE,
         "BIOHARNESS_WEB_IMPORT_ROOTS":json.dumps({"projects":str(parent)}),
         "BIOHARNESS_WEB_WORKSPACES":json.dumps({"old":str(tmp_path)}),
         "BIOHARNESS_WEB_MODEL_BASE_URL":"http://127.0.0.1:9/v1",
         "BIOHARNESS_WEB_MODEL_API_KEY":"synthetic-fixture",
         "BIOHARNESS_WEB_MODEL_NAME":"fixture",
         "BIOHARNESS_WEB_LEDGER":str(tmp_path/"technical-ledger.sqlite3")}
    with TestClient(create_app(Settings.from_env(env))) as client:
        imp=client.post("/api/workspace-directories/import",
                        json={"root_id":"projects","directory_name":"PPGR"},headers=AUTH)
        assert imp.status_code==201,imp.text
        wid=imp.json()["workspace_id"]
        now=client.get(f"/api/workspaces/{wid}/views/now",params={"request_id":rid},headers=AUTH)
        assert now.status_code==200,now.text
        assert now.json()["data"]["question"]==QUESTION
        attached=client.post(f"/api/workspaces/{wid}/conversations",
                             json={"request_id":rid},headers=AUTH)
        assert attached.status_code==201,attached.text
        conv=attached.json()["conversation"]["id"]
        assert attached.json()["conversation"]["request_id"]==rid
        assert hashlib.sha256(record.read_bytes()).hexdigest()==previous
        assert len(list(record.parent.glob("*.json")))==1
    with TestClient(create_app(Settings.from_env(env))) as client:
        state=client.get(f"/api/workspaces/{wid}/conversations/{conv}",headers=AUTH)
        assert state.status_code==200,state.text
        assert state.json()["conversation"]["request_id"]==rid
        assert hashlib.sha256(record.read_bytes()).hexdigest()==previous
        assert original.read_bytes()==b"existing project reference"



def test_new_project_starts_exactly_one_core_request_in_created_directory(tmp_path):
    import time
    from bioharness_web.settings import Settings
    from support.fake_openai import FakeOpenAI
    from test_runtime import Script, tool, PLAN, SUBMIT, DELIVER

    parent=tmp_path/"approved";parent.mkdir()
    static=tmp_path/"old-static";static.mkdir()
    script=Script(tool("science_plan",{"plan":PLAN}),
                  tool("science_submit",SUBMIT),
                  tool("science_deliver",DELIVER))
    with FakeOpenAI(script) as provider:
        cfg=Settings.from_env({
            "BIOHARNESS_WEB_ACCESS_TOKEN":TOKEN,
            "BIOHARNESS_WEB_LOCAL_NODE_ID":NODE,
            "BIOHARNESS_WEB_IMPORT_ROOTS":json.dumps({"projects":str(parent)}),
            "BIOHARNESS_WEB_WORKSPACES":json.dumps({"old":str(static)}),
            "BIOHARNESS_WEB_MODEL_BASE_URL":provider.base_url,
            "BIOHARNESS_WEB_MODEL_API_KEY":"synthetic-test-key",
            "BIOHARNESS_WEB_MODEL_NAME":"fake-model",
            "BIOHARNESS_WEB_LEDGER":str(tmp_path/"existing-host-ledger.sqlite3"),
        })
        with TestClient(create_app(cfg)) as client:
            created=client.post("/api/workspace-directories/create",
                                json={"root_id":"projects","directory_name":"New PPGR research"},
                                headers=AUTH)
            assert created.status_code==201,created.text
            wid=created.json()["workspace_id"]
            project=parent/"New PPGR research"
            assert not (project/".bioharness").exists()
            started=client.post(f"/api/workspaces/{wid}/conversations",
                                json={"text":QUESTION},headers=AUTH)
            assert started.status_code==201,started.text
            conversation=started.json()["conversation"]["id"]
            while True:
                state=client.get(f"/api/workspaces/{wid}/conversations/{conversation}",
                                 headers=AUTH).json()
                if state["active_run"] is None:
                    break
                time.sleep(0.1)
            rid=state["conversation"]["request_id"]
            assert rid and rid.startswith("sci-")
            assert len(list((project/".bioharness"/"requests").glob("*.json")))==1
            now=core(project,"science_now",{"request_id":rid})
            assert now["question"]==QUESTION and now["phase"]=="DELIVERED"
            assert now["answer"]==DELIVER["answer"]
            assert not (static/".bioharness").exists()
            assert (project/"AGENTS.md").is_file()
            assert len([e for e in client.app.state.runtime.ledger.events(conversation)
                        if e["type"]=="operation.started" and e["data"]["name"]=="science_begin"])==1
