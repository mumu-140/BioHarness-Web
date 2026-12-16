"""Projects public-library adapter (gaps G04, G06, G42, G45).

Every read goes through ``bioharness_projects.ProjectStore`` and the names in
``bioharness_projects.__all__``; the store's files are never opened here.
Owner models are returned as their own JSON dump. The Cell graph carries only
the parent edges given by the public ``CellManifest.parent_cell_id`` field;
reference edges are reported unavailable (G42) and never derived from
``record_refs``. Library calls are synchronous and run in a worker thread.
"""
from __future__ import annotations

import asyncio
import os
from pathlib import Path
from typing import Any, Callable

from .common import BffError, content_sha256, envelope
from .preferences import Preferences

OWNER = "bioharness-projects"

REF_EDGES_UNAVAILABLE = {
    "part": "ref_edges",
    "gap": "G42",
    "owner": OWNER,
    "reason": "Projects publishes no read of reference edges; Web does not derive them",
}


def _library():
    try:
        import bioharness_projects
    except ImportError:
        raise BffError(503, "web", "PROJECTS_LIBRARY_UNAVAILABLE",
                       "the bioharness_projects library is not installed in the Web environment") from None
    return bioharness_projects


def _dump(value: Any) -> Any:
    if hasattr(value, "model_dump"):
        return value.model_dump(mode="json")
    if isinstance(value, list):
        return [_dump(item) for item in value]
    return value


def _owner_error(exc: Exception) -> BffError:
    """The library's typed refusal, passed on verbatim with an HTTP status."""
    lib = _library()
    owner = {"exception": type(exc).__name__, "message": str(exc)}
    if isinstance(exc, (lib.CellNotFound, lib.ProjectNotFound, FileNotFoundError)):
        status = 404
    elif isinstance(
        exc,
        (
            lib.DamagedRecord,
            lib.InvalidProject,
            lib.RecordRefDigestMismatch,
            lib.RecordRefNotRegistered,
            lib.OpConflict,
            lib.RequestOwned,
            lib.ProjectExists,
            lib.NestedProject,
            lib.ContainsProject,
        ),
    ):
        # Integrity, idempotency, ownership, and project-init conflicts map to 409.
        # RequestOwned inherits ValueError and must be matched before the 422 branch.
        status = 409
    elif isinstance(exc, ValueError):
        status = 422
    else:
        # Includes UnknownOperation (ambiguous commit; reconcile via find_op)
        # and storage errors (e.g. read-only project database).
        status = 502
    return BffError(status, OWNER, type(exc).__name__, str(exc), owner=owner)


def graph_from_cells(cells: list[dict], entry_cell_id: str) -> dict:
    """Cells as nodes; one parent edge per Cell whose public parent_cell_id is set."""
    edges = [{"src": cell["parent_cell_id"], "dst": cell["cell_id"], "kind": "parent",
              "source_field": "CellManifest.parent_cell_id"}
             for cell in cells if cell.get("parent_cell_id") is not None]
    return {"nodes": cells, "edges": edges, "entry_cell_id": entry_cell_id,
            "unavailable": [dict(REF_EDGES_UNAVAILABLE)]}


class ProjectsAdapter:
    def __init__(self, preferences: Preferences):
        self.preferences = preferences

    # -- path identity ----------------------------------------------------
    def project_root(self, raw: str) -> Path:
        """A Project root inside a scan root. A sub-directory is refused rather than
        silently widened to its Project: use locate for that."""
        path = self.preferences.confine(raw, "root")
        lib = _library()
        try:
            found = lib.ProjectStore.locate(path)
        except lib.ProjectNotFound as exc:
            raise _owner_error(exc) from None
        if Path(found) != path:
            raise BffError(422, "web", "NOT_A_PROJECT_ROOT",
                           "root is inside a Project but is not its root; locate it first")
        return path

    async def _with_store(self, root: Path, read: Callable[[Any], Any]) -> Any:
        lib = _library()

        def run():
            with lib.ProjectStore.open(root) as store:
                return read(store)
        try:
            return await asyncio.to_thread(run)
        except BffError:
            raise
        except Exception as exc:  # the library's own typed errors
            raise _owner_error(exc) from None

    # -- reads --------------------------------------------------------------
    async def discover(self) -> dict:
        scan = self.preferences.scan_roots()
        lib = _library()
        try:
            data = await asyncio.to_thread(lib.ProjectStore.discover, list(scan.roots))
        except Exception as exc:
            raise _owner_error(exc) from None
        return envelope(OWNER, "ProjectStore.discover", data,
                        scan_roots=[str(root) for root in scan.roots])

    async def locate(self, raw: str) -> dict:
        path = self.preferences.confine(raw, "path")
        lib = _library()
        try:
            found = await asyncio.to_thread(lib.ProjectStore.locate, path)
        except Exception as exc:
            raise _owner_error(exc) from None
        roots = self.preferences.scan_roots().roots
        within = any(Path(found) == r or Path(found).is_relative_to(r) for r in roots)
        return envelope(OWNER, "ProjectStore.locate", {"root": str(found)},
                        path=str(path), within_scan_roots=within)

    async def manifest(self, raw: str) -> dict:
        root = self.project_root(raw)
        data = await self._with_store(root, lambda s: _dump(s.project))
        return envelope(OWNER, "ProjectStore.open().project", data, root=str(root))

    async def cells(self, raw: str) -> dict:
        root = self.project_root(raw)
        data = await self._with_store(root, lambda s: _dump(s.list_cells()))
        return envelope(OWNER, "ProjectStore.list_cells", data, root=str(root))

    async def graph(self, raw: str) -> dict:
        root = self.project_root(raw)
        project, cells = await self._with_store(
            root, lambda s: (_dump(s.project), _dump(s.list_cells())))
        return envelope(OWNER, "ProjectStore.list_cells", graph_from_cells(cells, project["entry_cell_id"]),
                        root=str(root))

    async def cell(self, raw: str, cell_id: str) -> dict:
        root = self.project_root(raw)
        data = await self._with_store(root, lambda s: _dump(s.get_cell(cell_id)))
        return envelope(OWNER, "ProjectStore.get_cell", data, root=str(root), cell_id=cell_id)

    async def enter(self, raw: str, cell_id: str) -> dict:
        root = self.project_root(raw)
        data = await self._with_store(root, lambda s: _dump(s.enter(cell_id)))
        return envelope(OWNER, "ProjectStore.enter", data, root=str(root), cell_id=cell_id)

    async def read_record(self, raw: str, cell_id: str, record_id: str, sha256: str) -> dict:
        root = self.project_root(raw)
        ref = {"cell_id": cell_id, "record_id": record_id, "sha256": sha256}
        text = await self._with_store(root, lambda s: s.read_record(ref))
        return envelope(OWNER, "ProjectStore.read_record", {"ref": ref, "text": text}, root=str(root))

    async def request_owner(self, root: Path, request_id: str) -> dict | None:
        """The Cell that owns a Core request in this Project, or None."""
        return await self._with_store(root, lambda s: _dump(s.cell_for_request(request_id)))

    async def display(self, raw: str) -> dict:
        """Read optional display-only categories and assignments without mutating the Project."""
        root = self.project_root(raw)

        def read(store):
            if not hasattr(store, "get_display"):
                raise BffError(501, OWNER, "DISPLAY_UNSUPPORTED",
                               "installed bioharness_projects does not expose display categories")
            return _dump(store.get_display())

        data = await self._with_store(root, read)
        return envelope(OWNER, "ProjectStore.get_display", data, root=str(root))

    async def create_category(
        self,
        raw: str,
        name: str,
        *,
        parent_category_id: str | None = None,
        op_id: str | None = None,
    ) -> dict:
        root = self.project_root(raw)

        def write(store):
            if not hasattr(store, "create_category"):
                raise BffError(501, OWNER, "DISPLAY_UNSUPPORTED",
                               "installed bioharness_projects does not expose display categories")
            return _dump(store.create_category(name, parent_category_id=parent_category_id, op_id=op_id))

        data = await self._with_store(root, write)
        return envelope(OWNER, "ProjectStore.create_category", data, root=str(root))

    async def rename_category(
        self,
        raw: str,
        category_id: str,
        name: str,
        *,
        op_id: str | None = None,
    ) -> dict:
        root = self.project_root(raw)

        def write(store):
            if not hasattr(store, "rename_category"):
                raise BffError(501, OWNER, "DISPLAY_UNSUPPORTED",
                               "installed bioharness_projects does not expose display categories")
            return _dump(store.rename_category(category_id, name, op_id=op_id))

        data = await self._with_store(root, write)
        return envelope(OWNER, "ProjectStore.rename_category", data, root=str(root), category_id=category_id)

    async def dissolve_category(
        self,
        raw: str,
        category_id: str,
        *,
        op_id: str | None = None,
    ) -> dict:
        root = self.project_root(raw)

        def write(store):
            if not hasattr(store, "dissolve_category"):
                raise BffError(501, OWNER, "DISPLAY_UNSUPPORTED",
                               "installed bioharness_projects does not expose display categories")
            return _dump(store.dissolve_category(category_id, op_id=op_id))

        data = await self._with_store(root, write)
        return envelope(OWNER, "ProjectStore.dissolve_category", data, root=str(root), category_id=category_id)

    async def assign_category(
        self,
        raw: str,
        cell_id: str,
        category_id: str | None,
        *,
        before_cell_id: str | None = None,
        op_id: str | None = None,
    ) -> dict:
        root = self.project_root(raw)

        def write(store):
            if not hasattr(store, "assign_category"):
                raise BffError(501, OWNER, "DISPLAY_UNSUPPORTED",
                               "installed bioharness_projects does not expose display categories")
            return _dump(store.assign_category(cell_id, category_id, before_cell_id=before_cell_id, op_id=op_id))

        data = await self._with_store(root, write)
        return envelope(OWNER, "ProjectStore.assign_category", data, root=str(root), cell_id=cell_id)

    # -- W3 writes & reconciliation reads (public ProjectStore API only) ----
    async def create_cell(
        self,
        raw: str,
        *,
        parent_cell_id: str,
        name: str,
        question: str,
        purpose: str,
        scope: str,
        expected_delivery: str | None = None,
        workdir: str | None = None,
        capability_refs: list[str] | tuple[str, ...] = (),
        op_id: str | None = None,
    ) -> dict:
        root = self.project_root(raw)
        lib = _library()

        def write(store):
            intent = lib.ResearchIntent(
                question=question,
                purpose=purpose,
                scope=scope,
                expected_delivery=expected_delivery,
            )
            return _dump(
                store.create_cell(
                    name,
                    intent,
                    parent_cell_id=parent_cell_id,
                    workdir=workdir,
                    capability_refs=capability_refs,
                    op_id=op_id,
                )
            )

        data = await self._with_store(root, write)
        return envelope(OWNER, "ProjectStore.create_cell", data, root=str(root))

    async def save_record(
        self,
        raw: str,
        cell_id: str,
        text: str,
        *,
        handoff: bool = False,
        op_id: str | None = None,
        check_expected_handoff: bool = False,
        expected_last_handoff: dict[str, str] | None = None,
    ) -> dict:
        root = self.project_root(raw)

        def write(store):
            kwargs: dict[str, Any] = {
                "handoff": handoff,
                "op_id": op_id,
            }
            if check_expected_handoff or expected_last_handoff is not None:
                kwargs["expected_last_handoff"] = expected_last_handoff
            return _dump(store.save_record(cell_id, text, **kwargs))

        data = await self._with_store(root, write)
        return envelope(
            OWNER,
            "ProjectStore.save_record",
            data,
            root=str(root),
            cell_id=cell_id,
            handoff=handoff,
        )

    async def link_record(
        self,
        raw: str,
        cell_id: str,
        ref: dict[str, str],
        *,
        op_id: str | None = None,
    ) -> dict:
        root = self.project_root(raw)

        def write(store):
            return _dump(store.link_record(cell_id, ref, op_id=op_id))

        data = await self._with_store(root, write)
        return envelope(OWNER, "ProjectStore.link_record", data, root=str(root), cell_id=cell_id)

    async def set_capability_refs(
        self,
        raw: str,
        cell_id: str,
        refs: list[str],
        *,
        op_id: str | None = None,
    ) -> dict:
        root = self.project_root(raw)

        def write(store):
            return _dump(store.set_capability_refs(cell_id, refs, op_id=op_id))

        data = await self._with_store(root, write)
        return envelope(OWNER, "ProjectStore.set_capability_refs", data, root=str(root), cell_id=cell_id)

    async def link_request(
        self,
        raw: str,
        cell_id: str,
        request_id: str,
        *,
        op_id: str,
    ) -> dict:
        """Link a Core request to a Cell verbatim (LINK_PENDING reconciliation only; never calls Core)."""
        root = self.project_root(raw)

        def write(store):
            return _dump(store.link_request(cell_id, request_id, op_id=op_id))

        data = await self._with_store(root, write)
        return envelope(OWNER, "ProjectStore.link_request", data, root=str(root), cell_id=cell_id, request_id=request_id)

    async def cell_for_request(self, raw: str, request_id: str) -> dict:
        """Read the Cell owning a Core request verbatim (or None if unlinked)."""
        root = self.project_root(raw)
        data = await self._with_store(root, lambda s: _dump(s.cell_for_request(request_id)))
        return envelope(OWNER, "ProjectStore.cell_for_request", data, root=str(root), request_id=request_id)

    async def find_op(self, raw: str, op_id: str) -> dict:
        """Read Projects operation state (ABSENT or COMMITTED with result) verbatim."""
        root = self.project_root(raw)
        data = await self._with_store(root, lambda s: _dump(s.find_op(op_id)))
        return envelope(OWNER, "ProjectStore.find_op", data, root=str(root), op_id=op_id)

    def _confine_init_root(self, raw: str) -> Path:
        """Validate a target Project root for init (which may not exist yet) against scan_roots."""
        if not isinstance(raw, str) or not raw.startswith("/") or "\x00" in raw \
                or any(ord(c) < 32 for c in raw):
            raise BffError(422, "web", "PATH_INVALID", "root must be an absolute server path")
        abs_target = Path(os.path.abspath(os.path.expanduser(raw)))
        if any(part.startswith(".bio") for part in abs_target.parts):
            raise BffError(422, "web", "PATH_INVALID", "root cannot be inside private metadata")
        # Walk up to nearest existing ancestor to resolve symlinks safely even when root is new.
        cur = abs_target
        missing_parts: list[str] = []
        while not cur.exists():
            missing_parts.append(cur.name)
            if cur.parent == cur:
                break
            cur = cur.parent
        try:
            resolved_anchor = cur.resolve(strict=True)
        except (OSError, RuntimeError):
            raise BffError(422, "web", "PATH_INVALID", "root ancestor cannot be resolved") from None
        resolved = resolved_anchor.joinpath(*reversed(missing_parts))
        if any(part.startswith(".bio") for part in resolved.parts):
            raise BffError(422, "web", "PATH_INVALID", "root cannot resolve into private metadata")
        roots = self.preferences.scan_roots().roots
        if not any(resolved == r or resolved.is_relative_to(r) for r in roots):
            raise BffError(403, "web", "OUTSIDE_SCAN_ROOTS", "root is not inside a configured scan root")
        return resolved

    async def init_project(
        self,
        raw: str,
        *,
        name: str | None = None,
        question: str | None = None,
        purpose: str | None = None,
        scope: str | None = None,
        expected_delivery: str | None = None,
        workspace_template: str = "auto",
        force: bool = False,
        confirm_force: bool = False,
        op_id: str | None = None,
    ) -> dict:
        if force and not confirm_force:
            raise BffError(
                422,
                "web",
                "FORCE_CONFIRMATION_REQUIRED",
                "force=true requires explicit confirm_force=true confirmation",
            )
        target = self._confine_init_root(raw)
        lib = _library()
        has_intent = any(x is not None for x in (question, purpose, scope, expected_delivery))

        def create_and_dump():
            intent = (
                lib.ResearchIntent(
                    question=question or "",
                    purpose=purpose or "",
                    scope=scope or "",
                    expected_delivery=expected_delivery,
                )
                if has_intent
                else None
            )
            store = lib.ProjectStore.init(
                target,
                name,
                intent,
                op_id=op_id,
                force=force,
                workspace_template=workspace_template,
            )
            try:
                manifest = _dump(store.project)
                entry_cell = _dump(store.get_cell(store.project.entry_cell_id))
                warnings = list(getattr(store, "warnings", ()))
                return {
                    "project": manifest,
                    "entry_cell": entry_cell,
                    "warnings": warnings,
                }
            finally:
                store.close()

        try:
            data = await asyncio.to_thread(create_and_dump)
        except BffError:
            raise
        except Exception as exc:
            raise _owner_error(exc) from None
        return envelope(OWNER, "ProjectStore.init", data, root=str(target))

    async def check(self, raw: str, *, deep: bool = False) -> dict:
        """Inspect Project structure and registered T3 digests without mutating or running gc."""
        root = self.project_root(raw)
        data = await self._with_store(root, lambda s: s.check(deep=deep))
        return envelope(OWNER, "ProjectStore.check", data, root=str(root), deep=deep)

    async def state_sha256(self, root: Path) -> str:
        """Hash of the public Project, Cell, and optional display reads, for invalidation only (G45)."""
        data = await self._with_store(
            root,
            lambda s: {
                "project": _dump(s.project),
                "cells": _dump(s.list_cells()),
                "display": _dump(s.get_display()) if hasattr(s, "get_display") else None,
            },
        )
        return content_sha256(data)
