import asyncio
import json

import pytest

from bioharness_web import mcp_tools, capabilities
from bioharness_web.cli import ToolError
from bioharness_web.settings import HubEndpoint, Settings, Workspace
from support.hub_fixture import free_port, http_hub, TOKEN


def settings_for(tmp_path, endpoint, **kwargs):
    a = tmp_path / "a"
    b = tmp_path / "b"
    a.mkdir(exist_ok=True)
    b.mkdir(exist_ok=True)
    return Settings(service_id="test", access_token="0123456789abcdef",
                    workspaces={"a": Workspace("a", a, (a,)), "b": Workspace("b", b, (b,))},
                    module_hubs={"a": endpoint}, mcp_servers={"legacy": ("not-a-real-command",)},
                    managed_stdio_servers=("legacy",), **kwargs)


def test_workspace_hub_config_is_explicit_and_credentials_external(tmp_path):
    ws = tmp_path / "workspace"
    ws.mkdir()
    token = tmp_path / "token"
    token.write_text(TOKEN)
    token.chmod(0o600)
    raw = {"BIOHARNESS_WEB_WORKSPACES": json.dumps({"a": str(ws)}),
           "BIOHARNESS_WEB_ACCESS_TOKEN": "0123456789abcdef",
           "BIOHARNESS_WEB_MODULE_HUBS": json.dumps({"a": {
               "url": "http://127.0.0.1:27861/mcp", "token_file": str(token)}})}
    s = Settings.from_env(raw)
    assert list(s.module_servers(s.workspaces["a"])) == ["bioharness-modules"]
    assert TOKEN not in repr(s)
    for url in ("https://127.0.0.1:27861/mcp", "http://example.org:27861/mcp",
                "http://127.0.0.1:27861/mcp?token=bad", "http://127.0.0.1:27861/other"):
        with pytest.raises(ValueError):
            HubEndpoint(url, TOKEN)
    token.chmod(0o644)
    with pytest.raises(ValueError, match="MODULE_HUBS"):
        Settings.from_env(raw)
    token.chmod(0o600)
    inside = ws / "token"
    inside.write_text(TOKEN)
    inside.chmod(0o600)
    raw["BIOHARNESS_WEB_MODULE_HUBS"] = json.dumps({"a": {
        "url": "http://127.0.0.1:27861/mcp", "token_file": str(inside)}})
    with pytest.raises(ValueError, match="MODULE_HUBS"):
        Settings.from_env(raw)


async def test_http_session_is_shared_and_no_legacy_fallback(tmp_path):
    trace = tmp_path / "trace.jsonl"
    with http_hub(trace) as endpoint:
        s = settings_for(tmp_path, endpoint)
        assert s.module_servers(s.workspaces["b"]) == s.mcp_servers
        assert set(s.module_servers(s.workspaces["a"])) == {"bioharness-modules"}
        route = mcp_tools.PinnedHub(endpoint)
        await route.open(timeout=5)
        try:
            specs = await mcp_tools.list_tools(route, timeout=5)
            spec = next(x for x in specs if x.name == "structured")
            results = await asyncio.gather(*[
                mcp_tools.call_tool(route, "structured", {}, timeout=8, expected_spec=spec)
                for _ in range(3)])
            assert all(not x["is_error"] and x["structured_content"]["candidate"]["id"] == "m1" for x in results)
            with pytest.raises(ToolError):
                await mcp_tools.call_tool(route, "big", {}, timeout=5, reviewed_spec=spec)
        finally:
            await route.close()
        rows = [json.loads(x) for x in trace.read_text().splitlines()]
        assert len([r for r in rows if r.get("tool") == "structured"]) == 3
        assert len({r["session"] for r in rows if r.get("session")}) == 1
        assert not [r for r in rows if r.get("tool") == "big"]
        c = await capabilities.discover_mcp_servers(s, s.workspaces["a"], probe=True)
        assert c["bioharness-modules"]["installed"] is None
        assert c["bioharness-modules"]["callable"] is True
        assert c["bioharness-modules"]["transport"] == "streamable-http"
        assert "legacy" not in c
    c = await capabilities.discover_mcp_servers(s, s.workspaces["a"], probe=True)
    assert c["bioharness-modules"]["callable"] is False and "legacy" not in c


async def test_old_run_cannot_use_restarted_hub_even_with_same_endpoint_and_token(tmp_path):
    port = free_port()
    first = tmp_path / "first.jsonl"
    second = tmp_path / "second.jsonl"
    route = None
    try:
        with http_hub(first, port) as endpoint:
            route = mcp_tools.PinnedHub(endpoint)
            await route.open(timeout=5)
            spec = next(t for t in await mcp_tools.list_tools(route, timeout=5) if t.name == "structured")
            assert not (await mcp_tools.call_tool(route, spec.name, {}, timeout=5, expected_spec=spec))["is_error"]
        with http_hub(second, port):
            with pytest.raises(ToolError):
                await mcp_tools.call_tool(route, spec.name, {}, timeout=5, expected_spec=spec)
            rows = [json.loads(x) for x in second.read_text().splitlines()] if second.exists() else []
            assert not [x for x in rows if x.get("tool")]
            # A new session is explicitly created only for a new run/read.
            assert not (await mcp_tools.call_tool(endpoint, spec.name, {}, timeout=5))["is_error"]
    finally:
        if route is not None:
            await route.close()
