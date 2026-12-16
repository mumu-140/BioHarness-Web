"""Thin authenticated Receptor proxy with D-9 browser guards and scan-root confinement.

Web never runs the model loop, dispatches tools, or keeps a second ledger.
This adapter proxies BioHarness Receptor's public loopback HTTP/SSE endpoints:
``/v1/info`` (D-9 safe metadata projection), ``/v1/runs/start``,
``/v1/runs/continue``, ``/v1/runs/{run_id}``, ``/v1/runs/{run_id}/interrupt``,
``/v1/events`` (SSE pass-through with ``Last-Event-ID`` resume and disconnect
non-cancellation), ``/v1/ledger``, and ``/v1/sources``.
"""
from __future__ import annotations

from contextlib import AsyncExitStack
from dataclasses import dataclass
import json
import re
from typing import Any, AsyncIterator
from urllib.parse import quote

import httpx2

from ..settings import ReceptorEndpoint, Settings
from .common import BffError, content_sha256, envelope
from .preferences import Preferences
from .projects import ProjectsAdapter

OWNER = "bioharness-receptor"
_PATH = re.compile(
    r"(?:^|[\s\"'=(:])(?:/(?!/)[A-Za-z0-9_.~][^\s\"'<>]*|[A-Za-z]:[\\/][^\s\"'<>]+)|\bfile:/+[^\s\"'<>]+"
)
_ROUTE_PUBLIC = frozenset(("name", "protocol", "model"))
_TOOLS_PUBLIC = frozenset(("core", "hub", "direct"))
_SAFE_ID = re.compile(r"^[A-Za-z0-9._:@-]{1,256}$")
_ACTIVE_MEDIA_TYPES = frozenset(("text/html", "application/xhtml+xml", "image/svg+xml"))
_SOURCE_HEADERS = ("X-BH-Source-SHA256", "X-BH-Next-Offset", "X-BH-Complete")


@dataclass(frozen=True)
class SourceBytes:
    content: bytes
    media_type: str
    headers: dict[str, str]


def _reflects(body: bytes | str, endpoint: ReceptorEndpoint) -> bool:
    text = body if isinstance(body, str) else body.decode("utf-8", "replace")
    return bool(endpoint.token and endpoint.token in text)


def _safe_id(value: str, label: str) -> str:
    if not isinstance(value, str) or not _SAFE_ID.fullmatch(value) or ".." in value:
        raise BffError(422, "web", "INVALID_IDENTIFIER", f"{label} has an invalid format")
    return value


def _safe_media_type(raw: str | None) -> str:
    if not raw:
        return "application/octet-stream"
    base = raw.split(";", 1)[0].strip().lower()
    if base in _ACTIVE_MEDIA_TYPES:
        return "text/plain; charset=utf-8"
    return raw


def _safe_info_projection(owner: Any) -> dict:
    if not isinstance(owner, dict):
        raise BffError(502, "web", "RUNNER_BAD_OUTPUT", "Receptor /v1/info was not a JSON object")
    out: dict[str, Any] = {}
    for key in ("version", "service", "transport"):
        if key in owner and isinstance(owner[key], str):
            out[key] = owner[key]
    raw_routes = owner.get("routes")
    if isinstance(raw_routes, list):
        out["routes"] = [
            {k: item[k] for k in _ROUTE_PUBLIC if k in item and isinstance(item[k], str)}
            for item in raw_routes
            if isinstance(item, dict)
        ]
    else:
        out["routes"] = []
    raw_tools = owner.get("tools")
    if isinstance(raw_tools, dict):
        out["tools"] = {
            k: raw_tools[k]
            for k in _TOOLS_PUBLIC
            if k in raw_tools and isinstance(raw_tools[k], (str, list))
        }
    raw_caps = owner.get("capabilities")
    if isinstance(raw_caps, dict):
        out["capabilities"] = {
            k: bool(v)
            for k, v in raw_caps.items()
            if isinstance(k, str) and isinstance(v, bool)
        }
    raw_org = owner.get("organization")
    if isinstance(raw_org, dict):
        out["organization"] = {
            k: v
            for k, v in raw_org.items()
            if isinstance(k, str) and isinstance(v, (bool, str, int, float))
        }
    return out


class RunnerReader:
    def __init__(
        self,
        settings: Settings,
        *,
        preferences: Preferences | None = None,
        transport: Any = None,
    ):
        self.settings = settings
        self.preferences = preferences
        self.transport = transport

    def endpoint(self) -> ReceptorEndpoint:
        if self.settings.receptor is None:
            raise BffError(
                503,
                "web",
                "RUNNER_UNCONFIGURED",
                "no BioHarness Receptor endpoint is configured",
            )
        return self.settings.receptor

    def _prefs(self) -> Preferences:
        return self.preferences if self.preferences is not None else Preferences.from_env()

    def _handle_error_body(self, status_code: int, body: bytes, endpoint: ReceptorEndpoint) -> BffError:
        if _reflects(body, endpoint):
            return BffError(
                502,
                "web",
                "RUNNER_CREDENTIAL_REFLECTED",
                "Receptor answer contained a private credential and was withheld",
            )
        try:
            data = json.loads(body)
        except ValueError:
            data = None
        owner = data if data is not None else body.decode("utf-8", "replace")
        if _PATH.search(json.dumps(owner, ensure_ascii=False)):
            owner = None
        return BffError(
            status_code if status_code >= 400 else 502,
            OWNER,
            "RUNNER_REFUSED",
            f"Receptor answered {status_code}",
            owner=owner,
        )

    async def _request_json(
        self,
        method: str,
        path: str,
        *,
        json_body: dict[str, Any] | None = None,
        params: dict[str, Any] | None = None,
        extra_headers: dict[str, str] | None = None,
        allowed_statuses: tuple[int, ...] = (200,),
        reject_private_paths: bool = False,
    ) -> tuple[int, dict[str, Any]]:
        endpoint = self.endpoint()
        url = endpoint.url.rstrip("/") + path
        headers = {"Authorization": "Bearer " + endpoint.token}
        if extra_headers:
            headers.update(extra_headers)
        try:
            async with httpx2.AsyncClient(
                trust_env=False,
                follow_redirects=False,
                timeout=None,
                transport=self.transport,
                headers=headers,
            ) as client:
                response = await client.request(method, url, json=json_body, params=params)
        except Exception as error:
            raise BffError(
                502,
                "web",
                "RUNNER_UNREACHABLE",
                f"BioHarness Receptor did not answer ({type(error).__name__})",
            ) from None
        body = response.content
        if _reflects(body, endpoint):
            raise BffError(
                502,
                "web",
                "RUNNER_CREDENTIAL_REFLECTED",
                "Receptor answer contained a private credential and was withheld",
            )
        if response.status_code not in allowed_statuses:
            raise self._handle_error_body(response.status_code, body, endpoint)
        try:
            data = json.loads(body)
        except ValueError:
            raise BffError(502, "web", "RUNNER_BAD_OUTPUT", "Receptor answer was not JSON") from None
        if not isinstance(data, dict):
            raise BffError(502, "web", "RUNNER_BAD_OUTPUT", "Receptor answer was not a JSON object")
        if reject_private_paths and _PATH.search(json.dumps(data, ensure_ascii=False)):
            raise BffError(
                502,
                "web",
                "RUNNER_PRIVATE_PATH_IN_RESPONSE",
                "a Receptor response field contained a private host path",
            )
        return response.status_code, data

    async def info(self) -> dict:
        _, data = await self._request_json("GET", "/v1/info", allowed_statuses=(200,))
        public = _safe_info_projection(data)
        if _PATH.search(json.dumps(public, ensure_ascii=False)):
            raise BffError(
                502,
                "web",
                "RUNNER_PRIVATE_PATH_IN_RESPONSE",
                "a projected Receptor field contained a private host path",
            )
        result = envelope(OWNER, "GET /v1/info", public)
        result["content_sha256"] = content_sha256(data)
        result["projection"] = {"kind": "browser_safe_metadata"}
        return result

    async def start_run(
        self,
        *,
        mode: str,
        user_message: str,
        route: str,
        idempotency_key: str,
        thinking: bool | str | None = None,
        save_t3: bool = True,
        project_root: str | None = None,
        cell_id: str | None = None,
        request_id: str | None = None,
        organization_mode: str | None = None,
        attachments: list[Any] | None = None,
    ) -> tuple[int, dict]:
        if not user_message.strip():
            raise BffError(422, "web", "EMPTY_MESSAGE", "user_message must be non-empty")
        if not route.strip():
            raise BffError(422, "web", "ROUTE_REQUIRED", "route must be non-empty")
        if not idempotency_key.strip():
            raise BffError(422, "web", "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key is required")
        if attachments:
            raise BffError(
                422,
                "web",
                "ATTACHMENTS_UNSUPPORTED_O9",
                "attachment uploads are unavailable until the Receptor O-9 adapter is implemented",
            )
        payload: dict[str, Any] = {
            "mode": mode,
            "user_message": user_message,
            "route": route,
            "save_t3": save_t3,
        }
        if thinking is not None:
            payload["thinking"] = thinking
        if mode == "research":
            if not project_root or not cell_id or not cell_id.strip():
                raise BffError(
                    422,
                    "web",
                    "RESEARCH_SCOPE_REQUIRED",
                    "research mode requires explicit project_root and cell_id",
                )
            resolved_root = ProjectsAdapter(self._prefs()).project_root(project_root)
            payload["project_root"] = str(resolved_root)
            payload["cell_id"] = _safe_id(cell_id, "cell_id")
            if request_id is not None:
                payload["request_id"] = _safe_id(request_id, "request_id")
            if organization_mode is not None:
                payload["organization_mode"] = organization_mode
        elif mode == "chat":
            if project_root is not None or cell_id is not None or request_id is not None:
                raise BffError(422, "web", "CHAT_SCOPE_FORBIDDEN", "chat mode cannot carry scientific scope")
            if organization_mode is not None:
                raise BffError(
                    422,
                    "web",
                    "CHAT_ORGANIZATION_FORBIDDEN",
                    "chat mode cannot carry organization_mode",
                )
        else:
            raise BffError(422, "web", "INVALID_MODE", "mode must be chat or research")

        status_code, data = await self._request_json(
            "POST",
            "/v1/runs/start",
            json_body=payload,
            extra_headers={"Idempotency-Key": idempotency_key},
            allowed_statuses=(200, 202),
            reject_private_paths=True,
        )
        return status_code, envelope(OWNER, "POST /v1/runs/start", data)

    async def continue_run(
        self,
        run_id: str,
        *,
        user_message: str,
        idempotency_key: str,
        conversation_id: str | None = None,
        organization_mode: str | None = None,
    ) -> tuple[int, dict]:
        clean_run_id = _safe_id(run_id, "run_id")
        if not user_message.strip():
            raise BffError(
                422,
                "web",
                "EMPTY_MESSAGE",
                "continue requires non-empty user_message; implicit replay is forbidden",
            )
        if not idempotency_key.strip():
            raise BffError(422, "web", "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key is required")
        payload: dict[str, Any] = {
            "run_id": clean_run_id,
            "user_message": user_message,
        }
        if conversation_id is not None:
            payload["conversation_id"] = _safe_id(conversation_id, "conversation_id")
        if organization_mode is not None:
            payload["organization_mode"] = organization_mode

        status_code, data = await self._request_json(
            "POST",
            "/v1/runs/continue",
            json_body=payload,
            extra_headers={"Idempotency-Key": idempotency_key},
            allowed_statuses=(200, 202),
            reject_private_paths=True,
        )
        return status_code, envelope(OWNER, "POST /v1/runs/continue", data, run_id=clean_run_id)

    async def run_status(self, run_id: str) -> dict:
        clean_run_id = _safe_id(run_id, "run_id")
        _, data = await self._request_json(
            "GET",
            f"/v1/runs/{quote(clean_run_id, safe='')}",
            allowed_statuses=(200,),
            reject_private_paths=True,
        )
        return envelope(OWNER, "GET /v1/runs/{run_id}", data, run_id=clean_run_id)

    async def interrupt_run(self, run_id: str) -> dict:
        clean_run_id = _safe_id(run_id, "run_id")
        _, data = await self._request_json(
            "POST",
            f"/v1/runs/{quote(clean_run_id, safe='')}/interrupt",
            allowed_statuses=(200,),
            reject_private_paths=True,
        )
        return envelope(OWNER, "POST /v1/runs/{run_id}/interrupt", data, run_id=clean_run_id)

    async def ledger(self, conversation_id: str, *, after_seq: int = 0) -> dict:
        clean_cid = _safe_id(conversation_id, "conversation_id")
        if after_seq < 0:
            raise BffError(422, "web", "INVALID_AFTER_SEQ", "after_seq must be nonnegative")
        _, data = await self._request_json(
            "GET",
            "/v1/ledger",
            params={"conversation_id": clean_cid, "after_seq": str(after_seq)},
            allowed_statuses=(200,),
        )
        conversation = data.get("conversation")
        if isinstance(conversation, dict):
            raw_root = conversation.get("project_root")
            if isinstance(raw_root, str) and raw_root:
                self._prefs().confine(raw_root, "project_root")
            raw_ws = conversation.get("workspace")
            if isinstance(raw_ws, str) and raw_ws:
                self._prefs().confine(raw_ws, "workspace")
        return envelope(OWNER, "GET /v1/ledger", data, conversation_id=clean_cid)

    async def source(
        self,
        *,
        conversation_id: str,
        ref: str,
        offset: int = 0,
        page_size: int | None = None,
    ) -> SourceBytes:
        clean_cid = _safe_id(conversation_id, "conversation_id")
        if offset < 0:
            raise BffError(422, "web", "INVALID_OFFSET", "offset must be nonnegative")
        if page_size is not None and page_size <= 0:
            raise BffError(422, "web", "INVALID_PAGE_SIZE", "page_size must be positive")
        try:
            parsed_ref = json.loads(ref)
        except ValueError:
            raise BffError(422, "web", "INVALID_SOURCE_REF", "ref must be a valid JSON object") from None
        if not isinstance(parsed_ref, dict):
            raise BffError(422, "web", "INVALID_SOURCE_REF", "ref must be a JSON object")

        endpoint = self.endpoint()
        url = endpoint.url.rstrip("/") + "/v1/sources"
        params: dict[str, str] = {
            "conversation_id": clean_cid,
            "ref": json.dumps(parsed_ref, ensure_ascii=False, separators=(",", ":")),
            "offset": str(offset),
        }
        if page_size is not None:
            params["page_size"] = str(page_size)
        try:
            async with httpx2.AsyncClient(
                trust_env=False,
                follow_redirects=False,
                timeout=None,
                transport=self.transport,
                headers={"Authorization": "Bearer " + endpoint.token},
            ) as client:
                response = await client.get(url, params=params)
        except Exception as error:
            raise BffError(
                502,
                "web",
                "RUNNER_UNREACHABLE",
                f"BioHarness Receptor did not answer ({type(error).__name__})",
            ) from None
        body = response.content
        if _reflects(body, endpoint):
            raise BffError(
                502,
                "web",
                "RUNNER_CREDENTIAL_REFLECTED",
                "Receptor source contained a private credential and was withheld",
            )
        if response.status_code != 200:
            raise self._handle_error_body(response.status_code, body, endpoint)
        out_headers: dict[str, str] = {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        }
        for name in _SOURCE_HEADERS:
            value = response.headers.get(name)
            if value is not None:
                if _reflects(value, endpoint):
                    raise BffError(
                        502,
                        "web",
                        "RUNNER_CREDENTIAL_REFLECTED",
                        "Receptor source header contained a private credential and was withheld",
                    )
                out_headers[name] = value
        media_type = _safe_media_type(response.headers.get("content-type"))
        return SourceBytes(content=body, media_type=media_type, headers=out_headers)

    async def open_event_stream(
        self,
        *,
        run_id: str | None = None,
        conversation_id: str | None = None,
        after_seq: int | None = None,
        last_event_id: str | None = None,
    ) -> AsyncIterator[str]:
        if not run_id and not conversation_id:
            raise BffError(422, "web", "STREAM_TARGET_REQUIRED", "run_id or conversation_id is required")
        params: dict[str, str] = {}
        if run_id is not None:
            params["run_id"] = _safe_id(run_id, "run_id")
        if conversation_id is not None:
            params["conversation_id"] = _safe_id(conversation_id, "conversation_id")
        if after_seq is not None:
            if after_seq < 0:
                raise BffError(422, "web", "INVALID_AFTER_SEQ", "after_seq must be nonnegative")
            params["after_seq"] = str(after_seq)

        endpoint = self.endpoint()
        headers = {
            "Authorization": "Bearer " + endpoint.token,
            "Accept": "text/event-stream",
        }
        if last_event_id is not None and last_event_id.strip():
            try:
                parsed_id = int(last_event_id.strip())
                if parsed_id < 0:
                    raise ValueError("negative")
            except ValueError:
                raise BffError(422, "web", "INVALID_LAST_EVENT_ID", "Last-Event-ID must be a nonnegative integer") from None
            headers["Last-Event-ID"] = str(parsed_id)

        url = endpoint.url.rstrip("/") + "/v1/events"
        stack = AsyncExitStack()
        try:
            client = await stack.enter_async_context(
                httpx2.AsyncClient(
                    trust_env=False,
                    follow_redirects=False,
                    timeout=None,
                    transport=self.transport,
                    headers=headers,
                )
            )
            response = await stack.enter_async_context(client.stream("GET", url, params=params))
        except Exception as error:
            await stack.aclose()
            raise BffError(
                502,
                "web",
                "RUNNER_UNREACHABLE",
                f"BioHarness Receptor did not answer ({type(error).__name__})",
            ) from None

        if response.status_code != 200:
            try:
                body = await response.aread()
            finally:
                await stack.aclose()
            raise self._handle_error_body(response.status_code, body, endpoint)

        async def _relay() -> AsyncIterator[str]:
            try:
                async for line in response.aiter_lines():
                    if _reflects(line, endpoint):
                        err = json.dumps(
                            {
                                "origin": "web",
                                "code": "RUNNER_CREDENTIAL_REFLECTED",
                                "message": "Receptor event stream contained a private credential and was closed",
                            },
                            ensure_ascii=False,
                        )
                        yield f"event: error\ndata: {err}\n\n"
                        return
                    yield line + "\n"
            finally:
                # Downstream browser disconnect closes only the SSE subscription;
                # it never calls Receptor interrupt or cancels the background run.
                await stack.aclose()

        return _relay()
