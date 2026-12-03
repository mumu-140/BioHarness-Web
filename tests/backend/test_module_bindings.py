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
        "schema_version": 1, "identity_schema_version": 1,
        "workspace_id": KEY, "hub_generation": 3, "hub_current": True,
        "optional_envelope_extension": {"producer": "modules"},
        "workspace": {"generation": 3, "rollback_available": True, "pending_recovery": False,
                      "config_drift": False, "binding_drift": False, "user_changes_pending": False},
        "observed_tools": ["memory_status"],
        "installations": [
            {"id": "mem", "module": "memory", "version": "0.0.4", "revision": REV,
             "tree": "c" * 40, "node": "fixture-node-a", "declared": True, "installed": "unknown",
             "installation_status": "remote-receipt", "retired": False},
            {"id": "old", "module": "memory", "version": "0.0.3", "revision": "b" * 40,
             "tree": "d" * 40, "node": "fixture-node-a", "declared": True, "installed": False,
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
    entry = dict(identity_schema_version=1, workspace_id=KEY, generation=3,
                 installation_id="stats-v1",
                 module="statistics", instance_id="statistics", revision=REV,
                 authority_node="fixture-node-b", version="0.1.0", tree="e" * 40,
                 consumer_id="codex", profile_role="consumer", optional_entry_extension="ignored",
                 uid=os.geteuid(), contribution="statistics-report-binding",
                 entrypoint="bioharness-statistics-report-binding", actions=["render", "verify"],
                 release_root=str(root), argv=[str(exe), str(script)],
                 sha256=[hashlib.sha256(x.read_bytes()).hexdigest() for x in (exe, script)])
    plan = module_bindings.CliPlan.model_validate(dict(schema_version=1,
        identity_schema_version=1, workspace_id=KEY,
        generation=3, consumer_id="codex", profile_role="consumer", entries=[entry],
        optional_envelope_extension={"source": "modules"}))
    ws = Workspace("pilot", tmp_path, (tmp_path,))
    endpoint = HubEndpoint("http://127.0.0.1:18781/mcp", TOKEN, KEY, MANAGEMENT)
    settings = Settings(service_id="fixture", access_token=TOKEN,
                        workspaces={"pilot": ws}, module_hubs={"pilot": endpoint})
    async def get_plan(*args, **kwargs):
        return plan
    async def get_view(*args, **kwargs):
        source = view_data()
        source["consumer_profile"] = {"consumer_id": "codex", "profile_role": "consumer"}
        source["installations"].append({
            "id": "stats-v1", "module": "statistics", "version": "0.1.0",
            "revision": REV, "tree": "e" * 40, "node": "fixture-node-b",
            "declared": True, "installed": True, "installation_status": "observed",
            "retired": False,
        })
        source["bindings"].append({
            "installation_id": "stats-v1", "module": "statistics",
            "instance_id": "statistics", "authority_node": "fixture-node-b",
            "transport": "local", "enabled": True, "tools": [],
            "contributions": ["cli"],
        })
        return module_bindings.ManagerView.model_validate(source)
    monkeypatch.setattr(module_bindings, "read_cli_plan", get_plan)
    monkeypatch.setattr(module_bindings, "read_view", get_view)
    assert await module_bindings.resolve_cli(settings, ws, "statistics", "render", "legacy") == entry["argv"]
    with pytest.raises(ToolError):
        await module_bindings.resolve_cli(settings, ws, "statistics", "unknown", "legacy")
    script.write_text("changed")
    with pytest.raises(ToolError):
        await module_bindings.resolve_cli(settings, ws, "statistics", "verify", "legacy")
    with pytest.raises(ValueError):
        module_bindings.CliPlan.model_validate(dict(schema_version=1, identity_schema_version=1,
            workspace_id=KEY, generation=4, entries=[entry]))
    stale_entry = dict(entry)
    stale_entry["generation"] = 2
    stale_plan = module_bindings.CliPlan.model_validate(dict(
        schema_version=1, identity_schema_version=1, workspace_id=KEY,
        generation=2, consumer_id="codex", profile_role="consumer", entries=[stale_entry]))
    async def get_stale_plan(*args, **kwargs):
        return stale_plan
    monkeypatch.setattr(module_bindings, "read_cli_plan", get_stale_plan)
    with pytest.raises(ToolError):
        await module_bindings.resolve_cli(settings, ws, "statistics", "render", "legacy")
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


def test_manager_catalog_keeps_mcp_and_cli_states_separate(tmp_path):
    import hashlib
    import os

    source = view_data()
    source["consumer_profile"] = {"consumer_id": "codex", "profile_role": "consumer"}
    source["installations"].append({
        "id": "stat-rel", "module": "statistics", "version": "0.2.0", "revision": REV,
        "tree": "e" * 40, "node": "fixture-node-b", "declared": True, "installed": True,
        "installation_status": "observed", "retired": False,
    })
    source["bindings"].append({
        "installation_id": "stat-rel", "module": "statistics", "instance_id": "stats",
        "authority_node": "fixture-node-b", "transport": "local", "enabled": True,
        "tools": [], "contributions": ["cli", "resources"],
    })
    view = module_bindings.ManagerView.model_validate(source)
    release = tmp_path / "release"
    release.mkdir(mode=0o700)
    executable = release / "python"
    script = release / "report.py"
    executable.write_text("#!/bin/sh\nexit 0\n")
    executable.chmod(0o700)
    script.write_text("fixture\n")
    script.chmod(0o600)
    entry = module_bindings.CliBinding(
        identity_schema_version=1, workspace_id=KEY, generation=3,
        installation_id="stat-rel",
        module="statistics", instance_id="stats", revision=REV,
        authority_node="fixture-node-b", version="0.2.0", tree="e" * 40,
        consumer_id="codex", profile_role="consumer", uid=os.geteuid(),
        contribution="statistics-report-binding", entrypoint="stat-report",
        actions=["render", "verify"], release_root=str(release),
        argv=[str(executable), str(script)],
        sha256=[hashlib.sha256(x.read_bytes()).hexdigest() for x in (executable, script)],
    )
    plan = module_bindings.CliPlan(schema_version=1, identity_schema_version=1,
        workspace_id=KEY, generation=3, consumer_id="codex",
        profile_role="consumer", entries=[entry])
    snapshot = module_bindings.catalog_snapshot(view, plan, None, "pilot")
    by_id = {row["module"]: row for row in snapshot["modules"] if not row["retired"]}
    assert snapshot["status"] == "verified"
    assert snapshot["cli_plan_status"] == "verified"
    assert snapshot["configuration"] == {"mode": "host-operator",
                                          "schema_available": False, "editable": False}
    assert by_id["memory"]["mcp_status"] == "partial_or_unavailable"
    assert by_id["statistics"]["mcp_status"] == "not_declared"
    assert by_id["statistics"]["cli"] == {"status": "verified", "actions": ["render", "verify"]}
    assert by_id["statistics"]["installed"] is True
    assert by_id["statistics"]["cli"]["status"] == "verified"

    wrong_profile_entry = entry.model_copy(update={"consumer_id": "other"})
    wrong_profile = module_bindings.CliPlan(schema_version=1, identity_schema_version=1,
        workspace_id=KEY,
        generation=3, consumer_id="other", profile_role="consumer", entries=[wrong_profile_entry])
    profile_mismatch = module_bindings.catalog_snapshot(view, wrong_profile, None, "pilot")
    assert profile_mismatch["cli_plan_status"] == "unavailable"
    stats = next(row for row in profile_mismatch["modules"] if row["module"] == "statistics")
    assert stats["cli"]["status"] == "unavailable"

    wrong_version_entry = entry.model_copy(update={"version": "0.2.1"})
    wrong_version = module_bindings.CliPlan(schema_version=1, identity_schema_version=1,
        workspace_id=KEY, generation=3, consumer_id="codex",
        profile_role="consumer", entries=[wrong_version_entry])
    version_mismatch = module_bindings.catalog_snapshot(view, wrong_version, None, "pilot")
    stats = next(row for row in version_mismatch["modules"] if row["module"] == "statistics")
    assert stats["cli"]["status"] == "invalid_release"

    wrong_tree_entry = entry.model_copy(update={"tree": "f" * 40})
    wrong_tree = module_bindings.CliPlan(schema_version=1, identity_schema_version=1,
        workspace_id=KEY,
        generation=3, consumer_id="codex", profile_role="consumer", entries=[wrong_tree_entry])
    tree_mismatch = module_bindings.catalog_snapshot(view, wrong_tree, None, "pilot")
    stats = next(row for row in tree_mismatch["modules"] if row["module"] == "statistics")
    assert tree_mismatch["cli_plan_status"] == "verified"
    assert stats["cli"]["status"] == "invalid_release"

    with pytest.raises(ValueError):
        module_bindings.CliBinding.model_validate({
            **entry.model_dump(), "profile_role": None})
    with pytest.raises(ValueError):
        module_bindings.CliPlan.model_validate({
            **plan.model_dump(), "profile_role": None})
    partial_profile = view.model_dump(mode="json")
    partial_profile["consumer_profile"] = {"consumer_id": "codex"}
    with pytest.raises(ValueError):
        module_bindings.ManagerView.model_validate(partial_profile)
    legacy_view = view.model_dump(mode="json")
    legacy_view.pop("consumer_profile")
    legacy_view = module_bindings.ManagerView.model_validate(legacy_view)
    mixed = module_bindings.catalog_snapshot(legacy_view, plan, None, "pilot")
    assert mixed["cli_plan_status"] == "unavailable"

    assert str(release) not in json.dumps(snapshot)
    assert str(executable) not in json.dumps(snapshot)

    missing_api = module_bindings.catalog_snapshot(view, None, None, "pilot")
    stats = next(row for row in missing_api["modules"] if row["module"] == "statistics")
    assert missing_api["cli_plan_status"] == "unavailable"
    assert stats["installed"] is True and stats["enabled"] is True
    assert stats["cli"]["status"] == "unavailable"
    executable.chmod(0o775)
    untrusted = module_bindings.catalog_snapshot(view, plan, None, "pilot")
    stats = next(row for row in untrusted["modules"] if row["module"] == "statistics")
    assert stats["cli"]["status"] == "invalid_release"


def test_hub_invocation_identity_accepts_consumer_fields_without_changing_ledger_key():
    identity = {
        "identity_schema_version": 1, "workspace_id": KEY, "generation": 3,
        "consumer_id": "codex", "profile_role": "consumer",
        "module": "memory", "version": "0.0.6",
        "revision": REV, "tree": "c" * 40, "installation_id": "mem",
        "instance_id": "memory", "authority_node": "fixture-node-a",
        "optional_envelope_extension": {"producer": "modules"},
    }
    parsed = module_bindings.HubInvocationIdentity.model_validate(identity)
    assert parsed.version == "0.0.6" and parsed.tree == "c" * 40
    assert parsed.consumer_id == "codex" and parsed.profile_role == "consumer"
    assert parsed.ledger_binding() == {
        "workspace_id": KEY, "generation": 3, "installation_id": "mem",
        "module": "memory", "instance_id": "memory", "revision": REV,
        "authority_node": "fixture-node-a",
    }
    with pytest.raises(ValueError):
        module_bindings.HubInvocationIdentity.model_validate({
            **identity, "profile_role": None})
    with pytest.raises(ValueError):
        module_bindings.HubInvocationIdentity.model_validate({
            **identity, "identity_schema_version": 2})
    with pytest.raises(ValueError):
        module_bindings.CliPlan(schema_version=1, identity_schema_version=1,
            workspace_id=KEY, generation=3, consumer_id="codex", entries=[])
    with pytest.raises(ValueError):
        module_bindings.HubSessionIdentity.model_validate({
            "workspace_id": KEY, "generation": 3})
    with pytest.raises(ValueError):
        module_bindings.HubSessionIdentity.model_validate({
            "identity_schema_version": 2, "workspace_id": KEY, "generation": 3})
    with pytest.raises(ValueError):
        module_bindings.ManagerView.model_validate({
            k: v for k, v in view_data().items() if k != "identity_schema_version"})


async def test_managed_call_records_consumer_release_identity_and_ledger_binding(tmp_path, monkeypatch):
    from types import SimpleNamespace as NS

    endpoint = HubEndpoint("http://127.0.0.1:18781/mcp", TOKEN, KEY, MANAGEMENT)
    session_identity = {
        "identity_schema_version": 1, "workspace_id": KEY, "generation": 3,
        "consumer_id": "codex", "profile_role": "consumer",
        "optional_session_extension": "ignored",
    }
    invocation_identity = {
        **session_identity, "module": "memory", "version": "0.0.6",
        "revision": REV, "tree": "c" * 40, "installation_id": "mem",
        "instance_id": "memory", "authority_node": "fixture-node-a",
    }

    class Client:
        async def list_tools(self, cursor=None):
            return NS(tools=[NS(name="memory_status", description="status",
                                input_schema={"type": "object", "properties": {}})],
                      next_cursor=None, meta={
                          "bioharness/hub": session_identity,
                          "bioharness/tool-identities": {"memory_status": invocation_identity},
                      })

        async def call_tool(self, name, arguments, meta=None):
            assert meta["bioharness/expected-tool-identity"] == invocation_identity
            return NS(is_error=False, content=[NS(type="text", text="ok")],
                      structured_content=None,
                      meta={"bioharness/hub": invocation_identity})

    async def with_client(route, env_passthrough, cwd, operation):
        return await operation(Client())

    monkeypatch.setattr(mcp_tools, "_with_client", with_client)
    result = await mcp_tools.call_tool(endpoint, "memory_status", {}, timeout=5)
    assert result["text"] == "ok"
    parsed_identity = module_bindings.HubInvocationIdentity.model_validate(invocation_identity)
    assert result["hub_identity"] == parsed_identity.model_dump(exclude_none=True)
    assert result["hub_binding"] == parsed_identity.ledger_binding()
    assert set(result["hub_binding"]) == {
        "workspace_id", "generation", "installation_id", "module",
        "instance_id", "revision", "authority_node",
    }

    ledger = Ledger(tmp_path / "ledger.sqlite3")
    conversation = ledger.create_conversation("pilot")
    run_id = ledger.start_run(conversation["id"])
    ledger.append(conversation["id"], run_id, "operation.finished", {
        "kind": "tool", "name": "memory_status", "server": "bioharness-modules",
        "state": "SUCCEEDED", "hub_binding": result["hub_binding"],
        "hub_identity": result["hub_identity"],
    })
    assert ledger.binding_use_count("pilot", result["hub_binding"]) == 1


async def test_read_json_object_pins_the_advertised_tool_identity(monkeypatch):
    from types import SimpleNamespace as NS

    endpoint = HubEndpoint("http://127.0.0.1:18781/mcp", TOKEN, KEY, MANAGEMENT)
    session_identity = {
        "identity_schema_version": 1, "workspace_id": KEY, "generation": 3,
        "consumer_id": "codex", "profile_role": "consumer",
    }
    tool_identity = {
        **session_identity, "module": "project-governance", "version": "0.1.3",
        "revision": REV, "tree": "c" * 40, "installation_id": "gov",
        "instance_id": "governance", "authority_node": "fixture-node-a",
    }

    class Client:
        async def list_tools(self, cursor=None):
            return NS(tools=[NS(name="governance_context", description="context",
                input_schema={"type": "object", "properties": {}},
                annotations=NS(read_only_hint=True, destructive_hint=False))],
                next_cursor=None, meta={
                    "bioharness/hub": session_identity,
                    "bioharness/tool-identities": {"governance_context": tool_identity},
                })

        async def call_tool(self, name, arguments, meta=None):
            assert meta["bioharness/expected-tool-identity"] == tool_identity
            return NS(is_error=False, content=[], structured_content={"ok": True},
                      meta={"bioharness/hub": tool_identity})

    async def with_client(route, env_passthrough, cwd, operation):
        return await operation(Client())

    monkeypatch.setattr(mcp_tools, "_with_client", with_client)
    result = await mcp_tools.read_json_object(
        endpoint, "governance_context", {}, timeout=5, max_bytes=4096)
    assert result == {"ok": True}


async def test_managed_call_omits_attribution_when_returned_identity_differs(tmp_path, monkeypatch):
    from types import SimpleNamespace as NS

    endpoint = HubEndpoint("http://127.0.0.1:18781/mcp", TOKEN, KEY, MANAGEMENT)
    session_identity = {
        "identity_schema_version": 1, "workspace_id": KEY, "generation": 3,
        "consumer_id": "codex", "profile_role": "consumer",
    }
    advertised = {
        **session_identity, "module": "memory", "version": "0.0.6",
        "revision": REV, "tree": "c" * 40, "installation_id": "mem",
        "instance_id": "memory", "authority_node": "fixture-node-a",
    }
    returned = {**advertised, "tree": "d" * 40}

    class Client:
        async def list_tools(self, cursor=None):
            return NS(tools=[NS(name="memory_status", description="status",
                                input_schema={"type": "object", "properties": {}})],
                      next_cursor=None, meta={
                          "bioharness/hub": session_identity,
                          "bioharness/tool-identities": {"memory_status": advertised},
                      })

        async def call_tool(self, name, arguments, meta=None):
            assert meta["bioharness/expected-tool-identity"] == advertised
            # A misbehaving server returns success but not the identity it advertised.
            return NS(is_error=False, content=[NS(type="text", text="ok")],
                      structured_content=None, meta={"bioharness/hub": returned})

    async def with_client(route, env_passthrough, cwd, operation):
        return await operation(Client())

    monkeypatch.setattr(mcp_tools, "_with_client", with_client)
    result = await mcp_tools.call_tool(endpoint, "memory_status", {}, timeout=5)
    assert result["text"] == "ok"
    assert "hub_binding" not in result
    assert "hub_identity" not in result
    assert "hub_identity_unverified" in result


async def test_pinned_hub_rejects_release_identity_change_before_dispatch(monkeypatch):
    from types import SimpleNamespace as NS
    from bioharness_web.mcp_tools import PinnedHub

    endpoint = HubEndpoint("http://127.0.0.1:18781/mcp", TOKEN, KEY, MANAGEMENT)
    route = PinnedHub(endpoint)
    session_identity = {
        "identity_schema_version": 1, "workspace_id": KEY, "generation": 3,
        "consumer_id": "codex", "profile_role": "consumer",
    }
    advertised = {
        **session_identity, "module": "memory", "version": "0.0.6",
        "revision": REV, "tree": "c" * 40, "installation_id": "mem",
        "instance_id": "memory", "authority_node": "fixture-node-a",
    }
    changed = {**advertised, "tree": "d" * 40}

    class Client:
        def __init__(self, identity):
            self.identity = identity
            self.dispatched = False

        async def list_tools(self, cursor=None):
            return NS(tools=[NS(name="memory_status", description="status",
                                input_schema={"type": "object", "properties": {}})],
                      next_cursor=None, meta={
                          "bioharness/hub": session_identity,
                          "bioharness/tool-identities": {"memory_status": self.identity},
                      })

        async def call_tool(self, name, arguments, meta=None):
            self.dispatched = True
            return NS(is_error=False, content=[NS(type="text", text="unexpected")],
                      structured_content=None, meta={"bioharness/hub": self.identity})

    first_client, changed_client = Client(advertised), Client(changed)
    clients = [first_client, changed_client]
    async def with_client(route_arg, env_passthrough, cwd, operation):
        return await operation(clients.pop(0))

    monkeypatch.setattr(mcp_tools, "_with_client", with_client)
    await mcp_tools.list_tools(route)
    assert route.tool_identity_observed is True
    assert route.tool_identities["memory_status"] == advertised
    with pytest.raises(ToolError):
        await mcp_tools.call_tool(route, "memory_status", {}, timeout=5)
    assert changed_client.dispatched is False


async def test_managed_discovery_rejects_identity_change_between_pages():
    from types import SimpleNamespace as NS

    endpoint = HubEndpoint("http://127.0.0.1:18781/mcp", TOKEN, KEY, MANAGEMENT)
    first = {"identity_schema_version": 1, "workspace_id": KEY, "generation": 3,
             "consumer_id": "codex", "profile_role": "consumer"}
    changed = {**first, "generation": 4}

    class Client:
        async def list_tools(self, cursor=None):
            if cursor is None:
                return NS(tools=[], next_cursor="next", meta={"bioharness/hub": first,
                           "bioharness/tool-identities": {}})
            return NS(tools=[], next_cursor=None, meta={"bioharness/hub": changed,
                       "bioharness/tool-identities": {}})

    with pytest.raises(ToolError):
        await mcp_tools._specs(Client(), endpoint)


def test_pinned_hub_rejects_consumer_identity_change_before_next_dispatch():
    from bioharness_web.mcp_tools import PinnedHub, _check_hub_identity

    endpoint = HubEndpoint("http://127.0.0.1:18781/mcp", TOKEN, KEY, MANAGEMENT)
    route = PinnedHub(endpoint)
    identity = _check_hub_identity(route, {"bioharness/hub": {
        "identity_schema_version": 1, "workspace_id": KEY, "generation": 3, "consumer_id": "codex",
        "profile_role": "consumer"}})
    assert identity.generation == route.generation == 3
    assert route.consumer_identity == ("codex", "consumer")
    with pytest.raises(ToolError):
        _check_hub_identity(route, {"bioharness/hub": {
            "identity_schema_version": 1, "workspace_id": KEY, "generation": 3, "consumer_id": "chatgpt",
            "profile_role": "consumer"}})


def test_manager_catalog_http_auth_and_partial_upstream_failure(settings, fake_runner, monkeypatch):
    import dataclasses
    from fastapi.testclient import TestClient
    from bioharness_web.app import create_app
    from bioharness_web.sources import Sources

    endpoint = HubEndpoint("http://127.0.0.1:18781/mcp", TOKEN, KEY, MANAGEMENT)
    enabled = dataclasses.replace(settings, module_hubs={"pilot": endpoint})

    async def view(*args, **kwargs):
        return module_bindings.ManagerView.model_validate(view_data())

    async def missing_cli(*args, **kwargs):
        raise ToolError("MANAGER_UNAVAILABLE", "The CLI plan is not available")

    monkeypatch.setattr(module_bindings, "read_view", view)
    monkeypatch.setattr(module_bindings, "read_cli_plan", missing_cli)
    path = "/api/workspaces/pilot/modules/manager"
    with TestClient(create_app(enabled, sources=Sources(enabled, fake_runner))) as client:
        assert client.get(path).status_code == 401
        assert client.get("/api/workspaces/unknown/modules/manager",
                          headers={"Authorization": f"Bearer {settings.access_token}"}).status_code == 404
        response = client.get(path, headers={"Authorization": f"Bearer {settings.access_token}"})
        assert response.status_code == 200
        data = response.json()
        assert response.headers["cache-control"] == "no-store"
        assert data["cli_plan_status"] == "unavailable"
        assert data["modules"][0]["module"] == "memory"
        assert "release_root" not in response.text
        assert MANAGEMENT not in response.text
        assert client.post(path, headers={"Authorization": f"Bearer {settings.access_token}"}).status_code == 405


def test_manager_view_tolerates_additive_fields_and_maps_hub_availability():
    """Hub T8 status adds binding-local availability; nested objects may gain optional fields."""
    data = view_data()
    data["workspace"]["optional_state_extension"] = True
    data["installations"][0]["managed_locally"] = False
    data["bindings"][0]["optional_binding_extension"] = {"configured": "stored"}
    data["bindings"].append({"installation_id": "gov", "module": "project-governance",
                             "instance_id": "project-governance", "authority_node": "fixture-node-a",
                             "enabled": True, "transport": "local", "tools": ["governance_tree"],
                             "contributions": ["mcp", "cli"]})
    data["installations"].append({"id": "gov", "module": "project-governance", "version": "0.1.3",
                                  "revision": REV, "tree": "c" * 40, "node": "fixture-node-a",
                                  "declared": True, "installed": True,
                                  "installation_status": "observed", "retired": False})
    data["unavailable_modules"] = [{"module": "memory", "installation_id": "mem",
                                    "instance_id": "memory", "code": "MODULE_CONFIGURATION_INVALID",
                                    "reason": "the module deployment configuration is invalid",
                                    "optional_detail_extension": 1}]
    data["requires_execution_context"] = ["project-governance"]
    view = module_bindings.ManagerView.model_validate(data)
    rows = {r["installation_id"]: r
            for r in module_bindings.catalog_snapshot(view, None, None, "pilot")["modules"]}
    assert rows["mem"]["mcp_status"] == "unavailable"
    assert rows["mem"]["mcp_unavailable"]["code"] == "MODULE_CONFIGURATION_INVALID"
    assert rows["gov"]["mcp_status"] == "requires_execution_context"
    assert rows["gov"]["mcp_unavailable"] is None
    # Authority-bearing fields stay strict: an unknown contribution kind or transport fails.
    bad = view_data()
    bad["bindings"][0]["transport"] = "in-process"
    with pytest.raises(ValueError):
        module_bindings.ManagerView.model_validate(bad)
    # Older Hubs without the new keys keep the previous projection.
    old = module_bindings.catalog_snapshot(module_bindings.ManagerView.model_validate(view_data()),
                                           None, None, "pilot")["modules"][0]
    assert old["mcp_status"] == "partial_or_unavailable" and old["mcp_unavailable"] is None


def _core_config(tmp_path, text='[advisor]\nfactory = "bioharness_modules.scientific_review:build_advisor"\n'):
    import hashlib
    profile = tmp_path / "profile" / ".bioharness"
    profile.mkdir(parents=True, mode=0o700)
    config = profile / "config.toml"
    config.write_text(text)
    config.chmod(0o600)
    return config, {"schema_version": 1, "workspace_id": KEY, "generation": 3, "path": str(config),
                    "present": True, "sha256": hashlib.sha256(text.encode()).hexdigest()}


async def test_manager_core_config_reaches_every_core_call_unless_workspace_owns_one(tmp_path, monkeypatch):
    """P1-3: the Consumer's Manager-rendered config (in-process advisor, resources) reaches Core."""
    import sys
    from bioharness_web import core as core_module
    from bioharness_web.cli import CliRunner
    from bioharness_web.settings import Workspace
    config, ref = _core_config(tmp_path)
    research = tmp_path / "research"
    research.mkdir()
    ws = Workspace("pilot", research, (research,))
    endpoint = HubEndpoint("http://127.0.0.1:18781/mcp", TOKEN, KEY, MANAGEMENT)
    settings = Settings(service_id="fixture", access_token=TOKEN, workspaces={"pilot": ws},
                        module_hubs={"pilot": endpoint}, core_cli=sys.executable)
    served = {"body": json.dumps(ref).encode()}
    async def private(endpoint_, path, timeout):
        assert path == "/management/v1/core-config"
        return served["body"]
    monkeypatch.setattr(module_bindings, "_read_private", private)
    assert await core_module.core_config_args(settings, ws) == [f"--config={config}"]

    seen = []
    class Recorder(CliRunner):
        async def run_json(self, argv, stdin=None, **kw):
            seen.append(list(argv))
            return {"ok": True}
    host = core_module.CoreHost(settings, Recorder())
    await host.call(ws, "science_now", {})
    await host.hook(ws, "prompt", {"session_id": "s"})
    assert all(f"--config={config}" in argv for argv in seen) and len(seen) == 2

    # A drifted file, another Manager workspace or an absent config: Core keeps its defaults.
    config.write_text("changed")
    assert await core_module.core_config_args(settings, ws) == []
    config.write_text('[advisor]\nfactory = "bioharness_modules.scientific_review:build_advisor"\n')
    served["body"] = json.dumps({**ref, "workspace_id": "ws-other"}).encode()
    assert await core_module.core_config_args(settings, ws) == []
    served["body"] = json.dumps({**ref, "present": False}).encode()
    assert await core_module.core_config_args(settings, ws) == []
    async def down(*a, **k):
        raise ToolError("MANAGER_UNAVAILABLE", "down")
    monkeypatch.setattr(module_bindings, "_read_private", down)
    assert await core_module.core_config_args(settings, ws) == []

    # The research directory's own Core config stays authoritative (owner manual mode).
    monkeypatch.setattr(module_bindings, "_read_private", private)
    served["body"] = json.dumps(ref).encode()
    (research / ".bioharness").mkdir()
    (research / ".bioharness" / "config.toml").write_text("evidence_roots = []\n")
    assert await core_module.core_config_args(settings, ws) == []
    # No Manager credential (legacy transport-only Hub) or no Hub: nothing is passed.
    legacy = Settings(service_id="fixture", access_token=TOKEN, workspaces={"pilot": ws},
                      module_hubs={"pilot": HubEndpoint("http://127.0.0.1:18781/mcp", TOKEN)})
    assert await core_module.core_config_args(legacy, Workspace("x", tmp_path, (tmp_path,))) == []

async def test_management_reads_preserve_large_valid_response_without_default_deadline(monkeypatch):
    import httpx2
    real_client = httpx2.AsyncClient
    data = view_data()
    data["optional_envelope_extension"] = {"payload": "x" * 2_100_000}
    body = json.dumps(data).encode()
    observed = []

    async def respond(request):
        assert request.headers["Authorization"] == "Bearer " + MANAGEMENT
        return httpx2.Response(200, content=body)

    def client(**kwargs):
        observed.append(kwargs["timeout"])
        return real_client(transport=httpx2.MockTransport(respond), **kwargs)

    monkeypatch.setattr(module_bindings.httpx2, "AsyncClient", client)
    endpoint = HubEndpoint("http://127.0.0.1:18781/mcp", TOKEN, KEY, MANAGEMENT)
    view = await module_bindings.read_view(endpoint, probe=False)
    assert view.workspace_id == KEY
    assert observed == [None]


def test_core_config_symlink_loop_is_an_unavailable_view(tmp_path):
    config, ref = _core_config(tmp_path)
    config.unlink()
    config.symlink_to(config)
    with pytest.raises(ToolError, match="could not be verified"):
        module_bindings._verified_core_config(module_bindings.CoreConfigReference.model_validate(ref))
