"""Opt-in historical text BFF contracts: no path input, no live-file fallback."""
import hashlib

from fastapi.testclient import TestClient

from bioharness_web.app import create_app
from bioharness_web.sources import Sources
from conftest import TOKEN

AUTH={"Authorization":f"Bearer {TOKEN}"}
SHA=hashlib.sha256(b"historical evidence\n").hexdigest()
ANCHOR={"request_id":"sci-fixture","submission_index":1,
        "evidence_id":"e1","sha256":SHA}
URL="/api/workspaces/pilot/evidence-history"


def client_and_owner(settings,fake_runner):
    return TestClient(create_app(settings,sources=Sources(settings,fake_runner)))


def owner_history(status="AVAILABLE",content="historical evidence\n"):
    return {
        "ok":True,"recorded_reference":"MATCH",
        "snapshot_integrity":"MATCH" if status in ("AVAILABLE","TOO_LARGE") else status,
        "content_status":status,"content":content if status=="AVAILABLE" else None,
        "evidence":{"id":"e1","kind":"file","sha256":SHA,"source":"/tmp/private/paper.md"},
        "note":"Recorded content identity only.",
    }


def test_historical_body_is_lazy_authorized_and_reverified(settings,fake_runner):
    fake_runner.answers["evidence"]=owner_history()
    client=client_and_owner(settings,fake_runner)
    assert client.get(URL,params=ANCHOR).status_code==401
    assert fake_runner.calls==[]
    response=client.get(URL,params=ANCHOR,headers=AUTH)
    assert response.status_code==200,response.text
    assert response.headers["cache-control"]=="no-store"
    body=response.json()
    assert body["ok"] and body["content_status"]=="AVAILABLE"
    assert body["content"]=="historical evidence\n"
    assert body["snapshot_integrity"]=="MATCH"
    assert "/tmp/private/" not in response.text
    assert body["selector"]==ANCHOR
    argv,params=fake_runner.calls[0]
    assert argv[2]=="evidence"
    assert "--include-content" in argv
    assert f"--sha256={SHA}" in argv
    assert params is None


def test_unavailable_history_never_substitutes_current_file(settings,fake_runner,workspace_dir):
    (workspace_dir/"paper.md").write_text("current data differs from saved bytes",encoding="utf-8")
    fake_runner.answers["evidence"]=owner_history("NOT_SNAPSHOTTED")
    result=client_and_owner(settings,fake_runner).get(URL,params=ANCHOR,headers=AUTH)
    assert result.status_code==200
    assert result.json()["content_status"]=="NOT_SNAPSHOTTED"
    assert result.json()["content"] is None
    assert "current data differs" not in result.text


def test_owner_byte_mismatch_fails_closed(settings,fake_runner):
    fake_runner.answers["evidence"]=owner_history("AVAILABLE","different text")
    result=client_and_owner(settings,fake_runner).get(URL,params=ANCHOR,headers=AUTH)
    assert result.status_code==502
    assert result.json()["detail"]["code"]=="OWNER_HISTORY_INVALID"
    assert "different text" not in result.text


def test_unrecorded_anchor_is_owner_refusal_not_guessed_file(settings,fake_runner):
    fake_runner.answers["evidence"]={"ok":False,"error":"Evidence reference does not match the recorded version"}
    result=client_and_owner(settings,fake_runner).get(URL,params=ANCHOR,headers=AUTH)
    assert result.status_code==200
    assert result.json()["ok"] is False
    assert "content" not in result.json()
    assert result.json()["error"]["origin"]=="project-governance"


def test_history_invalid_selector_and_unknown_workspace(settings,fake_runner):
    client=client_and_owner(settings,fake_runner)
    bad=client.get(URL,params={**ANCHOR,"sha256":"0"},headers=AUTH)
    assert bad.status_code==422
    wrong=client.get("/api/workspaces/unknown/evidence-history",params=ANCHOR,headers=AUTH)
    assert wrong.status_code==404
    assert fake_runner.calls==[]


def test_different_recorded_statuses_keep_null_contents(settings,fake_runner):
    client=client_and_owner(settings,fake_runner)
    for status in ("UNAVAILABLE","MISMATCH","UNSUPPORTED_FORMAT","TOO_LARGE"):
        fake_runner.answers["evidence"]=owner_history(status)
        answer=client.get(URL,params=ANCHOR,headers=AUTH)
        assert answer.status_code==200,answer.text
        assert answer.json()["content_status"]==status
        assert answer.json()["content"] is None



def test_managed_governance_owner_receives_explicit_content_flag_without_cli_fallback(
        settings, fake_runner, monkeypatch):
    from dataclasses import replace
    from bioharness_web import mcp_tools
    from bioharness_web.settings import HubEndpoint

    hub = HubEndpoint("http://127.0.0.1:27861/mcp", "a" * 32,
                      "shared-manager-profile", "b" * 32, execution_node="test-node")
    configured = replace(settings, default_module_hub=hub)
    observed = []

    async def public_owner_read(endpoint, tool, arguments, **kwargs):
        observed.append((endpoint, tool, arguments))
        return owner_history()

    monkeypatch.setattr(mcp_tools, "read_json_object", public_owner_read)
    result = client_and_owner(configured, fake_runner).get(URL, params=ANCHOR, headers=AUTH)
    assert result.status_code == 200, result.text
    assert result.json()["content_status"] == "AVAILABLE"
    assert len(observed) == 1
    endpoint, tool, arguments = observed[0]
    assert endpoint.manager_workspace_id == "shared-manager-profile"
    assert tool == "governance_evidence"
    assert arguments == {**ANCHOR, "include_content": True}
    assert fake_runner.calls == []


    from bioharness_web.cli import ToolError

    async def public_owner_failure(endpoint, tool, arguments, **kwargs):
        raise ToolError("MCP_UNAVAILABLE", "Configured historical-content owner is unavailable")

    monkeypatch.setattr(mcp_tools, "read_json_object", public_owner_failure)
    refused = client_and_owner(configured, fake_runner).get(URL, params=ANCHOR, headers=AUTH)
    assert refused.status_code == 502
    assert refused.json()["detail"]["code"] == "MCP_UNAVAILABLE"
    assert fake_runner.calls == []  # no CLI fallback when the selected Hub fails
