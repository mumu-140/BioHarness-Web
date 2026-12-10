"""W1 routes. Read-only: every route is a GET.

``{root}`` is an absolute server path, URL-encoded (``/`` as ``%2F``) or written
with literal slashes (its leading slash may then be omitted), confined to the
scan roots of the Web UI preferences. Owner fields pass through unchanged and
owner refusals are passed on verbatim under ``detail.owner``.
"""
from __future__ import annotations

from typing import Awaitable

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import StreamingResponse

from ..cli import CliRunner
from ..settings import Settings
from .common import BffError
from .core_now import CoreNow
from .hub import HubReader
from .invalidation import invalidation_stream
from .preferences import Preferences
from .projects import ProjectsAdapter


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


def _absolute(root: str) -> str:
    return root if root.startswith("/") else "/" + root


async def _answer(call: Awaitable[dict]) -> dict:
    try:
        return await call
    except BffError as error:
        raise HTTPException(error.status, error.detail()) from None


def create_bff_router(settings: Settings, runner: CliRunner, *,
                      preferences: Preferences | None = None,
                      hub_transport=None) -> APIRouter:
    preferences = preferences or Preferences.from_env()
    projects = ProjectsAdapter(preferences)
    core = CoreNow(runner, settings.core_cli, projects)
    hub = HubReader(settings, transport=hub_transport)
    router = APIRouter(prefix="/api", dependencies=[Depends(_no_store)])

    # -- Web's own UI preference (G05) ---------------------------------------
    @router.get("/ui-preferences")
    def ui_preferences():
        try:
            return preferences.scan_roots().public()
        except BffError as error:
            raise HTTPException(error.status, error.detail()) from None

    # -- Projects (public library) ---------------------------------------------
    @router.get("/projects")
    async def discover():
        return await _answer(projects.discover())

    @router.get("/projects/locate")
    async def locate(path: str = Query(...)):
        return await _answer(projects.locate(path))

    @router.get("/projects/{root:path}/manifest")
    async def manifest(root: str):
        return await _answer(projects.manifest(_absolute(root)))

    @router.get("/projects/{root:path}/cells")
    async def cells(root: str):
        return await _answer(projects.cells(_absolute(root)))

    @router.get("/projects/{root:path}/graph")
    async def graph(root: str):
        return await _answer(projects.graph(_absolute(root)))

    @router.get("/projects/{root:path}/cells/{cell_id}")
    async def cell(root: str, cell_id: str):
        return await _answer(projects.cell(_absolute(root), cell_id))

    @router.get("/projects/{root:path}/cells/{cell_id}/enter")
    async def enter(root: str, cell_id: str):
        return await _answer(projects.enter(_absolute(root), cell_id))

    @router.get("/projects/{root:path}/records/{cell_id}/{record_id}")
    async def read_record(root: str, cell_id: str, record_id: str, sha256: str = Query(...)):
        return await _answer(projects.read_record(_absolute(root), cell_id, record_id, sha256))

    @router.get("/projects/{root:path}/stream")
    async def stream(root: str, request_id: list[str] = Query(default=[])):
        root = _absolute(root)

        async def prepare():
            path = projects.project_root(root)
            ids = []
            for rid in dict.fromkeys(request_id):
                _, clean, _ = await core.owned(root, rid)
                ids.append(clean)
            return path, ids
        try:
            path, ids = await prepare()
        except BffError as error:
            raise HTTPException(error.status, error.detail()) from None
        return StreamingResponse(
            invalidation_stream(projects, core, path, ids, settings.poll_interval_seconds),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    # -- Core (bioharness-host, read only) --------------------------------------
    @router.get("/requests/{request_id}")
    async def core_now(request_id: str, root: str = Query(...)):
        return await _answer(core.now(root, request_id))

    # -- Modules Hub (HTTP reads) -----------------------------------------------
    @router.get("/modules/catalog")
    async def catalog(workspace: str = Query(...)):
        return await _answer(hub.catalog(workspace))

    @router.get("/modules/status")
    async def status(workspace: str = Query(...)):
        return await _answer(hub.management(workspace, "status"))

    @router.get("/modules/probe")
    async def probe(workspace: str = Query(...)):
        return await _answer(hub.management(workspace, "probe"))

    @router.get("/modules/cli-bindings")
    async def cli_bindings(workspace: str = Query(...)):
        return await _answer(hub.management(workspace, "cli-bindings"))

    @router.get("/modules/core-config")
    async def core_config(workspace: str = Query(...)):
        return await _answer(hub.management(workspace, "core-config"))

    return router
