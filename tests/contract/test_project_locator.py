"""Same-host operator locator, real public Core/Governance and Web restart.

All data are synthetic engineering fixtures, not a scientific evaluation.
"""
import hashlib
import json
import shutil
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from bioharness_web.app import create_app
from bioharness_web.settings import Settings, ModelSettings
from dataclasses import replace
from conftest import TOKEN
from support.fake_openai import FakeOpenAI
from synthetic_workspace import core
from test_runtime import Script, tool, QUESTION, PLAN, SUBMIT, DELIVER

pytestmark = pytest.mark.skipif(
    not (shutil.which("bioharness-host") and shutil.which("bioharness-governance")),
    reason="public BioHarness CLIs are not installed")

AUTH={"Authorization":f"Bearer {TOKEN}"}
NODE="node_"+"a"*32


def config(root, project, label, provider=None):
    entries={label:{"locator":{"node_id":NODE,"canonical_path":str(project)}}}
    env={"BIOHARNESS_WEB_WORKSPACES":json.dumps(entries),
         "BIOHARNESS_WEB_LOCAL_NODE_ID":NODE,
         "BIOHARNESS_WEB_ACCESS_TOKEN":TOKEN}
    settings=Settings.from_env(env)
    if provider is not None:
        settings=replace(settings, model=ModelSettings(base_url=provider.base_url,api_key="sk-test-fixture",name="fake-model"),
                         ledger_path=root/"web.sqlite3")
    return settings


def test_existing_request_continues_at_original_location_after_host_restart(tmp_path):
    project=(tmp_path/"existing-project").resolve()
    project.mkdir()
    original=project/"README.md"; original.write_bytes(b"existing research fixture")
    begun=core(project,"science_begin",{"question":QUESTION,
                                      "scope":{"id":"fixture-project","create":True}})
    rid=begun["request_id"]
    req=project/".bioharness"/"requests"/(rid+".json")
    original_record=req.read_bytes()
    script=Script(tool("science_plan",{"plan":PLAN}), tool("science_submit",SUBMIT),
                  tool("science_deliver",DELIVER))
    with FakeOpenAI(script) as provider:
        settings=config(tmp_path,project,"PPGR",provider)
        wid=next(iter(settings.workspaces))
        url=f"/api/workspaces/{wid}"
        with TestClient(create_app(settings)) as client:
            assert client.get("/api/meta").status_code==401
            meta=client.get("/api/meta",headers=AUTH).json()
            assert meta["workspaces"]==[wid]
            assert meta["workspace_details"][wid]["display_name"]=="PPGR"
            assert meta["workspace_details"][wid]["location_status"]=="available"
            assert str(project) not in json.dumps(meta) and NODE not in json.dumps(meta)
            snap=client.get(url+"/views/now",params={"request_id":rid},headers=AUTH)
            assert snap.status_code==200 and snap.json()["data"]["question"]==QUESTION
            tree=client.get(url+"/views/tree",headers=AUTH).json()
            assert tree["ok"] and tree["data"]["scope_count"]==1
            assert req.read_bytes()==original_record
            attached=client.post(url+"/conversations",json={"request_id":rid},headers=AUTH)
            assert attached.status_code==201,attached.text
            conv=attached.json()["conversation"]["id"]
            assert attached.json()["conversation"]["workspace"]==wid
            assert attached.json()["run_id"] is None
            assert len(list(req.parent.glob("*.json")))==1
            assert original.read_bytes()==b"existing research fixture"
        # A change of display name is not a new workspace or conversation.
        restarted=config(tmp_path,project,"renamed-project",provider)
        assert list(restarted.workspaces)==[wid]
        with TestClient(create_app(restarted)) as client:
            base=url+"/conversations/"+conv
            state=client.get(base,headers=AUTH)
            assert state.status_code==200 and state.json()["conversation"]["request_id"]==rid
            assert client.post(base+"/runs",json={},headers=AUTH).status_code==202
            while True:
                state=client.get(base,headers=AUTH)
                assert state.status_code==200,state.text
                if state.json()["active_run"] is None:
                    break
                time.sleep(.1)
            now=core(project,"science_now",{"request_id":rid})
            assert now["phase"]=="DELIVERED" and now["question"]==QUESTION
            assert now["answer"]==DELIVER["answer"]
            assert len(list(req.parent.glob("*.json")))==1
            events=client.app.state.runtime.ledger.events(conv)
            assert not any(e["type"]=="operation.started" and e["data"]["name"]=="science_begin"
                           for e in events)
            assert any(e["type"]=="run.finished" and e["data"]["state"]=="FINISHED" for e in events)
            assert original.read_bytes()==b"existing research fixture"
        # Moving the directory and leaving a symlink must not redirect requests.
        moved=tmp_path/"moved"; project.rename(moved); project.symlink_to(moved,target_is_directory=True)
        before={str(x.relative_to(moved)):hashlib.sha256(x.read_bytes()).hexdigest()
                for x in moved.rglob("*") if x.is_file()}
        with TestClient(create_app(config(tmp_path,project,"PPGR",provider))) as client:
            meta=client.get("/api/meta",headers=AUTH).json()
            assert meta["workspace_details"][wid]["location_status"]=="unavailable"
            assert client.get(url+"/views/now",params={"request_id":rid},headers=AUTH).status_code==503
            denied=client.post(url+"/conversations",json={"text":"new fixture question"},headers=AUTH)
            assert denied.status_code==503 and denied.json()["detail"]["code"]=="WORKSPACE_UNAVAILABLE"
            assert client.get(url+"/conversations",headers=AUTH).json()[0]["id"]==conv
        after={str(x.relative_to(moved)):hashlib.sha256(x.read_bytes()).hexdigest()
               for x in moved.rglob("*") if x.is_file()}
        assert before==after
