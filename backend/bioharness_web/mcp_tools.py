"""Explicitly configured public MCP tools.

Legacy stdio is retained for unmigrated workspaces. A managed workspace
uses its installed HTTP Hub and one native MCP session per model run.
Never reconnect a live run to a replacement generation or replay a call.
"""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from dataclasses import dataclass
import json
from typing import Any, Sequence

import httpx2
from mcp import ClientSession, types
from mcp.client import Client
from mcp.client.streamable_http import streamable_http_client
from mcp.client.stdio import StdioServerParameters

from .cli import ToolError, _child_env
from .settings import HubEndpoint

MAX_RESULT_CHARS = 60_000


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    schema: dict[str, Any]
    # MCP readOnlyHint is advisory, not proof; delegation ALSO requires a pinned
    # admin-reviewed server/name/contract fingerprint. Missing annotations fail closed.
    read_only_hint: bool = False
    destructive_hint: bool = False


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
        trust_env=False, follow_redirects=False, timeout=httpx2.Timeout(None),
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
        self.consumer_identity: tuple[str, str] | None = None
        self.identity_observed = False
        self.tool_identities: dict[str, dict] = {}
        self.tool_identity_observed = False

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

    async def open(self, timeout: float | None = None):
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


def _execution_meta(route: Route) -> dict | None:
    endpoint = _endpoint(route)
    if endpoint is None or endpoint.execution_node is None:
        return None
    return {"bioharness/execution": {"node_id": endpoint.execution_node,
                                     "canonical_path": endpoint.execution_path}}


def _check_execution(route: Route, meta) -> None:
    expected = _execution_meta(route)
    if expected is not None and (meta or {}).get("bioharness/execution") != expected["bioharness/execution"]:
        raise ToolError("TOOL_CONTRACT_CHANGED", "Hub did not confirm the actual execution directory")


def _check_hub_identity(route: Route, meta):
    _check_execution(route, meta)
    endpoint = _endpoint(route)
    if endpoint is None or endpoint.manager_workspace_id is None:
        return None
    identity = (meta or {}).get("bioharness/hub")
    try:
        from .module_bindings import HubSessionIdentity
        parsed = HubSessionIdentity.model_validate(identity)
    except (TypeError, ValueError):
        raise ToolError("TOOL_CONTRACT_CHANGED", "Hub workspace or Consumer identity is unavailable") from None
    if parsed.workspace_id != endpoint.manager_workspace_id:
        raise ToolError("TOOL_CONTRACT_CHANGED", "Hub workspace identity or generation is unavailable")
    if isinstance(route, PinnedHub):
        if route.generation is not None and route.generation != parsed.generation:
            raise ToolError("TOOL_CONTRACT_CHANGED", "Hub generation changed; reconnect in a new run")
        consumer_identity = ((parsed.consumer_id, parsed.profile_role)
                             if parsed.consumer_id is not None else None)
        if route.identity_observed and route.consumer_identity != consumer_identity:
            raise ToolError("TOOL_CONTRACT_CHANGED", "Hub Consumer identity changed; reconnect in a new run")
        route.consumer_identity = consumer_identity
        route.identity_observed = True
        route.generation = parsed.generation
    return parsed


async def _specs(client, route: Route, identity_observed: list | None = None,
                 tool_identities_observed: dict | None = None) -> list[ToolSpec]:
    # Follow all official MCP pages; only reject an actual repeated cursor.
    # No artificial page count or discovery-result quota.
    cursor = None
    seen = set()
    specs = []
    tool_identities = {}
    session_identity = None
    identity_seen = False
    while True:
        if isinstance(client, ClientSession):
            metadata = _execution_meta(route)
            params = (types.PaginatedRequestParams.model_validate({"cursor": cursor, "_meta": metadata})
                      if cursor or metadata is not None else None)
            result = await client.list_tools(params=params)
        else:
            result = await client.list_tools(cursor=cursor) if cursor else await client.list_tools()
        identity = _check_hub_identity(route, result.meta)
        if identity is not None:
            if identity_seen and identity != session_identity:
                raise ToolError("TOOL_CONTRACT_CHANGED",
                                "Hub workspace or Consumer identity changed during tool discovery")
            session_identity = identity
            identity_seen = True
            if identity_observed is not None:
                identity_observed.append(identity)
        raw_tool_identities = (result.meta or {}).get("bioharness/tool-identities")
        endpoint = _endpoint(route)
        if (endpoint is not None and endpoint.manager_workspace_id is not None
                and raw_tool_identities is None):
            raise ToolError("TOOL_CONTRACT_CHANGED", "Hub tool identity map is unavailable")
        if raw_tool_identities is not None:
            if not isinstance(raw_tool_identities, dict):
                raise ToolError("TOOL_CONTRACT_CHANGED", "Hub tool identity map is invalid")
            from .module_bindings import HubInvocationIdentity
            for tool_name, raw_identity in raw_tool_identities.items():
                if not isinstance(tool_name, str) or not tool_name or not isinstance(raw_identity, dict):
                    raise ToolError("TOOL_CONTRACT_CHANGED", "Hub tool identity entry is invalid")
                try:
                    parsed = HubInvocationIdentity.model_validate(raw_identity)
                except ValueError:
                    raise ToolError("TOOL_CONTRACT_CHANGED", "Hub tool identity entry is invalid") from None
                if identity is not None and (
                        parsed.identity_schema_version != identity.identity_schema_version
                        or parsed.workspace_id != identity.workspace_id
                        or parsed.generation != identity.generation
                        or parsed.consumer_id != identity.consumer_id
                        or parsed.profile_role != identity.profile_role):
                    raise ToolError("TOOL_CONTRACT_CHANGED", "Hub tool identity differs from its Consumer session")
                previous = tool_identities.get(tool_name)
                if previous is not None and previous != raw_identity:
                    raise ToolError("TOOL_CONTRACT_CHANGED", "Hub tool identity changed during pagination")
                tool_identities[tool_name] = dict(raw_identity)
        specs.extend(_tool_spec(tool) for tool in result.tools)
        cursor = result.next_cursor
        if not cursor:
            names = {spec.name for spec in specs}
            if set(tool_identities) - names:
                raise ToolError("TOOL_CONTRACT_CHANGED", "Hub advertised identity for an undiscovered tool")
            if tool_identities_observed is not None:
                tool_identities_observed.update(tool_identities)
            return specs
        if cursor in seen:
            raise ToolError("TOOL_UNAVAILABLE", "MCP returned a repeated pagination cursor")
        seen.add(cursor)


async def list_tools(argv: Route, *, timeout: float | None = None,
                     env_passthrough: Sequence[str] = (), cwd: str | None = None) -> list[ToolSpec]:
    async def ask() -> list[ToolSpec]:
        tool_identities = {}
        async def discover(client):
            return await _specs(client, argv, tool_identities_observed=tool_identities)
        specs = await _with_client(argv, env_passthrough, cwd, discover)
        if isinstance(argv, PinnedHub):
            argv.tool_identities = tool_identities
            argv.tool_identity_observed = True
        token = _token(argv)
        if token and any(token in json.dumps(vars(s), ensure_ascii=False, default=str) for s in specs):
            raise ToolError("TOOL_UNAVAILABLE", "Tool metadata contains a private credential")
        return specs
    try:
        return await ask()
    except ToolError:
        raise
    except Exception as error:
        raise ToolError("TOOL_UNAVAILABLE",
                        f"{_label(argv)} could not be asked for its tools "
                        f"({type(error).__name__})") from None


async def call_tool(argv: Route, name: str, arguments: dict[str, Any], *, timeout: float | None,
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
        listed_identities = []
        listed_tool_identities = {}
        if expected is not None or managed:
            matches = [tool for tool in await _specs(
                client, argv, listed_identities, listed_tool_identities) if tool.name == name]
            if (len(matches) != 1 or (expected is not None and matches[0] != expected)
                    or (reviewed_spec is not None
                        and (not matches[0].read_only_hint or matches[0].destructive_hint))):
                raise ToolError("TOOL_CONTRACT_CHANGED",
                                "The pinned tool contract changed or is not available; nothing was called.")
        metadata = dict(_execution_meta(argv) or {})
        expected_tool_identity = listed_tool_identities.get(name)
        if isinstance(argv, PinnedHub) and argv.tool_identity_observed:
            pinned_identity = argv.tool_identities.get(name)
            if pinned_identity != expected_tool_identity:
                raise ToolError("TOOL_CONTRACT_CHANGED",
                                "The Hub tool release identity changed during this run; nothing was called.")
            expected_tool_identity = pinned_identity
        if expected_tool_identity is not None:
            # Hub checks this exact discovered identity before dispatch. Do not
            # synthesize a partial identity or infer one from the tool name.
            metadata["bioharness/expected-tool-identity"] = expected_tool_identity
        result = (await client.call_tool(name, arguments, meta=metadata)
                  if metadata else await client.call_tool(name, arguments))
        if not result.is_error:
            try:
                _check_execution(argv, result.meta)
            except ToolError:
                raise ToolError("TOOL_FAILED", "Tool returned without the expected execution receipt; outcome may be unknown") from None
        texts = [item.text for item in result.content if getattr(item, "type", "") == "text"]
        other = [getattr(item, "type", "unknown") for item in result.content
                 if getattr(item, "type", "") != "text"]
        text = _scrub("\n".join(texts), _token(argv))
        answer: dict[str, Any] = {"is_error": bool(result.is_error), "text": text}
        if other:
            answer["non_text_content_not_shown"] = other
        if result.structured_content is not None:
            answer["structured_content"] = _scrub(result.structured_content, _token(argv))
        if managed and not result.is_error:
            # The successful result itself carries the Hub-owned exact
            # route identity. Do not attribute old/unidentified tool calls.
            identity = (result.meta or {}).get("bioharness/hub")
            if expected_tool_identity is not None and not isinstance(identity, dict):
                answer["hub_identity_unverified"] = (
                    "The Hub omitted the identity for this tool; release attribution was omitted.")
            if isinstance(identity, dict):
                from .module_bindings import HubInvocationIdentity
                try:
                    binding = HubInvocationIdentity.model_validate(identity)
                    consumer_identity = ((binding.consumer_id, binding.profile_role)
                                         if binding.consumer_id is not None else None)
                    listing_matches = (not listed_identities or (
                        binding.identity_schema_version == listed_identities[-1].identity_schema_version
                        and binding.generation == listed_identities[-1].generation
                        and binding.consumer_id == listed_identities[-1].consumer_id
                        and binding.profile_role == listed_identities[-1].profile_role))
                    pinned_matches = (not isinstance(argv, PinnedHub) or (
                        binding.generation == argv.generation
                        and (not argv.identity_observed
                             or consumer_identity == argv.consumer_identity)))
                    advertised_matches = (expected_tool_identity is not None
                                          and identity == expected_tool_identity)
                    if (binding.workspace_id == endpoint.manager_workspace_id
                            and listing_matches and pinned_matches and advertised_matches):
                        answer["hub_binding"] = binding.ledger_binding()
                        answer["hub_identity"] = binding.model_dump(exclude_none=True)
                    else:
                        answer["hub_identity_unverified"] = (
                            "The Hub did not confirm the exact identity advertised for this tool; "
                            "release attribution was omitted.")
                except ValueError:
                    if expected_tool_identity is not None:
                        answer["hub_identity_unverified"] = (
                            "The Hub returned an invalid tool identity; release attribution was omitted.")
        return answer
    try:
        return await _with_client(argv, env_passthrough, cwd, ask)
    except ToolError:
        raise
    except Exception as error:
        raise ToolError("TOOL_FAILED", f"{name} could not be called ({type(error).__name__})") from None

async def read_json_object(endpoint: HubEndpoint, name: str, arguments: dict[str, Any],
                           *, timeout: float | None, max_bytes: int | None) -> dict:
    """Return a complete owner projection with exact contract and credential checks."""
    async def read(client):
        tool_identities = {}
        matches = [s for s in await _specs(
            client, endpoint, tool_identities_observed=tool_identities) if s.name == name]
        if len(matches) != 1 or not matches[0].read_only_hint or matches[0].destructive_hint:
            raise ToolError("TOOL_UNAVAILABLE", "The selected read-only projection is unavailable")
        expected_identity = tool_identities.get(name)
        if endpoint.manager_workspace_id is not None and expected_identity is None:
            raise ToolError("TOOL_CONTRACT_CHANGED",
                            "The Hub did not advertise an exact identity for this projection")
        metadata = dict(_execution_meta(endpoint) or {})
        if expected_identity is not None:
            metadata["bioharness/expected-tool-identity"] = expected_identity
        result = (await client.call_tool(name, arguments, meta=metadata)
                  if metadata else await client.call_tool(name, arguments))
        if not result.is_error:
            _check_execution(endpoint, result.meta)
            if expected_identity is not None and (result.meta or {}).get("bioharness/hub") != expected_identity:
                raise ToolError("TOOL_CONTRACT_CHANGED",
                                "The Hub returned a different identity for this projection")
        raw = result.structured_content
        if raw is None:
            texts = [i.text for i in result.content if getattr(i, "type", "") == "text"]
            if len(texts) != 1:
                raise ToolError("TOOL_BAD_OUTPUT", "Owner projection is missing or ambiguous")
            raw = json.loads(texts[0])
        if not isinstance(raw, dict):
            raise ToolError("TOOL_BAD_OUTPUT", "Owner projection is not an object")
        encoded = json.dumps(raw, ensure_ascii=False).encode("utf-8")
        if any(t and t.encode() in encoded for t in (endpoint.token, endpoint.management_token)):
            raise ToolError("TOOL_BAD_OUTPUT", "Owner projection contains a private credential")
        if result.is_error and raw.get("ok") is not False:
            raise ToolError("TOOL_FAILED", "Owner projection failed")
        return raw
    try:
        return await _with_client(endpoint, (), None, read)
    except ToolError:
        raise
    except Exception:
        raise ToolError("TOOL_UNAVAILABLE", "The workspace owner projection is unavailable") from None
