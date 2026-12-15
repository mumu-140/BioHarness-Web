"""Thin read-only Receptor status proxy (GET /v1/info) with D-9 browser projection.

Web never runs the model loop, dispatches tools, or keeps a second ledger.
This adapter only proxies Receptor's public ``GET /v1/info`` endpoint when an
operator-configured loopback Receptor is present, withholding credentials and
failing closed if any host path appears in the browser-safe projection.
"""
from __future__ import annotations

import json
import re
from typing import Any

import httpx2

from ..settings import ReceptorEndpoint, Settings
from .common import BffError, content_sha256, envelope

OWNER = "bioharness-receptor"
_PATH = re.compile(
    r"(?:^|[\s\"'=(:])(?:/(?!/)[A-Za-z0-9_.~][^\s\"'<>]*|[A-Za-z]:[\\/][^\s\"'<>]+)|\bfile:/+[^\s\"'<>]+"
)
_ROUTE_PUBLIC = frozenset(("name", "protocol", "model"))
_TOOLS_PUBLIC = frozenset(("core", "hub", "direct"))


def _reflects(body: bytes | str, endpoint: ReceptorEndpoint) -> bool:
    text = body if isinstance(body, str) else body.decode("utf-8", "replace")
    return bool(endpoint.token and endpoint.token in text)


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
    def __init__(self, settings: Settings, transport: Any = None):
        self.settings = settings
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

    async def info(self) -> dict:
        endpoint = self.endpoint()
        url = endpoint.url.rstrip("/") + "/v1/info"
        try:
            async with httpx2.AsyncClient(
                trust_env=False,
                follow_redirects=False,
                timeout=None,
                transport=self.transport,
                headers={"Authorization": "Bearer " + endpoint.token},
            ) as client:
                response = await client.get(url)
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
        try:
            data = json.loads(body)
        except ValueError:
            data = None
        if response.status_code != 200:
            owner = data if data is not None else body.decode("utf-8", "replace")
            if _PATH.search(json.dumps(owner, ensure_ascii=False)):
                owner = None
            raise BffError(
                response.status_code if response.status_code >= 400 else 502,
                OWNER,
                "RUNNER_REFUSED",
                f"Receptor answered {response.status_code}",
                owner=owner,
            )
        if data is None:
            raise BffError(502, "web", "RUNNER_BAD_OUTPUT", "Receptor answer was not JSON")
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
