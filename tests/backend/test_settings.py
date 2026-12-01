import json

import pytest

from bioharness_web.settings import Settings

TOKEN = "0123456789abcdef0123"


def env(tmp_path, **extra):
    return {"BIOHARNESS_WEB_WORKSPACES": json.dumps({"pilot": str(tmp_path)}),
            "BIOHARNESS_WEB_ACCESS_TOKEN": TOKEN, **extra}


def test_defaults_bind_loopback_and_use_the_workspace_as_evidence_root(tmp_path):
    settings = Settings.from_env(env(tmp_path))
    assert settings.host == "127.0.0.1"
    workspace = settings.workspaces["pilot"]
    assert workspace.path == tmp_path.resolve()
    assert workspace.evidence_roots == (tmp_path.resolve(),)


def test_extra_evidence_roots_are_explicit(tmp_path):
    extra = tmp_path / "results"
    extra.mkdir()
    raw = json.dumps({"pilot": {"path": str(tmp_path), "evidence_roots": [str(extra)]}})
    settings = Settings.from_env(env(tmp_path, BIOHARNESS_WEB_WORKSPACES=raw))
    assert settings.workspaces["pilot"].evidence_roots == (tmp_path.resolve(), extra.resolve())


@pytest.mark.parametrize("token", ["", "short"])
def test_an_access_token_is_required(tmp_path, token):
    with pytest.raises(ValueError, match="ACCESS_TOKEN"):
        Settings.from_env(env(tmp_path, BIOHARNESS_WEB_ACCESS_TOKEN=token))


@pytest.mark.parametrize("raw", [
    "", "not json", "[]", "{}",
    '{"pilot": "relative/path"}',
    '{"pilot": "/definitely/not/an/existing/dir"}',
    '{"bad id!": "/tmp"}',
    '{"pilot": {"path": "/tmp", "unknown": 1}}',
    '{"pilot": {"path": "/tmp", "evidence_roots": "/tmp"}}',
])
def test_workspace_configuration_is_validated(tmp_path, raw):
    with pytest.raises(ValueError):
        Settings.from_env(env(tmp_path, BIOHARNESS_WEB_WORKSPACES=raw))


def test_settings_built_in_code_also_need_a_real_token(tmp_path):
    with pytest.raises(ValueError, match="ACCESS_TOKEN"):
        Settings(service_id="s", workspaces={}, access_token="")


def test_the_filesystem_root_is_not_a_workspace(tmp_path):
    with pytest.raises(ValueError, match="project directory"):
        Settings.from_env(env(tmp_path, BIOHARNESS_WEB_WORKSPACES='{"pilot": "/"}'))


def test_preview_size_has_a_floor(tmp_path):
    with pytest.raises(ValueError, match="preview"):
        Settings.from_env(env(tmp_path, BIOHARNESS_WEB_EVIDENCE_PREVIEW_MAX_BYTES="100"))


def test_poll_interval_has_a_floor(tmp_path):
    with pytest.raises(ValueError, match="poll interval"):
        Settings.from_env(env(tmp_path, BIOHARNESS_WEB_POLL_INTERVAL_SECONDS="0.2"))


def test_the_runtime_needs_the_model_and_the_ledger_together(tmp_path):
    model = {"BIOHARNESS_WEB_MODEL_BASE_URL": "http://127.0.0.1:9/v1", "BIOHARNESS_WEB_MODEL_API_KEY": "k",
             "BIOHARNESS_WEB_MODEL_NAME": "m"}
    assert Settings.from_env(env(tmp_path)).runtime_enabled is False
    with pytest.raises(ValueError, match="together"):
        Settings.from_env(env(tmp_path, **model))
    with pytest.raises(ValueError, match="together"):
        Settings.from_env(env(tmp_path, BIOHARNESS_WEB_MODEL_NAME="m",
                              BIOHARNESS_WEB_LEDGER=str(tmp_path / "ledger.sqlite3")))
    with pytest.raises(ValueError, match="LEDGER"):
        Settings.from_env(env(tmp_path, **model, BIOHARNESS_WEB_LEDGER="relative.sqlite3"))
    ready = Settings.from_env(env(tmp_path, **model, BIOHARNESS_WEB_LEDGER=str(tmp_path / "ledger.sqlite3"),
                                  BIOHARNESS_WEB_MCP_SERVERS='{"gov": ["bioharness-governance", "mcp"]}',
                                  BIOHARNESS_WEB_TOOL_ENV="HTTPS_PROXY, NO_PROXY"))
    assert ready.runtime_enabled is True and ready.model.name == "m"
    assert ready.mcp_servers == {"gov": ("bioharness-governance", "mcp")}
    assert ready.tool_env_passthrough == ("HTTPS_PROXY", "NO_PROXY")
    with pytest.raises(ValueError, match="MCP"):
        Settings.from_env(env(tmp_path, BIOHARNESS_WEB_MCP_SERVERS='{"gov": "not-a-list"}'))


LOCAL_NODE = "node_" + "a" * 32
OTHER_NODE = "node_" + "b" * 32


def locator_config(tmp_path, entries, node=LOCAL_NODE):
    return Settings.from_env(env(tmp_path, BIOHARNESS_WEB_WORKSPACES=json.dumps(entries),
                                 BIOHARNESS_WEB_LOCAL_NODE_ID=node))


def locator_entry(directory, node=LOCAL_NODE, **kwargs):
    return {"locator":{"node_id":node,"canonical_path":str(directory)}, **kwargs}


def test_existing_locator_is_a_stable_selection_not_a_new_project(tmp_path):
    project = tmp_path/"PPGR"; project.mkdir()
    old = tmp_path/"history"; old.mkdir()
    original = project/"README.md"; original.write_bytes(b"existing project")
    a = locator_config(tmp_path, {"PPGR":locator_entry(project),"old":{"path":str(old),"history_only":True}})
    b = locator_config(tmp_path, {"renamed":locator_entry(project),"old":{"path":str(old),"history_only":True}})
    aid = next(k for k in a.workspaces if k!="old")
    assert aid in b.workspaces and a.workspace(aid).path==project
    assert a.workspace(aid).display_name=="PPGR" and b.workspace(aid).display_name=="renamed"
    assert a.workspace("old").history_only
    assert a.workspace(aid).location_status=="available"
    assert original.read_bytes()==b"existing project"
    assert sorted(p.name for p in project.iterdir())==["README.md"]
    # A different node/path is a different identity; never interpret another
    # node's directory as a local path even if it exists here.
    other = tmp_path/"another"; other.mkdir()
    c = locator_config(tmp_path, {"PPGR":locator_entry(other)})
    d = locator_config(tmp_path, {"PPGR":locator_entry(project,OTHER_NODE)}, node=OTHER_NODE)
    assert aid not in c.workspaces and aid not in d.workspaces
    with pytest.raises(ValueError,match="cannot be reused"):
        locator_config(tmp_path,{aid:str(other)})
    with pytest.raises(ValueError,match="local Nexus node"):
        locator_config(tmp_path, {"foreign":locator_entry(project,OTHER_NODE)})
    with pytest.raises(ValueError,match="local Nexus node"):
        Settings.from_env(env(tmp_path, BIOHARNESS_WEB_WORKSPACES=json.dumps({"PPGR":locator_entry(project)})))


def test_import_does_not_create_missing_directories_or_follow_changed_alias(tmp_path):
    from bioharness_web.settings import WorkspaceUnavailable
    project=tmp_path/"PPGR"; project.mkdir()
    cfg=locator_config(tmp_path,{"PPGR":locator_entry(project)})
    wid=next(iter(cfg.workspaces))
    project.rename(tmp_path/"moved")
    assert cfg.workspaces[wid].location_status=="unavailable"
    with pytest.raises(WorkspaceUnavailable):
        cfg.workspace(wid)
    # Restart can keep the historical locator without allocating the path.
    restarted=locator_config(tmp_path,{"PPGR":locator_entry(project)})
    assert wid in restarted.workspaces and not project.exists()
    project.symlink_to(tmp_path/"moved",target_is_directory=True)
    assert restarted.workspaces[wid].location_status=="unavailable"
    with pytest.raises(WorkspaceUnavailable):
        restarted.workspace(wid)
    assert not (tmp_path/"moved"/".bioharness").exists()


def test_duplicate_and_malformed_locator_entries_are_refused(tmp_path):
    project=tmp_path/"PPGR"; project.mkdir()
    for entries in (
        {"a":locator_entry(project),"b":locator_entry(project)},
        {"old":str(project),"new":locator_entry(project)},
        {"PPGR":locator_entry(project,path=str(project))},
        {"PPGR":locator_entry(project,history_only="true")},
        {"PPGR":locator_entry(project/".."/"PPGR")},
        {"PPGR":locator_entry(project/".bioharness")},
    ):
        with pytest.raises(ValueError):
            locator_config(tmp_path,entries)


def test_imported_locator_uses_existing_shared_profile_without_new_registration(tmp_path):
    from dataclasses import replace
    from bioharness_web.settings import HubEndpoint
    a=tmp_path/"PPGR"; b=tmp_path/"DAP"; a.mkdir(); b.mkdir()
    configured=locator_config(tmp_path,{"PPGR":locator_entry(a),"DAP":locator_entry(b)})
    profile=HubEndpoint("http://127.0.0.1:27861/mcp", "a"*32,
                        "shared-profile", "b"*32, execution_node="existing-manager-node")
    settings=replace(configured,default_module_hub=profile,
                     mcp_servers={"external":("external-provider",),"old-managed":("old",)},
                     managed_stdio_servers=("old-managed",))
    for wid in settings.workspaces:
        workspace=settings.workspace(wid)
        routes=settings.module_servers(workspace)
        assert set(routes)=={"bioharness-modules","external"}
        endpoint=routes["bioharness-modules"]
        assert endpoint.manager_workspace_id=="shared-profile"
        assert endpoint.execution_node=="existing-manager-node"
        assert endpoint.execution_path==str(workspace.path)
        assert workspace.locator_node_id==LOCAL_NODE
    assert profile.execution_path is None and not settings.module_hubs
    assert not (a/".bioharness").exists() and not (b/".bioharness").exists()


@pytest.mark.parametrize("name", ["BIOHARNESS_STATE", "BIOHARNESS_WORKSPACE", "BIOHARNESS_CONFIG",
                                  "BIOHARNESS_WEB_ACCESS_TOKEN"])
def test_tool_env_refuses_service_wide_core_store_and_web_config(tmp_path, name):
    # A global Core state/workspace/config would merge every project's Core records;
    # Core receives its workspace per call instead.
    with pytest.raises(ValueError, match=f"TOOL_ENV must not pass {name}"):
        Settings.from_env(env(tmp_path, BIOHARNESS_WEB_TOOL_ENV=f"HTTPS_PROXY, {name}"))
    allowed = Settings.from_env(env(tmp_path, BIOHARNESS_WEB_TOOL_ENV="HTTPS_PROXY, BIOHARNESS_STATE_HINT"))
    assert allowed.tool_env_passthrough == ("HTTPS_PROXY", "BIOHARNESS_STATE_HINT")
