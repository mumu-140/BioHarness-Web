"""Hub HTTP read adapter: ``tools/list`` and the four management reads.

Answers pass through verbatim: Web neither re-validates Hub identities nor
re-interprets bindings (roadmap §2.5, D-7). ``core-config`` is the Hub's own
path/present/sha256 answer; the file it names is not opened here. The Hub is
the operator-configured endpoint of a Web workspace (``Settings.module_hub``);
its credentials never leave the server and an answer that reflects one is refused.
"""
from __future__ import annotations

import json
from typing import Any

import httpx2

from ..mcp_tools import PinnedHub
from ..settings import HubEndpoint, Settings
from .common import BffError, envelope

OWNER = "modules-hub"
MANAGEMENT = {
    "status": "/management/v1/status",
    "probe": "/management/v1/probe",
    "cli-bindings": "/management/v1/cli-bindings",
    "core-config": "/management/v1/core-config",
}


def _reflects(body: bytes | str, endpoint: HubEndpoint) -> bool:
    text = body if isinstance(body, str) else body.decode("utf-8", "replace")
    return any(secret and secret in text for secret in (endpoint.token, endpoint.management_token))


class HubReader:
    def __init__(self, settings: Settings, transport: Any = None):
        self.settings = settings
        self.transport = transport  # tests only: an httpx2 transport for management reads

    def endpoint(self, workspace_id: str) -> HubEndpoint:
        try:
            workspace = self.settings.workspace(workspace_id)
        except KeyError:
            raise BffError(404, "web", "WORKSPACE_UNKNOWN", "unknown workspace") from None
        endpoint = self.settings.module_hub(workspace)
        if endpoint is None:
            raise BffError(503, "web", "HUB_UNCONFIGURED", "this workspace has no configured Modules Hub")
        return endpoint

    async def management(self, workspace_id: str, view: str) -> dict:
        endpoint = self.endpoint(workspace_id)
        if endpoint.management_token is None:
            raise BffError(503, "web", "MANAGER_UNCONFIGURED",
                           "this workspace's Hub has no management credential configured")
        path = MANAGEMENT[view]
        url = endpoint.url.removesuffix("/mcp") + path
        try:
            async with httpx2.AsyncClient(trust_env=False, follow_redirects=False, timeout=None,
                                          transport=self.transport,
                                          headers={"Authorization": "Bearer " + endpoint.management_token}) as client:
                response = await client.get(url)
        except Exception as error:
            raise BffError(502, "web", "HUB_UNREACHABLE",
                           f"the Modules Hub did not answer ({type(error).__name__})") from None
        body = response.content
        if _reflects(body, endpoint):
            raise BffError(502, "web", "HUB_CREDENTIAL_REFLECTED",
                           "the Hub answer contained a private credential and was withheld")
        try:
            data = json.loads(body)
        except ValueError:
            data = None
        if response.status_code != 200:
            owner = data if data is not None else body.decode("utf-8", "replace")
            raise BffError(response.status_code if response.status_code >= 400 else 502, OWNER,
                           "HUB_REFUSED", f"the Hub answered {response.status_code}", owner=owner)
        if data is None:
            raise BffError(502, "web", "HUB_BAD_OUTPUT", "the Hub answer was not JSON")
        return envelope(OWNER, "GET " + path, data, workspace=workspace_id)

    async def catalog(self, workspace_id: str) -> dict:
        """Every ``tools/list`` page, each as the Hub returned it (including ``_meta``)."""
        endpoint = self.endpoint(workspace_id)
        meta = None
        if endpoint.execution_node is not None:  # a shared Hub needs the execution directory
            meta = {"bioharness/execution": {"node_id": endpoint.execution_node,
                                             "canonical_path": endpoint.execution_path}}
        hub = PinnedHub(endpoint)
        pages: list[dict] = []
        try:
            await hub.open()

            async def ask(cursor):
                from mcp import types
                params = (types.PaginatedRequestParams.model_validate({"cursor": cursor, "_meta": meta})
                          if cursor or meta is not None else None)
                return await hub.request(lambda session: session.list_tools(params=params))

            cursor, seen = None, set()
            while True:
                result = await ask(cursor)
                pages.append(result.model_dump(mode="json", by_alias=True, exclude_none=True))
                cursor = result.next_cursor
                if not cursor:
                    break
                if cursor in seen:
                    raise BffError(502, OWNER, "HUB_REPEATED_CURSOR", "the Hub repeated a pagination cursor")
                seen.add(cursor)
        except BffError:
            raise
        except Exception as error:
            raise BffError(502, "web", "HUB_UNREACHABLE",
                           f"the Modules Hub did not list its tools ({type(error).__name__})") from None
        finally:
            await hub.close()
        if _reflects(json.dumps(pages, ensure_ascii=False), endpoint):
            raise BffError(502, "web", "HUB_CREDENTIAL_REFLECTED",
                           "the Hub answer contained a private credential and was withheld")
        return envelope(OWNER, "POST /mcp tools/list", {"pages": pages}, workspace=workspace_id)
