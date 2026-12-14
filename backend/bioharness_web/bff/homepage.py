"""Thin homepage BFF routes: Projects display-category sync & read-only Receptor status.

Kept separate from ``create_bff_router`` so the W1 read-only router invariant
remains intact while the homepage consumes Projects 0.1.0 display metadata and
Receptor's ``/v1/info`` directly through public owner interfaces.
"""
from __future__ import annotations

from typing import Awaitable

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from ..settings import Settings
from .common import BffError
from .preferences import Preferences
from .projects import ProjectsAdapter
from .runner import RunnerReader


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


def _absolute(root: str) -> str:
    return root if root.startswith("/") else "/" + root


async def _answer(call: Awaitable[dict]) -> dict:
    try:
        return await call
    except BffError as error:
        raise HTTPException(error.status, error.detail()) from None


class CreateCategoryBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=200)
    parent_category_id: str | None = None
    op_id: str | None = None


class RenameCategoryBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=200)
    op_id: str | None = None


class AssignCategoryBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    category_id: str | None = None
    before_cell_id: str | None = None
    op_id: str | None = None


def create_homepage_router(
    settings: Settings,
    *,
    preferences: Preferences | None = None,
    runner_transport=None,
) -> APIRouter:
    preferences = preferences or Preferences.from_env()
    projects = ProjectsAdapter(preferences)
    runner_reader = RunnerReader(settings, transport=runner_transport)
    router = APIRouter(prefix="/api", dependencies=[Depends(_no_store)])

    # -- Projects optional pure-display categories (public ProjectStore API) --
    @router.get("/projects/{root:path}/display")
    async def get_display(root: str):
        return await _answer(projects.display(_absolute(root)))

    @router.post("/projects/{root:path}/display/categories", status_code=201)
    async def create_category(root: str, body: CreateCategoryBody):
        return await _answer(
            projects.create_category(
                _absolute(root),
                body.name,
                parent_category_id=body.parent_category_id,
                op_id=body.op_id,
            )
        )

    @router.patch("/projects/{root:path}/display/categories/{category_id}")
    async def rename_category(root: str, category_id: str, body: RenameCategoryBody):
        return await _answer(
            projects.rename_category(
                _absolute(root),
                category_id,
                body.name,
                op_id=body.op_id,
            )
        )

    @router.delete("/projects/{root:path}/display/categories/{category_id}")
    async def dissolve_category(root: str, category_id: str, op_id: str | None = Query(default=None)):
        return await _answer(
            projects.dissolve_category(
                _absolute(root),
                category_id,
                op_id=op_id,
            )
        )

    @router.put("/projects/{root:path}/display/cells/{cell_id}/category")
    async def assign_category(root: str, cell_id: str, body: AssignCategoryBody):
        return await _answer(
            projects.assign_category(
                _absolute(root),
                cell_id,
                body.category_id,
                before_cell_id=body.before_cell_id,
                op_id=body.op_id,
            )
        )

    # -- Receptor headless runner read-only probe (D-9 projected) -------------
    @router.get("/runner/info")
    async def runner_info():
        return await _answer(runner_reader.info())

    return router
