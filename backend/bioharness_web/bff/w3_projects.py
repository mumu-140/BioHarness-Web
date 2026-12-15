"""Thin W3 BFF routes for Projects (aligned with docs/architecture.md §4.2).

Covers child Cell creation, T3/handoff record writes, record links, capability
reference replacement, LINK_PENDING request reconciliation, request owner lookup,
and operation status lookup via the public ``ProjectStore`` library API.
"""
from __future__ import annotations

from typing import Awaitable

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field

from .common import BffError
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


class CreateCellBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    parent_cell_id: str = Field(min_length=1)
    name: str = Field(min_length=1, max_length=200)
    question: str = Field(min_length=1)
    purpose: str = Field(min_length=1)
    scope: str = Field(min_length=1)
    expected_delivery: str | None = None
    workdir: str | None = None
    capability_refs: list[str] = Field(default_factory=list)
    op_id: str | None = None


class RecordRefPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    cell_id: str = Field(min_length=1)
    record_id: str = Field(min_length=1)
    sha256: str = Field(min_length=64, max_length=64)


class SaveRecordBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1)
    handoff: bool = False
    op_id: str | None = None
    check_expected_handoff: bool = False
    expected_last_handoff: RecordRefPayload | None = None


class LinkRecordBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ref: RecordRefPayload
    op_id: str | None = None


class SetCapabilityRefsBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    refs: list[str] = Field(default_factory=list)
    op_id: str | None = None


class LinkRequestBody(BaseModel):
    """LINK_PENDING reconciliation payload; requires the original link op_id."""

    model_config = ConfigDict(extra="forbid")
    request_id: str = Field(min_length=1)
    op_id: str = Field(min_length=1)


def create_w3_projects_router(*, preferences: Preferences | None = None) -> APIRouter:
    preferences = preferences or Preferences.from_env()
    projects = ProjectsAdapter(preferences)
    router = APIRouter(prefix="/api", dependencies=[Depends(_no_store)])

    @router.post("/projects/{root:path}/cells", status_code=201)
    async def create_cell(root: str, body: CreateCellBody):
        return await _answer(
            projects.create_cell(
                _absolute(root),
                parent_cell_id=body.parent_cell_id,
                name=body.name,
                question=body.question,
                purpose=body.purpose,
                scope=body.scope,
                expected_delivery=body.expected_delivery,
                workdir=body.workdir,
                capability_refs=body.capability_refs,
                op_id=body.op_id,
            )
        )

    @router.post("/projects/{root:path}/cells/{cell_id}/records", status_code=201)
    async def save_record(root: str, cell_id: str, body: SaveRecordBody):
        expected_dump = body.expected_last_handoff.model_dump() if body.expected_last_handoff is not None else None
        return await _answer(
            projects.save_record(
                _absolute(root),
                cell_id,
                body.text,
                handoff=body.handoff,
                op_id=body.op_id,
                check_expected_handoff=body.check_expected_handoff,
                expected_last_handoff=expected_dump,
            )
        )

    @router.post("/projects/{root:path}/cells/{cell_id}/links", status_code=201)
    async def link_record(root: str, cell_id: str, body: LinkRecordBody):
        return await _answer(
            projects.link_record(
                _absolute(root),
                cell_id,
                body.ref.model_dump(),
                op_id=body.op_id,
            )
        )

    @router.put("/projects/{root:path}/cells/{cell_id}/capabilities")
    async def set_capability_refs(root: str, cell_id: str, body: SetCapabilityRefsBody):
        return await _answer(
            projects.set_capability_refs(
                _absolute(root),
                cell_id,
                body.refs,
                op_id=body.op_id,
            )
        )

    @router.post("/projects/{root:path}/cells/{cell_id}/requests", status_code=201)
    async def link_request(root: str, cell_id: str, body: LinkRequestBody):
        return await _answer(
            projects.link_request(
                _absolute(root),
                cell_id,
                body.request_id,
                op_id=body.op_id,
            )
        )

    @router.get("/projects/{root:path}/requests/{request_id}/owner")
    async def request_owner(root: str, request_id: str):
        return await _answer(projects.cell_for_request(_absolute(root), request_id))

    @router.get("/projects/{root:path}/operations/{op_id}")
    async def operation_status(root: str, op_id: str):
        return await _answer(projects.find_op(_absolute(root), op_id))

    return router
