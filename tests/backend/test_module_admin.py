"""Local-admin Module lifecycle routes shell out to bh-mod; secrets stay write-only."""
import json
import os
from pathlib import Path
import sys
import time

import pytest
from fastapi.testclient import TestClient

from bioharness_web.app import create_app
from bioharness_web.module_admin import parse_module_admin
from bioharness_web.settings import Settings
from bioharness_web.sources import Sources

TOKEN = "test-access-token-0123456789"
SECRET = "sk-admin-secret-value-0001"

FAKE_BH_MOD = r'''#!{python}
import json, os, sys
log = os.environ["FAKE_BH_LOG"]
args = sys.argv[1:]
op = args[4]
stdin = sys.stdin.read() if "--secrets-stdin" in args else None
with open(log, "a") as f:
    f.write(json.dumps({"argv": args, "stdin": stdin}) + "\n")
refuse = os.environ.get("FAKE_BH_REFUSE")
if refuse == op:
    sys.stderr.write("module management failed: module already has an active installation; use upgrade\n")
    sys.exit(1)
if op == "status":
    print(json.dumps({"workspace_id": "ws-fixture", "workspace": {"generation": 4},
        "duplicate_active_modules": {},
        "installations": [{"id": "workspace-hub-sbx-0.2.2-aaaaaaa", "module": "workspace-hub",
            "version": "0.2.2", "revision": "a" * 40, "installation_status": "observed",
            "retired": False}],
        "bindings": [{"installation_id": "workspace-hub-sbx-0.2.2-aaaaaaa", "module": "workspace-hub",
            "instance_id": "workspace-hub", "enabled": False, "tools": []}]}))
elif op == "configuration":
    print(json.dumps({"fields": [
        {"name": "BIOHARNESS_NEXUS_MCP_URL", "kind": "string", "required": True, "set": True,
         "value": "http://127.0.0.1:9/mcp"},
        {"name": "BIOHARNESS_NEXUS_MCP_KEY_FILE", "kind": "secret_ref", "required": True, "set": False},
        {"name": "command", "kind": "entrypoint_ref", "required": False, "set": False}]}))
elif op == "install-module":
    print(json.dumps({"installation_id": "workspace-hub-sbx-0.2.2-aaaaaaa"}))
elif op == "configure":
    print(json.dumps({"generation": 5, "configured": ["BIOHARNESS_NEXUS_MCP_KEY_FILE"],
                      "secrets_set": ["BIOHARNESS_NEXUS_MCP_KEY_FILE"], "missing_required": []}))
else:
    print(json.dumps({"generation": 5, "op": op}))
'''

HUB = "#!/bin/sh\necho \"hub-$1\" >> \"$FAKE_HUB_LOG\"\n"


def manifest(version, revision, config=True):
    return {"id": "workspace-hub", "version": version,
            "source": {"revision": revision},
            "dependencies": {"modules": []},
            "contributes": {"mcp": [{"allowlist": ["workspace_identify"]}]},
            "configuration": ([{"name": "BIOHARNESS_NEXUS_MCP_URL", "kind": "string", "required": True},
                               {"name": "BIOHARNESS_NEXUS_MCP_KEY_FILE", "kind": "secret_ref", "required": True}]
                              if config else [])}


@pytest.fixture
def admin_env(tmp_path, settings, monkeypatch):
    checkout = tmp_path / "Modules"
    manifests = checkout / "packages/bioharness-module-workspace-hub/manifests"
    manifests.mkdir(parents=True)
    (manifests / "0.2.2.json").write_text(json.dumps(manifest("0.2.2", "a" * 40)))
    (manifests / "0.2.3.json").write_text(json.dumps(manifest("0.2.3", "b" * 40)))
    (manifests / "9.9.9.json").write_text("{not json")
    bh = tmp_path / "bh-mod"
    bh.write_text(FAKE_BH_MOD.replace("{python}", sys.executable))
    bh.chmod(0o755)
    hub = tmp_path / "hub.sh"
    hub.write_text(HUB)
    hub.chmod(0o755)
    log, hub_log = tmp_path / "bh.log", tmp_path / "hub.log"
    monkeypatch.setenv("FAKE_BH_LOG", str(log))
    monkeypatch.setenv("FAKE_HUB_LOG", str(hub_log))
    raw = json.dumps({
        "bh_mod": str(bh), "root": str(tmp_path / "root"), "node": "sbx",
        "modules_checkout": str(checkout), "wheelhouse": str(tmp_path / "wheelhouse"),
        "workspaces": {"pilot": {"deployment": str(tmp_path / "deploy/hub.json"),
                                 "hub_stop": [str(hub), "stop"], "hub_start": [str(hub), "start"]}}})
    configured = Settings(service_id=settings.service_id, workspaces=settings.workspaces,
                          access_token=TOKEN, module_admin=parse_module_admin(raw, settings.workspaces))
    app = create_app(configured, sources=Sources(configured, None))
    with TestClient(app) as client:
        client.headers["Authorization"] = "Bearer " + TOKEN
        yield client, log, hub_log, checkout


def calls(log):
    return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []


def wait(client, job):
    for _ in range(400):
        current = client.get(f"/api/workspaces/pilot/modules/admin/jobs/{job['id']}").json()
        if current["state"] in ("succeeded", "failed"):
            return current
        time.sleep(0.05)
    raise AssertionError("job did not finish")


def test_admin_is_off_by_default(settings):
    app = create_app(settings, sources=Sources(settings, None))
    with TestClient(app) as client:
        client.headers["Authorization"] = "Bearer " + TOKEN
        assert client.get("/api/workspaces/pilot/modules/admin").status_code == 404
        assert client.post("/api/workspaces/pilot/modules/admin/install",
                           json={"module": "workspace-hub", "version": "0.2.2"}).status_code in (404, 405)


def test_config_rejects_unknown_workspace_and_relative_paths(settings, tmp_path):
    base = {"bh_mod": "/bin/true", "root": "/r", "node": "n", "modules_checkout": str(tmp_path),
            "workspaces": {"other": {"deployment": "/d", "hub_stop": ["/s"], "hub_start": ["/s"]}}}
    with pytest.raises(ValueError):
        parse_module_admin(json.dumps(base), settings.workspaces)
    base["workspaces"] = {"pilot": {"deployment": "relative", "hub_stop": ["/s"], "hub_start": ["/s"]}}
    with pytest.raises(ValueError):
        parse_module_admin(json.dumps(base), settings.workspaces)
    assert parse_module_admin("", settings.workspaces) is None


def test_view_lists_manifests_and_upgrade_target(admin_env):
    client, log, _, _ = admin_env
    view = client.get("/api/workspaces/pilot/modules/admin").json()
    [row] = view["modules"]
    assert row["available_versions"] == ["0.2.2", "0.2.3"]
    assert row["installed"]["version"] == "0.2.2" and row["upgrade_to"] == "0.2.3"
    fields = {f["name"]: f for f in row["configuration"]}
    assert "value" not in fields["BIOHARNESS_NEXUS_MCP_KEY_FILE"]
    assert [c["argv"][4] for c in calls(log)] == ["status", "configuration"]


def test_install_builds_then_binds_disabled_with_hub_stopped(admin_env):
    client, log, hub_log, checkout = admin_env
    response = client.post("/api/workspaces/pilot/modules/admin/install",
                           json={"module": "workspace-hub", "version": "0.2.2"})
    assert response.status_code == 202
    job = wait(client, response.json())
    assert job["state"] == "succeeded", job
    assert job["result"] == {"installation_id": "workspace-hub-sbx-0.2.2-aaaaaaa",
                             "generation": 5, "enabled": False}
    argv = [c["argv"] for c in calls(log)]
    assert argv[0][4:6] == ["install-module",
                            str(checkout / "packages/bioharness-module-workspace-hub/manifests/0.2.2.json")]
    assert "--wheelhouse" in argv[0] and "--source-repo" in argv[0]
    assert argv[1][4] == "bind" and argv[1][6:] == ["workspace-hub-sbx-0.2.2-aaaaaaa", "--disabled"]
    assert hub_log.read_text().split() == ["hub-stop", "hub-start"]
    assert [s["step"] for s in job["steps"]] == ["install-module", "hub-stop", "bind", "hub-start"]
    # Unknown releases never reach bh-mod; paths never come from the browser.
    assert client.post("/api/workspaces/pilot/modules/admin/install",
                       json={"module": "workspace-hub", "version": "9.9.9"}).status_code == 404
    assert client.post("/api/workspaces/pilot/modules/admin/install",
                       json={"module": "../x", "version": "0.2.2"}).status_code == 422
    assert client.post("/api/workspaces/pilot/modules/admin/install",
                       json={"module": "workspace-hub", "version": "0.2.2",
                             "manifest": "/etc/passwd"}).status_code == 422


def test_configure_secret_is_write_only_and_validated(admin_env):
    client, log, hub_log, _ = admin_env
    base = {"installation_id": "workspace-hub-sbx-0.2.2-aaaaaaa", "instance_id": "workspace-hub"}
    for bad in ({"values": {"UNDECLARED": "x"}},
                {"values": {"BIOHARNESS_NEXUS_MCP_KEY_FILE": SECRET}},
                {"secrets": {"BIOHARNESS_NEXUS_MCP_URL": "x"}},
                {"values": {"command": "/bin/sh"}},
                {"values": {"BIOHARNESS_NEXUS_MCP_URL": "a\nb"}}):
        assert client.post("/api/workspaces/pilot/modules/admin/configure",
                           json={**base, **bad}).status_code == 422, bad
    response = client.post("/api/workspaces/pilot/modules/admin/configure", json={
        **base, "values": {"BIOHARNESS_NEXUS_MCP_URL": "http://127.0.0.1:9/mcp"},
        "secrets": {"BIOHARNESS_NEXUS_MCP_KEY_FILE": SECRET}})
    assert response.status_code == 202 and SECRET not in response.text
    job = wait(client, response.json())
    assert job["state"] == "succeeded", job
    assert SECRET not in json.dumps(job)
    configure = [c for c in calls(log) if c["argv"][4] == "configure"][0]
    assert SECRET not in json.dumps(configure["argv"])
    assert json.loads(configure["stdin"]) == {"BIOHARNESS_NEXUS_MCP_KEY_FILE": SECRET}
    assert "--deployment" in configure["argv"] and "--secrets-stdin" in configure["argv"]
    assert "BIOHARNESS_NEXUS_MCP_URL=http://127.0.0.1:9/mcp" in configure["argv"]
    listed = client.get("/api/workspaces/pilot/modules/admin")
    assert SECRET not in listed.text
    assert hub_log.read_text().split() == ["hub-stop", "hub-start"]


def test_upgrade_uninstall_and_toggle_use_bh_mod(admin_env):
    client, log, hub_log, checkout = admin_env
    jobs = [
        client.post("/api/workspaces/pilot/modules/admin/upgrade",
                    json={"module": "workspace-hub", "version": "0.2.3"}).json(),
        client.post("/api/workspaces/pilot/modules/admin/enabled",
                    json={"installation_id": "workspace-hub-sbx-0.2.2-aaaaaaa",
                          "instance_id": "workspace-hub", "enabled": True}).json(),
        client.post("/api/workspaces/pilot/modules/admin/uninstall",
                    json={"installation_id": "workspace-hub-sbx-0.2.2-aaaaaaa"}).json(),
    ]
    for job in jobs:
        assert wait(client, job)["state"] == "succeeded"
    ops = [c["argv"][4:] for c in calls(log)]
    assert ops[0][:2] == ["upgrade",
                          str(checkout / "packages/bioharness-module-workspace-hub/manifests/0.2.3.json")]
    assert ops[1][0] == "status"
    assert ops[2][0] == "set-enabled" and ops[2][-3:] == ["true", "--expected-generation", "4"]
    assert ops[3] == ["uninstall", "workspace-hub-sbx-0.2.2-aaaaaaa", "--unbind"]
    assert hub_log.read_text().split() == ["hub-stop", "hub-start"] * 3


def test_refusal_is_reported_and_hub_restarted(admin_env, monkeypatch):
    client, log, hub_log, _ = admin_env
    monkeypatch.setenv("FAKE_BH_REFUSE", "upgrade")
    job = wait(client, client.post("/api/workspaces/pilot/modules/admin/upgrade",
                                   json={"module": "workspace-hub", "version": "0.2.3"}).json())
    assert job["state"] == "failed"
    assert job["error"] == "module already has an active installation; use upgrade"
    assert hub_log.read_text().split() == ["hub-stop", "hub-start"]
    assert client.get("/api/workspaces/pilot/modules/admin/jobs/job-unknown").status_code == 404


@pytest.mark.parametrize("loop", ["asyncio", "uvloop"])
def test_hub_start_that_detaches_a_background_hub_returns(tmp_path, settings, loop):
    """A real hub_start leaves the Hub running detached; the job must not wait on its output."""
    import asyncio
    from bioharness_web.module_admin import ModuleAdmin
    if loop == "uvloop":
        uvloop = pytest.importorskip("uvloop")
    start = tmp_path / "hub_start.sh"
    pid = tmp_path / "hub.pid"
    start.write_text("#!/bin/bash\nsetsid nohup sleep 30 >/dev/null 2>&1 </dev/null &\n"
                     f"echo $! > {pid}\necho started\nexit 0\n")
    start.chmod(0o755)
    (tmp_path / "packages").mkdir()
    raw = json.dumps({"bh_mod": "/bin/true", "root": str(tmp_path / "root"), "node": "sbx",
                      "modules_checkout": str(tmp_path), "wheelhouse": str(tmp_path),
                      "workspaces": {"pilot": {"deployment": str(tmp_path / "d.json"),
                                               "hub_stop": ["/bin/true"], "hub_start": [str(start)]}}})
    admin = ModuleAdmin(parse_module_admin(raw, settings.workspaces),
                        {k: w.path for k, w in settings.workspaces.items()})

    async def run():
        return await asyncio.wait_for(admin._control([str(start)]), 10)

    try:
        code = uvloop.run(run()) if loop == "uvloop" else asyncio.run(run())
    finally:
        if pid.exists():
            os.kill(int(pid.read_text()), 9)
    assert code == 0
