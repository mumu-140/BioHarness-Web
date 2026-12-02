"""Concurrent directory connection and degraded persistent locators (synthetic fixtures)."""
import json
import sqlite3
import threading

import pytest
from fastapi.testclient import TestClient

from bioharness_web.app import create_app
from bioharness_web.settings import Settings, locator_id

from conftest import TOKEN

NODE = "node_" + "a" * 32
OTHER_NODE = "node_" + "c" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def configured(tmp_path, node=NODE):
    allowed = tmp_path / "approved"
    allowed.mkdir(exist_ok=True)
    static = tmp_path / "static"
    static.mkdir(exist_ok=True)
    env = {
        "BIOHARNESS_WEB_LOCAL_NODE_ID": node,
        "BIOHARNESS_WEB_WORKSPACES": json.dumps({"static": str(static)}),
        "BIOHARNESS_WEB_IMPORT_ROOTS": json.dumps({"projects": str(allowed)}),
        "BIOHARNESS_WEB_MODEL_BASE_URL": "http://127.0.0.1:9/v1",
        "BIOHARNESS_WEB_MODEL_API_KEY": "synthetic-fixture-key",
        "BIOHARNESS_WEB_MODEL_NAME": "fixture-model",
        "BIOHARNESS_WEB_LEDGER": str(tmp_path / "operations.sqlite3"),
        "BIOHARNESS_WEB_ACCESS_TOKEN": TOKEN,
    }
    return Settings.from_env(env), allowed


def test_concurrent_import_create_and_iteration_never_see_a_mutating_table(tmp_path):
    settings, parent = configured(tmp_path)
    existing = [f"existing-{i:02d}" for i in range(24)]
    for name in existing:
        (parent / name).mkdir()
    fresh = [f"fresh-{i:02d}" for i in range(24)]
    app = create_app(settings)
    directories = app.state.project_directories
    table = directories.settings.workspaces
    # The runtime and the API read the very same table the import writes.
    assert app.state.runtime.settings.workspaces is table

    errors: list[BaseException] = []
    results: dict[str, list[dict]] = {}
    done = threading.Event()
    start = threading.Barrier(len(existing) + len(fresh) + 4 + 4)

    def guarded(fn):
        def run():
            try:
                start.wait()
                fn()
            except BaseException as error:  # noqa: BLE001 - collected for the assertion
                errors.append(error)
        return run

    def importer(name):
        return guarded(lambda: results.setdefault(name, []).append(
            directories.import_existing("projects", name)))

    def creator(name):
        return guarded(lambda: results.setdefault(name, []).append(
            directories.create_new("projects", name)))

    def reader():
        while not done.is_set():
            for _ in table.values():
                pass
            for _wid, _ws in table.items():
                pass
            sorted(table)
            directories.candidates("projects")

    def duplicate_importer():
        # The same folder imported concurrently resolves to one locator.
        results.setdefault("existing-00#dup", []).append(directories.import_existing("projects", "existing-00"))

    writers = ([threading.Thread(target=importer(n)) for n in existing]
               + [threading.Thread(target=creator(n)) for n in fresh]
               + [threading.Thread(target=guarded(duplicate_importer)) for _ in range(4)])
    readers = [threading.Thread(target=guarded(reader)) for _ in range(4)]
    for thread in readers + writers:
        thread.start()
    for thread in writers:
        thread.join()
    done.set()
    for thread in readers:
        thread.join()

    assert errors == []
    connected = {w.path for w in table.values()}
    assert {parent / n for n in existing + fresh} <= connected
    assert len(table) == 1 + len(existing) + len(fresh)
    same = results["existing-00"] + results["existing-00#dup"]
    assert len({r["workspace_id"] for r in same}) == 1
    assert sum(not r["already_connected"] for r in same) == 1
    assert len(app.state.runtime.ledger.workspace_connections()) == len(existing) + len(fresh)


def _import_one(tmp_path, name="PPGR"):
    settings, parent = configured(tmp_path)
    (parent / name).mkdir()
    with TestClient(create_app(settings)) as client:
        response = client.post("/api/workspace-directories/import", headers=AUTH,
                               json={"root_id": "projects", "directory_name": name})
        assert response.status_code == 201, response.text
        return response.json()["workspace_id"], parent / name


def test_stale_node_locator_degrades_only_its_workspace_and_never_redirects(tmp_path):
    wid, project = _import_one(tmp_path)
    moved, _ = configured(tmp_path, node=OTHER_NODE)
    with TestClient(create_app(moved)) as client:  # previously: ValueError at startup
        meta = client.get("/api/meta", headers=AUTH).json()
        detail = meta["workspace_details"][wid]
        assert detail["location_status"] == "unavailable"
        assert "another node" in detail["location_detail"]
        assert str(project) not in json.dumps(meta)
        assert meta["workspace_details"]["static"]["history_only"] is False
        assert client.post(f"/api/workspaces/{wid}/conversations", headers=AUTH,
                           json={"text": "synthetic question"}).status_code == 503
        # Selecting the folder again is a new, explicit locator; the stale one is not rebound.
        again = client.post("/api/workspace-directories/import", headers=AUTH,
                            json={"root_id": "projects", "directory_name": "PPGR"})
        assert again.status_code == 201, again.text
        assert again.json()["workspace_id"] == locator_id(OTHER_NODE, project) != wid
        meta = client.get("/api/meta", headers=AUTH).json()
        assert meta["workspace_details"][wid]["location_status"] == "unavailable"


def test_conflicting_or_tampered_locator_rows_do_not_prevent_startup(tmp_path):
    wid, project = _import_one(tmp_path)
    settings, _ = configured(tmp_path)
    static = settings.workspaces["static"].path
    conflict = locator_id(NODE, static)
    with sqlite3.connect(tmp_path / "operations.sqlite3") as db:
        # A row whose locator does not match its directory (ordered before the genuine row),
        # and one claiming the static workspace.
        db.execute("INSERT INTO workspace_connections VALUES (?,?,?,?,?,?,?,?)",
                   ("loc-" + "a" * 52, "projects", NODE, str(project), "tampered", 1, 2, "2026-12-01T00:00:00Z"))
        db.execute("INSERT INTO workspace_connections VALUES (?,?,?,?,?,?,?,?)",
                   (conflict, "projects", NODE, str(static), "claims static", 1, 2, "2026-12-01T00:00:01Z"))
    with TestClient(create_app(settings)) as client:
        meta = client.get("/api/meta", headers=AUTH).json()
        assert meta["workspace_details"][wid]["location_status"] == "available"
        bad = meta["workspace_details"]["loc-" + "a" * 52]
        assert bad["location_status"] == "unavailable" and "does not match" in bad["location_detail"]
        clash = meta["workspace_details"][conflict]
        assert clash["location_status"] == "unavailable" and "conflicts" in clash["location_detail"]
        assert client.post(f"/api/workspaces/{conflict}/conversations", headers=AUTH,
                           json={"text": "synthetic question"}).status_code == 503
        # The working entries keep working.
        assert client.get("/api/workspace-directories/candidates?root_id=projects",
                          headers=AUTH).json()["candidates"] == [{"name": "PPGR", "connected": True}]


def test_published_workspace_ids_are_never_overwritten(tmp_path):
    settings, parent = configured(tmp_path)
    directories = create_app(settings).state.project_directories
    (parent / "PPGR").mkdir()
    first = directories.import_existing("projects", "PPGR")
    table = directories.settings.workspaces
    with pytest.raises(ValueError):
        table.add(first["workspace_id"], table["static"])
    assert table[first["workspace_id"]].path == parent / "PPGR"
