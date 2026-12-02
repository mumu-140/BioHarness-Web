"""Read-only operational projections; no Core state is reconstructed here."""
from dataclasses import replace
import json

import pytest
from fastapi.testclient import TestClient

from bioharness_web.app import create_app
from bioharness_web import subagents
from bioharness_web.cli import ToolError
from bioharness_web.provider import ToolSpec
from bioharness_web.runtime import RuntimeRefusal
from bioharness_web.settings import ModelSettings
from conftest import TOKEN

AUTH = {"Authorization": f"Bearer {TOKEN}"}
KEY = "fixture-provider-key-not-real"


@pytest.fixture
def host(settings, tmp_path):
    settings = replace(settings, model=ModelSettings("http://127.0.0.1:1/v1", KEY, "fixture"),
                       ledger_path=tmp_path / "ledger.sqlite3",
                       mcp_servers={"memory": ("fixture-memory",), "broken": ("fixture-broken",)})
    with TestClient(create_app(settings)) as client:
        runtime = client.app.state.runtime
        conversation = runtime.ledger.create_conversation("pilot", "sci-fixture")
        yield client, runtime, conversation


def url(conversation):
    return f"/api/workspaces/pilot/conversations/{conversation['id']}"


def record(runtime, conversation, *, state="SUCCEEDED", output=None, name="recall"):
    ledger = runtime.ledger
    run = ledger.start_run(conversation["id"])
    operation = ledger.start_operation(run, "tool", name)
    runtime._emit(conversation["id"], run, "operation.started", {
        "operation_id": operation, "kind": "tool", "name": name, "server": "memory",
        "input": {"query": "fixture", "path": str(runtime.settings.workspaces["pilot"].path / "input.txt")}})
    if state != "STARTED":
        ledger.end_operation(operation, state)
        runtime._emit(conversation["id"], run, "operation.finished", {
            "operation_id": operation, "kind": "tool", "name": name,
            "state": state, "output": output if output is not None else {
                "structured_content": {"candidate": "m1", "use": "not recorded", "execution_verified": False}}})
        ledger.end_run(run, "FINISHED")
    return operation


def test_timeline_has_real_identity_bounded_payload_and_no_scientific_inference(host):
    client, runtime, conversation = host
    operation = record(runtime, conversation)
    result = client.get(url(conversation) + "/invocations", headers=AUTH)
    assert result.status_code == 200
    assert result.headers["cache-control"] == "no-store"
    page = result.json()
    assert page["service"] == runtime.settings.service_id
    assert page["workspace"] == "pilot" and page["request_id"] == "sci-fixture"
    assert page["authority"] == "web-observation"
    item = page["items"][0]
    assert item["id"] == operation and item["server"] == "memory"
    assert item["kind"] == "tool" and item["name"] == "recall" and item["state"] == "SUCCEEDED"
    assert item["started_at"] and item["ended_at"]
    assert item["input"]["path"] == "$WORKSPACE/input.txt"
    assert item["output"]["structured_content"] == {
        "candidate": "m1", "use": "not recorded", "execution_verified": False}
    assert "native_session" not in result.text and "scientific_verdict" not in result.text
    assert page["next_before"] is None


def test_delegate_report_read_is_exact_with_full_aggregate(host):
    client, runtime, conversation = host
    ledger = runtime.ledger
    cid, req = conversation["id"], conversation["request_id"]
    rid = ledger.start_run(cid)
    batch = ledger.start_operation(rid, "delegation", subagents.NAME)
    outputs = []
    for i in range(13):
        child = ledger.start_operation(rid, "subagent", "research_delegate", batch)
        report = subagents.ChildReport.model_validate({
            "summary": "Candidate " + str(i), "findings": ["x" * 1000] * 5,
            "evidence_refs": [], "counterevidence": [], "limitations": ["Fixture only."],
            "unresolved_questions": [],
        }).model_dump()
        manifest = subagents.report_manifest(
            report, service=runtime.settings.service_id, workspace="pilot", request_id=req,
            conversation_id=cid, run_id=rid, operation_id=child, parent_operation_id=batch,
            context_sha256=subagents.digest({"fixture": True}), task_sha256=subagents.digest(i),
            model="fixture", provider_id=None)
        output = {"report": report, "report_artifact": manifest}
        runtime._finish_operation(child, "SUCCEEDED", {"output": output})
        outputs.append(output)
    runtime._finish_operation(batch, "SUCCEEDED", {"output": outputs})
    ledger.finish_run_event(rid, "FINISHED", "fixture")
    page = client.get(url(conversation) + "/invocations", headers=AUTH).json()
    aggregate = next(x for x in page["items"] if x["id"] == batch)
    assert aggregate["output"] == outputs
    for output in outputs:
        manifest = output["report_artifact"]
        endpoint = url(conversation) + f"/runs/{rid}/subagents/{manifest['operation_id']}/report"
        args = {"request_id": req, "sha256": manifest["sha256"]}
        response = client.get(endpoint, params=args, headers=AUTH)
        assert response.status_code == 200
        assert response.json() == {"manifest": manifest, "report": output["report"]}
        assert response.headers["cache-control"] == "no-store"
    assert client.get(endpoint, params=args).status_code == 401
    assert client.get(endpoint, params={**args, "request_id": "sci-other"}, headers=AUTH).status_code == 404
    assert client.get(endpoint.replace(rid, "run-other"), params=args, headers=AUTH).status_code == 404
    assert client.get(endpoint, params={**args, "sha256": "0" * 64}, headers=AUTH).status_code == 409
    assert client.get(endpoint, params={**args, "sha256": "invalid"}, headers=AUTH).status_code == 422
    other = ledger.create_conversation("pilot", "sci-other")
    assert client.get(endpoint.replace(cid, other["id"]), params={**args, "request_id": "sci-other"},
                      headers=AUTH).status_code == 404
    # Simulate storage corruption in the fixture only; never return changed bytes under an old hash.
    target = manifest["operation_id"]
    ledger._db.execute("UPDATE events SET data=json_set(data, '$.output.report.summary', 'changed') "
                       "WHERE type='operation.finished' AND json_extract(data, '$.operation_id')=?", (target,))
    changed = client.get(endpoint, params=args, headers=AUTH)
    assert changed.status_code == 409 and "DELEGATE_REPORT_CHANGED" in changed.text


def test_delegate_report_never_invents_a_manifest_for_failed_or_legacy_records(host):
    client, runtime, conversation = host
    cid, req = conversation["id"], conversation["request_id"]
    rid = runtime.ledger.start_run(cid)
    batch = runtime.ledger.start_operation(rid, "delegation", subagents.NAME)
    child = runtime.ledger.start_operation(rid, "subagent", "research_delegate", batch)
    runtime._finish_operation(child, "SUCCEEDED", {"output": {"report": {"summary": "Legacy candidate."}}})
    endpoint = url(conversation) + f"/runs/{rid}/subagents/{child}/report"
    response = client.get(endpoint, params={"request_id": req, "sha256": "0" * 64}, headers=AUTH)
    assert response.status_code == 409 and "DELEGATE_REPORT_UNAVAILABLE" in response.text
    failed = runtime.ledger.start_operation(rid, "subagent", "research_delegate", batch)
    runtime._finish_operation(failed, "FAILED", {"output": {"report": None}})
    response = client.get(endpoint.replace(child, failed),
                          params={"request_id": req, "sha256": "0" * 64}, headers=AUTH)
    assert response.status_code == 409 and "DELEGATE_REPORT_UNAVAILABLE" in response.text
    runtime._finish_operation(batch, "SUCCEEDED", {})
    runtime.ledger.finish_run_event(rid, "FINISHED", "fixture")


def test_parent_record_reads_preserve_tool_identity_and_page_exact_return(host):
    _, runtime, conversation = host
    ledger = runtime.ledger
    cid = conversation["id"]
    workspace = runtime.settings.workspaces["pilot"]
    rid = ledger.start_run(cid)
    batch = ledger.start_operation(rid, "delegation", subagents.NAME)
    child = ledger.start_operation(rid, "subagent", "research_delegate", batch)
    tool_id = ledger.start_operation(rid, "tool", "recall", child)
    output = {"content": "x" * 9000, "structured_content": {"source": "synthetic fixture"}}
    sha = subagents.digest(output)
    runtime._emit(cid, rid, "operation.started", {
        "operation_id": tool_id, "kind": "tool", "name": "recall", "server": "memory",
        "reviewed_contract_sha256": "a" * 64})
    binding = {"workspace_id": "fixture-ws", "generation": 3, "installation_id": "fixture-install",
               "module": "memory", "instance_id": "fixture-instance", "revision": "a" * 40,
               "authority_node": "fixture-node"}
    identity = {**binding, "identity_schema_version": 1, "consumer_id": "codex",
                "profile_role": "consumer", "version": "0.0.6", "tree": "b" * 40}
    runtime._finish_operation(tool_id, "SUCCEEDED", {"output": output, "server": "memory",
        "recorded_output_status": "complete", "recorded_output_sha256": sha,
        "hub_binding": binding, "hub_identity": identity})
    omitted = ledger.start_operation(rid, "tool", "recall", child)
    runtime._finish_operation(omitted, "SUCCEEDED", {"output": {"omitted": True},
                                                  "recorded_output_status": "omitted"})
    ordinary = ledger.start_operation(rid, "tool", "recall")
    runtime._finish_operation(ordinary, "SUCCEEDED", {"output": output,
        "recorded_output_status": "complete", "recorded_output_sha256": sha})
    def read(oid, digest=sha, offset=0, run=rid):
        return runtime._read_delegate_record(conversation, workspace, run,
            subagents.ReadRecord(operation_id=oid, sha256=digest, offset=offset))
    index = runtime._list_delegate_records(conversation, rid, subagents.ListRecords(parent_operation_id=child))
    assert {i["operation_id"] for i in index["items"]} == {tool_id, omitted}
    assert next(i for i in index["items"] if i["operation_id"] == tool_id)["hub_binding"] == binding
    assert ledger.binding_use_count("pilot", binding) == 1
    assert next(i for i in index["items"] if i["operation_id"] == omitted)["sha256"] is None
    offset, chunks = 0, []
    while offset is not None:
        page = read(tool_id, offset=offset)
        assert page["offset"] == offset and page["sha256"] == sha
        assert page["reviewed_contract_sha256"] == "a" * 64
        assert page["hub_binding"] == binding
        assert page["hub_identity"] == identity
        assert page["scientific_verification"] == "unverified"
        assert len(page["json_excerpt"]) <= 4000
        chunks.append(page["json_excerpt"])
        offset = page["next_offset"]
    assert len(chunks) == 3 and json.loads("".join(chunks)) == output
    assert ledger.binding_use_count("pilot", binding) == 1
    for oid, digest, offset, run, code in (
        (ordinary, sha, 0, rid, "DELEGATE_RECORD_NOT_FOUND"),
        (tool_id, sha, 0, "different-run", "DELEGATE_RECORD_NOT_FOUND"),
        (tool_id, "0" * 64, 0, rid, "DELEGATE_RECORD_CHANGED"),
        (tool_id, sha, 100000, rid, "DELEGATE_READ_ARGUMENTS_INVALID"),
        (omitted, sha, 0, rid, "DELEGATE_RECORD_UNAVAILABLE"),
    ):
        with pytest.raises(RuntimeRefusal) as exc:
            read(oid, digest, offset, run)
        assert exc.value.code == code
    ledger._db.execute("UPDATE events SET data=json_set(data, '$.output.content', 'changed') "
                       "WHERE type='operation.finished' AND json_extract(data, '$.operation_id')=?", (tool_id,))
    with pytest.raises(RuntimeRefusal) as exc:
        read(tool_id)
    assert exc.value.code == "DELEGATE_RECORD_CHANGED"
    runtime._finish_operation(child, "FAILED", {})
    runtime._finish_operation(batch, "SUCCEEDED", {})
    ledger.finish_run_event(rid, "FINISHED", "fixture")


def test_pagination_does_not_join_other_operations_or_conversations(host):
    client, runtime, conversation = host
    first = record(runtime, conversation, state="FAILED", output={"error": "first"})
    other = runtime.ledger.create_conversation("pilot", "sci-other")
    record(runtime, other, output={"private": "other conversation"})
    second = record(runtime, conversation, state="UNKNOWN")
    third = record(runtime, conversation, state="STARTED")
    endpoint = url(conversation) + "/invocations"
    page = client.get(endpoint, params={"limit": 2}, headers=AUTH).json()
    assert [i["id"] for i in page["items"]] == [third, second]
    assert page["items"][0]["state"] == "STARTED" and page["items"][0]["ended_at"] is None
    assert page["items"][1]["state"] == "UNKNOWN"
    last = client.get(endpoint, params={"limit": 2, "before": page["next_before"]}, headers=AUTH).json()
    assert [i["id"] for i in last["items"]] == [first]
    assert last["items"][0]["output"] == {"error": "first"}
    assert last["next_before"] is None
    assert "other conversation" not in str(page) + str(last)


def test_projection_survives_restart_and_missing_start_event(host):
    client, runtime, conversation = host
    run = runtime.ledger.start_run(conversation["id"])
    operation = runtime.ledger.start_operation(run, "tool", "recall")
    runtime.ledger.recover()
    page = client.get(url(conversation) + "/invocations", headers=AUTH).json()
    item = page["items"][0]
    assert item["id"] == operation and item["state"] == "UNKNOWN"
    assert item["server"] is None and item["input"] is None and item["output"] is None


def test_oversized_record_and_credentials_are_not_reconstructed_or_leaked(host):
    client, runtime, conversation = host
    record(runtime, conversation, output={"blob": "x" * 100_000})
    workspace_path = str(runtime.settings.workspaces["pilot"].path)
    record(runtime, conversation, output={"key": KEY, TOKEN: "echoed as a key",
                                          workspace_path + "/key.txt": "path echoed as a key"})
    response = client.get(url(conversation) + "/invocations", headers=AUTH)
    assert KEY not in response.text and TOKEN not in response.text
    assert workspace_path not in response.text
    assert response.json()["items"][1]["output"] == {"blob": "x" * 100_000}


async def test_runtime_dispatch_persists_full_hub_identity_outside_model_output(host, monkeypatch):
    from types import SimpleNamespace as NS
    client, runtime, conversation = host
    cid = conversation["id"]
    run_id = runtime.ledger.start_run(cid)
    binding = {
        "workspace_id": "ws-fixture", "generation": 7,
        "installation_id": "memory-0.0.6", "module": "memory",
        "instance_id": "memory", "revision": "a" * 40,
        "authority_node": "fixture-node",
    }
    identity = {
        **binding, "identity_schema_version": 1, "consumer_id": "codex",
        "profile_role": "consumer", "version": "0.0.6", "tree": "b" * 40,
    }

    async def fake_call_tool(*args, **kwargs):
        return {"is_error": False, "text": "ok",
                "hub_binding": binding, "hub_identity": identity}

    monkeypatch.setattr("bioharness_web.runtime.mcp_tools.call_tool", fake_call_tool)
    runtime._module_tools[run_id] = {
        "memory_status": ("memory", ToolSpec(
            "memory_status", "status", {"type": "object", "properties": {}}))
    }
    runtime._module_routes[run_id] = {"memory": ("fixture-memory",)}
    workspace = runtime.settings.workspaces["pilot"]
    result, _, completed = await runtime._dispatch(
        conversation, workspace, run_id,
        NS(id="call-identity", name="memory_status", arguments={}))
    assert completed is True
    assert result == {"is_error": False, "text": "ok"}
    runtime.ledger.end_run(run_id, "FINISHED")

    page = client.get(url(conversation) + "/invocations", headers=AUTH)
    assert page.status_code == 200
    item = next(x for x in page.json()["items"] if x["name"] == "memory_status")
    assert item["details"]["hub_binding"] == binding
    assert item["details"]["hub_identity"] == identity
    assert item["output"] == {"is_error": False, "text": "ok"}


def test_projection_routes_keep_existing_access_and_workspace_boundaries(host):
    client, runtime, conversation = host
    for route in ("/invocations", "/modules"):
        endpoint = url(conversation) + route
        assert client.get(endpoint).status_code == 401
        assert client.get(endpoint.replace("/pilot/", "/unknown/"), headers=AUTH).status_code == 404
        other = runtime.ledger.create_conversation("other", "sci-private")
        assert client.get(endpoint.replace(conversation["id"], other["id"]), headers=AUTH).status_code == 404
    for params in ({"limit": 0}, {"limit": 101}, {"before": 0},
                   {"before": "not-an-integer"}, {"before": 2**63}):
        assert client.get(url(conversation) + "/invocations", params=params, headers=AUTH).status_code == 422


async def test_module_discovery_is_observed_not_assumed_or_used(host, monkeypatch):
    client, runtime, conversation = host
    async def list_tools(argv, **kwargs):
        if argv[0] == "fixture-broken":
            raise ToolError("TOOL_UNAVAILABLE", "fixture unavailable")
        return [ToolSpec("recall", "fixture", {"type": "object"}),
                ToolSpec("science_plan", "conflict", {"type": "object"})]
    monkeypatch.setattr("bioharness_web.runtime.mcp_tools.list_tools", list_tools)
    endpoint = url(conversation) + "/modules"
    before = client.get(endpoint, headers=AUTH).json()
    assert {s["state"] for s in before["servers"]} == {"NOT_OBSERVED"}
    run = runtime.ledger.start_run(conversation["id"])
    specs = await runtime._module_specs(conversation["id"], run, runtime.settings.workspaces["pilot"])
    assert [s.name for s in specs] == ["recall"]
    result = client.get(endpoint, headers=AUTH).json()
    servers = {s["server"]: s for s in result["servers"]}
    assert servers["memory"]["state"] == "LISTED"
    assert servers["memory"]["tools"] == ["recall", "science_plan"]
    assert servers["memory"]["offered_tools"] == ["recall"]
    assert servers["memory"]["run_id"] == run and servers["memory"]["observed_at"]
    assert servers["broken"]["state"] == "UNAVAILABLE"
    assert servers["broken"]["error"]["code"] == "TOOL_UNAVAILABLE"
    assert client.get(url(conversation) + "/invocations", headers=AUTH).json()["items"] == []
    assert "fixture-memory" not in str(result)  # configured command is server-private
    # A later configuration must not pretend the old observation tested its new command.
    runtime.settings = replace(runtime.settings, mcp_servers={"new-server": ("new-command",)})
    assert client.get(endpoint, headers=AUTH).json()["servers"][0]["state"] == "NOT_OBSERVED"


def test_model_transport_metadata_is_retained_as_observation(host):
    client, runtime, conversation = host
    run = runtime.ledger.start_run(conversation["id"])
    operation = runtime.ledger.start_operation(run, "model", "fixture-model")
    runtime._emit(conversation["id"], run, "operation.finished", {
        "operation_id": operation, "state": "SUCCEEDED",
        "usage": {"input_tokens": 17}, "seconds": 0.25,
        "reported_model": "actual-provider-model", "finish_reason": "stop"})
    runtime.ledger.end_operation(operation, "SUCCEEDED")
    item = client.get(url(conversation) + "/invocations", headers=AUTH).json()["items"][0]
    assert item["details"] == {"usage": {"input_tokens": 17}, "seconds": 0.25,
                               "reported_model": "actual-provider-model", "finish_reason": "stop"}


def test_exact_recorded_tool_read_scope_and_content(host):
    client, runtime, conversation = host
    ledger = runtime.ledger
    ws = runtime.settings.workspaces["pilot"]
    cid = conversation["id"]
    rid = ledger.start_run(cid)
    batch = ledger.start_operation(rid, "delegation", subagents.NAME)
    left = ledger.start_operation(rid, "subagent", "research_delegate", batch)
    right = ledger.start_operation(rid, "subagent", "research_delegate", batch)
    output = {"text": "Exact measurements: 44/98 (44.9%).", "structured_content": {"rows": ["数据"] * 3000}}
    sha = subagents.digest(output)

    def observed(parent):
        op = ledger.start_operation(rid, "tool", "recall", parent)
        runtime._emit(cid, rid, "operation.started", {
            "operation_id": op, "kind": "tool", "name": "recall", "server": "memory",
            "parent_operation_id": parent})
        runtime._finish_operation(op, "SUCCEEDED", {
            "output": output, "recorded_output_status": "complete", "recorded_output_sha256": sha})
        return op

    ordinary, child, sibling = observed(None), observed(left), observed(right)
    selector = subagents.ToolReturnSelector(run_id=rid, operation_id=ordinary, sha256=sha, characters=1500)
    first = runtime._read_tool_return(conversation, ws, rid, selector)
    assert first["json_excerpt"] == subagents.canonical_bytes(output).decode("utf-8")[:1500]
    assert first["next_offset"] == 1500
    serialized = subagents.canonical_bytes(output).decode("utf-8")
    chunks = [first["json_excerpt"]]
    offset = first["next_offset"]
    while offset is not None:
        page = runtime._read_tool_return(conversation, ws, rid, selector.model_copy(
            update={"offset": offset, "characters": subagents.MAX_RECORDED_TOOL_PAGE_CHARS}))
        chunks.append(page["json_excerpt"])
        assert len(page["json_excerpt"]) <= subagents.MAX_RECORDED_TOOL_PAGE_CHARS
        offset = page["next_offset"]
    assert len(chunks) >= 2
    assert "".join(chunks) == serialized
    with pytest.raises(ValueError, match="less than or equal"):
        subagents.ToolReturnSelector(run_id=rid, operation_id=ordinary, sha256=sha,
                                     characters=subagents.MAX_RECORDED_TOOL_PAGE_CHARS + 1)
    with pytest.raises(RuntimeRefusal, match="page size"):
        runtime._read_tool_return(conversation, ws, rid, selector.model_copy(
            update={"characters": subagents.MAX_RECORDED_TOOL_PAGE_CHARS + 1}))
    own = selector.model_copy(update={"operation_id": child})
    assert runtime._read_tool_return(conversation, ws, rid, own, left)["sha256"] == sha
    for denied in (selector, selector.model_copy(update={"operation_id": sibling})):
        with pytest.raises(RuntimeRefusal, match="owner and identity"):
            runtime._read_tool_return(conversation, ws, rid, denied, left)
    other = ledger.create_conversation("pilot", "sci-other")
    with pytest.raises(RuntimeRefusal, match="owner and identity"):
        runtime._read_tool_return(other, ws, rid, selector)
    with pytest.raises(RuntimeRefusal, match="hash"):
        runtime._read_tool_return(conversation, ws, rid, selector.model_copy(update={"sha256": "0" * 64}))
    with pytest.raises(RuntimeRefusal, match="Offset"):
        runtime._read_tool_return(conversation, ws, rid, selector.model_copy(update={"offset": 999999}))
    with pytest.raises(RuntimeRefusal, match="owner and identity"):
        runtime._read_tool_return(conversation, ws, "run-other", own, left)
    assert ledger.invocation_page(cid, None, 1, run_id=rid, operation_id=ordinary)["items"][0]["output"] == output
    # A completed earlier run can be read by the same parent conversation, not a different child.
    for op in (left, right, batch):
        runtime._finish_operation(op, "SUCCEEDED", {})
    ledger.end_run(rid, "FINISHED")
    continuation = ledger.start_run(cid)
    assert runtime._read_tool_return(conversation, ws, continuation, selector)["sha256"] == sha
    assert runtime.ledger.invocation_page(cid, None, 1, run_id=rid, operation_id=ordinary)["items"][0]["output"] == output
    ledger.end_run(continuation, "FINISHED")
