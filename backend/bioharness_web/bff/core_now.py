"""Core ``now`` read through the public Host CLI, with an explicit request_id (G18, G21).

``bioharness-host now --workspace <root> <request_id>`` is the only call made.
A ``now`` without a request_id silently picks a request, so one is always
required. Core is asked only about a request that a Cell of this Project owns
(Projects ``cell_for_request``): a Core read on a directory that has no Core
state would make the Host CLI create it, and a read must not initialise a
workspace. Core's answer is returned verbatim, and its hash is the change
signal (Core's ``now`` exposes no revision, G21).
"""
from __future__ import annotations

from pathlib import Path

from ..cli import CliRunner, ToolError
from ..sources import SelectorError, normalize_selector
from .common import BffError, content_sha256, envelope
from .projects import ProjectsAdapter

OWNER = "core"
INTERFACE = "bioharness-host now"


def checked_request_id(request_id: str) -> str:
    try:
        clean = normalize_selector("now", {"request_id": request_id})["request_id"]
    except SelectorError as error:
        raise BffError(422, "web", "REQUEST_ID_INVALID", str(error)) from None
    if clean.startswith("-"):
        raise BffError(422, "web", "REQUEST_ID_INVALID", "request_id must not start with '-'")
    return clean


class CoreNow:
    def __init__(self, runner: CliRunner, core_cli: str, projects: ProjectsAdapter):
        self.runner = runner
        self.core_cli = core_cli
        self.projects = projects

    async def raw(self, root: Path, request_id: str) -> dict:
        argv = [self.core_cli, "now", f"--workspace={root}", request_id]
        try:
            answer = await self.runner.run_json(argv)
        except ToolError as error:
            raise BffError(502, "web", error.code, error.message) from None
        assert answer is not None
        return answer

    async def owned(self, raw_root: str, request_id: str) -> tuple[Path, str, dict]:
        request_id = checked_request_id(request_id)
        root = self.projects.project_root(raw_root)
        owner_cell = await self.projects.request_owner(root, request_id)
        if owner_cell is None:
            raise BffError(404, "web", "REQUEST_NOT_IN_PROJECT",
                           "no Cell of this Project owns this request; Core is not asked")
        return root, request_id, owner_cell

    async def now(self, raw_root: str, request_id: str) -> dict:
        root, request_id, owner_cell = await self.owned(raw_root, request_id)
        answer = await self.raw(root, request_id)
        ok = answer.get("ok") is True
        result = envelope(OWNER, INTERFACE, answer if ok else None,
                          root=str(root), request_id=request_id,
                          owner_cell_id=owner_cell["cell_id"])
        result["ok"] = ok
        # Core's refusal, verbatim (for example REQUEST_UNREADABLE).
        result["error"] = None if ok else {"origin": OWNER, "owner": answer.get("error", answer)}
        result["content_sha256"] = content_sha256(answer)
        return result

    async def state_sha256(self, root: Path, request_id: str) -> str:
        return content_sha256(await self.raw(root, request_id))
