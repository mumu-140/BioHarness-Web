"""A two-Cell Projects fixture built only through the public bioharness_projects library.

Mirrors the simulation journey (transcript.jsonl steps 01, 12b, 13a, 13b, 05a):
an entry Cell with a handoff record, a child Cell that links that record, and
one Core request id linked to the entry Cell.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

REQUEST_ID = "sci-20261210-9d99f7"


@dataclass
class W1Project:
    scan_root: Path
    root: Path
    entry_cell_id: str
    child_cell_id: str
    handoff: dict
    preferences_file: Path


def build_project(base: Path, *, request_id: str | None = REQUEST_ID) -> W1Project:
    from bioharness_projects import ProjectStore, ResearchIntent

    scan_root = (base / "scan").resolve()
    root = scan_root / "tf-peptide-motif"
    (root / "data").mkdir(parents=True)
    (root / "analysis" / "confound").mkdir(parents=True)
    with ProjectStore.init(root, "TF peptide motif", ResearchIntent(
            question="Is an LxxLL-like motif associated with stronger coactivator binding?",
            purpose="decide whether the motif is a priority candidate",
            scope="synthetic peptide library, no in vivo data")) as store:
        entry = store.project.entry_cell_id
        handoff = store.save_record(entry, "# handoff\nsynthetic\n", handoff=True)
        child = store.create_cell("confound", ResearchIntent(
            question="Does the association hold after adjusting for length?",
            purpose="exclude composition confounding", scope="same library"),
            parent_cell_id=entry, workdir="analysis/confound")
        store.link_record(child.cell_id, handoff)
        if request_id is not None:
            store.link_request(entry, request_id)
    prefs = base / "ui-preferences.json"
    prefs.write_text(json.dumps({"schema_version": 1, "scan_roots": [str(scan_root)]}))
    return W1Project(scan_root, root, entry, child.cell_id, handoff.model_dump(mode="json"), prefs)
