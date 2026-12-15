"""Trusted deployment configuration. Nothing here comes from the browser."""
from __future__ import annotations

import base64
import hashlib
import json
from contextvars import ContextVar
import os
import re
import stat
import threading
from urllib.parse import urlsplit
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Iterator, Mapping

from pydantic import BaseModel, ConfigDict, Field, model_validator

_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}")
_NEXUS_NODE = re.compile(r"node_[a-f0-9]{32}")
_LOCATOR_ID = re.compile(r"loc-[a-z2-7]{52}")
MIN_TOKEN_LENGTH = 16
CHAT_ROUTE = "~chat"  # conversation transport, not a research workspace ID
# Only explicitly verified levels are selectable in this release.
SUBAGENT_EFFORT_LEVELS = ("low", "high")


class SubagentLimits(BaseModel):
    """Optional resource observations, never an automatic task-stop authority.

    None means no threshold. Values are preserved for run audit and soft warnings;
    scientific completion remains exclusively Core's decision.
    """
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)
    max_concurrency: int | None = Field(default=None, ge=1)
    max_children: int | None = Field(default=None, ge=1)
    max_requests: int | None = Field(default=None, ge=1)
    max_child_turns: int | None = Field(default=None, ge=1)
    # Legacy 0 meant inherit. It now inherits an unlimited default.
    max_parent_turns: int | None = Field(default=None, ge=0)
    token_budget: int | None = Field(default=None, ge=1)
    timeout_seconds: float | None = Field(default=None, gt=0)
    child_output_tokens: int | None = Field(default=None, ge=1)
    parent_output_tokens: int | None = Field(default=None, ge=1)
    child_context_chars: int | None = Field(default=None, ge=1)
    max_child_tool_calls_per_turn: int | None = Field(default=None, ge=1)
    parent_reserve_requests: int | None = Field(default=None, ge=0)
    parent_reserve_percent: int | None = Field(default=None, ge=0, le=100)
    # The only automatic context policy requested by the owner is token based.
    context_compaction_tokens: int | None = Field(default=500_000, ge=1)
    context_compaction_keep_tokens: int | None = Field(default=None, ge=0)
    parent_context_chars: int | None = Field(default=None, ge=1)
    tool_timeout_seconds: float | None = Field(default=None, gt=0)
    core_call_timeout_seconds: float | None = Field(default=None, gt=0)
    core_read_timeout_seconds: float | None = Field(default=None, gt=0)
    module_tool_timeout_seconds: float | None = Field(default=None, gt=0)
    cli_output_bytes: int | None = Field(default=None, ge=1)
    cli_concurrency: int | None = Field(default=None, ge=1)
    max_message_chars: int | None = Field(default=None, ge=1)
    max_attachments: int | None = Field(default=None, ge=1)
    max_upload_bytes: int | None = Field(default=None, ge=1)
    max_listed_files: int | None = Field(default=None, ge=1)
    table_max_columns: int | None = Field(default=None, ge=1)
    table_max_cell_chars: int | None = Field(default=None, ge=1)
    report_max_chars: int | None = Field(default=None, ge=1)
    report_item_max_chars: int | None = Field(default=None, ge=1)
    report_max_findings: int | None = Field(default=None, ge=0)
    report_max_evidence_refs: int | None = Field(default=None, ge=0)
    report_max_counterevidence: int | None = Field(default=None, ge=0)
    report_max_limitations: int | None = Field(default=None, ge=0)
    report_max_unresolved_questions: int | None = Field(default=None, ge=0)


# Request-local policy, inherited by the admitted run and its child tasks.
# The existing ModelConfigStore is the only persisted configuration.
active_resource_limits: ContextVar[SubagentLimits | None] = ContextVar(
    "active_resource_limits", default=None)


def current_resource_limits(settings: "Settings") -> SubagentLimits:
    return active_resource_limits.get() or settings.default_subagent_limits()




class WorkspaceUnavailable(RuntimeError):
    """A previously selected local locator is not currently usable."""


# Per-call overrides that select a Core state store, workspace or config. A
# service-wide value would merge every project's Core records into one store.
# Web service configuration (including its access token) is never a tool input.
_FORBIDDEN_TOOL_ENV = ("BIOHARNESS_STATE", "BIOHARNESS_WORKSPACE", "BIOHARNESS_CONFIG")


class WorkspaceMap(Mapping[str, "Workspace"]):
    """Read-mostly workspace table shared by every request handler.

    Readers always see one complete, never-mutated snapshot: an addition
    publishes a new dict under a lock (copy-on-write), so iterating ``values()``
    or ``items()`` while a directory is being imported cannot raise
    ``dictionary changed size during iteration``.
    """

    __slots__ = ("_data", "_lock")

    def __init__(self, initial: Mapping[str, "Workspace"] | None = None):
        self._data: dict[str, Workspace] = dict(initial or {})
        self._lock = threading.RLock()

    def __getitem__(self, key: str) -> "Workspace":
        return self._data[key]

    def __iter__(self) -> Iterator[str]:
        return iter(self._data)

    def __len__(self) -> int:
        return len(self._data)

    def __contains__(self, key: object) -> bool:
        return key in self._data

    def get(self, key, default=None):
        return self._data.get(key, default)

    def keys(self):
        return self._data.keys()

    def values(self):
        return self._data.values()

    def items(self):
        return self._data.items()

    def snapshot(self) -> dict[str, "Workspace"]:
        return dict(self._data)

    @property
    def lock(self) -> threading.RLock:
        """Held by writers for a check-then-add; readers never need it."""
        return self._lock

    def add(self, key: str, workspace: "Workspace") -> None:
        with self._lock:
            if key in self._data:
                raise ValueError("Workspace id is already configured")
            updated = dict(self._data)
            updated[key] = workspace
            self._data = updated

    def __repr__(self) -> str:
        return f"WorkspaceMap({self._data!r})"


def locator_id(node_id: str, canonical_path: Path) -> str:
    # Display name is not execution identity. Full SHA-256 fits the
    # existing workspace-id contract without exposing the private path.
    identity = json.dumps([node_id, str(canonical_path)], ensure_ascii=False,
                          separators=(",", ":")).encode("utf-8")
    digest = base64.b32encode(hashlib.sha256(identity).digest()).decode("ascii").rstrip("=").lower()
    return "loc-" + digest


@dataclass(frozen=True)
class Workspace:
    """One canonical research workspace, addressed by an explicit server-side id."""

    id: str
    path: Path
    # Directories from which evidence file previews may be read. The workspace
    # itself comes first; Core state under .bioharness is never previewed.
    evidence_roots: tuple[Path, ...]
    # Optional explicitly authorized writable directory inside evidence_roots for small research inputs.
    upload_root: Path | None = None
    history_only: bool = False
    locator_node_id: str | None = None
    display_name: str | None = None
    # Only dynamically connected same-host roots use these technical guards.
    connected_parent: Path | None = None
    expected_directory_identity: tuple[int, int] | None = None
    connection_authorized: bool = True
    # Why a restored locator was degraded at startup (operator-facing, no path).
    connection_diagnostic: str | None = None

    def require_available(self) -> Workspace:
        if self.locator_node_id is not None:
            if not self.connection_authorized:
                raise WorkspaceUnavailable(self.connection_diagnostic
                                           or "The selected project directory is no longer authorized")
            try:
                if (self.path.resolve(strict=True) != self.path or not self.path.is_dir()
                        or self.path.is_symlink()):
                    raise WorkspaceUnavailable("The selected project directory is unavailable")
                if self.connected_parent is not None:
                    if (self.path.parent != self.connected_parent
                            or self.connected_parent.resolve(strict=True) != self.connected_parent
                            or self.connected_parent.is_symlink()):
                        raise WorkspaceUnavailable("The original approved project parent is unavailable")
                if self.expected_directory_identity is not None:
                    found = self.path.stat(follow_symlinks=False)
                    if (found.st_dev, found.st_ino) != self.expected_directory_identity:
                        raise WorkspaceUnavailable("The project directory identity has changed")
            except (OSError, RuntimeError, ValueError):
                raise WorkspaceUnavailable("The selected project directory is unavailable") from None
        return self

    @property
    def location_status(self) -> str:
        if self.locator_node_id is None:
            return "configured"
        try:
            self.require_available()
        except WorkspaceUnavailable:
            return "unavailable"
        return "available"


class ModelWindow(BaseModel):
    """Reviewed endpoint/model capacity metadata, not a host task budget.

    Input and shared-context limits have distinct provider semantics. Do not
    assume all providers share input and output tokens in one window.
    """
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)
    input_tokens: int | None = Field(default=None, gt=0)
    shared_context_tokens: int | None = Field(default=None, gt=0)
    output_tokens: int | None = Field(default=None, gt=0)
    source: str = Field(min_length=1)

    @model_validator(mode="after")
    def valid_contract(self) -> "ModelWindow":
        if not self.source.strip() or (self.input_tokens is None and self.shared_context_tokens is None):
            raise ValueError("reviewed capacity requires a source and an input or shared window")
        if self.shared_context_tokens is not None:
            if self.input_tokens is not None and self.input_tokens > self.shared_context_tokens:
                raise ValueError("input window exceeds the declared shared window")
            if self.output_tokens is not None and self.output_tokens >= self.shared_context_tokens:
                raise ValueError("output capacity leaves no shared input window")
        return self

    def usable_input(self, configured_output: int | None) -> int | None:
        bounds = [self.input_tokens] if self.input_tokens is not None else []
        if self.shared_context_tokens is not None:
            outputs = [v for v in (configured_output, self.output_tokens) if v is not None]
            # The shared total is still a physical upper bound when the output
            # requirement is unknown; do not invent a reserve or call it usable
            # output headroom.
            bounds.append(max(0, self.shared_context_tokens - min(outputs))
                          if outputs else self.shared_context_tokens)
        # Unknown output semantics are not a reason to invent a reserve.
        return min(bounds) if bounds else None


@dataclass(frozen=True)
class ModelSettings:
    """The directly called model provider (an OpenAI-compatible endpoint). Server-side only."""

    base_url: str
    api_key: str
    name: str
    temperature: float | None = None
    reasoning_effort: str | None = None
    provider_id: str | None = None


@dataclass(frozen=True)
class HubEndpoint:
    """An operator-provisioned HTTP Hub for exactly one Web workspace.

    No module installation state, command selection, or domain policy.
    """
    url: str
    token: str = field(repr=False)
    manager_workspace_id: str | None = None
    management_token: str | None = field(default=None, repr=False)
    # Only a trusted shared service configuration enables this extension.
    execution_node: str | None = None
    execution_path: str | None = field(default=None, repr=False)

    def __post_init__(self) -> None:
        if (self.execution_node is not None and
                (not _ID.fullmatch(self.execution_node) or self.manager_workspace_id is None)):
            raise ValueError("Shared Hub requires an explicit node and Manager profile")
        if self.execution_path is not None and self.execution_node is None:
            raise ValueError("Execution context requires an explicit shared Hub")
        u = urlsplit(self.url)
        if (u.scheme != "http" or u.hostname != "127.0.0.1"
                or u.username is not None or u.password is not None
                or u.path != "/mcp" or u.query or u.fragment
                or not u.port or self.url != f"http://127.0.0.1:{u.port}/mcp"):
            raise ValueError("Module Hub requires a fixed loopback HTTP /mcp endpoint")
        if (not MIN_TOKEN_LENGTH <= len(self.token) <= 4096
                or not all(33 <= ord(c) <= 126 for c in self.token)):
            raise ValueError("Module Hub requires a valid private bearer token")
        if (self.manager_workspace_id is None) != (self.management_token is None):
            raise ValueError("Manager identity and management token must be configured together")
        if self.management_token is not None:
            if (not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}", self.manager_workspace_id)
                    or self.management_token == self.token
                    or not MIN_TOKEN_LENGTH <= len(self.management_token) <= 4096
                    or not all(33 <= ord(c) <= 126 for c in self.management_token)):
                raise ValueError("Invalid Manager identity or distinct private management credential")


@dataclass(frozen=True)
class ReceptorEndpoint:
    """An operator-provisioned loopback BioHarness Receptor headless HTTP endpoint."""

    url: str
    token: str = field(repr=False)

    def __post_init__(self) -> None:
        u = urlsplit(self.url)
        if (u.scheme != "http" or u.hostname != "127.0.0.1"
                or u.username is not None or u.password is not None
                or u.path not in ("", "/") or u.query or u.fragment
                or not u.port or self.url.rstrip("/") != f"http://127.0.0.1:{u.port}"):
            raise ValueError("Receptor requires a fixed loopback HTTP root URL")
        if (not MIN_TOKEN_LENGTH <= len(self.token) <= 4096
                or not all(33 <= ord(c) <= 126 for c in self.token)):
            raise ValueError("Receptor requires a valid private bearer token")


@dataclass(frozen=True)
class Settings:
    service_id: str
    workspaces: Mapping[str, Workspace]
    access_token: str
    # A configured local account replaces token submission at the login form.
    # Neither the username nor the salted scrypt verifier grants operator authority.
    login_username: str | None = None
    login_password_hash: str | None = None
    core_cli: str = "bioharness-host"
    governance_cli: str = "bioharness-governance"
    literature_cli: str = "bioharness-literature"
    paperseek_cli: str = "paperseek"
    papersearch_cli: str = "paper-search"
    statistics_cli: str = "bioharness-statistics-report-binding"
    protein_cli: str = "bioharness-protein-methods"
    host: str = "127.0.0.1"
    port: int = 8080
    poll_interval_seconds: float = 5.0
    tool_timeout_seconds: float | None = None
    evidence_preview_max_bytes: int = 131072
    max_upload_bytes: int | None = None
    # ---- native runtime (W2); disabled unless a model and a ledger are configured ----
    model: ModelSettings | None = None
    ledger_path: Path | None = None
    # name -> argv of a stdio MCP server; "{workspace}" stands for the workspace directory
    mcp_servers: Mapping[str, tuple[str, ...]] = field(default_factory=dict)
    # Existing workspace-specific overrides remain supported. A separately
    # configured shared capability profile does not register new projects.
    module_hubs: Mapping[str, HubEndpoint] = field(default_factory=dict)
    default_module_hub: HubEndpoint | None = None
    # Only explicitly identified superseded managed stdio routes are hidden.
    # Independent external MCP connections retain their own lifecycle.
    managed_stdio_servers: tuple[str, ...] = ()
    # An ordinary directory on the authorized user filesystem; no project
    # registration, Core state, or extra permission policy.
    scratch_root: Path | None = None
    # Observation only (never enforced). A mutating Core call waits for the advisor's
    # terminal status without a Core deadline; any limit lives in the owner model route.
    core_call_timeout_seconds: float | None = None
    # science_now and the hooks re-hash recent evidence files, so the runtime gives them
    # more time than the 60 s of an interactive view.
    core_read_timeout_seconds: float | None = None
    module_tool_timeout_seconds: float | None = None
    max_model_turns_per_run: int | None = None
    # Upper bound, in characters, of the tool traffic of one run kept in the model's context.
    model_context_chars: int | None = None
    # Environment variables Core and module tools may need (e.g. a proxy the in-process
    # Scientific Review route needs). Prefer api_key_file routes over api_key_env.
    tool_env_passthrough: tuple[str, ...] = ()
    subagents_enabled: bool = False
    subagent_tools: Mapping[str, str] = field(default_factory=dict)
    # Reviewed endpoint|model contracts; an empty mapping enables no explicit effort.
    subagent_efforts: Mapping[str, tuple[str, ...] | list[str]] = field(default_factory=dict)
    # Exact operator-reviewed route contracts. Empty means unknown, never a guessed model window.
    model_windows: Mapping[str, ModelWindow | dict] = field(default_factory=dict)
    subagent_token_budget: int | None = None
    subagent_timeout_seconds: float | None = None
    # Trusted local Nexus identity, distinct from the Manager's profile name.
    local_node_id: str | None = None
    # Approved same-host direct-child directory parents; no access to arbitrary paths.
    import_roots: Mapping[str, Path] = field(default_factory=dict)
    # Opt-in single-operator local Manager control; never a research workspace.
    local_manager_file: Path | None = None
    # Distinct owner-private operator credential; never the ordinary Web token.
    local_manager_operator_token_file: Path | None = None
    # Optional loopback BioHarness Receptor headless runner (read-only status/proxy).
    receptor: ReceptorEndpoint | None = None

    def workspace(self, workspace_id: str) -> Workspace:
        return self.workspaces[workspace_id].require_available()

    def default_subagent_limits(self) -> SubagentLimits:
        return SubagentLimits(token_budget=self.subagent_token_budget,
                              timeout_seconds=self.subagent_timeout_seconds,
                              max_parent_turns=self.max_model_turns_per_run,
                              parent_context_chars=self.model_context_chars,
                              tool_timeout_seconds=self.tool_timeout_seconds,
                              core_call_timeout_seconds=self.core_call_timeout_seconds,
                              core_read_timeout_seconds=self.core_read_timeout_seconds,
                              module_tool_timeout_seconds=self.module_tool_timeout_seconds,
                              max_upload_bytes=self.max_upload_bytes)

    @property
    def runtime_enabled(self) -> bool:
        return self.model is not None and self.ledger_path is not None

    def module_hub(self, workspace: Workspace) -> HubEndpoint | None:
        explicit = self.module_hubs.get(workspace.id)
        if explicit is not None:
            return explicit
        if self.default_module_hub is None:
            return None
        # The actual execution directory, not the UI id or client name.
        return replace(self.default_module_hub,
                       execution_path=(None if workspace.id == CHAT_ROUTE and not workspace.path.is_dir()
                                       else str(workspace.path)))

    def chat_directory(self, conversation_id: str, *, initialize: bool = False) -> Workspace:
        if self.scratch_root is None or not re.fullmatch(r"conv-[0-9a-f]{16}", conversation_id):
            raise ValueError("Ordinary chat directory is not configured")
        root = self.scratch_root
        if root.resolve(strict=True) != root or not root.is_dir():
            raise ValueError("Scratch root is no longer available")
        path = root / conversation_id
        if path.is_symlink() or path.resolve() != path:
            raise ValueError("Chat directory is not a canonical child of the scratch root")
        if initialize:
            try:
                path.mkdir()
            except FileExistsError:
                if not path.is_dir() or path.is_symlink():
                    raise ValueError("Scratch directory collision") from None
            else:
                with (path / "README.md").open("x", encoding="utf-8") as note:
                    note.write("# Temporary conversation files\n\nOrdinary working directory; not a registered research project.\n")
            inputs = path / "inputs"
            if inputs.is_symlink() or inputs.resolve() != inputs:
                raise ValueError("Scratch input directory is not canonical")
            inputs.mkdir(exist_ok=True)
        return Workspace(CHAT_ROUTE, path, (path,), path / "inputs")

    def module_servers(self, workspace: Workspace) -> Mapping[str, tuple[str, ...] | HubEndpoint]:
        hub = self.module_hub(workspace)
        if hub is None:
            return self.mcp_servers
        return {"bioharness-modules": hub, **{
            name: argv for name, argv in self.mcp_servers.items()
            if name != "bioharness-modules" and name not in self.managed_stdio_servers
        }}

    def module_server_names(self) -> set[str]:
        return set(self.mcp_servers) | ({"bioharness-modules"}
                                        if self.module_hubs or self.default_module_hub else set())

    def all_hubs(self) -> tuple[HubEndpoint, ...]:
        return (*self.module_hubs.values(), *((self.default_module_hub,) if self.default_module_hub else ()))

    def verified_subagent_efforts(self, model: ModelSettings) -> tuple[str, ...]:
        return self.efforts_for_model(model.base_url, model.name)

    def efforts_for_model(self, base_url: str, name: str) -> tuple[str, ...]:
        return tuple(self.subagent_efforts.get(f"{base_url.rstrip('/')}|{name}", ()))

    def verified_model_window(self, model: ModelSettings) -> ModelWindow | None:
        raw = self.model_windows.get(f"{model.base_url.rstrip('/')}|{model.name}")
        return ModelWindow.model_validate(raw) if raw is not None else None

    def __post_init__(self) -> None:
        if not isinstance(self.workspaces, WorkspaceMap):
            object.__setattr__(self, "workspaces", WorkspaceMap(self.workspaces))
        forbidden = sorted(name for name in self.tool_env_passthrough
                           if name in _FORBIDDEN_TOOL_ENV or name.startswith("BIOHARNESS_WEB_"))
        if forbidden:
            raise ValueError(
                "BIOHARNESS_WEB_TOOL_ENV must not pass " + ", ".join(forbidden)
                + ": Core receives its workspace per call, and a service-wide state/workspace/config "
                  "value would merge every project's Core records")
        if self.local_node_id is not None and not _NEXUS_NODE.fullmatch(self.local_node_id):
            raise ValueError("LOCAL_NODE_ID must identify the actual local Nexus node")
        if self.import_roots and (self.local_node_id is None or not self.runtime_enabled):
            raise ValueError("Directory import requires local Nexus identity and the existing native ledger")
        for parent in self.import_roots.values():
            if (parent in (Path("/"), Path.home().resolve())
                    or ".bioharness" in parent.parts
                    or (self.scratch_root is not None
                        and (parent.is_relative_to(self.scratch_root)
                             or self.scratch_root.is_relative_to(parent)))
                    or (self.ledger_path is not None and self.ledger_path.resolve().is_relative_to(parent))):
                raise ValueError("Import parent must be independent from private state and scratch")
        if any(_LOCATOR_ID.fullmatch(key) and w.locator_node_id is None
               for key, w in self.workspaces.items()):
            raise ValueError("Locator workspace ids cannot be reused as legacy directory ids")
        imported = [w for w in self.workspaces.values() if w.locator_node_id is not None]
        for ws in imported:
            if self.workspaces.get(ws.id) is not ws:
                raise ValueError("Imported workspace locator conflicts with local identity or an existing workspace")
            if not ws.connection_authorized:
                # A degraded restored locator never executes; it is listed as
                # unavailable with its diagnostic instead of blocking startup.
                continue
            if (ws.locator_node_id != self.local_node_id
                    or ws.id != locator_id(ws.locator_node_id, ws.path)
                    or self.workspaces.get(ws.id) is not ws
                    or any(other is not ws and other.path == ws.path and other.connection_authorized
                           for other in self.workspaces.values())):
                raise ValueError("Imported workspace locator conflicts with local identity or an existing workspace")
        if self.scratch_root is not None:
            root = self.scratch_root
            if (root != root.resolve(strict=True) or not root.is_dir()
                    or root in (Path("/"), Path.home().resolve())
                    or ".bioharness" in root.parts
                    or any(root.is_relative_to(w.path) or w.path.is_relative_to(root)
                           for w in self.workspaces.values() if w.connection_authorized)
                    or (self.ledger_path is not None and self.ledger_path.resolve().is_relative_to(root))):
                raise ValueError("Scratch must be an independent ordinary directory")
        for key, window in self.model_windows.items():
            if (not isinstance(key, str) or key.count("|") != 1
                    or not key.split("|")[0].startswith(("http://", "https://"))
                    or key.split("|")[0].endswith("/") or not key.split("|")[1].strip()):
                raise ValueError("model window contracts require a reviewed endpoint|model")
            ModelWindow.model_validate(window)
        if (set(self.module_hubs) - set(self.workspaces)
                or any(not isinstance(v, HubEndpoint) for v in self.module_hubs.values())
                or len({v.manager_workspace_id for v in self.module_hubs.values()
                        if v.manager_workspace_id is not None}) != sum(
                            v.manager_workspace_id is not None for v in self.module_hubs.values())):
            raise ValueError("Module Hubs must identify distinct configured workspaces")
        # One listener may serve several workspaces. Never accept ambiguous
        # shared endpoints without distinct Manager identities and credentials.
        if (self.default_module_hub is not None
                and (self.default_module_hub.execution_node is None
                     or self.default_module_hub.execution_path is not None)):
            raise ValueError("Default Modules Hub requires a shared service profile")
        if (set(self.managed_stdio_servers) - set(self.mcp_servers)
                or any(not _ID.fullmatch(n) for n in self.managed_stdio_servers)):
            raise ValueError("Superseded managed stdio names must identify configured MCP servers")
        hubs = self.all_hubs()
        for url in {v.url for v in hubs}:
            group = [v for v in hubs if v.url == url]
            if len(group) > 1:
                credentials = [token for v in group for token in (v.token, v.management_token)]
                if (any(v.manager_workspace_id is None for v in group)
                        or len(set(credentials)) != len(credentials)):
                    raise ValueError("Shared Module Hub URL requires distinct workspace identities and credentials")
        for key, levels in self.subagent_efforts.items():
            if (not isinstance(key, str) or key.count("|") != 1
                    or not key.split("|")[0].startswith(("http://", "https://"))
                    or key.split("|")[0].endswith("/") or not key.split("|")[1].strip()
                    or not isinstance(levels, (tuple, list)) or not levels
                    or any(not isinstance(level, str) or level not in SUBAGENT_EFFORT_LEVELS for level in levels)
                    or len(set(levels)) != len(levels)):
                raise ValueError("subagent effort contracts require a reviewed endpoint|model and verified levels")
        self.default_subagent_limits()
        for key, value in self.subagent_tools.items():
            if (not isinstance(key, str) or key.count("/") != 1
                    or key.split("/")[0] not in self.module_server_names()
                    or not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{64}", value)):
                raise ValueError("subagent tool allowlist must name a configured server/tool and reviewed SHA-256")
        # Also for settings built in code: an empty token would authenticate anyone.
        if len(self.access_token) < MIN_TOKEN_LENGTH:
            raise ValueError(
                "BIOHARNESS_WEB_ACCESS_TOKEN is required "
                f"(at least {MIN_TOKEN_LENGTH} characters)"
            )
        if (self.login_username is None) != (self.login_password_hash is None):
            raise ValueError("LOGIN_USERNAME and LOGIN_PASSWORD_HASH must be configured together")
        if self.login_username is not None:
            from .auth_password import password_hash_valid
            if (not re.fullmatch(r"[A-Za-z][A-Za-z0-9_.-]{1,63}", self.login_username)
                    or not password_hash_valid(self.login_password_hash or "")):
                raise ValueError("Invalid Web account name or salted scrypt password hash")

    @classmethod
    def from_env(cls, env: Mapping[str, str] = os.environ) -> "Settings":
        def get(name: str, default: str = "") -> str:
            return env.get("BIOHARNESS_WEB_" + name, default).strip()

        service_id = get("SERVICE_ID", "bioharness-web")
        if not _ID.fullmatch(service_id):
            raise ValueError("BIOHARNESS_WEB_SERVICE_ID must be a short identifier")

        poll = float(get("POLL_INTERVAL_SECONDS", "5"))
        if poll < 1.0:
            raise ValueError("poll interval must be >= 1 second")
        preview_max_bytes = int(get("EVIDENCE_PREVIEW_MAX_BYTES", "131072"))
        if preview_max_bytes < 4096:
            raise ValueError("evidence preview max bytes must be >= 4096")
        max_upload_bytes = int(get("MAX_UPLOAD_BYTES")) if get("MAX_UPLOAD_BYTES") else None
        if max_upload_bytes is not None and max_upload_bytes <= 0:
            raise ValueError("BIOHARNESS_WEB_MAX_UPLOAD_BYTES must be positive")

        model_values = {name: get("MODEL_" + name) for name in ("BASE_URL", "API_KEY", "NAME")}
        ledger = get("LEDGER")
        if any(model_values.values()) and not (all(model_values.values()) and ledger):
            raise ValueError(
                "the native runtime needs BIOHARNESS_WEB_MODEL_BASE_URL, _MODEL_API_KEY, "
                "_MODEL_NAME and BIOHARNESS_WEB_LEDGER together")
        model = None
        if all(model_values.values()):
            model = ModelSettings(base_url=model_values["BASE_URL"], api_key=model_values["API_KEY"],
                                  name=model_values["NAME"])
            if not os.path.isabs(ledger) or not Path(ledger).parent.is_dir():
                raise ValueError("BIOHARNESS_WEB_LEDGER must be an absolute file path in an existing directory")

        call_timeout = float(get("CORE_CALL_TIMEOUT_SECONDS")) if get("CORE_CALL_TIMEOUT_SECONDS") else None
        if call_timeout is not None and call_timeout <= 0:
            raise ValueError("BIOHARNESS_WEB_CORE_CALL_TIMEOUT_SECONDS must be positive")

        enabled = get("SUBAGENTS_ENABLED", "0")
        if enabled not in ("0", "1"):
            raise ValueError("BIOHARNESS_WEB_SUBAGENTS_ENABLED must be 0 or 1")
        allowlist = json.loads(get("SUBAGENT_TOOLS", "{}"))
        if not isinstance(allowlist, dict):
            raise ValueError("BIOHARNESS_WEB_SUBAGENT_TOOLS must be a JSON object")
        efforts = json.loads(get("SUBAGENT_EFFORTS", "{}"))
        if not isinstance(efforts, dict):
            raise ValueError("BIOHARNESS_WEB_SUBAGENT_EFFORTS must be a JSON object")
        windows = json.loads(get("MODEL_WINDOWS", "{}"))
        if not isinstance(windows, dict):
            raise ValueError("BIOHARNESS_WEB_MODEL_WINDOWS must be a JSON object")
        scratch = _directory(get("SCRATCH_ROOT"), "SCRATCH_ROOT") if get("SCRATCH_ROOT") else None
        local_node = get("LOCAL_NODE_ID") or None
        import_roots = parse_import_roots(get("IMPORT_ROOTS"))
        workspaces = parse_workspaces(get("WORKSPACES"), allow_empty=scratch is not None,
                                      local_node_id=local_node)
        # Credentials must not be located under the ordinary file roots.
        token_roots = dict(workspaces)
        if scratch is not None:
            token_roots[CHAT_ROUTE] = Workspace(CHAT_ROUTE, scratch, (scratch,))
        return cls(
            subagents_enabled=enabled == "1",
            subagent_tools=allowlist,
            subagent_efforts=efforts,
            model_windows=windows,
            subagent_token_budget=int(get("SUBAGENT_TOKEN_BUDGET")) if get("SUBAGENT_TOKEN_BUDGET") else None,
            subagent_timeout_seconds=float(get("SUBAGENT_TIMEOUT_SECONDS")) if get("SUBAGENT_TIMEOUT_SECONDS") else None,
            core_call_timeout_seconds=call_timeout,
            model=model,
            ledger_path=Path(ledger) if model else None,
            mcp_servers=parse_mcp_servers(get("MCP_SERVERS")),
            module_hubs=parse_module_hubs(get("MODULE_HUBS"), workspaces, credential_roots=token_roots),
            default_module_hub=parse_default_module_hub(get("DEFAULT_MODULE_HUB"), token_roots),
            scratch_root=scratch,
            local_node_id=local_node,
            import_roots=import_roots,
            local_manager_file=Path(get("LOCAL_MANAGER_FILE")) if get("LOCAL_MANAGER_FILE") else None,
            local_manager_operator_token_file=Path(get("LOCAL_MANAGER_OPERATOR_TOKEN_FILE")) if get("LOCAL_MANAGER_OPERATOR_TOKEN_FILE") else None,
            receptor=parse_receptor(get("RECEPTOR_URL"), get("RECEPTOR_TOKEN_FILE"), token_roots),
            managed_stdio_servers=tuple(name.strip() for name in get("MANAGED_STDIO_SERVERS").split(",")
                                        if name.strip()),
            tool_env_passthrough=tuple(name.strip() for name in get("TOOL_ENV").split(",") if name.strip()),
            service_id=service_id,
            workspaces=workspaces,
            access_token=get("ACCESS_TOKEN"),
            login_username=get("LOGIN_USERNAME") or None,
            login_password_hash=get("LOGIN_PASSWORD_HASH") or None,
            core_cli=get("CORE_CLI", "bioharness-host"),
            governance_cli=get("GOVERNANCE_CLI", "bioharness-governance"),
            literature_cli=get("LITERATURE_CLI", "bioharness-literature"),
            paperseek_cli=get("PAPERSEEK_CLI", "paperseek"),
            papersearch_cli=get("PAPERSEARCH_CLI", "paper-search"),
            statistics_cli=get("STATISTICS_CLI", "bioharness-statistics-report-binding"),
            protein_cli=get("PROTEIN_CLI", "bioharness-protein-methods"),
            host=get("HOST", "127.0.0.1"),
            port=int(get("PORT", "8080")),
            poll_interval_seconds=poll,
            evidence_preview_max_bytes=preview_max_bytes,
            max_upload_bytes=max_upload_bytes,
        )


def _directory(raw: object, what: str) -> Path:
    if not isinstance(raw, str) or not os.path.isabs(raw):
        raise ValueError(f"{what} must be an absolute directory path")
    path = Path(raw).resolve()
    if not path.is_dir():
        raise ValueError(f"{what} is not an existing directory")
    if path == Path(path.anchor) or path == Path.home().resolve():
        raise ValueError(f"{what} must be a project directory, not / or the home directory")
    return path


def parse_workspaces(raw: str, *, allow_empty: bool = False,
                     local_node_id: str | None = None) -> dict[str, Workspace]:
    """Existing explicit workspace configuration; a locator entry is an
    operator-provisioned import of a previously identified same-node directory.
    It is not a browser path selector or a new registration store.
    """
    if not raw:
        if allow_empty:
            return {}
        raise ValueError("BIOHARNESS_WEB_WORKSPACES is required (JSON object)")
    try:
        data = json.loads(raw)
    except ValueError:
        raise ValueError("BIOHARNESS_WEB_WORKSPACES is not valid JSON") from None
    if not isinstance(data, dict) or (not data and not allow_empty):
        raise ValueError("BIOHARNESS_WEB_WORKSPACES must be a non-empty JSON object")

    workspaces: dict[str, Workspace] = {}
    for workspace_id, value in data.items():
        if not _ID.fullmatch(workspace_id):
            raise ValueError(f"workspace id '{workspace_id}' is not a short identifier")
        spec = {"path": value} if isinstance(value, str) else value
        if not isinstance(spec, dict) or set(spec) - {"path", "locator", "evidence_roots", "upload_root", "history_only"}:
            raise ValueError(f"workspace '{workspace_id}' must be a path or an object")
        locator = spec.get("locator")
        label = None
        node_id = None
        if "locator" in spec:
            if ("path" in spec or not isinstance(locator, dict)
                    or set(locator) != {"node_id", "canonical_path"}):
                raise ValueError("Imported workspace requires an exact locator instead of path")
            node_id = locator["node_id"]
            if (not isinstance(node_id, str) or not _NEXUS_NODE.fullmatch(node_id)
                    or node_id != local_node_id):
                # Do not even resolve a foreign node's path on this host.
                raise ValueError("Imported workspace locator is not on the configured local Nexus node")
            value = locator["canonical_path"]
            if (not isinstance(value, str) or not value.startswith("/") or value.startswith("//")
                    or any(ord(c) < 32 or 127 <= ord(c) < 160 for c in value)):
                raise ValueError("Imported workspace needs a canonical absolute directory")
            path = Path(value)
            if (str(path) != value or ".." in path.parts or ".bioharness" in path.parts
                    or path in (Path("/"), Path.home().resolve())):
                raise ValueError("Imported workspace needs a canonical project directory")
            # Persist the exact previously observed identity even if the
            # directory is temporarily unavailable. Recheck before each use.
            label = workspace_id
            workspace_id = locator_id(node_id, path)
        else:
            path = _directory(spec.get("path"), f"workspace '{workspace_id}' path")
        extra = spec.get("evidence_roots", [])
        if not isinstance(extra, list):
            raise ValueError(f"workspace '{workspace_id}' evidence_roots must be a list")
        roots = tuple(dict.fromkeys([path] + [
            _directory(item, f"workspace '{workspace_id}' evidence root") for item in extra
        ]))
        upload_root = None
        if spec.get("upload_root") is not None:
            raw_upload = spec.get("upload_root")
            if not isinstance(raw_upload, str) or not os.path.isabs(raw_upload):
                raise ValueError(f"workspace '{workspace_id}' upload_root must be an absolute directory path")
            raw_path = Path(raw_upload)
            if raw_path.is_symlink():
                raise ValueError(f"workspace '{workspace_id}' upload_root cannot be a symlink")
            candidate = _directory(raw_upload, f"workspace '{workspace_id}' upload_root")
            state_dir = (path / ".bioharness").resolve()
            if candidate == state_dir or candidate.is_relative_to(state_dir):
                raise ValueError(f"workspace '{workspace_id}' upload_root cannot be under .bioharness")
            if not any(candidate == r or candidate.is_relative_to(r) for r in roots):
                raise ValueError(
                    f"workspace '{workspace_id}' upload_root must reside within configured evidence_roots"
                )
            upload_root = candidate
        history_only = spec.get("history_only", False)
        if type(history_only) is not bool:
            raise ValueError("history_only must be a boolean")
        if workspace_id in workspaces:
            raise ValueError("Duplicate workspace identity")
        if any(other.path == path and (node_id is not None or other.locator_node_id is not None)
               for other in workspaces.values()):
            raise ValueError("Directory already has a workspace identity; preserve its existing binding")
        workspaces[workspace_id] = Workspace(
            id=workspace_id, path=path, evidence_roots=roots, upload_root=upload_root,
            history_only=history_only, locator_node_id=node_id, display_name=label
        )
    return workspaces


def parse_mcp_servers(raw: str) -> dict[str, tuple[str, ...]]:
    """BIOHARNESS_WEB_MCP_SERVERS: {"<name>": ["<command>", "<arg>", ...]}."""
    if not raw:
        return {}
    try:
        data = json.loads(raw)
    except ValueError:
        raise ValueError("BIOHARNESS_WEB_MCP_SERVERS is not valid JSON") from None
    if not isinstance(data, dict):
        raise ValueError("BIOHARNESS_WEB_MCP_SERVERS must be a JSON object")
    servers: dict[str, tuple[str, ...]] = {}
    for name, argv in data.items():
        if not _ID.fullmatch(name):
            raise ValueError(f"MCP server name '{name}' is not a short identifier")
        if (not isinstance(argv, list) or not argv
                or not all(isinstance(item, str) and item for item in argv)):
            raise ValueError(f"MCP server '{name}' must be a non-empty list of strings")
        servers[name] = tuple(argv)
    return servers


def _hub_token(raw: str, workspaces: Mapping[str, Workspace]) -> str:
    p = Path(raw)
    if not p.is_absolute() or p.is_symlink():
        raise ValueError()
    p = p.resolve(strict=True)
    if any(p.is_relative_to(root) for ws in workspaces.values()
           for root in (ws.path, *ws.evidence_roots)):
        raise ValueError()
    fd = os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as f:
        info = os.fstat(f.fileno())
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
                or info.st_mode & 0o077 or info.st_size > 4097):
            raise ValueError()
        return f.read(4098).decode("ascii").strip()


def parse_module_hubs(raw: str, workspaces: Mapping[str, Workspace], *,
                      credential_roots: Mapping[str, Workspace] | None = None) -> dict[str, HubEndpoint]:
    """Read only operator-mounted private credential files outside research roots."""
    if not raw:
        return {}
    try:
        data = json.loads(raw)
        if not isinstance(data, dict) or set(data) - set(workspaces):
            raise ValueError()
        result = {}
        base = {"url", "token_file"}
        management = {"manager_workspace_id", "management_token_file"}
        for key, entry in data.items():
            if (not isinstance(entry, dict) or set(entry) not in (base, base | management)
                    or not all(isinstance(v, str) for v in entry.values())):
                raise ValueError()
            result[key] = HubEndpoint(entry["url"], _hub_token(entry["token_file"], credential_roots or workspaces),
                manager_workspace_id=entry.get("manager_workspace_id"),
                management_token=_hub_token(entry["management_token_file"], credential_roots or workspaces)
                                 if "management_token_file" in entry else None)
        return result
    except (OSError, UnicodeError, ValueError, TypeError):
        raise ValueError("BIOHARNESS_WEB_MODULE_HUBS requires configured workspaces, "
                         "fixed loopback URLs and owner-private external token files") from None

def parse_default_module_hub(raw: str, workspaces: Mapping[str, Workspace]) -> HubEndpoint | None:
    if not raw:
        return None
    try:
        entry = json.loads(raw)
        keys = {"url", "token_file", "manager_workspace_id", "management_token_file", "node_id"}
        if (not isinstance(entry, dict) or set(entry) != keys
                or not all(isinstance(v, str) for v in entry.values())):
            raise ValueError()
        return HubEndpoint(entry["url"], _hub_token(entry["token_file"], workspaces),
                           manager_workspace_id=entry["manager_workspace_id"],
                           management_token=_hub_token(entry["management_token_file"], workspaces),
                           execution_node=entry["node_id"])
    except (OSError, UnicodeError, TypeError, ValueError):
        raise ValueError("Default Modules Hub requires a trusted shared profile and node") from None


def parse_receptor(url_raw: str, token_file_raw: str,
                   workspaces: Mapping[str, Workspace]) -> ReceptorEndpoint | None:
    if not url_raw and not token_file_raw:
        return None
    if not url_raw or not token_file_raw:
        raise ValueError(
            "BIOHARNESS_WEB_RECEPTOR_URL and BIOHARNESS_WEB_RECEPTOR_TOKEN_FILE must be configured together"
        )
    try:
        token = _hub_token(token_file_raw, workspaces)
        return ReceptorEndpoint(url_raw.rstrip("/"), token)
    except (OSError, UnicodeError, TypeError, ValueError):
        raise ValueError(
            "Receptor requires a fixed loopback URL and an owner-private external token file"
        ) from None



def parse_import_roots(raw: str) -> dict[str, Path]:
    """Trusted pre-approved direct-child parents, not browser-selected paths.

    An unavailable parent may remain configured after a restart; it will refuse
    listing/import until restored. Do not create it as a side effect of parsing.
    """
    if not raw:
        return {}
    try:
        data = json.loads(raw)
    except ValueError:
        raise ValueError("IMPORT_ROOTS must be a JSON object") from None
    if not isinstance(data, dict):
        raise ValueError("IMPORT_ROOTS must be a JSON object")
    result: dict[str, Path] = {}
    for name, value in data.items():
        if not isinstance(name, str) or not _ID.fullmatch(name):
            raise ValueError("Invalid approved import parent name")
        if (not isinstance(value, str) or not value.startswith("/") or value.startswith("//")
                or any(ord(c) < 32 or 127 <= ord(c) < 160 for c in value)):
            raise ValueError("Import parent requires an absolute canonical Linux directory")
        parent = Path(value)
        if (str(parent) != value or ".." in parent.parts
                or parent in (Path("/"), Path.home().resolve()) or ".bioharness" in parent.parts):
            raise ValueError("Import parent must be a canonical approved directory")
        if parent in result.values():
            raise ValueError("Duplicate approved import parent")
        result[name] = parent
    return result
