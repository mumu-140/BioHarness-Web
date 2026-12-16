"""Thin W6 BFF routes proxying BioHarness Receptor (/api/runner/*).

Kept separate from ``create_bff_router`` (W1 read-only) and
``create_homepage_router`` (GET /api/runner/info) so W1 read-only invariants
remain intact while Web exposes Receptor's authenticated run lifecycle,
SSE event stream, read-only ledger, and retained source pages.
"""
from __future__ import annotations

from typing import Any, Awaitable, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from ..settings import Settings
from .common import BffError
from .preferences import Preferences
from .runner import RunnerReader


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


async def _answer(call: Awaitable[dict]) -> dict:
    try:
        return await call
    except BffError as error:
        raise HTTPException(error.status, error.detail()) from None


def _resolve_idempotency_key(header_key: str | None, body_key: str | None) -> str:
    h = header_key.strip() if isinstance(header_key, str) else ""
    b = body_key.strip() if isinstance(body_key, str) else ""
    if h and b and h != b:
        raise HTTPException(
            422,
            {
                "origin": "web",
                "code": "IDEMPOTENCY_KEY_CONFLICT",
                "message": "Idempotency-Key header and body idempotency_key must match",
            },
        )
    key = h or b
    if not key:
        raise HTTPException(
            422,
            {
                "origin": "web",
                "code": "IDEMPOTENCY_KEY_REQUIRED",
                "message": "Idempotency-Key header or body idempotency_key is required",
            },
        )
    return key


class StartRunBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["chat", "research"]
    user_message: str = Field(min_length=1)
    route: str = Field(min_length=1)
    thinking: bool | Literal["minimal", "low", "medium", "high", "xhigh", "max"] | None = None
    save_t3: bool = True
    project_root: str | None = None
    cell_id: str | None = None
    request_id: str | None = None
    organization_mode: str | None = None
    attachments: list[Any] | None = None
    idempotency_key: str | None = None


class ContinueRunBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    user_message: str = Field(min_length=1)
    conversation_id: str | None = None
    organization_mode: str | None = None
    idempotency_key: str | None = None


def create_w6_runner_router(
    settings: Settings,
    *,
    preferences: Preferences | None = None,
    runner_transport=None,
) -> APIRouter:
    proxy = RunnerReader(settings, preferences=preferences, transport=runner_transport)
    router = APIRouter(prefix="/api/runner", dependencies=[Depends(_no_store)])

    @router.post("/runs")
    async def start_run(
        body: StartRunBody,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    ):
        key = _resolve_idempotency_key(idempotency_key, body.idempotency_key)
        try:
            status_code, payload = await proxy.start_run(
                mode=body.mode,
                user_message=body.user_message,
                route=body.route,
                idempotency_key=key,
                thinking=body.thinking,
                save_t3=body.save_t3,
                project_root=body.project_root,
                cell_id=body.cell_id,
                request_id=body.request_id,
                organization_mode=body.organization_mode,
                attachments=body.attachments,
            )
        except BffError as error:
            raise HTTPException(error.status, error.detail()) from None
        return JSONResponse(payload, status_code=status_code, headers={"Cache-Control": "no-store"})

    @router.post("/runs/{run_id}/continue")
    async def continue_run(
        run_id: str,
        body: ContinueRunBody,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    ):
        key = _resolve_idempotency_key(idempotency_key, body.idempotency_key)
        try:
            status_code, payload = await proxy.continue_run(
                run_id,
                user_message=body.user_message,
                idempotency_key=key,
                conversation_id=body.conversation_id,
                organization_mode=body.organization_mode,
            )
        except BffError as error:
            raise HTTPException(error.status, error.detail()) from None
        return JSONResponse(payload, status_code=status_code, headers={"Cache-Control": "no-store"})

    @router.get("/runs/{run_id}")
    async def run_status(run_id: str):
        return await _answer(proxy.run_status(run_id))

    @router.post("/runs/{run_id}/interrupt")
    async def interrupt_run(run_id: str):
        return await _answer(proxy.interrupt_run(run_id))

    @router.get("/runs/{run_id}/events")
    async def run_events(
        run_id: str,
        after_seq: int | None = Query(default=None, ge=0),
        last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
    ):
        try:
            stream = await proxy.open_event_stream(
                run_id=run_id,
                after_seq=after_seq,
                last_event_id=last_event_id,
            )
        except BffError as error:
            raise HTTPException(error.status, error.detail()) from None
        return StreamingResponse(
            stream,
            media_type="text/event-stream",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        )

    @router.get("/conversations/{conversation_id}/events")
    async def conversation_events(
        conversation_id: str,
        after_seq: int | None = Query(default=None, ge=0),
        last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
    ):
        try:
            stream = await proxy.open_event_stream(
                conversation_id=conversation_id,
                after_seq=after_seq,
                last_event_id=last_event_id,
            )
        except BffError as error:
            raise HTTPException(error.status, error.detail()) from None
        return StreamingResponse(
            stream,
            media_type="text/event-stream",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        )

    @router.get("/conversations/{conversation_id}/ledger")
    async def conversation_ledger(
        conversation_id: str,
        after_seq: int = Query(default=0, ge=0),
    ):
        return await _answer(proxy.ledger(conversation_id, after_seq=after_seq))

    @router.get("/sources")
    async def source_page(
        conversation_id: str = Query(..., min_length=1),
        ref: str = Query(..., min_length=2),
        offset: int = Query(default=0, ge=0),
        page_size: int | None = Query(default=None, gt=0),
    ):
        try:
            result = await proxy.source(
                conversation_id=conversation_id,
                ref=ref,
                offset=offset,
                page_size=page_size,
            )
        except BffError as error:
            raise HTTPException(error.status, error.detail()) from None
        return Response(content=result.content, media_type=result.media_type, headers=result.headers)

    return router
