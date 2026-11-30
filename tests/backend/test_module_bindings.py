import json

import pytest

from bioharness_web import module_bindings, mcp_tools
from bioharness_web.cli import ToolError
from bioharness_web.ledger import Ledger
from bioharness_web.settings import Settings, HubEndpoint
from support.hub_fixture import http_hub, TOKEN

KEY = "ws-test"
REV = "a" * 40
MANAGEMENT = "fixture-private-management-token"


def view_data():
    return {
        "schema_version": 1, "workspace_id": KEY, "hub_generation": 3, "hub_current": True,
        "workspace": {"generation": 3, "rollback_available": True, "pending_recovery": False,
                      "config_drift": False, "binding_drift": False, "user_changes_pending": False},
        "observed_tools": ["memory_status"],
        "installations": [
            {"id": "mem", "module": "memory", "version": "0.0.4", "revision": REV,
             "node": "fixture-node-a", "declared": True, "installed": "unknown",
             "installation_status": "remote-receipt", "retired": False},
            {"id": "old", "module": "memory", "version": "0.0.3", "revision": "b" * 40,
             "node": "fixture-node-a", "declared": True, "installed": False,
             "installation_status": "retired", "retired": True}],
        "bindings": [{"installation_id": "mem", "module": "memory", "instance_id": "memory",
                      "authority_node": "fixture-node-a", "enabled": True, "transport": "streamable-http",
                      "tools": ["memory_status", "memory_recall"], "contributions": ["mcp", "resources"]}]}


def test_status_is_not_a_second_installation_registry(tmp_path):
    view = module_bindings.ManagerView.model_validate(view_data())
    ledger = Ledger(tmp_path / "ledger.sqlite3")
    c = ledger.create_conversation("pilot")
    rid = ledger.start_run(c["id"])
    base = {"workspace_id": KEY, "generation": 3, "installation_id": "mem", "module": "memory",
            "instance_id": "memory", "revision": REV, "authority_node": "fixture-node-a"}
    # Same tool from a different version/instance/old generation, and
    # failed or anonymous calls, must not be attributed to this binding.
    for identity, state in [
        ({**base, "generation": 2}, "SUCCEEDED"),
        ({**base, "revision": "b"*40}, "SUCCEEDED"),
        ({**base, "instance_id": "other"}, "SUCCEEDED"),
        (base, "FAILED"), ({}, "SUCCEEDED"), (base, "SUCCEEDED")]:
        ledger.append(c["id"], rid, "operation.finished", {
            "kind": "tool", "name": "memory_status", "server": "bioharness-modules",
            "state": state, "hub_binding": identity})
    other = ledger.create_conversation("other")
    ledger.append(other["id"], None, "operation.finished", {
        "kind": "tool", "state": "SUCCEEDED", "hub_binding": base})
    result = module_bindings.project(view, ledger, "pilot")
    row, old = result["rows"]
    assert row["installed"] is None and row["enabled"] and row["callable"] is False
    assert row["available_tools"] == ["memory_status"]
    assert row["use_count"] == 1 and row["actually_used"]
    assert old["enabled"] is False and old["use_count"] is None
    stale = view_data()
    stale["workspace"]["generation"] = 4
    stale["hub_current"] = False
    stale["observed_tools"] = None
    now = module_bindings.project(module_bindings.ManagerView.model_validate(stale), ledger, "pilot")
    assert now["rows"][0]["use_count"] == 0 and now["rows"][0]["callable"] is None
    drift = view_data()
    drift["hub_current"] = False
    drift["workspace"]["binding_drift"] = True
    drift["bindings"] = None
    drift["observed_tools"] = None
    unknown = module_bindings.project(module_bindings.ManagerView.model_validate(drift), ledger, "pilot")
    assert not unknown["bindings_known"]
    assert all(r["enabled"] is None for r in unknown["rows"])
    bad = view_data()
    bad["observed_tools"] = ["science_begin"]
    with pytest.raises(ValueError):
        module_bindings.ManagerView.model_validate(bad)


def test_manager_identity_and_distinct_private_token_files(tmp_path):
    ws = tmp_path / "workspace"
    ws.mkdir()
    mcp = tmp_path / "mcp"
    mgmt = tmp_path / "management"
    for p, token in ((mcp, TOKEN), (mgmt, MANAGEMENT)):
        p.write_text(token)
        p.chmod(0o600)
    raw = {"BIOHARNESS_WEB_WORKSPACES": json.dumps({"pilot": str(ws)}),
           "BIOHARNESS_WEB_ACCESS_TOKEN": "0123456789abcdef"}
    entry = {"url": "http://127.0.0.1:18781/mcp", "token_file": str(mcp),
             "manager_workspace_id": KEY, "management_token_file": str(mgmt)}
    s = Settings.from_env({**raw, "BIOHARNESS_WEB_MODULE_HUBS": json.dumps({"pilot": entry})})
    assert s.module_hubs["pilot"].manager_workspace_id == KEY
    assert TOKEN not in repr(s) and MANAGEMENT not in repr(s)
    for invalid in ({**entry, "management_token_file": str(mcp)}, {**entry, "manager_workspace_id": "../bad"}):
        with pytest.raises(ValueError):
            Settings.from_env({**raw, "BIOHARNESS_WEB_MODULE_HUBS": json.dumps({"pilot": invalid})})
    mgmt.chmod(0o644)
    with pytest.raises(ValueError):
        Settings.from_env({**raw, "BIOHARNESS_WEB_MODULE_HUBS": json.dumps({"pilot": entry})})


async def test_managed_client_refuses_unidentified_mcp_without_dispatch(tmp_path):
    trace = tmp_path / "trace.jsonl"
    with http_hub(trace) as endpoint:
        configured = HubEndpoint(endpoint.url, endpoint.token, KEY, MANAGEMENT)
        with pytest.raises(ToolError):
            await mcp_tools.list_tools(configured, timeout=5)
        with pytest.raises(ToolError):
            await mcp_tools.call_tool(configured, "structured", {}, timeout=5)
        assert not any("tool" in json.loads(x) for x in trace.read_text().splitlines())
        with pytest.raises(ToolError):
            await module_bindings.read_view(configured, probe=True, timeout=5)

async def test_managed_cli_uses_exact_prefix_without_legacy_fallback(tmp_path, monkeypatch):
    import hashlib
    import os
    from bioharness_web.settings import Workspace
    root = tmp_path / "release"
    root.mkdir(mode=0o700)
    exe = root / "cli"
    script = root / "script.py"
    exe.write_text("#!/bin/sh\\nexit 0\\n")
    exe.chmod(0o700)
    script.write_text("fixture")
    script.chmod(0o600)
    entry = dict(workspace_id=KEY, generation=3, installation_id="stats-v1",
                 module="statistics", instance_id="statistics", revision=REV,
                 authority_node="fixture-node-b", version="0.1.0", uid=os.geteuid(),
                 contribution="statistics-report-binding",
                 entrypoint="bioharness-statistics-report-binding", actions=["render", "verify"],
                 release_root=str(root), argv=[str(exe), str(script)],
                 sha256=[hashlib.sha256(x.read_bytes()).hexdigest() for x in (exe, script)])
    plan = module_bindings.CliPlan.model_validate(dict(schema_version=1, workspace_id=KEY,
                                                      generation=3, entries=[entry]))
    ws = Workspace("pilot", tmp_path, (tmp_path,))
    endpoint = HubEndpoint("http://127.0.0.1:18781/mcp", TOKEN, KEY, MANAGEMENT)
    settings = Settings(service_id="fixture", access_token=TOKEN,
                        workspaces={"pilot": ws}, module_hubs={"pilot": endpoint})
    async def get_plan(*args, **kwargs):
        return plan
    monkeypatch.setattr(module_bindings, "read_cli_plan", get_plan)
    assert await module_bindings.resolve_cli(settings, ws, "statistics", "render", "legacy") == entry["argv"]
    with pytest.raises(ToolError):
        await module_bindings.resolve_cli(settings, ws, "statistics", "unknown", "legacy")
    script.write_text("changed")
    with pytest.raises(ToolError):
        await module_bindings.resolve_cli(settings, ws, "statistics", "verify", "legacy")
    with pytest.raises(ValueError):
        module_bindings.CliPlan.model_validate(dict(schema_version=1, workspace_id=KEY,
            generation=4, entries=[entry]))
    unmanaged = Settings(service_id="fixture", access_token=TOKEN, workspaces={"pilot": ws})
    assert await module_bindings.resolve_cli(unmanaged, ws, "statistics", "render", "legacy") == ["legacy"]


async def test_advisor_deployment_reference_only_reaches_core_cli(monkeypatch, tmp_path):
    from bioharness_web.cli import CliRunner, _child_env
    import sys
    monkeypatch.setenv("BIOHARNESS_ADVISOR_BINDINGS", str(tmp_path / "advisor.json"))
    assert "BIOHARNESS_ADVISOR_BINDINGS" not in _child_env(("BIOHARNESS_ADVISOR_BINDINGS",))
    runner = CliRunner(core_cli=sys.executable, env_passthrough=("BIOHARNESS_ADVISOR_BINDINGS",))
    args = ["-c", "import os,json;print(json.dumps({'ref':os.getenv('BIOHARNESS_ADVISOR_BINDINGS')}))"]
    assert (await runner.run_json([sys.executable, *args]))["ref"] == str(tmp_path / "advisor.json")
    other = tmp_path / "other-python"
    other.symlink_to(sys.executable)
    assert (await runner.run_json([str(other), *args]))["ref"] is None

def test_cli_and_advisor_usage_not_inferred_from_mcp_ledger(tmp_path):
    data = view_data()
    data["observed_tools"] = []
    data["bindings"][0]["tools"] = []
    data["bindings"][0]["contributions"] = ["cli"]
    view = module_bindings.ManagerView.model_validate(data)
    ledger = Ledger(tmp_path / "ledger.sqlite3")
    row = module_bindings.project(view, ledger, "pilot")["rows"][0]
    assert row["use_count"] is None and row["actually_used"] is None
