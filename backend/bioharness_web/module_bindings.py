"""Read-only projection of the installed Manager's public private-HTTP view.

No package registry, config parser, installation or lifecycle authority in Web.
"""
from __future__ import annotations

from .settings import current_resource_limits

import asyncio
import hashlib
import os
from pathlib import Path
import stat
from typing import Annotated, Literal, TYPE_CHECKING

import httpx2
from pydantic import BaseModel, ConfigDict, Field, model_validator

from .cli import ToolError
from .settings import HubEndpoint, Settings, Workspace

if TYPE_CHECKING:
    from .ledger import Ledger

Name = Annotated[str, Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")]
Revision = Annotated[str, Field(pattern=r"^(?:[0-9a-f]{40}|[0-9a-f]{64})$")]


class Wire(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)


class Additive(BaseModel):
    # Manager/Hub management objects (schema_version=1) may gain optional,
    # non-authoritative fields. Every field Web uses is declared and strictly
    # validated here; unknown additions are ignored instead of failing the whole
    # view (Modules integration README, "Hub Consumer Profile 身份合同").
    model_config = ConfigDict(extra="ignore", strict=True, hide_input_in_errors=True)


class InvocationBinding(Wire):
    # Stable seven-field key used by the existing Web ledger. Do not add
    # transport-only Hub metadata here: binding_use_count requires this exact shape.
    workspace_id: Name
    generation: Annotated[int, Field(ge=0)]
    installation_id: Name
    module: Name
    instance_id: Name
    revision: Revision
    authority_node: Name


class ConsumerProfile(Additive):
    consumer_id: Name
    profile_role: Literal["consumer", "authority"]


class HubSessionIdentity(BaseModel):
    # Hub identity envelopes may gain optional metadata. All authority-bearing
    # fields used by Web are declared and validated; unknown additions are ignored.
    model_config = ConfigDict(extra="ignore", strict=True, hide_input_in_errors=True)

    identity_schema_version: Literal[1]
    workspace_id: Name
    generation: Annotated[int, Field(ge=0)]
    consumer_id: Name | None = None
    profile_role: Literal["consumer", "authority"] | None = None

    @model_validator(mode="after")
    def consumer_identity_is_paired(self):
        if (self.consumer_id is None) != (self.profile_role is None):
            raise ValueError("incomplete Consumer Profile identity")
        return self


class HubInvocationIdentity(HubSessionIdentity):
    module: Name
    version: Annotated[str, Field(min_length=1, max_length=128)]
    revision: Revision
    tree: Revision
    installation_id: Name
    instance_id: Name
    authority_node: Name

    def ledger_binding(self) -> dict:
        # Preserve the exact historical ledger key; richer identity is stored
        # separately as hub_identity and does not require a ledger migration.
        return {
            "workspace_id": self.workspace_id,
            "generation": self.generation,
            "installation_id": self.installation_id,
            "module": self.module,
            "instance_id": self.instance_id,
            "revision": self.revision,
            "authority_node": self.authority_node,
        }


class WorkspaceState(Additive):
    generation: Annotated[int, Field(ge=0)]
    rollback_available: bool
    pending_recovery: bool
    config_drift: bool
    binding_drift: bool
    user_changes_pending: bool


class Installation(Additive):
    id: Name
    module: Name
    version: Annotated[str, Field(min_length=1, max_length=128)]
    revision: Revision
    tree: Revision
    node: Name
    declared: bool
    installation_status: Literal["observed", "remote-receipt", "changed-or-missing", "retired"]
    installed: bool | Literal["unknown"]
    retired: bool


class Binding(Additive):
    installation_id: Name
    module: Name
    instance_id: Name
    authority_node: Name
    transport: Literal["local", "ssh-stdio", "streamable-http"]
    enabled: bool
    tools: list[Name]
    contributions: list[Literal["mcp", "cli", "advisor", "resources", "documents"]]


class UnavailableModule(Additive):
    module: Name
    installation_id: Name
    instance_id: Name
    code: Annotated[str, Field(pattern=r"^[A-Z][A-Z0-9_]{0,63}$")]
    reason: Annotated[str, Field(max_length=500)]


class ManagerView(Wire):
    # The envelope is forward-compatible; nested identity and binding objects
    # remain strict and explicitly typed.
    model_config = ConfigDict(extra="ignore", strict=True, hide_input_in_errors=True)

    schema_version: Literal[1]
    identity_schema_version: Literal[1]
    workspace_id: Name
    consumer_profile: ConsumerProfile | None = None
    workspace: WorkspaceState
    hub_generation: Annotated[int, Field(ge=0)]
    hub_current: bool
    observed_tools: list[Name] | None
    bindings: list[Binding] | None
    installations: list[Installation]
    # Binding-local availability published by the Hub (T8). Absent on older Hubs.
    unavailable_modules: list[UnavailableModule] = Field(default_factory=list)
    requires_execution_context: list[Name] = Field(default_factory=list)

    @model_validator(mode="after")
    def consistent(self):
        releases = {r.id: r for r in self.installations}
        if len(releases) != len(self.installations):
            raise ValueError("duplicate installation identity")
        if self.bindings is not None:
            pairs = {(b.installation_id, b.instance_id) for b in self.bindings}
            if len(pairs) != len(self.bindings):
                raise ValueError("duplicate binding identity")
            for b in self.bindings:
                r = releases.get(b.installation_id)
                if r is None or r.module != b.module or r.node != b.authority_node:
                    raise ValueError("binding installation identity differs")
        if self.hub_current and (self.hub_generation != self.workspace.generation
                or self.bindings is None or self.workspace.pending_recovery
                or self.workspace.config_drift or self.workspace.binding_drift):
            raise ValueError("inconsistent current Hub status")
        if not self.hub_current and self.observed_tools is not None:
            raise ValueError("obsolete Hub cannot report current tools")
        if self.observed_tools is not None:
            offered = [n for b in self.bindings or [] if b.enabled for n in b.tools]
            if len(offered) != len(set(offered)) or not set(self.observed_tools) <= set(offered):
                raise ValueError("tool identities do not match the selected bindings")
        return self


async def _read_private(endpoint: HubEndpoint, path: str, timeout: float | None) -> bytes:
    if endpoint.management_token is None:
        raise ToolError("MANAGER_UNCONFIGURED", "Manager status is not configured")
    try:
        async with httpx2.AsyncClient(trust_env=False, follow_redirects=False,
                headers={"Authorization": "Bearer " + endpoint.management_token},
                timeout=timeout) as client:
            async with client.stream("GET", endpoint.url.removesuffix("/mcp") + path) as response:
                response.raise_for_status()
                body = bytearray()
                async for chunk in response.aiter_bytes():
                    body.extend(chunk)
                    if len(body) > 2_000_000:
                        raise ValueError("status response too large")
        if any(secret.encode() in body for secret in (endpoint.token, endpoint.management_token)):
            raise ValueError("credential reflected in status response")
        return bytes(body)
    except Exception:
        raise ToolError("MANAGER_UNAVAILABLE", "The workspace Manager view could not be verified") from None


async def read_view(endpoint: HubEndpoint, *, probe: bool, timeout: float = 30.0) -> ManagerView:
    body = await _read_private(endpoint, "/management/v1/" + ("probe" if probe else "status"), timeout)
    try:
        view = ManagerView.model_validate_json(body)
        if view.workspace_id != endpoint.manager_workspace_id:
            raise ValueError("wrong workspace")
        return view
    except ValueError:
        raise ToolError("MANAGER_UNAVAILABLE", "The workspace Manager view could not be verified") from None


class CliBinding(InvocationBinding):
    model_config = ConfigDict(extra="ignore", strict=True, hide_input_in_errors=True)

    identity_schema_version: Literal[1]
    version: Annotated[str, Field(min_length=1, max_length=128)]
    tree: Revision
    consumer_id: Name | None = None
    profile_role: Literal["consumer", "authority"] | None = None
    uid: Annotated[int, Field(ge=0)]
    contribution: Name
    entrypoint: Name
    actions: list[Name]
    release_root: str
    argv: Annotated[list[str], Field(min_length=1, max_length=2)]
    sha256: list[Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]]

    @model_validator(mode="after")
    def consumer_identity_is_paired(self):
        if (self.consumer_id is None) != (self.profile_role is None):
            raise ValueError("incomplete CLI Consumer Profile identity")
        return self

    def verified_argv(self) -> list[str]:
        # Same absolute path mapping as the trusted host, and narrow immutable
        # release mounts. A venv Python symlink may resolve to the separately
        # mounted interpreter; an installed script must remain in its release.
        try:
            root = Path(self.release_root)
            if not root.is_absolute() or root.resolve(strict=True) != root or self.uid != os.geteuid():
                raise ValueError()
            rs = root.stat()
            if not stat.S_ISDIR(rs.st_mode) or rs.st_uid != self.uid or rs.st_mode & 0o022:
                raise ValueError()
            if len(self.argv) != len(self.sha256):
                raise ValueError()
            for index, (arg, expected) in enumerate(zip(self.argv, self.sha256)):
                path = Path(arg)
                if not path.is_absolute() or ".." in path.parts or not path.is_relative_to(root):
                    raise ValueError()
                if index and not path.resolve(strict=True).is_relative_to(root):
                    raise ValueError()
                st = path.stat()
                if not stat.S_ISREG(st.st_mode) or st.st_mode & 0o022:
                    raise ValueError()
                with path.open("rb") as stream:
                    if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                        raise ValueError()
            if not os.access(self.argv[0], os.X_OK):
                raise ValueError()
            return list(self.argv)
        except (OSError, ValueError):
            raise ToolError("TOOL_UNAVAILABLE", "The selected CLI release is not mounted at its verified identity") from None


class CliPlan(BaseModel):
    # schema_version=1 keeps additive envelope metadata forward-compatible.
    # The identity fields below are explicit and must never be silently inferred.
    model_config = ConfigDict(extra="ignore", strict=True, hide_input_in_errors=True)

    schema_version: Literal[1]
    identity_schema_version: Literal[1]
    workspace_id: Name
    generation: Annotated[int, Field(ge=0)]
    consumer_id: Name | None = None
    profile_role: Literal["consumer", "authority"] | None = None
    entries: list[CliBinding]

    @model_validator(mode="after")
    def consistent(self):
        if (self.consumer_id is None) != (self.profile_role is None):
            raise ValueError("incomplete CLI Consumer Profile identity")
        if any(e.identity_schema_version != self.identity_schema_version
               or e.workspace_id != self.workspace_id or e.generation != self.generation
               or e.consumer_id != self.consumer_id or e.profile_role != self.profile_role
               for e in self.entries):
            raise ValueError("CLI binding identity differs from its plan")
        return self


async def read_cli_plan(endpoint: HubEndpoint, timeout: float = 30.0) -> CliPlan:
    body = await _read_private(endpoint, "/management/v1/cli-bindings", timeout)
    try:
        plan = CliPlan.model_validate_json(body)
        if plan.workspace_id != endpoint.manager_workspace_id:
            raise ValueError("wrong workspace")
        return plan
    except ValueError:
        raise ToolError("MANAGER_UNAVAILABLE", "The workspace CLI bindings could not be verified") from None



class CoreConfigReference(Additive):
    """GET /management/v1/core-config: the Manager-rendered Core config of this Consumer.

    Manager is its only writer ([advisor] and [[resources]] of the bound modules,
    including an in-process Scientific Review). Web only passes the path to Core.
    """
    schema_version: Literal[1]
    workspace_id: Name
    generation: Annotated[int, Field(ge=0)]
    path: Annotated[str, Field(min_length=1, max_length=4096)]
    present: bool
    sha256: Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]


def _verified_core_config(ref: CoreConfigReference) -> str | None:
    """The config path when the file is the exact Manager-reported one, else None."""
    if not ref.present:
        return None
    path = Path(ref.path)
    try:
        if not path.is_absolute() or path.resolve(strict=True) != path:
            raise ValueError()
        st = path.stat()
        if (not stat.S_ISREG(st.st_mode) or st.st_uid != os.geteuid()
                or stat.S_IMODE(st.st_mode) & 0o077):
            raise ValueError()
        with path.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != ref.sha256:
                raise ValueError()
    except (OSError, ValueError):
        raise ToolError("MANAGER_UNAVAILABLE", "The Manager Core config could not be verified") from None
    return str(path)


async def read_core_config(endpoint: HubEndpoint, timeout: float | None = None) -> str | None:
    """Verified absolute path of the Consumer's Core config, None when Manager has none."""
    body = await _read_private(endpoint, "/management/v1/core-config", timeout)
    try:
        ref = CoreConfigReference.model_validate_json(body)
        if ref.workspace_id != endpoint.manager_workspace_id:
            raise ValueError("wrong workspace")
    except ValueError:
        raise ToolError("MANAGER_UNAVAILABLE", "The Manager Core config could not be verified") from None
    return await asyncio.to_thread(_verified_core_config, ref)


def catalog_snapshot(
    view: ManagerView, cli_plan: CliPlan | None,
    ledger: Ledger | None, workspace_id: str,
) -> dict:
    """Manager-authoritative, browser-safe module directory.

    Uses the existing installation/binding projection. No second registry,
    private configuration, executable paths, or browser-driven management.
    MCP and CLI readiness are separate observations; a failed CLI management
    endpoint must not turn an installed module into 'not installed'.
    """
    projected = project(view, ledger, workspace_id)
    profile_matches = (
        cli_plan is not None
        and cli_plan.identity_schema_version == view.identity_schema_version
        and ((view.consumer_profile is None
              and cli_plan.consumer_id is None and cli_plan.profile_role is None)
             or (view.consumer_profile is not None
                 and cli_plan.consumer_id == view.consumer_profile.consumer_id
                 and cli_plan.profile_role == view.consumer_profile.profile_role))
    )
    valid_plan = (cli_plan is not None and view.hub_current
                  and cli_plan.workspace_id == view.workspace_id
                  and cli_plan.generation == view.workspace.generation
                  and profile_matches)
    entries = cli_plan.entries if valid_plan and cli_plan else []
    rows: list[dict] = []
    unavailable_by_binding = {(u.installation_id, u.instance_id): {"code": u.code, "reason": u.reason}
                              for u in view.unavailable_modules}
    for item in projected["rows"]:
        contributions = item["contributions"]
        unavailable = (unavailable_by_binding.get((item["installation_id"], item["instance_id"]))
                       if item["enabled"] else None)
        cli = {"status": "not_declared", "actions": []}
        if "cli" in contributions:
            if item["enabled"] is None:
                cli["status"] = "unknown"
            elif not item["enabled"]:
                cli["status"] = "disabled"
            elif not valid_plan:
                cli["status"] = "unavailable"
            else:
                matches = [e for e in entries
                           if e.module == item["module"]
                           and e.installation_id == item["installation_id"]
                           and e.instance_id == item["instance_id"]
                           and e.revision == item["revision"]
                           and e.authority_node == item["authority_node"]]
                if not matches:
                    cli["status"] = "not_bound"
                elif any(e.version != item["version"] or e.tree != item.get("tree")
                         for e in matches):
                    cli["status"] = "invalid_release"
                else:
                    cli["actions"] = sorted({action for e in matches for action in e.actions})
                    try:
                        for entry in matches:
                            entry.verified_argv()
                    except ToolError:
                        cli["status"] = "invalid_release"
                    else:
                        cli["status"] = "verified"
        rows.append({
            "module": item["module"],
            "installation_id": item["installation_id"],
            "instance_id": item["instance_id"],
            "version": item["version"],
            "revision": item["revision"],
            "installation_status": item["installation_status"],
            "installed": item["installed"],
            "retired": item["retired"],
            "enabled": item["enabled"],
            "contributions": contributions,
            "transport": item["transport"],
            "mcp_tools": item["tools"],
            "mcp_observed_tools": item["available_tools"],
            "mcp_status": (
                "not_declared" if "mcp" not in contributions else
                "disabled" if item["enabled"] is False else
                "unavailable" if unavailable is not None else
                "unknown" if item["enabled"] is None or view.observed_tools is None else
                "available" if item["callable"] is True else
                # The Hub says these tools appear only with an execution
                # directory; a contextless probe cannot list them.
                "requires_execution_context" if item["module"] in view.requires_execution_context
                else "partial_or_unavailable"
            ),
            "mcp_unavailable": unavailable,
            "cli": cli,
            "actually_used": item["actually_used"],
            "use_count": item["use_count"],
        })
    return {
        "status": "verified",
        "workspace_id": view.workspace_id,
        "workspace": projected["workspace"],
        "hub_generation": view.hub_generation,
        "hub_current": view.hub_current,
        "cli_plan_status": ("verified" if valid_plan else
                            "stale" if not view.hub_current else "unavailable"),
        "modules": rows,
        "configuration": {
            "mode": "host-operator",
            "schema_available": False,
            "editable": False,
        },
    }


async def resolve_cli(settings: Settings, workspace: Workspace, module: str,
                      action: str, legacy: str) -> list[str]:
    endpoint = settings.module_hub(workspace)
    if endpoint is None:
        return [legacy]
    # A transport-only compatibility endpoint has no verified CLI binding.
    # Do not fall back to a mutable old path in a managed workspace.
    timeout = current_resource_limits(settings).tool_timeout_seconds
    view = await read_view(endpoint, probe=False, timeout=timeout)
    plan = await read_cli_plan(endpoint, timeout=timeout)
    projection = catalog_snapshot(view, plan, None, workspace.id)
    ready = [row for row in projection["modules"]
             if row["module"] == module and row["cli"]["status"] == "verified"
             and action in row["cli"]["actions"]]
    matches = [e for e in plan.entries if e.module == module and action in e.actions]
    if len(ready) != 1 or len(matches) != 1:
        raise ToolError("TOOL_UNAVAILABLE",
                        "No unique current Manager-verified CLI binding for this workspace and action")
    return await asyncio.to_thread(matches[0].verified_argv)


def project(view: ManagerView, ledger: Ledger | None, workspace_id: str) -> dict:
    """Do not infer usage from a tool name or current release directory."""
    releases = {r.id: r for r in view.installations}
    rows = []
    observed = None if view.observed_tools is None else set(view.observed_tools)
    for b in view.bindings or []:
        r = releases[b.installation_id]
        available = sorted(set(b.tools) & observed) if observed is not None and b.enabled else []
        identity = InvocationBinding(workspace_id=view.workspace_id,
            generation=view.workspace.generation, installation_id=r.id, module=r.module,
            instance_id=b.instance_id, revision=r.revision, authority_node=b.authority_node)
        # The current exact-generation counter observes successful MCP
        # results, not independent local CLI/Advisor invocations.
        count = (ledger.binding_use_count(workspace_id, identity.model_dump())
                 if ledger is not None and b.tools and "mcp" in b.contributions else None)
        rows.append({**r.model_dump(), **b.model_dump(), "declared": True,
            "installed": None if r.installed == "unknown" else r.installed,
            "callable": (False if b.tools and not b.enabled else
                         None if observed is None or not b.tools else set(b.tools) <= observed),
            "available_tools": available, "use_count": count,
            "actually_used": None if count is None else count > 0})
    bound = {b.installation_id for b in view.bindings or []}
    for r in view.installations:
        if r.id not in bound:
            rows.append({**r.model_dump(), "installation_id": r.id,
                "instance_id": None, "authority_node": r.node, "transport": None,
                "enabled": False if view.bindings is not None else None,
                "installed": None if r.installed == "unknown" else r.installed,
                "callable": None, "tools": [], "available_tools": [], "contributions": [],
                "use_count": None, "actually_used": None})
    return {"status": "verified", "workspace_id": view.workspace_id,
            "workspace": view.workspace.model_dump(), "hub_generation": view.hub_generation,
            "hub_current": view.hub_current, "bindings_known": view.bindings is not None,
            "rows": rows, "management_mode": "host-operator"}
