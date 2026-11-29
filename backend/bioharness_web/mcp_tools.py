"""Explicitly configured public MCP tools.

Legacy stdio is retained for unmigrated workspaces. A managed workspace
uses its installed HTTP Hub and one native MCP session per model run.
Never reconnect a live run to a replacement generation or replay a call.
"""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import json
from typing import Any, Sequence

import httpx2
from mcp import ClientSession, types
from mcp.client import Client
from mcp.client.streamable_http import streamable_http_client
from mcp.client.stdio import StdioServerParameters

from .cli import ToolError, _child_env
from .ledger import bounded
from .provider import ToolSpec
from .settings import HubEndpoint

MAX_RESULT_CHARS = 60_000


def _parameters(argv: Sequence[str], env_passthrough: Sequence[str], cwd: str | None) -> StdioServerParameters:
    return StdioServerParameters(command=argv[0], args=list(argv[1:]), env=_child_env(env_passthrough), cwd=cwd)


def _tool_spec(tool: Any) -> ToolSpec:
    annotations = getattr(tool, "annotations", None)
    return ToolSpec(tool.name, tool.description or "",
                    dict(tool.input_schema or {"type": "object", "properties": {}}),
                    read_only_hint=getattr(annotations, "read_only_hint", None) is True,
                    destructive_hint=getattr(annotations, "destructive_hint", None) is True)


@asynccontextmanager
async def _http_session(endpoint: HubEndpoint):
    # Reuse the SDK's stateful Streamable HTTP session, with no proxy,
    # redirects, model-provided URL or authentication fallback.
    async with httpx2.AsyncClient(
        headers={"Authorization": "Bearer " + endpoint.token},
        trust_env=False, follow_redirects=False, timeout=httpx2.Timeout(600.0, connect=10.0),
    ) as http:
        async with streamable_http_client(endpoint.url, http_client=http) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                yield session


class PinnedHub:
    """One SDK session owned by a separate asyncio task for one model run.

    The owner isolates SDK background-transport failure from Core's workflow.
    Parent and native subagents share this session. It is never re-opened on
    failure; the next run must discover the current binding again.
    """

    def __init__(self, endpoint: HubEndpoint):
        self.endpoint = endpoint
        self._ready = asyncio.Event()
        self._stop = asyncio.Event()
        self._session: ClientSession | None = None
        self._owner: asyncio.Task | None = None
        self.generation: int | None = None

    async def _own(self):
        try:
            async with _http_session(self.endpoint) as session:
                self._session = session
                self._ready.set()
                await self._stop.wait()
        except asyncio.CancelledError:
            raise
        except Exception:
            # Optional Module transport failure cannot cancel the Core run.
            pass
        finally:
            self._session = None
            self._ready.set()

    async def open(self, timeout: float = 30.0):
        if self._owner is not None:
            raise RuntimeError("A run Hub session cannot be reopened")
        self._owner = asyncio.create_task(self._own())
        try:
            await asyncio.wait_for(self._ready.wait(), timeout)
            if self._session is None or self._owner.done():
                raise ToolError("TOOL_UNAVAILABLE", "The configured workspace Hub is unavailable")
        except BaseException:
            await self.close()
            raise
        return self

    async def request(self, operation):
        session, owner = self._session, self._owner
        if session is None or owner is None or owner.done() or self._stop.is_set():
            raise ToolError("TOOL_UNAVAILABLE", "The run's Hub session is no longer available")
        task = asyncio.create_task(operation(session))
        try:
            done, _ = await asyncio.wait((task, owner), return_when=asyncio.FIRST_COMPLETED)
            if task in done:
                return task.result()
            raise ToolError("TOOL_FAILED", "The run's Hub session ended; tool outcome may be unknown")
        finally:
            if not task.done():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)

    async def close(self):
        self._stop.set()
        if self._owner is not None:
            done, _ = await asyncio.wait((self._owner,), timeout=5.0)
            if not done:
                self._owner.cancel()
            await asyncio.gather(self._owner, return_exceptions=True)


Route = Sequence[str] | HubEndpoint | PinnedHub


def _label(route: Route) -> str:
    return "workspace Modules Hub" if isinstance(route, (HubEndpoint, PinnedHub)) else route[0].rsplit("/", 1)[-1]


def _token(route: Route) -> str | None:
    return route.endpoint.token if isinstance(route, PinnedHub) else route.token if isinstance(route, HubEndpoint) else None


def _scrub(value: Any, token: str | None) -> Any:
    if not token:
        return value
    if isinstance(value, str):
        return value.replace(token, "[credential removed by host]")
    if isinstance(value, list):
        return [_scrub(v, token) for v in value]
    if isinstance(value, dict):
        return {_scrub(k, token): _scrub(v, token) for k, v in value.items()}
    return value


async def _with_client(route: Route, env_passthrough, cwd, operation):
    if isinstance(route, PinnedHub):
        return await route.request(operation)
    if isinstance(route, HubEndpoint):
        async with _http_session(route) as session:
            return await operation(session)
    async with Client(_parameters(route, env_passthrough, cwd)) as client:
        return await operation(client)


def _endpoint(route: Route) -> HubEndpoint | None:
    return route.endpoint if isinstance(route, PinnedHub) else route if isinstance(route, HubEndpoint) else None


def _check_hub_identity(route: Route, meta) -> int | None:
    endpoint = _endpoint(route)
    if endpoint is None or endpoint.manager_workspace_id is None:
        return None
    identity = (meta or {}).get("bioharness/hub")
    if (not isinstance(identity, dict)
            or identity.get("workspace_id") != endpoint.manager_workspace_id
            or type(identity.get("generation")) is not int
            or identity["generation"] < 0):
        raise ToolError("TOOL_CONTRACT_CHANGED", "Hub workspace identity or generation is unavailable")
    generation = identity["generation"]
    if isinstance(route, PinnedHub):
        if route.generation is not None and route.generation != generation:
            raise ToolError("TOOL_CONTRACT_CHANGED", "Hub generation changed; reconnect in a new run")
        route.generation = generation
    return generation


async def _specs(client, route: Route) -> list[ToolSpec]:
    # Official MCP pagination. Bound the complete discovery in the caller,
    # rejecting a malformed/repeated cursor rather than hanging or guessing.
    cursor = None
    seen = set()
    specs = []
    for _ in range(128):
        if isinstance(client, ClientSession):
            result = await client.list_tools(params=types.PaginatedRequestParams(cursor=cursor) if cursor else None)
        else:
            result = await client.list_tools(cursor=cursor) if cursor else await client.list_tools()
        _check_hub_identity(route, result.meta)
        specs.extend(_tool_spec(tool) for tool in result.tools)
        cursor = result.next_cursor
        if not cursor:
            return specs
        if cursor in seen:
            break
        seen.add(cursor)
    raise ToolError("TOOL_UNAVAILABLE", "MCP tool discovery did not complete")


async def list_tools(argv: Route, *, timeout: float = 30.0,
                     env_passthrough: Sequence[str] = (), cwd: str | None = None) -> list[ToolSpec]:
    async def ask() -> list[ToolSpec]:
        async def discover(client):
            return await _specs(client, argv)
        specs = await _with_client(argv, env_passthrough, cwd, discover)
        token = _token(argv)
        if token and any(token in json.dumps(vars(s), ensure_ascii=False, default=str) for s in specs):
            raise ToolError("TOOL_UNAVAILABLE", "Tool metadata contains a private credential")
        return specs
    try:
        return await asyncio.wait_for(ask(), timeout)
    except asyncio.TimeoutError:
        raise ToolError("TOOL_TIMEOUT", f"{_label(argv)} did not list its tools in time") from None
    except ToolError:
        raise
    except Exception as error:
        raise ToolError("TOOL_UNAVAILABLE",
                        f"{_label(argv)} could not be asked for its tools "
                        f"({type(error).__name__})") from None


async def call_tool(argv: Route, name: str, arguments: dict[str, Any], *, timeout: float,
                    env_passthrough: Sequence[str] = (), cwd: str | None = None,
                    reviewed_spec: ToolSpec | None = None,
                    expected_spec: ToolSpec | None = None) -> dict[str, Any]:
    """Preserve the public result; recheck a pinned tool before dispatch.

    A reviewed delegate must still be read-only; an ordinary parent may
    legitimately call a mutating tool offered by the bound Module.
    """
    async def ask(client) -> dict[str, Any]:
        expected = reviewed_spec if reviewed_spec is not None else expected_spec
        endpoint = _endpoint(argv)
        managed = endpoint is not None and endpoint.manager_workspace_id is not None
        if expected is not None or managed:
            matches = [tool for tool in await _specs(client, argv) if tool.name == name]
            if (len(matches) != 1 or (expected is not None and matches[0] != expected)
                    or (reviewed_spec is not None
                        and (not matches[0].read_only_hint or matches[0].destructive_hint))):
                raise ToolError("TOOL_CONTRACT_CHANGED",
                                "The pinned tool contract changed or is not available; nothing was called.")
        result = await client.call_tool(name, arguments)
        texts = [item.text for item in result.content if getattr(item, "type", "") == "text"]
        other = [getattr(item, "type", "unknown") for item in result.content
                 if getattr(item, "type", "") != "text"]
        text = _scrub("\n".join(texts), _token(argv))
        answer: dict[str, Any] = {"is_error": bool(result.is_error), "text": text[:MAX_RESULT_CHARS]}
        if len(text) > MAX_RESULT_CHARS:
            answer["truncated_characters"] = len(text) - MAX_RESULT_CHARS
        if other:
            answer["non_text_content_not_shown"] = other
        if result.structured_content is not None:
            answer["structured_content"] = bounded(_scrub(result.structured_content, _token(argv)))
        if managed and not result.is_error:
            # The successful result itself carries the Hub-owned exact
            # route identity. Do not attribute old/unidentified tool calls.
            identity = (result.meta or {}).get("bioharness/hub")
            if isinstance(identity, dict):
                from .module_bindings import InvocationBinding
                try:
                    binding = InvocationBinding.model_validate(identity)
                    if (binding.workspace_id == endpoint.manager_workspace_id
                            and (not isinstance(argv, PinnedHub) or binding.generation == argv.generation)):
                        answer["hub_binding"] = binding.model_dump()
                except ValueError:
                    pass  # execution observed, exact installation attribution unavailable
        return answer
    try:
        return await asyncio.wait_for(_with_client(argv, env_passthrough, cwd, ask), timeout)
    except asyncio.TimeoutError:
        raise ToolError("TOOL_TIMEOUT", f"{name} did not answer in time") from None
    except ToolError:
        raise
    except Exception as error:
        raise ToolError("TOOL_FAILED", f"{name} could not be called ({type(error).__name__})") from None

async def read_json_object(endpoint: HubEndpoint, name: str, arguments: dict[str, Any],
                           *, timeout: float, max_bytes: int) -> dict:
    """Full bounded owner projection, separate from the model's excerpt budget."""
    async def read(client):
        matches = [s for s in await _specs(client, endpoint) if s.name == name]
        if len(matches) != 1 or not matches[0].read_only_hint or matches[0].destructive_hint:
            raise ToolError("TOOL_UNAVAILABLE", "The selected read-only projection is unavailable")
        result = await client.call_tool(name, arguments)
        raw = result.structured_content
        if raw is None:
            texts = [i.text for i in result.content if getattr(i, "type", "") == "text"]
            if len(texts) != 1 or len(texts[0].encode("utf-8")) > max_bytes:
                raise ToolError("TOOL_BAD_OUTPUT", "Owner projection is missing or exceeds the read bound")
            raw = json.loads(texts[0])
        if not isinstance(raw, dict):
            raise ToolError("TOOL_BAD_OUTPUT", "Owner projection is not an object")
        encoded = json.dumps(raw, ensure_ascii=False).encode("utf-8")
        if len(encoded) > max_bytes:
            raise ToolError("TOOL_OUTPUT_TOO_LARGE", "Owner projection exceeds the read bound")
        if any(t and t.encode() in encoded for t in (endpoint.token, endpoint.management_token)):
            raise ToolError("TOOL_BAD_OUTPUT", "Owner projection contains a private credential")
        if result.is_error and raw.get("ok") is not False:
            raise ToolError("TOOL_FAILED", "Owner projection failed")
        return raw
    try:
        return await asyncio.wait_for(_with_client(endpoint, (), None, read), timeout)
    except ToolError:
        raise
    except Exception:
        raise ToolError("TOOL_UNAVAILABLE", "The workspace owner projection is unavailable") from None
