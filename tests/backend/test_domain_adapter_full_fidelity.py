"""Web-only regressions: scientific adapter transport cannot impose file/record caps."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest

from bioharness_web import domain_modules, module_bindings
from bioharness_web.settings import Settings, Workspace


def workspace(tmp_path: Path) -> Workspace:
    root = tmp_path / "research"
    root.mkdir()
    return Workspace(id="demo", path=root, evidence_roots=(root,), upload_root=root)


def test_discovery_enumerates_all_authorized_files_without_100_item_cutoff(tmp_path: Path):
    ws = workspace(tmp_path)
    for idx in range(141):
        (ws.path / f"result_{idx:03}.json").write_text("{}", encoding="utf-8")
    (ws.path / "methods.md").write_text("method", encoding="utf-8")
    (ws.path / "structure.pdb").write_text("END", encoding="utf-8")
    (ws.path / ".bioharness").mkdir()
    (ws.path / ".bioharness" / "secret.json").write_text("{}", encoding="utf-8")
    (ws.path / "secret_link.json").symlink_to(ws.path / ".bioharness" / "secret.json")
    found = domain_modules.list_workspace_module_files(ws)
    assert len(found["json"]) == 141
    assert found["json"][0] == "result_000.json"
    assert found["json"][-1] == "result_140.json"
    assert found["templates"] == ["methods.md"]
    assert found["structures"] == ["structure.pdb"]
    assert "secret_link.json" not in found["json"]
    assert all(not f.startswith(".bioharness") for f in found["json"])


def test_large_literature_artifact_is_fully_identified_and_paginated(tmp_path: Path):
    ws = workspace(tmp_path)
    payload = {
        "operation": "search",
        "papers": [{"identifier": f"PMID:{i}"} for i in range(205)],
        "auxiliary": "A" * (4 * 1024 * 1024 + 23),
    }
    raw = json.dumps(payload).encode()
    (ws.path / "search.json").write_bytes(raw)
    assert len(raw) > 4 * 1024 * 1024
    page = domain_modules.inspect_literature_artifact(ws, "search.json", offset=120, limit=150)
    assert page["sha256"] == hashlib.sha256(raw).hexdigest()
    assert page["total_items"] == 205
    assert page["items"][0]["identifier"] == "PMID:120"
    assert page["items"][-1]["identifier"] == "PMID:204"
    assert len(page["items"]) == 85
    assert not page["has_more"]
    assert domain_modules.inspect_literature_artifact(
        ws, "search.json", offset=0, limit=150
    )["has_more"]


@pytest.mark.asyncio
async def test_large_literature_search_and_fetch_manifests_retained_without_cutoffs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
):
    ws = workspace(tmp_path)
    settings = Settings(service_id="fake", workspaces={"demo": ws},
                        access_token="secret-mock-token", literature_cli="fake-cli")

    async def resolve(*args, **kwargs):
        return ["fake-cli"]

    monkeypatch.setattr(module_bindings, "resolve_cli", resolve)

    class FakeRunner:
        async def run_json(self, argv, **kwargs):
            if "search" in argv:
                assert argv[argv.index("--max") + 1] == "140"
                assert argv[argv.index("--iterations") + 1] == "11"
            dest = Path(argv[argv.index("--output") + 1])
            dest.mkdir()
            if "search" in argv:
                large = {"operation": "search", "papers": [{"identifier": "PMID:1"}],
                         "scientific_notes": "R" * (4 * 1024 * 1024 + 321)}
                (dest / "search.json").write_text(json.dumps(large), encoding="utf-8")
                return {"ok": True, "operation": "search", "papers": large["papers"]}
            large = {"ok": True, "operation": "fetch", "entries": [],
                     "scientific_notes": "F" * (4 * 1024 * 1024 + 321)}
            (dest / "downloads.json").write_text(json.dumps(large), encoding="utf-8")
            return {"ok": True, "operation": "fetch", "entries": []}

    fake = FakeRunner()
    result = await domain_modules.run_literature_cli(
        settings=settings, runner=fake, workspace=ws,
        operation="search", question="plant motifs", maximum=140,
        iterations=11, save_output=True)
    art = result["saved_artifact"]
    assert art is not None and art["bytes"] > 4 * 1024 * 1024
    saved_files = list((ws.path / "module-artifacts" / "literature").glob("*search.json"))
    assert len(saved_files) == 1
    assert hashlib.sha256(saved_files[0].read_bytes()).hexdigest() == art["sha256"]

    (ws.path / "input.json").write_text("{}", encoding="utf-8")
    fetched = await domain_modules.run_literature_cli(
        settings=settings, runner=fake, workspace=ws,
        operation="fetch", search_json_path="input.json", save_output=True)
    assert len(fetched["result"]["scientific_notes"]) > 4 * 1024 * 1024
    assert fetched["saved_artifact"]["bytes"] > 4 * 1024 * 1024
    assert fetched["result"]["retention"]["status"] == "COMPLETE"


@pytest.mark.asyncio
async def test_large_statistics_bundle_without_module_verdict_remains_unverified(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
):
    ws = workspace(tmp_path)
    contents = {"records": [{"metric_id": "observed", "data": "Q" * (4 * 1024 * 1024 + 11)}],
                "tables": [{"name": "observations", "rows": []}]}
    raw = json.dumps(contents).encode()
    (ws.path / "results.json").write_bytes(raw)
    (ws.path / "template.md").write_text("{{stat:observed}}", encoding="utf-8")
    (ws.path / "reviewed.md").write_text("No independent verdict.", encoding="utf-8")
    settings = Settings(service_id="fake", workspaces={"demo": ws},
                        access_token="secret-mock-token", statistics_cli="fake-cli")

    async def resolve(*args, **kwargs):
        return ["fake-cli"]

    monkeypatch.setattr(module_bindings, "resolve_cli", resolve)

    class FakeRunner:
        async def run_raw(self, argv, **kwargs):
            return b'{"message":"rendered but no explicit validation verdict"}', b"", 0

    result = await domain_modules.run_statistics_report_binding(
        settings=settings, runner=FakeRunner(), workspace=ws,
        action="verify", records_path="results.json", template_path="template.md",
        report_path="reviewed.md", save_output=False)
    assert result["records_sha256"] == hashlib.sha256(raw).hexdigest()
    assert result["records"][0]["data"] == contents["records"][0]["data"]
    assert result["status"] == "UNVERIFIED"
    assert result["binding"] == {"message": "rendered but no explicit validation verdict"}


def test_literature_api_does_not_refuse_valid_deep_pages_or_requested_counts():
    from bioharness_web.api import LiteratureInspectBody, LiteratureRunBody

    view = LiteratureInspectBody(path="search.json", offset=10001, limit=1001)
    assert view.offset == 10001 and view.limit == 1001
    request = LiteratureRunBody(operation="search", question="biological evidence",
                                maximum=141, iterations=11)
    assert request.maximum == 141 and request.iterations == 11
