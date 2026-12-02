"""T6 tests: Web is a narrow local CLI consumer, not the Manager's lifecycle engine."""
from __future__ import annotations

from dataclasses import replace
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest
from fastapi.testclient import TestClient

from bioharness_web.app import create_app
from bioharness_web.local_manager import LocalManager

REV = "a" * 40
OPERATOR = "owner-independent-operator-" + "x" * 48


def private_operator(directory):
    path = directory / "operator.key"
    path.write_text(OPERATOR + "\n")
    path.chmod(0o600)
    return path


def private_directory(p):
    p.mkdir(mode=0o700, parents=True)
    return p


def private_json(path, data):
    path.write_text(json.dumps(data))
    path.chmod(0o600)
    return path


def auth(settings):
    return {"Authorization": f"Bearer {settings.access_token}",
            "X-BioHarness-Local-Operator": OPERATOR, "Origin": "http://127.0.0.1"}


def make_target(base, cli, *, scope="public", name="shared", writable=True):
    root = private_directory(base / name)
    for child in ("workspaces", "releases", "cache", "consumers/consumer/web"):
        path = root / child
        path.mkdir(mode=0o700, parents=True)
        # mkdir parents may use a different mode
        for ancestor in (path, *path.parents):
            if ancestor == root:
                break
            if ancestor.is_relative_to(root):
                ancestor.chmod(0o700)
    deployment = private_json(root / "deployment.json", {})
    return {"id": name, "scope": scope, "root": str(root), "node": "fixture-node",
            "cli": str(cli), "writable": writable,
            "consumers": [{"id": "web", "deployment": str(deployment)}]}


def fake_cli(base):
    # A real subprocess; synthetic public CLI output. No production or Manager
    # internal state reads. All argument assertions refer to the documented CLI.
    cli = base / "fake-bh-mod"
    cli.write_text("#!" + sys.executable + "\n" + '''
import json,sys,pathlib
args=sys.argv[1:]
root=pathlib.Path(args[1])
op=args[4]
assert args[0]=="--root" and args[2:4]==["--node","fixture-node"]
log=root/"calls.jsonl"
with log.open("a") as f: f.write(json.dumps(args[4:])+"\\n")
rev="a"*40
if op=="status":
    if (root/"bad_contract").exists():
        print(json.dumps({"installations": [{"id":"rel","retired":False}],
                          "module_conflicts":{}}))
        sys.exit(0)
    enabled=not (root/"disabled").exists()
    bound=not (root/"unbound").exists()
    retired=(root/"retired").exists()
    rows=[dict(id="rel",module="fixture",version="0.1.0",revision=rev,installed=not retired,
      installation_status="retired" if retired else "observed",retired=retired,managed_locally=not retired,
      configuration=[dict(name="API_KEY_FILE",kind="secret_ref",required=True)],
      release_root="NEVER_RETURN_PRIVATE_PATH")]
    result=dict(installations=rows,module_conflicts={},private="NEVER_RETURN_PRIVATE_PATH")
    if len(args)>5:
        assert args[5]=="--workspace" and args[6].endswith("/consumers/consumer/web")
        generation=3+int(not enabled)+int(not bound)
        result.update(consumer_profile=dict(consumer_id="web",profile_role="consumer"),
            workspace=dict(generation=generation,pending_recovery=False,binding_drift=False,
              config_drift=False,user_changes_pending=False,rollback_available=True),
            bindings=[dict(installation_id="rel",module="fixture",instance_id="fixture",transport="local",
                           enabled=enabled,tools=["fixture_status"],contributions=["mcp"])] if bound else [])
    print(json.dumps(result))
elif op=="show-config":
    print(json.dumps(dict(module="fixture",installation_id="rel",instance_id="fixture",
        configuration_target="local-mcp",state="stored",fields=[dict(name="API_KEY_FILE",kind="secret_ref",
        required=True,configured=True,redacted=True,value="NEVER_RETURN_SECRET")])))
elif op=="set-enabled":
    assert args[-2:]==["--expected-generation","3"]
    assert args[-3]=="false"
    (root/"disabled").touch()
    print(json.dumps(dict(refresh_required=True)))
elif op=="unbind":
    assert args[-2:]==["--expected-generation","4"]
    (root/"unbound").touch()
    print(json.dumps(dict(refresh_required=True)))
elif op=="upgrade":
    assert args[5]=="rel" and args[7]=="new-rel"
    assert args[8]=="--source-repo" and args[10]=="--wheel"
    assert args[12]=="--wheel-sha256" and args[14]=="--lock"
    assert args[16]=="--lock-sha256" and args[18]=="--python"
    print(json.dumps(dict(refresh_required=True,consumer_bindings_changed=False)))
elif op=="configure":
    assert args[5].endswith("/consumers/consumer/web")
    assert args[6].endswith("/deployment.json")
    assert args[7:9]==["rel","fixture"]
    assert args[9].endswith("/env.json")
    print(json.dumps(dict(configured=True,refresh_required=True)))
elif op=="uninstall":
    if not (root/"unbound").exists():
        print("NEVER_RETURN_SECRET",file=sys.stderr);sys.exit(1)
    (root/"retired").touch()
    print(json.dumps(dict(retired=True)))
else:
    print("NEVER_RETURN_SECRET",file=sys.stderr);sys.exit(1)
''')
    cli.chmod(0o700)
    return cli


@pytest.fixture
def configured(tmp_path, settings):
    base = private_directory(tmp_path / "operator")
    cli = fake_cli(base)
    shared = make_target(base, cli)
    personal = make_target(base, cli, scope="personal", name="mine", writable=False)
    cfg = private_json(base / "local.json", {"targets": [shared, personal]})
    return replace(settings, local_manager_file=cfg, local_manager_operator_token_file=private_operator(base)), Path(shared["root"]), Path(personal["root"])


def test_default_is_off_and_authenticated(settings):
    with TestClient(create_app(settings), base_url="http://127.0.0.1", client=("127.0.0.1", 50000)) as client:
        assert client.get("/api/local-modules").status_code == 401
        assert client.get("/api/local-modules", headers=auth(settings)).json() == {"enabled": False, "targets": []}
        assert client.get("/api/local-modules/shared", headers=auth(settings)).status_code == 404


def test_owner_projection_redaction_and_mutation(configured):
    settings, shared, personal = configured
    h = auth(settings)
    with TestClient(create_app(settings), base_url="http://127.0.0.1", client=("127.0.0.1", 50000)) as c:
        assert c.get("/api/local-modules", headers=h).json()["targets"][1]["scope"] == "personal"
        base = "/api/local-modules/shared"
        resp = c.get(base, headers=h)
        assert resp.status_code == 200 and resp.headers["cache-control"] == "no-store"
        d = resp.json()
        assert d["installations"][0]["managed_locally"]
        assert d["consumers"][0]["generation"] == 3
        assert "rollback_available" not in d["consumers"][0]["state"]
        assert str(shared) not in resp.text and "NEVER_RETURN" not in resp.text
        conf = c.get(base + "/config/web/rel/fixture", headers=h)
        assert conf.status_code == 200
        assert conf.json()["fields"][0]["configured"] is True
        assert "value" not in conf.json()["fields"][0] and "NEVER_RETURN" not in conf.text
        body = {"operation": "disable", "consumer": "web", "installation": "rel", "instance": "fixture",
                "generation": 3, "revision": REV, "confirmed": True}
        assert c.post(base + "/action", json=body).status_code == 401
        regular = {"Authorization": h["Authorization"], "Origin": h["Origin"]}
        assert c.get(base, headers=regular).status_code == 403
        assert c.post(base + "/action", json=body, headers=regular).status_code == 403
        assert c.get(base, headers={**h, "X-BioHarness-Local-Operator": settings.access_token}).status_code == 403
        assert c.post(base + "/action", json=body,
                      headers={k: v for k, v in h.items() if k != "Origin"}).status_code == 403
        assert c.post(base + "/action", json=body,
                      headers={**h, "X-Forwarded-For": "127.0.0.1"}).status_code == 403
        assert c.post(base + "/action", json=body, headers={**h, "Origin": "https://evil.invalid"}).status_code == 403
        invalid = c.post(base + "/action", json={**body, "secret": "NEVER_RETURN_SECRET"}, headers=h)
        assert invalid.status_code == 422 and "NEVER_RETURN_SECRET" not in invalid.text
        assert c.post(base + "/action", json={**body, "root": "/elsewhere"}, headers=h).status_code == 422
        assert c.post(base + "/action", json={**body, "generation": 2}, headers=h).status_code == 409
        assert c.post("/api/local-modules/mine/action", json=body, headers=h).status_code == 403
        assert c.post(base + "/action", json=body, headers=h).json()["status"] == "manager-completed"
        assert (shared / "disabled").exists() and not (personal / "disabled").exists()
        # A stale replay is rejected before dispatch.
        assert c.post(base + "/action", json=body, headers=h).status_code == 409
        uninstall = {"operation": "uninstall", "installation": "rel", "revision": REV, "confirmed": True}
        refusal = c.post(base + "/action", json=uninstall, headers=h)
        assert refusal.status_code == 503 and refusal.json()["detail"]["code"] == "MANAGER_OUTCOME_UNKNOWN" and "NEVER_RETURN" not in refusal.text
        assert c.post(base + "/action", json={**body, "operation": "unbind", "generation": 4}, headers=h).status_code == 200
        assert c.post(base + "/action", json=uninstall, headers=h).status_code == 200
        assert c.get(base, headers=h).json()["installations"][0]["retired"]
        assert not (personal / "retired").exists()
        ops = [json.loads(line)[0] for line in (shared / "calls.jsonl").read_text().splitlines()]
        assert ops.count("set-enabled") == 1 and ops.count("unbind") == 1


def test_private_config_and_loopback_required(configured):
    settings, _, _ = configured
    with pytest.raises(ValueError, match="loopback"):
        LocalManager(replace(settings, host="0.0.0.0"))
    settings.local_manager_file.chmod(0o644)
    with pytest.raises(ValueError):
        LocalManager(settings)


def test_reject_research_root_target(tmp_path, settings):
    base = private_directory(tmp_path / "operator")
    cli = fake_cli(base)
    root = settings.workspaces["pilot"].path
    root.chmod(0o700)
    cfg = private_json(base / "local.json", {"targets": [{
        "id": "bad", "scope": "personal", "root": str(root), "node": "fixture-node",
        "cli": str(cli), "writable": True}]})
    with pytest.raises(ValueError):
        LocalManager(replace(settings, local_manager_file=cfg,
            local_manager_operator_token_file=private_operator(base)))
    assert not (root / "workspaces").exists()


def test_real_installed_manager_empty_consumer_contract(tmp_path, settings):
    """Optional explicit T6 installed-CLI smoke; no production catalog is used."""
    cli_raw = os.environ.get("BH_T6_TEST_MANAGER")
    if not cli_raw:
        pytest.skip("T6 installed Manager executable was not supplied")
    cli = Path(cli_raw).resolve(strict=True)
    base = private_directory(tmp_path / "actual-owner")
    root = base / "installed"
    cmd = [str(cli), "--root", str(root), "--node", "fixture-node"]
    subprocess.run(cmd + ["adopt-consumer", "web"], check=True, capture_output=True)
    cfg = private_json(base / "local.json", {"targets": [{
        "id": "actual", "scope": "personal", "root": str(root), "node": "fixture-node",
        "cli": str(cli), "writable": True, "consumers": [{"id": "web"}]}]})
    before = {p.relative_to(root): p.read_bytes() for p in root.rglob("*.toml")}
    with TestClient(create_app(replace(settings, local_manager_file=cfg,
            local_manager_operator_token_file=private_operator(base))), base_url="http://127.0.0.1", client=("127.0.0.1", 50000)) as c:
        response = c.get("/api/local-modules/actual", headers=auth(settings))
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["installations"] == [] and result["consumers"][0]["bindings"] == []
        assert result["consumers"][0]["generation"] == 0
    assert {p.relative_to(root): p.read_bytes() for p in root.rglob("*.toml")} == before


def test_real_pinned_literature_lifecycle(tmp_path, settings):
    """T6 only: exercise Web against the installed Manager and a real pinned release."""
    import hashlib
    required = ["BH_T6_TEST_MANAGER", "BH_T6_TEST_MODULE_REPO", "BH_T6_TEST_LITERATURE_WHEEL"]
    if not all(os.environ.get(name) for name in required):
        pytest.skip("T6 actual pinned release inputs not supplied")
    cli = Path(os.environ[required[0]]).resolve(strict=True)
    repo = Path(os.environ[required[1]]).resolve(strict=True)
    wheel = Path(os.environ[required[2]]).resolve(strict=True)
    manifest = repo / "packages/bioharness-module-literature/manifests/0.1.0.json"
    spec = json.loads(manifest.read_text())
    revision = spec["source"]["revision"]
    assert spec["id"] == "literature" and spec["dependencies"]["python"] == []
    base = private_directory(tmp_path / "real-lifecycle")
    root = base / "installed"
    cmd = [str(cli), "--root", str(root), "--node", "fixture-node"]
    def manager(*args):
        p = subprocess.run(cmd + list(map(str, args)), check=True, capture_output=True)
        return json.loads(p.stdout)
    profile = manager("adopt-consumer", "web")
    personal = base / "personal"
    subprocess.run([str(cli), "--root", str(personal), "--node", "fixture-node",
                    "adopt-consumer", "web"], check=True, capture_output=True)
    lock = base / "requirements.lock"
    lock.write_text("")
    lock.chmod(0o600)
    wheel_hash = hashlib.sha256(wheel.read_bytes()).hexdigest()
    assert wheel_hash == "eddf3264d2f90f8f6e4789af8dec525ce08ab8d75724877e80faeff34ff9ca76"
    plan = private_json(base / "stack.json", {"schema_version": 1, "target": "literature", "packages": [{
        "manifest": str(manifest), "installation_id": "literature-t6", "source_repo": str(repo),
        "wheel": str(wheel), "wheel_sha256": wheel_hash, "lock": str(lock),
        "lock_sha256": hashlib.sha256(lock.read_bytes()).hexdigest(),
        "python": str(Path(sys.executable).resolve(strict=True)),
    }]})
    cfg = private_json(base / "local.json", {"targets": [{
        "id": "shared", "scope": "public", "root": str(root), "node": "fixture-node",
        "cli": str(cli), "writable": True, "consumers": [{"id": "web"}]
    }, {"id": "personal", "scope": "personal", "root": str(personal), "node": "fixture-node",
        "cli": str(cli), "writable": False, "consumers": [{"id": "web"}]}]})
    original = settings.workspaces["pilot"].path / "original.txt"
    original.write_bytes(b"untouched research fixture")
    path = "/api/local-modules/shared"
    with TestClient(create_app(replace(settings, local_manager_file=cfg,
            local_manager_operator_token_file=private_operator(base))), base_url="http://127.0.0.1", client=("127.0.0.1", 50000)) as c:
        h = auth(settings)
        def snapshot():
            response = c.get(path, headers=h)
            assert response.status_code == 200, response.text
            return response.json()
        def action(body, expected=200):
            response = c.post(path + "/action", headers=h, json={**body, "confirmed": True})
            assert response.status_code == expected, response.text
        assert snapshot()["installations"] == []
        action({"operation": "recipe", "recipe": "install-literature"}, expected=422)
        manager("install-stack", plan)
        rel = snapshot()["installations"][0]
        assert rel["id"] == "literature-t6" and rel["installed"] is True and rel["managed_locally"]
        assert snapshot()["consumers"][0]["bindings"] == []
        # New bindings deliberately use the actual owner terminal command,
        # rather than duplicating its unguarded apply semantics in Web.
        candidate = base / "binding.toml"
        candidate.write_text(
            'schema_version = 1\n[[bindings]]\n'
            f'workspace_id = "{profile["workspace_id"]}"\n'
            'consumer_node = "fixture-node"\nauthority_node = "fixture-node"\n'
            'module_id = "literature"\ninstallation_id = "literature-t6"\n'
            'instance_id = "literature"\nenabled = true\ntransport = "local"\n')
        candidate.chmod(0o600)
        manager("apply", profile["profile_path"], candidate)
        observed = snapshot()["consumers"][0]
        assert observed["bindings"][0]["enabled"] is True
        release_identity = {"installation": "literature-t6", "revision": revision}
        b = {**release_identity, "consumer": "web", "instance": "literature",
             "generation": observed["generation"]}
        action({**release_identity, "operation": "uninstall"}, expected=503)
        action({**b, "operation": "disable"})
        assert not snapshot()["consumers"][0]["bindings"][0]["enabled"]
        action({**b, "operation": "enable"}, expected=409)
        b["generation"] = snapshot()["consumers"][0]["generation"]
        action({**b, "operation": "enable"})
        b["generation"] = snapshot()["consumers"][0]["generation"]
        action({**b, "operation": "unbind"})
        assert snapshot()["consumers"][0]["bindings"] == []
        action({**release_identity, "operation": "uninstall"})
        assert snapshot()["installations"][0]["retired"] is True
        assert (root / "releases/literature-t6/VERSION").read_text().strip() == "0.1.0"
        assert c.get("/api/local-modules/personal", headers=h).json()["installations"] == []
    assert original.read_bytes() == b"untouched research fixture"


def test_no_browser_long_operation_or_configuration_replay(configured):
    settings, shared, _ = configured
    h = auth(settings)
    with TestClient(create_app(settings), base_url="http://127.0.0.1", client=("127.0.0.1", 50000)) as c:
        base = "/api/local-modules/shared"
        for operation in ("recipe", "install-stack", "upgrade", "configure"):
            response = c.post(base + "/action", json={"operation": operation,
                "recipe": "install", "confirmed": True}, headers=h)
            assert response.status_code == 422
            assert "recipe" not in c.get(base, headers=h).text
        assert not (shared / "disabled").exists()


def test_bad_optional_config_does_not_block_web(configured, tmp_path):
    settings, _, _ = configured
    base = private_directory(tmp_path / "bad")
    invalid = private_json(base / "bad.json", {"targets": [{"root": "/nonexistent"}]})
    for changed in (
        replace(settings, local_manager_file=invalid),
        replace(settings, local_manager_operator_token_file=base / "no-token"),
        replace(settings, local_manager_operator_token_file=None),
        replace(settings, host="0.0.0.0"),
    ):
        with TestClient(create_app(changed), base_url="http://127.0.0.1", client=("127.0.0.1", 50000)) as c:
            assert c.get("/api/health").json()["status"] == "ok"
            resp = c.get("/api/local-modules", headers=auth(settings))
            assert resp.status_code == 503
            assert str(base) not in resp.text


def test_operator_file_permissions_and_distinct_identity(configured):
    settings, _, _ = configured
    token = settings.local_manager_operator_token_file
    token.chmod(0o644)
    with TestClient(create_app(settings), base_url="http://127.0.0.1", client=("127.0.0.1", 50000)) as c:
        assert c.get("/api/health").status_code == 200
        assert c.get("/api/local-modules", headers=auth(settings)).status_code == 503
    token.chmod(0o600)
    token.write_text(settings.access_token)
    with TestClient(create_app(settings), base_url="http://127.0.0.1", client=("127.0.0.1", 50000)) as c:
        assert c.get("/api/local-modules", headers=auth(settings)).status_code == 503



def test_nonzero_mutation_is_unknown_not_rejected(configured):
    settings, shared, _ = configured
    with TestClient(create_app(settings), base_url="http://127.0.0.1",
                    client=("127.0.0.1", 50000)) as c:
        headers = auth(settings)
        response = c.post("/api/local-modules/shared/action", headers=headers, json={
            "operation": "uninstall", "installation": "rel",
            "revision": REV, "confirmed": True,
        })
        assert response.status_code == 503
        assert response.json()["detail"]["code"] == "MANAGER_OUTCOME_UNKNOWN"
        assert "NEVER_RETURN_SECRET" not in response.text
        assert not (shared / "retired").exists()



def test_malformed_manager_status_does_not_escape_as_500(configured):
    settings, shared, _ = configured
    (shared / "bad_contract").touch()
    with TestClient(create_app(settings), base_url="http://127.0.0.1",
                    client=("127.0.0.1", 50000)) as c:
        response = c.post("/api/local-modules/shared/action", headers=auth(settings),
            json={"operation":"uninstall","installation":"rel",
                  "revision":REV,"confirmed":True})
        assert response.status_code == 503
        assert response.json()["detail"]["code"] == "MANAGER_UNAVAILABLE"
        assert c.get("/api/health").status_code == 200
