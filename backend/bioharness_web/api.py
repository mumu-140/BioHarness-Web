"""Read-only application API: snapshots, evidence preview and change notifications."""
from __future__ import annotations

from .settings import current_resource_limits

import asyncio
import hashlib
import os
import shutil
import tempfile

from typing import Annotated, Any, Literal
from urllib.parse import unquote

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from . import capabilities, domain_modules, evidence, inputs, subagents
from .project_directories import ProjectDirectories, DirectoryError
from . import module_bindings
from .cli import ToolError
from .model_config import ModelConfigStore
from .runtime import Runtime, RuntimeRefusal, run_strategies
from .settings import CHAT_ROUTE, ModelSettings, Settings
from .sources import (GOVERNANCE, SelectorError, Sources, UnknownWorkspace, source_error,
                      normalize_selector, path_redactor)
from .stream import conversation_stream, version_stream


def _http_error(error: Exception) -> HTTPException:
    if isinstance(error, UnknownWorkspace):
        return HTTPException(404, {"origin": "web", "code": "WORKSPACE_UNKNOWN",
                                   "message": "unknown workspace"})
    if isinstance(error, SelectorError):
        return HTTPException(422, {"origin": "web", "code": "SELECTOR_INVALID",
                                   "message": str(error)})
    if isinstance(error, ToolError):
        status = 504 if error.code == "TOOL_TIMEOUT" else 502
        return HTTPException(status, {"origin": "web", "code": error.code,
                                      "message": error.message})
    return HTTPException(500, {"origin": "web", "code": "INTERNAL_ERROR",
                               "message": "the request could not be served"})


def _no_store(response: Response) -> None:
    """Snapshots and previews are research content: never kept by a browser or proxy cache."""
    response.headers["Cache-Control"] = "no-store"




class Scope(BaseModel):
    """The research scope the user chose for a new request; Core validates it."""

    model_config = ConfigDict(extra="forbid")
    id: str = Field(max_length=200)
    create: bool = False
    parent_id: str | None = Field(None, max_length=200)
    related_request_ids: list[Annotated[str, Field(max_length=200)]] | None = Field(None, max_length=50)


class ModelOverride(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider_id: str = Field(min_length=1, max_length=64)
    model: str = Field(min_length=1, max_length=200)


class RunSubagents(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    mode: subagents.Mode = "off"
    model_override: ModelOverride | None = None
    reasoning_effort: str = Field("inherit", min_length=1, max_length=20)
    preferred_role_ids: list[subagents.RolePresetId] = Field(default_factory=list)


class AttachmentRefBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    path: str = Field(min_length=1, max_length=1000)
    sha256: str | None = Field(None, max_length=128)
    name: str | None = Field(None, max_length=300)
    bytes: int | None = None


class NewConversation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str | None = Field(None)
    request_id: str | None = Field(None, max_length=200)
    scope: Scope | None = None
    model_override: ModelOverride | None = None
    strategy: Literal["standard", "concise", "thorough"] | None = None
    attachments: list[AttachmentRefBody] | None = None
    subagents: RunSubagents | None = None


class NewRun(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str | None = Field(None)  # absent: resume from Core's state
    model_override: ModelOverride | None = None
    strategy: Literal["standard", "concise", "thorough"] | None = None
    attachments: list[AttachmentRefBody] | None = None
    subagents: RunSubagents | None = None


class Attach(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: str = Field(max_length=200)


class MemoryRecallBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    server: str | None = Field(default=None, max_length=128)
    query: str = Field(min_length=1, max_length=2000)
    task_conditions: dict[str, str] | None = None
    mode: Literal["FAST", "STANDARD", "DEEP"] = "FAST"
    limit: int = Field(default=10, ge=1, le=32)


class MemoryExpandBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    server: str | None = Field(default=None, max_length=128)
    memory_ref: str = Field(min_length=1, max_length=200)
    task_conditions: dict[str, str] | None = None
    detail: Literal["T1", "T2", "T3"] = "T2"


class MemoryReportUseBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    server: str | None = Field(default=None, max_length=128)
    event_id: str = Field(min_length=1, max_length=128)
    memory_ref: str = Field(min_length=1, max_length=128)
    task_ref: str = Field(min_length=1, max_length=128)
    stage: Literal["selected", "consumed", "outcome_reported"]
    outcome: Literal["reported_success", "reported_failure", "reported_unknown"] | None = None


class LiteratureInspectBody(BaseModel):
    path: str
    offset: int = Field(default=0, ge=0)
    limit: int = Field(default=25, ge=1)


class LiteratureRunBody(BaseModel):
    operation: Literal["search", "fetch"]
    question: str | None = None
    source: str = "openalex"
    maximum: int = Field(default=10, ge=1)
    iterations: int = Field(default=3, ge=1)
    search_json_path: str | None = None
    lanes: bool = True
    save_output: bool = True
    conversation_id: str | None = None
    request_id: str | None = None
    scope_id: str | None = None


class StatisticsReportBindingBody(BaseModel):
    action: Literal["inspect", "render", "verify"] = "inspect"
    records_path: str
    template_path: str | None = None
    report_path: str | None = None
    save_output: bool = True
    conversation_id: str | None = None
    request_id: str | None = None
    scope_id: str | None = None


class ProteinRunBody(BaseModel):
    operation: Literal[
        "task-review",
        "manifest-review",
        "structure-inventory",
        "structure-compare",
        "run-audit",
        "outcome-audit",
    ]
    input_path: str
    reference_path: str | None = None
    mapping_path: str | None = None
    mode: str | None = None
    verify_files: bool = False
    model_index: int | None = None
    save_output: bool = True
    conversation_id: str | None = None
    request_id: str | None = None
    scope_id: str | None = None


class MemoryProposeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["candidate", "scientific"] = "candidate"
    event_id: str = Field(min_length=1, max_length=128)
    summary: str | None = Field(default=None, max_length=1500)
    evidence_locator: str = Field(default="", max_length=240)
    memory_id: str | None = Field(default=None, max_length=128)
    t1_core: str | None = Field(default=None, max_length=600)
    t2_detail: dict[str, Any] | None = None
    required_conditions: dict[str, str] | None = None
    evidence: list[dict[str, Any]] | None = None


def _public(conversation: dict) -> dict:
    # The session identity Core's hooks see never leaves the server.
    return {key: value for key, value in conversation.items() if key != "native_session"}


def _refusal(error: RuntimeRefusal) -> HTTPException:
    return HTTPException(error.status, {"origin": "web", "code": error.code, "message": error.message})


def create_runtime_router(
    runtime: Runtime, settings: Settings, model_store: ModelConfigStore | None = None
) -> APIRouter:
    """Conversations and runs of the native runtime. A run lives in the backend; these
    routes start it, watch it and ask for its cancellation."""
    router = APIRouter(prefix="/api/workspaces/{workspace_id}/conversations",
                       dependencies=[Depends(_no_store)])

    def workspace_exists(workspace_id: str) -> None:
        if workspace_id == CHAT_ROUTE and settings.scratch_root is not None:
            return
        if workspace_id not in settings.workspaces:
            raise HTTPException(404, {"origin": "web", "code": "WORKSPACE_UNKNOWN",
                                      "message": "unknown workspace"})

    def resolve_subagents(options: RunSubagents | None, parent_override: ModelSettings | None) -> dict[str, Any]:
        saved_limits = {"subagent_limits": model_store.subagent_limits()} if model_store is not None else {}
        if options is None:
            return saved_limits
        try:
            runtime.check_subagent_mode(options.mode)
        except RuntimeRefusal as error:
            raise _refusal(error) from None
        if options.mode == "off":
            if (options.model_override is not None or options.reasoning_effort != "inherit"
                    or options.preferred_role_ids):
                raise HTTPException(422, {"origin": "web", "code": "SUBAGENT_OPTIONS_WHILE_OFF",
                                          "message": "Select on or auto before setting a subagent model or effort."})
            return saved_limits
        effort = options.reasoning_effort
        resolved: dict[str, Any] = {
            "subagent_mode": options.mode, "subagent_effort": effort,
            "subagent_role_presets": tuple(dict.fromkeys(options.preferred_role_ids)),
        }
        if model_store is not None:
            resolved["subagent_limits"] = model_store.subagent_limits()
        if options.model_override is not None:
            if model_store is None:
                raise HTTPException(422, {"origin": "web", "code": "MODEL_OVERRIDE_UNAVAILABLE",
                                          "message": "This runtime does not support per-run model selection."})
            override = options.model_override
            resolved["subagent_model_override"] = model_store.resolve_model_override(override.provider_id, override.model)
            resolved["subagent_provider_id"] = override.provider_id.strip()
        child_settings = resolved.get("subagent_model_override") or parent_override or runtime.model.settings
        try:
            runtime.check_subagent_effort(effort, child_settings)
        except RuntimeRefusal as error:
            raise _refusal(error) from None
        return resolved

    @router.get("")
    def list_conversations(workspace_id: str):
        workspace_exists(workspace_id)
        return [_public(item) for item in runtime.ledger.conversations(workspace_id)]

    @router.post("", status_code=201)
    async def new_conversation(workspace_id: str, body: NewConversation):
        workspace_exists(workspace_id)
        chat = workspace_id == CHAT_ROUTE
        if chat and (body.request_id or body.scope or body.attachments):
            raise HTTPException(422, {"origin": "web", "code": "CHAT_INPUT_INVALID",
                                      "message": "Create the chat first; attach its files or select a real research directory."})
        if not chat and settings.workspaces[workspace_id].history_only and not body.request_id:
            raise HTTPException(422, {"origin": "web", "code": "HISTORY_ONLY",
                                      "message": "Select an actual research directory for a new request."})
        if body.request_id and body.scope:
            raise HTTPException(422, {"origin": "web", "code": "SCOPE_NOT_APPLICABLE",
                                      "message": "a scope is chosen only when a new request begins"})
        if not chat and not body.request_id and not (body.text or "").strip():
            raise HTTPException(422, {"origin": "web", "code": "QUESTION_REQUIRED",
                                      "message": "give the question, or the request to continue"})
        resolved_override = None
        override_pid = None
        if body.model_override is not None:
            if model_store is None:
                raise HTTPException(
                    422,
                    {"origin": "web", "code": "MODEL_OVERRIDE_UNAVAILABLE",
                     "message": "当前运行模式不支持按次模型覆盖。"},
                )
            resolved_override = model_store.resolve_model_override(
                body.model_override.provider_id, body.model_override.model
            )
            override_pid = body.model_override.provider_id
        delegate_options = resolve_subagents(body.subagents, resolved_override)
        validated_attachments: list[dict[str, object]] | None = None
        if body.attachments:
            try:
                validated_attachments = await asyncio.to_thread(
                    inputs.validate_attachments,
                    settings.workspace(workspace_id),
                    [a.model_dump(exclude_none=True) for a in body.attachments],
                )
            except inputs.InputError as err:
                raise HTTPException(err.status, {"origin": "web", "code": err.code, "message": err.message}) from None
        conversation = runtime.create(workspace_id)
        run_id = None
        try:
            if body.request_id:
                await runtime.attach(workspace_id, conversation["id"], body.request_id)
            if body.text is not None and body.text.strip():
                scope = body.scope.model_dump(exclude_none=True) if body.scope else None
                run_id = runtime.start_run(
                    workspace_id,
                    conversation["id"],
                    body.text,
                    scope,
                    model_override=resolved_override,
                    provider_id=override_pid,
                    strategy=body.strategy,
                    attachments=validated_attachments,
                    **delegate_options,
                )
        except RuntimeRefusal as error:
            runtime.ledger.discard_unused(conversation["id"])  # nothing was started for it
            raise _refusal(error) from None
        return {"conversation": _public(runtime.ledger.conversation(conversation["id"])), "run_id": run_id}

    @router.get("/{conversation_id}")
    async def get_conversation(workspace_id: str, conversation_id: str):
        workspace_exists(workspace_id)
        try:
            candidates, listing = await runtime.begin_candidates(workspace_id, conversation_id)
        except RuntimeRefusal as error:
            raise _refusal(error) from None
        except ToolError as error:
            raise _http_error(error) from None
        conversation = runtime.ledger.conversation(conversation_id)
        return {
            "conversation": _public(conversation),
            "active_run": runtime.ledger.active_run(conversation_id),
            # Why the conversation has no request although science_begin was sent, if so:
            # OUTCOME_UNKNOWN (no answer) or EXISTING_REQUEST (Core answered with a request
            # that already existed). Either way the user attaches a request explicitly.
            "begin_reconcile": runtime.begin_reconcile(conversation_id),
            "begin_candidates": candidates if workspace_id == CHAT_ROUTE else path_redactor(settings.workspaces[workspace_id])(candidates),
            # Core lists at most 20 open requests: a request may exist without being a candidate.
            "open_listing": listing,
        }

    @router.put("/{conversation_id}/request")
    async def attach_request(workspace_id: str, conversation_id: str, body: Attach):
        workspace_exists(workspace_id)
        try:
            return {"conversation": _public(await runtime.attach(workspace_id, conversation_id, body.request_id))}
        except RuntimeRefusal as error:
            raise _refusal(error) from None

    @router.get("/{conversation_id}/invocations")
    def invocations(workspace_id: str, conversation_id: str,
                    before: int | None = Query(None, ge=1, le=2**63 - 1),
                    limit: int = Query(50, ge=1, le=100)):
        workspace_exists(workspace_id)
        try:
            return runtime.invocations(workspace_id, conversation_id, before, limit)
        except RuntimeRefusal as error:
            raise _refusal(error) from None

    @router.get("/{conversation_id}/modules")
    def modules(workspace_id: str, conversation_id: str):
        workspace_exists(workspace_id)
        try:
            return runtime.modules(workspace_id, conversation_id)
        except RuntimeRefusal as error:
            raise _refusal(error) from None

    @router.get("/{conversation_id}/runs/{run_id}/subagents/{operation_id}/report")
    def delegate_report(workspace_id: str, conversation_id: str, run_id: str, operation_id: str,
                        request_id: str = Query(..., min_length=1, max_length=256),
                        sha256: str = Query(..., pattern=r"^[0-9a-f]{64}$")):
        workspace_exists(workspace_id)
        try:
            return runtime.delegate_report(workspace_id, conversation_id, request_id,
                                           run_id, operation_id, sha256)
        except RuntimeRefusal as error:
            raise _refusal(error) from None

    @router.post("/{conversation_id}/runs", status_code=202)
    async def new_run(workspace_id: str, conversation_id: str, body: NewRun):
        workspace_exists(workspace_id)
        resolved_override = None
        override_pid = None
        if body.model_override is not None:
            if model_store is None:
                raise HTTPException(
                    422,
                    {"origin": "web", "code": "MODEL_OVERRIDE_UNAVAILABLE",
                     "message": "当前运行模式不支持按次模型覆盖。"},
                )
            resolved_override = model_store.resolve_model_override(
                body.model_override.provider_id, body.model_override.model
            )
            override_pid = body.model_override.provider_id
        delegate_options = resolve_subagents(body.subagents, resolved_override)
        validated_attachments: list[dict[str, object]] | None = None
        if body.attachments:
            try:
                validated_attachments = await asyncio.to_thread(
                    inputs.validate_attachments,
                    runtime.conversation_directory(workspace_id, conversation_id),
                    [a.model_dump(exclude_none=True) for a in body.attachments],
                )
            except RuntimeRefusal as err:
                raise _refusal(err) from None
            except inputs.InputError as err:
                raise HTTPException(err.status, {"origin": "web", "code": err.code, "message": err.message}) from None
        text = body.text if body.text is not None and body.text.strip() else None
        try:
            return {
                "run_id": runtime.start_run(
                    workspace_id,
                    conversation_id,
                    text,
                    model_override=resolved_override,
                    provider_id=override_pid,
                    strategy=body.strategy,
                    attachments=validated_attachments,
                    **delegate_options,
                )
            }
        except RuntimeRefusal as error:
            raise _refusal(error) from None

    @router.post("/{conversation_id}/runs/{run_id}/cancel", status_code=202)
    async def cancel_run(workspace_id: str, conversation_id: str, run_id: str):
        workspace_exists(workspace_id)
        try:
            runtime.cancel(workspace_id, conversation_id, run_id)
        except RuntimeRefusal as error:
            raise _refusal(error) from None
        # Requested, not yet confirmed: the run's final event says how it ended.
        return {"cancel": "REQUESTED"}

    @router.get("/{conversation_id}/events")
    async def conversation_events(workspace_id: str, conversation_id: str, request: Request,
                                  after: int = Query(0, ge=0)):
        workspace_exists(workspace_id)
        conversation = runtime.ledger.conversation(conversation_id)
        if conversation is None or conversation["workspace"] != workspace_id:
            raise HTTPException(404, {"origin": "web", "code": "CONVERSATION_UNKNOWN",
                                      "message": "unknown conversation"})
        resumed = request.headers.get("last-event-id", "")
        start = max(after, int(resumed)) if resumed.isdigit() else after
        return StreamingResponse(
            conversation_stream(runtime, conversation_id, start),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    return router


class ProjectDirectorySelection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    root_id: str
    directory_name: str


def _directory_refusal(error: DirectoryError) -> HTTPException:
    return HTTPException(error.status, {"origin": "web", "code": error.code,
                                        "message": error.message})


class _AdminBody(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


AdminName = Annotated[str, Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")]


class ModuleReleaseBody(_AdminBody):
    module: Annotated[str, Field(pattern=r"^[a-z][a-z0-9-]{0,63}$")]
    version: Annotated[str, Field(pattern=r"^[0-9]+\.[0-9]+\.[0-9]+(?:[A-Za-z0-9.+-]+)?$")]


class ModuleInstallationBody(_AdminBody):
    installation_id: AdminName


class ModuleEnabledBody(_AdminBody):
    installation_id: AdminName
    instance_id: AdminName
    enabled: bool


class ModuleConfigureBody(_AdminBody):
    installation_id: AdminName
    instance_id: AdminName
    values: dict[AdminName, str] = Field(default_factory=dict)
    # Write-only: forwarded to bh-mod on stdin, never stored or returned.
    secrets: dict[AdminName, str] = Field(default_factory=dict, repr=False)
    unset: list[AdminName] = Field(default_factory=list)


def create_router(
    sources: Sources,
    settings: Settings,
    runtime: Runtime | None = None,
    model_store: ModelConfigStore | None = None,
    project_directories: ProjectDirectories | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/api", dependencies=[Depends(_no_store)])

    if project_directories is not None:
        @router.get("/workspace-directories/roots")
        def project_roots():
            return project_directories.roots()

        @router.get("/workspace-directories/candidates")
        def project_candidates(root_id: str):
            try:
                return project_directories.candidates(root_id)
            except DirectoryError as error:
                raise _directory_refusal(error) from None

        @router.post("/workspace-directories/import", status_code=201)
        def import_project(body: ProjectDirectorySelection):
            try:
                return project_directories.import_existing(body.root_id, body.directory_name)
            except DirectoryError as error:
                raise _directory_refusal(error) from None

        @router.post("/workspace-directories/create", status_code=201)
        def create_project(body: ProjectDirectorySelection):
            try:
                return project_directories.create_new(body.root_id, body.directory_name)
            except DirectoryError as error:
                raise _directory_refusal(error) from None

    @router.get("/meta")
    def meta():
        def tool(command: str) -> dict:
            # Found on PATH is not proof that a call works; only an answer is.
            return {"command": os.path.basename(command),
                    "found": shutil.which(command) is not None}

        active_model = (
            runtime.model.settings.name
            if runtime is not None
            else (settings.model.name if settings.model else None)
        )
        active_settings = runtime.model.settings if runtime is not None else settings.model
        active_efforts = settings.verified_subagent_efforts(active_settings) if active_settings is not None else ()
        return {
            "service": settings.service_id,
            "workspaces": sorted(settings.workspaces),
            "ordinary_chat": {"route": CHAT_ROUTE} if runtime is not None and settings.scratch_root is not None else None,
            "workspace_details": {
                ws_id: {"upload_enabled": ws.upload_root is not None, "history_only": ws.history_only,
                        **({"display_name": ws.display_name or ws_id,
                            "location_status": ws.location_status} if ws.locator_node_id else {})}
                for ws_id, ws in sorted(settings.workspaces.items())
            },
            **({"project_directory_import": {"enabled": True}}
               if project_directories is not None else {}),
            "poll_interval_seconds": settings.poll_interval_seconds,
            "tools": {"core": tool(settings.core_cli),
                      "project-governance": tool(settings.governance_cli)},
            # Whether this service can conduct work itself; the read side works either way.
            "runtime": {
                "enabled": settings.runtime_enabled,
                "model": active_model,
                "module_tool_servers": sorted(settings.module_server_names()),
                **(
                    {
                        "available_models": model_store.available_models() if model_store is not None else [],
                        "strategies": run_strategies(settings),
                        "subagents": {
                            "available": settings.subagents_enabled,
                            "unavailable_reason": None if settings.subagents_enabled else "SERVICE_DISABLED",
                            "default_mode": "auto" if settings.subagents_enabled else "off",
                            "modes": ["off", "on", "auto"] if settings.subagents_enabled else ["off"],
                            "reasoning_efforts": ["inherit", "default", *active_efforts] if settings.subagents_enabled else [],
                            "role_presets": subagents.public_role_presets() if settings.subagents_enabled else [],
                        },
                    }
                    if settings.runtime_enabled
                    else {}
                ),
            },
        }

    @router.get("/workspaces/{workspace_id}/inputs")
    def list_inputs(workspace_id: str, conversation_id: str | None = None):
        try:
            if workspace_id == CHAT_ROUTE and runtime is not None and settings.scratch_root is not None:
                if not conversation_id:
                    return {"workspace": CHAT_ROUTE, "upload_enabled": True,
                            "upload_disabled_reason": None, "max_upload_bytes": None,
                            "allowed_extensions": sorted(inputs.ALLOWED_UPLOAD_EXTENSIONS),
                            "files": [], "truncated": False}
                workspace = runtime.conversation_directory(workspace_id, conversation_id)
            else:
                workspace = sources.workspace(workspace_id)
        except RuntimeRefusal as error:
            raise _refusal(error) from None
        except UnknownWorkspace as error:
            raise _http_error(error) from None
        return inputs.list_workspace_inputs(workspace, max_upload_bytes=current_resource_limits(settings).max_upload_bytes)

    @router.get("/workspaces/{workspace_id}/capabilities")
    async def workspace_capabilities(
        workspace_id: str,
        scope_id: str | None = None,
        request_id: str | None = None,
        probe_mcp: bool = False,
        doc_contract: str | None = None,
        doc_guide: str | None = None,
        doc_status: str | None = None,
        doc_findings_index: str | None = None,
    ):
        try:
            sources.workspace(workspace_id)
        except UnknownWorkspace as error:
            raise _http_error(error) from None
        selected_docs = {
            k: v
            for k, v in (
                ("contract", doc_contract),
                ("guide", doc_guide),
                ("status", doc_status),
                ("findings_index", doc_findings_index),
            )
            if v
        } or None
        return await capabilities.build_capabilities_snapshot(
            settings=settings,
            sources=sources,
            runner=sources.runner,
            ledger=runtime.ledger if runtime is not None else None,
            workspace_id=workspace_id,
            scope_id=scope_id,
            request_id=request_id,
            probe_mcp=probe_mcp,
            documents=selected_docs,
        )

    @router.get("/workspaces/{workspace_id}/diagnostics")
    async def workspace_diagnostics(workspace_id: str):
        try:
            sources.workspace(workspace_id)
        except UnknownWorkspace as error:
            raise _http_error(error) from None
        return await capabilities.build_diagnostics_report(
            settings=settings,
            sources=sources,
            runner=sources.runner,
            ledger=runtime.ledger if runtime is not None else None,
            workspace_id=workspace_id,
        )

    @router.get("/workspaces/{workspace_id}/memory/status")
    async def memory_status(workspace_id: str):
        try:
            ws = sources.workspace(workspace_id)
        except UnknownWorkspace as error:
            raise _http_error(error) from None
        return await capabilities.fetch_memory_overview(settings, ws)

    @router.post("/workspaces/{workspace_id}/memory/recall")
    async def memory_recall(workspace_id: str, body: MemoryRecallBody):
        try:
            ws = sources.workspace(workspace_id)
        except UnknownWorkspace as error:
            raise _http_error(error) from None
        if body.mode == "DEEP":
            raise HTTPException(
                501,
                {
                    "origin": "bioharness-module-memory",
                    "code": "RECALL_MODE_NOT_IMPLEMENTED",
                    "message": capabilities._DEEP_UNAVAILABLE_NOTE,
                },
            )
        try:
            server, payload, _ = await capabilities.call_memory_tool(
                settings,
                ws,
                "memory_recall",
                {
                    "query": body.query,
                    "task_conditions": body.task_conditions or {},
                    "mode": body.mode,
                    "limit": body.limit,
                },
                server=body.server,
            )
            return {"server": server, "mode": body.mode, "result": payload}
        except capabilities.CapabilityError as exc:
            raise HTTPException(
                exc.status,
                {"origin": "bioharness-module-memory", "code": exc.code, "message": exc.message, "detail": exc.detail},
            ) from None

    @router.post("/workspaces/{workspace_id}/memory/expand")
    async def memory_expand(workspace_id: str, body: MemoryExpandBody):
        try:
            ws = sources.workspace(workspace_id)
        except UnknownWorkspace as error:
            raise _http_error(error) from None
        try:
            server, payload, _ = await capabilities.call_memory_tool(
                settings,
                ws,
                "memory_expand",
                {
                    "memory_ref": body.memory_ref,
                    "task_conditions": body.task_conditions or {},
                    "detail": body.detail,
                },
                server=body.server,
            )
            return {"server": server, "detail": body.detail, "result": payload}
        except capabilities.CapabilityError as exc:
            raise HTTPException(
                exc.status,
                {"origin": "bioharness-module-memory", "code": exc.code, "message": exc.message, "detail": exc.detail},
            ) from None

    @router.post("/workspaces/{workspace_id}/memory/report-use")
    async def memory_report_use(workspace_id: str, body: MemoryReportUseBody):
        try:
            ws = sources.workspace(workspace_id)
        except UnknownWorkspace as error:
            raise _http_error(error) from None
        args: dict[str, object] = {
            "event_id": body.event_id,
            "memory_ref": body.memory_ref,
            "task_ref": body.task_ref,
            "stage": body.stage,
        }
        if body.outcome is not None:
            args["outcome"] = body.outcome
        try:
            server, payload, _ = await capabilities.call_memory_tool(
                settings, ws, "memory_report_use", args, server=body.server
            )
            return {"server": server, "result": payload}
        except capabilities.CapabilityError as exc:
            raise HTTPException(
                exc.status,
                {"origin": "bioharness-module-memory", "code": exc.code, "message": exc.message, "detail": exc.detail},
            ) from None

    @router.post("/workspaces/{workspace_id}/memory/propose")
    async def memory_propose(workspace_id: str, body: MemoryProposeBody):
        try:
            ws = sources.workspace(workspace_id)
        except UnknownWorkspace as error:
            raise _http_error(error) from None
        if body.kind == "scientific":
            if not (body.memory_id and body.t1_core and body.t2_detail and body.evidence):
                raise HTTPException(
                    422,
                    {"origin": "web", "code": "MEMORY_PROPOSAL_INCOMPLETE",
                     "message": "科学经验候选需提供 memory_id、t1_core、t2_detail 与 evidence 来源锚点。"},
                )
            tool_name = "memory_propose_scientific"
            args = {
                "event_id": body.event_id,
                "agent_ref": "bioharness-web-user",
                "session_ref": f"ws:{workspace_id}",
                "memory_id": body.memory_id,
                "t1_core": body.t1_core,
                "t2_detail": body.t2_detail,
                "required_conditions": body.required_conditions or {},
                "evidence": body.evidence,
            }
        else:
            if not (body.summary and body.summary.strip()):
                raise HTTPException(
                    422,
                    {"origin": "web", "code": "MEMORY_SUMMARY_REQUIRED", "message": "请填写候选经验摘要。"},
                )
            tool_name = "memory_capture_candidate"
            args = {
                "event_id": body.event_id,
                "agent_ref": "bioharness-web-user",
                "session_ref": f"ws:{workspace_id}",
                "summary": body.summary.strip(),
                "evidence_locator": body.evidence_locator,
            }
        try:
            server, payload, _ = await capabilities.call_memory_tool(settings, ws, tool_name, args)
            return {"server": server, "tool": tool_name, "result": payload}
        except capabilities.CapabilityError as exc:
            raise HTTPException(
                exc.status,
                {"origin": "bioharness-module-memory", "code": exc.code, "message": exc.message, "detail": exc.detail},
            ) from None

    @router.get("/workspaces/{workspace_id}/modules/manager")
    async def workspace_manager_modules(workspace_id: str):
        """Project the actual Manager installation and Hub/CLI status into Settings.

        The operator remains the only installation/configuration authority.
        The scientific MCP transport never acquires administrative actions.
        """
        if workspace_id == CHAT_ROUTE and settings.scratch_root is not None:
            endpoint = settings.default_module_hub
        else:
            try:
                ws = sources.workspace(workspace_id)
            except UnknownWorkspace as error:
                raise _http_error(error) from None
            endpoint = settings.module_hub(ws)
        if endpoint is None:
            raise HTTPException(503, {"origin": "web", "code": "MANAGER_UNCONFIGURED",
                                      "message": "This workspace has no configured Module Manager"})
        try:
            view = await module_bindings.read_view(endpoint, probe=True)
        except ToolError as error:
            raise HTTPException(503, {"origin": "modules-manager", "code": error.code,
                                      "message": error.message}) from None
        plan = None
        if view.hub_current:
            try:
                plan = await module_bindings.read_cli_plan(endpoint)
            except ToolError:
                # A CLI plan failure is not an empty installation catalog.
                pass
        return await asyncio.to_thread(
            module_bindings.catalog_snapshot, view, plan,
            runtime.ledger if runtime is not None else None, workspace_id,
        )

    admin = None
    if settings.module_admin is not None:
        from .module_admin import AdminError, ModuleAdmin
        admin = ModuleAdmin(settings.module_admin,
                            {k: w.path for k, w in settings.workspaces.items()})

        def _admin_error(error: AdminError) -> HTTPException:
            return HTTPException(error.status, {"origin": "modules-manager", "code": error.code,
                                                "message": error.message})

        def _admin_workspace(workspace_id: str) -> None:
            try:
                sources.workspace(workspace_id)
            except UnknownWorkspace as error:
                raise _http_error(error) from None
            if not admin.enabled_for(workspace_id):
                raise HTTPException(404, {"origin": "web", "code": "MODULE_ADMIN_DISABLED",
                                          "message": "Module administration is not enabled for this workspace"})

        def _job(job) -> dict:
            return job.model_dump()

        @router.get("/workspaces/{workspace_id}/modules/admin")
        async def module_admin_view(workspace_id: str):
            _admin_workspace(workspace_id)
            try:
                return await admin.view(workspace_id)
            except AdminError as error:
                raise _admin_error(error) from None

        @router.get("/workspaces/{workspace_id}/modules/admin/jobs/{job_id}")
        def module_admin_job(workspace_id: str, job_id: str):
            _admin_workspace(workspace_id)
            try:
                return _job(admin.job(workspace_id, job_id))
            except AdminError as error:
                raise _admin_error(error) from None

        @router.post("/workspaces/{workspace_id}/modules/admin/install", status_code=202)
        async def module_admin_install(workspace_id: str, body: ModuleReleaseBody):
            _admin_workspace(workspace_id)
            try:
                return _job(await admin.install(workspace_id, body.module, body.version))
            except AdminError as error:
                raise _admin_error(error) from None

        @router.post("/workspaces/{workspace_id}/modules/admin/upgrade", status_code=202)
        async def module_admin_upgrade(workspace_id: str, body: ModuleReleaseBody):
            _admin_workspace(workspace_id)
            try:
                return _job(await admin.upgrade(workspace_id, body.module, body.version))
            except AdminError as error:
                raise _admin_error(error) from None

        @router.post("/workspaces/{workspace_id}/modules/admin/uninstall", status_code=202)
        async def module_admin_uninstall(workspace_id: str, body: ModuleInstallationBody):
            _admin_workspace(workspace_id)
            try:
                return _job(admin.uninstall(workspace_id, body.installation_id))
            except AdminError as error:
                raise _admin_error(error) from None

        @router.post("/workspaces/{workspace_id}/modules/admin/enabled", status_code=202)
        async def module_admin_enabled(workspace_id: str, body: ModuleEnabledBody):
            _admin_workspace(workspace_id)
            try:
                return _job(admin.set_enabled(workspace_id, body.installation_id,
                                              body.instance_id, body.enabled))
            except AdminError as error:
                raise _admin_error(error) from None

        @router.post("/workspaces/{workspace_id}/modules/admin/configure", status_code=202)
        async def module_admin_configure(workspace_id: str, body: ModuleConfigureBody):
            _admin_workspace(workspace_id)
            try:
                return _job(await admin.configure(workspace_id, body.installation_id, body.instance_id,
                                                  body.values, body.secrets, body.unset))
            except AdminError as error:
                raise _admin_error(error) from None

    @router.get("/workspaces/{workspace_id}/domain-modules")
    async def workspace_domain_modules(workspace_id: str):
        try:
            ws = sources.workspace(workspace_id)
        except UnknownWorkspace as error:
            raise _http_error(error) from None
        view, plan = None, None
        endpoint = settings.module_hub(ws)
        if endpoint is not None:
            try:
                view = await module_bindings.read_view(endpoint, probe=False)
                if view.hub_current:
                    plan = await module_bindings.read_cli_plan(endpoint)
            except ToolError:
                pass
        return await asyncio.to_thread(domain_modules.build_domain_modules_snapshot,
            settings=settings, workspace=ws,
            ledger=runtime.ledger if runtime is not None else None,
            manager_view=view, cli_plan=plan)

    @router.post("/workspaces/{workspace_id}/modules/literature/inspect")
    def literature_inspect(workspace_id: str, body: LiteratureInspectBody):
        try:
            ws = sources.workspace(workspace_id)
            return domain_modules.inspect_literature_artifact(
                ws, body.path, offset=body.offset, limit=body.limit
            )
        except UnknownWorkspace as error:
            raise _http_error(error) from None
        except domain_modules.DomainModuleError as exc:
            raise HTTPException(
                exc.status,
                {"origin": "bioharness-module-literature", "code": exc.code, "message": exc.message, "detail": exc.detail},
            ) from None

    async def module_owner(ws, body) -> tuple[dict, str | None]:
        """Resolve a requested owner through the existing ledger and public owner views.

        A wrong conversation/request is a binding error, not a scientific gate.
        If a projection is unavailable, run the independent module with only
        the identity we can verify and tell the user about the unbound result.
        """
        cid, req, scope = body.conversation_id, body.request_id, body.scope_id
        note = None
        if cid:
            conversation = runtime.ledger.conversation(cid) if runtime is not None else None
            if not conversation or conversation["workspace"] != ws.id:
                raise HTTPException(404, {"origin": "web", "code": "CONVERSATION_UNKNOWN",
                                         "message": "conversation is not in this workspace"})
            bound = conversation["request_id"]
            if req and req != bound:
                raise HTTPException(409, {"origin": "web", "code": "MODULE_OWNER_MISMATCH",
                                         "message": "request does not match the bound conversation"})
            req = bound
        if req:
            try:
                now = await sources.raw(ws, "now", {"request_id": req})
            except ToolError:
                now = None
            if isinstance(now, dict) and now.get("ok") is True and now.get("request_id") == req:
                ctx = now.get("scope_context")
                actual_scope = ctx.get("scope_id") if isinstance(ctx, dict) else None
                if scope and scope != actual_scope:
                    note = "所选项目与该请求的实际归属不同，已采用请求的真实归属。"
                scope = actual_scope
            else:
                # A conversation's existing binding is trusted; an arbitrary
                # request or scope supplied by the browser is not.
                if not cid:
                    req = None
                scope = None
                note = "当前科研归属无法完整核实；本次独立模块操作仅记录已确认的归属。"
        elif scope:
            try:
                ctx = await sources.raw(ws, "context", {"scope_id": scope})
            except ToolError:
                ctx = None
            shared = ctx.get("shared") if isinstance(ctx, dict) and ctx.get("ok") is True else None
            actual = shared.get("scope") if isinstance(shared, dict) else None
            if not isinstance(actual, dict) or actual.get("scope_id") != scope:
                scope = None
                note = "当前项目归属无法核实；本次独立模块操作保留为工作区级记录。"
        return {"conversation_id": cid, "request_id": req, "scope_id": scope}, note

    def with_module_owner(result: dict, owner: dict, note: str | None) -> dict:
        result["owner_binding"] = owner
        if note:
            result["save_note"] = "；".join(x for x in (result.get("save_note"), note) if x)
        return result

    @router.post("/workspaces/{workspace_id}/modules/literature/run")
    async def literature_run(workspace_id: str, body: LiteratureRunBody):
        try:
            ws = sources.workspace(workspace_id)
            owner, owner_note = await module_owner(ws, body)
            result = await domain_modules.run_literature_cli(
                settings=settings,
                runner=sources.runner,
                workspace=ws,
                operation=body.operation,
                question=body.question,
                source=body.source,
                maximum=body.maximum,
                iterations=body.iterations,
                search_json_path=body.search_json_path,
                lanes=body.lanes,
                save_output=body.save_output,
                **owner,
                ledger=runtime.ledger if runtime is not None else None,
            )
            return with_module_owner(result, owner, owner_note)
        except UnknownWorkspace as error:
            raise _http_error(error) from None
        except domain_modules.DomainModuleError as exc:
            raise HTTPException(
                exc.status,
                {"origin": "bioharness-module-literature", "code": exc.code, "message": exc.message, "detail": exc.detail},
            ) from None

    @router.post("/workspaces/{workspace_id}/modules/statistics/report-binding")
    async def statistics_report_binding(workspace_id: str, body: StatisticsReportBindingBody):
        try:
            ws = sources.workspace(workspace_id)
            owner, owner_note = await module_owner(ws, body)
            result = await domain_modules.run_statistics_report_binding(
                settings=settings,
                runner=sources.runner,
                workspace=ws,
                action=body.action,
                records_path=body.records_path,
                template_path=body.template_path,
                report_path=body.report_path,
                save_output=body.save_output,
                **owner,
                ledger=runtime.ledger if runtime is not None else None,
            )
            return with_module_owner(result, owner, owner_note)
        except UnknownWorkspace as error:
            raise _http_error(error) from None
        except domain_modules.DomainModuleError as exc:
            raise HTTPException(
                exc.status,
                {"origin": "bioharness-module-statistics", "code": exc.code, "message": exc.message, "detail": exc.detail},
            ) from None

    @router.post("/workspaces/{workspace_id}/modules/protein/run")
    async def protein_run(workspace_id: str, body: ProteinRunBody):
        try:
            ws = sources.workspace(workspace_id)
            owner, owner_note = await module_owner(ws, body)
            result = await domain_modules.run_protein_methods_cli(
                settings=settings,
                runner=sources.runner,
                workspace=ws,
                operation=body.operation,
                input_path=body.input_path,
                reference_path=body.reference_path,
                mapping_path=body.mapping_path,
                mode=body.mode,
                verify_files=body.verify_files,
                model_index=body.model_index,
                save_output=body.save_output,
                **owner,
                ledger=runtime.ledger if runtime is not None else None,
            )
            return with_module_owner(result, owner, owner_note)
        except UnknownWorkspace as error:
            raise _http_error(error) from None
        except domain_modules.DomainModuleError as exc:
            raise HTTPException(
                exc.status,
                {"origin": "bioharness-module-protein-methods", "code": exc.code, "message": exc.message, "detail": exc.detail},
            ) from None

    @router.post("/workspaces/{workspace_id}/inputs", status_code=201)
    async def upload_input(workspace_id: str, request: Request, conversation_id: str | None = None):
        raw_filename = unquote(request.headers.get("x-bioharness-filename", ""))
        raw_scope = unquote(request.headers.get("x-bioharness-scope", "")) or None
        try:
            if workspace_id == CHAT_ROUTE and runtime is not None and conversation_id:
                # Do not allocate scratch for invalid names or project scope input.
                inputs.sanitize_filename(raw_filename)
                if raw_scope is not None:
                    raise RuntimeRefusal("CHAT_INPUT_INVALID", "Ordinary chat files do not have a research scope.", 422)
                workspace = runtime.conversation_directory(workspace_id, conversation_id, initialize=True)
            else:
                workspace = sources.workspace(workspace_id)
        except RuntimeRefusal as error:
            raise _refusal(error) from None
        except inputs.InputError as error:
            raise HTTPException(error.status, {"origin": "web", "code": error.code, "message": error.message}) from None
        except UnknownWorkspace as error:
            raise _http_error(error) from None
        try:
            # Spool incrementally to an unlinked temporary file. The model,
            # server and operator do not impose a length quota and the request
            # body is never held as one large bytes allocation.
            with tempfile.TemporaryFile(mode="w+b") as stream:
                async for chunk in request.stream():
                    if chunk:
                        stream.write(chunk)
                stream.seek(0)
                return inputs.save_workspace_input(
                    workspace, raw_filename, stream, scope_id=raw_scope)
        except inputs.InputError as error:
            raise HTTPException(
                error.status,
                {"origin": "web", "code": error.code, "message": error.message},
            ) from None

    @router.get("/workspaces/{workspace_id}/views/{view}")
    async def read_view(
        workspace_id: str,
        view: str,
        project_id: str | None = None,
        scope_id: str | None = None,
        request_id: str | None = None,
        evidence_id: str | None = None,
        sha256: str | None = None,
        submission_index: int | None = None,
        offset: int | None = None,
        limit: int | None = None,
        include_descendants: bool = False,
        include_related: bool = False,
    ):
        selector = dict(
            project_id=project_id, scope_id=scope_id, request_id=request_id,
            evidence_id=evidence_id, sha256=sha256, submission_index=submission_index,
            offset=offset, limit=limit, include_descendants=include_descendants,
            include_related=include_related,
        )
        try:
            directory = (runtime.request_directory(workspace_id, request_id)
                         if workspace_id == CHAT_ROUTE and runtime is not None else workspace_id)
            return await sources.get(directory, view, selector)
        except RuntimeRefusal as error:
            raise _refusal(error) from None
        except (UnknownWorkspace, SelectorError, ToolError) as error:
            raise _http_error(error) from None

    @router.get("/workspaces/{workspace_id}/evidence-preview")
    async def evidence_preview(
        workspace_id: str,
        request_id: str,
        submission_index: int,
        evidence_id: str,
        sha256: str,
    ):
        try:
            workspace = (runtime.request_directory(workspace_id, request_id)
                         if workspace_id == CHAT_ROUTE and runtime is not None else sources.workspace(workspace_id))
            selector = normalize_selector("evidence", dict(
                request_id=request_id, submission_index=submission_index,
                evidence_id=evidence_id, sha256=sha256))
            raw = await sources.raw(workspace, "evidence", selector)
        except RuntimeRefusal as error:
            raise _refusal(error) from None
        except (UnknownWorkspace, SelectorError, ToolError) as error:
            raise _http_error(error) from None
        redact = path_redactor(workspace)
        item = (raw or {}).get("evidence")
        if not raw or raw.get("ok") is not True or not isinstance(item, dict):
            return {"ok": False, "selector": selector,
                    "error": redact(source_error(GOVERNANCE, raw or {}))}
        result = await asyncio.to_thread(
            evidence.preview, workspace, item, settings.evidence_preview_max_bytes)
        # File content is evidence and is shown as recorded; only metadata is relabelled.
        content = result.pop("content", None)
        return {
            "ok": True,
            "selector": selector,
            "recorded_reference": raw.get("recorded_reference"),
            "snapshot_integrity": raw.get("snapshot_integrity"),
            "source_note": raw.get("note"),
            "preview": {**redact(result), "content": content},
        }

    @router.get("/workspaces/{workspace_id}/evidence-history")
    async def evidence_history(
        workspace_id: str,
        request_id: str,
        submission_index: int,
        evidence_id: str,
        sha256: str,
    ):
        """Explicit owner-backed historical UTF-8 read; never a live-file fallback."""
        try:
            workspace = (runtime.request_directory(workspace_id, request_id)
                         if workspace_id == CHAT_ROUTE and runtime is not None
                         else sources.workspace(workspace_id))
            selector = normalize_selector("evidence", dict(
                request_id=request_id, submission_index=submission_index,
                evidence_id=evidence_id, sha256=sha256))
            raw = await sources.raw(workspace, "evidence",
                                    {**selector, "include_content": True})
        except RuntimeRefusal as error:
            raise _refusal(error) from None
        except (UnknownWorkspace, SelectorError, ToolError) as error:
            raise _http_error(error) from None
        redact = path_redactor(workspace)
        if not raw or raw.get("ok") is not True:
            return {"ok": False, "selector": selector,
                    "error": redact(source_error(GOVERNANCE, raw or {}))}
        item = raw.get("evidence")
        status = raw.get("content_status")
        content = raw.get("content")
        statuses = {"AVAILABLE", "NOT_SNAPSHOTTED", "UNAVAILABLE",
                    "MISMATCH", "UNSUPPORTED_FORMAT", "TOO_LARGE"}
        if (raw.get("recorded_reference") != "MATCH" or not isinstance(item, dict)
                or item.get("id") != evidence_id or item.get("sha256") != sha256
                or status not in statuses or
                (status == "AVAILABLE" and
                 (not isinstance(content, str) or
                  raw.get("snapshot_integrity") != "MATCH" or
                  hashlib.sha256(content.encode("utf-8")).hexdigest() != sha256)) or
                (status != "AVAILABLE" and content is not None)):
            raise HTTPException(502, {"origin": "web", "code": "OWNER_HISTORY_INVALID",
                                      "message": "Owner historical text response could not be verified"})
        return {
            "ok": True, "selector": selector, "content_status": status,
            "content": content if status == "AVAILABLE" else None,
            "recorded_reference": raw["recorded_reference"],
            "snapshot_integrity": raw.get("snapshot_integrity"),
            "source_note": redact(raw.get("note")),
        }

    @router.api_route("/workspaces/{workspace_id}/evidence-content", methods=["GET", "HEAD"])
    async def evidence_content(
        request: Request,
        workspace_id: str,
        request_id: str,
        submission_index: int,
        evidence_id: str,
        sha256: str,
    ):
        try:
            workspace = (runtime.request_directory(workspace_id, request_id)
                         if workspace_id == CHAT_ROUTE and runtime is not None else sources.workspace(workspace_id))
            selector = normalize_selector("evidence", dict(
                request_id=request_id, submission_index=submission_index,
                evidence_id=evidence_id, sha256=sha256))
            raw = await sources.raw(workspace, "evidence", selector)
        except RuntimeRefusal as error:
            raise _refusal(error) from None
        except (UnknownWorkspace, SelectorError, ToolError) as error:
            raise _http_error(error) from None
        redact = path_redactor(workspace)
        item = (raw or {}).get("evidence")
        if not raw or raw.get("ok") is not True or not isinstance(item, dict):
            raise HTTPException(404, redact(source_error(GOVERNANCE, raw or {})))
        try:
            snapshot, meta = await asyncio.to_thread(evidence.open_verified_snapshot, workspace, item)
        except evidence.EvidenceContentError as err:
            raise HTTPException(err.status, {"origin": "web", "code": err.code,
                                             "message": err.message, **err.extra}) from None
        size = int(meta["size_bytes"])
        etag = f'"{meta["sha256"]}"'
        range_header = request.headers.get("range")
        if_range = request.headers.get("if-range")
        if range_header and if_range and if_range.strip() != etag:
            range_header = None
        try:
            start, end, is_partial = evidence.parse_byte_range(range_header, size)
        except evidence.EvidenceContentError as err:
            snapshot.close()
            headers = {"Content-Range": f"bytes */{size}", "Accept-Ranges": "bytes", "Cache-Control": "no-store"}
            raise HTTPException(416, {"origin": "web", "code": err.code, "message": err.message},
                                headers=headers) from None

        length = (end - start + 1) if size > 0 else 0
        disposition = "inline" if meta["inline"] else "attachment"
        headers = {
            "Accept-Ranges": "bytes",
            "Cache-Control": "no-store",
            "Content-Length": str(length),
            "Content-Disposition": f'{disposition}; filename="{meta["safe_name"]}"',
            "ETag": etag,
            "X-Evidence-Identity": str(meta["current_file_identity"]),
            "X-Content-Type-Options": "nosniff",
        }
        if is_partial:
            headers["Content-Range"] = f"bytes {start}-{end}/{size}"
        status_code = 206 if is_partial else 200

        if request.method == "HEAD":
            snapshot.close()
            return Response(status_code=status_code, media_type=meta["media_type"], headers=headers)

        async def verified_bytes():
            # Exact bytes are read only from the checked immutable snapshot,
            # never re-opened from a mutable original path.
            remaining = length
            try:
                await asyncio.to_thread(snapshot.seek, start)
                while remaining > 0:
                    chunk = await asyncio.to_thread(snapshot.read, min(1024 * 1024, remaining))
                    if not chunk:
                        raise OSError("Verified evidence snapshot ended unexpectedly")
                    remaining -= len(chunk)
                    yield chunk
            finally:
                snapshot.close()

        return StreamingResponse(
            verified_bytes(), status_code=status_code, media_type=meta["media_type"],
            headers=headers)

    @router.get("/workspaces/{workspace_id}/evidence-table")
    async def evidence_table(
        workspace_id: str,
        request_id: str,
        submission_index: int,
        evidence_id: str,
        sha256: str,
        offset: int = Query(0, ge=0),
        limit: int = Query(100, ge=1),
    ):
        try:
            workspace = (runtime.request_directory(workspace_id, request_id)
                         if workspace_id == CHAT_ROUTE and runtime is not None else sources.workspace(workspace_id))
            selector = normalize_selector("evidence", dict(
                request_id=request_id, submission_index=submission_index,
                evidence_id=evidence_id, sha256=sha256))
            raw = await sources.raw(workspace, "evidence", selector)
        except RuntimeRefusal as error:
            raise _refusal(error) from None
        except (UnknownWorkspace, SelectorError, ToolError) as error:
            raise _http_error(error) from None
        redact = path_redactor(workspace)
        item = (raw or {}).get("evidence")
        if not raw or raw.get("ok") is not True or not isinstance(item, dict):
            return {"ok": False, "selector": selector,
                    "error": redact(source_error(GOVERNANCE, raw or {}))}
        table = await asyncio.to_thread(
            evidence.table_page, workspace, item, offset=offset, limit=limit)
        # Keep cell values unmodified; redact only path/metadata fields outside rows.
        rows = table.pop("rows", [])
        columns = table.pop("columns", [])
        return {
            "ok": True,
            "selector": selector,
            "recorded_reference": raw.get("recorded_reference"),
            "snapshot_integrity": raw.get("snapshot_integrity"),
            "source_note": raw.get("note"),
            "table": {**redact(table), "columns": columns, "rows": rows},
        }

    @router.get("/workspaces/{workspace_id}/stream")
    async def stream(
        workspace_id: str,
        project_id: str | None = Query(None),
        request_id: str | None = Query(None),
    ):
        try:
            sources.workspace(workspace_id)
            watches = [("open", {}),
                       ("tree", normalize_selector("tree", {"project_id": project_id}))]
            if request_id is not None:
                watches.append(("now", normalize_selector("now", {"request_id": request_id})))
        except (UnknownWorkspace, SelectorError) as error:
            raise _http_error(error) from None
        return StreamingResponse(
            version_stream(sources, workspace_id, watches, settings.poll_interval_seconds),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    return router
