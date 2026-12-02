"""T6: local, single-operator UI over the installed bh-mod public CLI.

The deployment file is an explicit allowlist, not an installation registry.
Manager owns all validation, lifecycle, configuration and persistence. Never
interpret a local status read as live MCP availability. No shell or Hub control.
"""
from __future__ import annotations

import asyncio
import json
import os
import stat
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field

from .settings import Settings

Name = Annotated[str, Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")]
Revision = Annotated[str, Field(pattern=r"^(?:[0-9a-f]{40}|[0-9a-f]{64})$")]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)


class Consumer(Strict):
    id: Name
    role: Literal["consumer", "authority"] = "consumer"
    deployment: str | None = None


class Recipe(Strict):
    # The operator prepares pinned artifacts (or complete config) outside
    # research directories. Browser selects only this declared recipe ID.
    id: Name
    operation: Literal["install-stack", "upgrade", "configure"]
    title: Name
    plan: str | None = None
    old_installation: Name | None = None
    new_installation: Name | None = None
    manifest: str | None = None
    source_repo: str | None = None
    wheel: str | None = None
    lock: str | None = None
    python: str | None = None
    wheel_sha256: str | None = None
    lock_sha256: str | None = None
    consumer: Name | None = None
    installation: Name | None = None
    instance: Name | None = None
    env_json: str | None = None


class Target(Strict):
    id: Name
    scope: Literal["public", "personal"]
    root: str
    node: Name
    cli: str
    writable: bool = False
    consumers: list[Consumer] = Field(default_factory=list)
    recipes: list[Recipe] = Field(default_factory=list)


class Deployment(Strict):
    targets: list[Target]


class Action(Strict):
    operation: Literal["enable", "disable", "unbind", "uninstall", "recipe"]
    installation: Name | None = None
    instance: Name | None = None
    revision: Revision | None = None
    consumer: Name | None = None
    generation: int | None = Field(default=None, ge=0)
    recipe: Name | None = None
    confirmed: Literal[True]


def _error(status: int, code: str, message: str):
    return HTTPException(status, {"origin": "modules-manager", "code": code, "message": message})


def _canonical(raw: str | Path, *, directory=False, private=False, system=False) -> Path:
    p = Path(raw)
    if not p.is_absolute() or p.resolve(strict=True) != p:
        raise ValueError("non-canonical manager path")
    st = p.lstat()
    if ((directory and not stat.S_ISDIR(st.st_mode)) or
            (not directory and not stat.S_ISREG(st.st_mode)) or
            st.st_uid not in ({os.geteuid(), 0} if system else {os.geteuid()}) or
            st.st_mode & (0o077 if private else 0o022)):
        raise ValueError("manager path is not owner controlled")
    return p


class LocalManager:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.targets: dict[str, Target] = {}
        self.locks: dict[str, asyncio.Lock] = {}
        if settings.local_manager_file is None:
            return
        if settings.host not in ("127.0.0.1", "localhost", "::1"):
            raise ValueError("local Manager requires a loopback single-operator Web service")
        self.protected = [p.resolve() for ws in settings.workspaces.values()
                          for p in (ws.path, *ws.evidence_roots)]
        self.protected += [p.resolve() for p in settings.import_roots.values()]
        if settings.scratch_root is not None:
            self.protected.append(settings.scratch_root.resolve())
        try:
            cfg = self._private(settings.local_manager_file)
            data = Deployment.model_validate_json(cfg.read_bytes())
            for t in data.targets:
                if t.id in self.targets or any(
                        Path(x.root).is_relative_to(t.root) or Path(t.root).is_relative_to(x.root)
                        for x in self.targets.values()):
                    raise ValueError("duplicate Manager target")
                root = self._private(t.root, directory=True)
                if root in (Path.home().resolve(), Path("/")) or any(
                        (p / ".git").exists() for p in (root, *root.parents)):
                    raise ValueError("manager must not be a source or home root")
                # Refuse a missing/partially initialized root; status must not
                # silently initialize a new Manager on an incorrect path.
                for sub in ("workspaces", "releases", "cache"):
                    self._private(root / sub, directory=True)
                self._cli(t)
                if len({c.id for c in t.consumers}) != len(t.consumers):
                    raise ValueError("duplicate consumer")
                if len({r.id for r in t.recipes}) != len(t.recipes):
                    raise ValueError("duplicate recipe")
                for c in t.consumers:
                    self._profile(t, c)
                    if c.deployment is not None:
                        self._private(c.deployment)
                for r in t.recipes:
                    self._recipe_args(t, r)
                self.targets[t.id] = t
                self.locks[t.id] = asyncio.Lock()
        except (ValueError, OSError, RuntimeError, TypeError, HTTPException):
            raise ValueError("Invalid owner-local Manager deployment configuration") from None

    def _private(self, p, *, directory=False):
        p = _canonical(p, directory=directory, private=True)
        if any(p.is_relative_to(r) or (directory and r.is_relative_to(p)) for r in self.protected):
            raise ValueError("Manager state must be outside research roots")
        if not directory:
            _canonical(p.parent, directory=True, private=True)
        return p

    def _cli(self, t):
        # Resolve the actual operator-pinned executable, not PATH or a browser value.
        p = _canonical(t.cli, system=True)
        if not os.access(p, os.X_OK):
            raise ValueError("Manager executable is unavailable")
        return p

    def _profile(self, t, c):
        base = Path(t.root) / "consumers"
        for p in (base, base / c.role, base / c.role / c.id):
            self._private(p, directory=True)
        return base / c.role / c.id

    def _consumer(self, t, cid):
        c = next((c for c in t.consumers if c.id == cid), None)
        if c is None:
            raise _error(404, "CONSUMER_UNKNOWN", "Consumer is not operator configured")
        return c

    def _target(self, tid):
        t = self.targets.get(tid)
        if t is None:
            raise _error(404, "MANAGER_UNKNOWN", "Local Manager is not configured")
        return t

    def directory(self):
        return {"enabled": bool(self.targets), "targets": [
            {"id": t.id, "scope": t.scope, "writable": t.writable,
             "consumers": [{"id": c.id, "role": c.role} for c in t.consumers]}
            for t in self.targets.values()]}

    async def _call(self, t, *args, mutation=False):
        # Capture output privately, but never relay arbitrary CLI stdout/stderr
        # or validation bodies. Use the owner's existing environment, excluding
        # Web-specific model/provider credentials, not browser-supplied env.
        try:
            self._private(t.root, directory=True)
            for sub in ("workspaces", "releases", "cache"):
                self._private(Path(t.root) / sub, directory=True)
            p = self._cli(t)
            env = {k: os.environ[k] for k in
                   ("PATH", "HOME", "LANG", "LC_ALL", "TZ", "XDG_CACHE_HOME")
                   if k in os.environ}
            proc = await asyncio.create_subprocess_exec(
                str(p), "--root", t.root, "--node", t.node, *map(str, args),
                cwd=t.root, env=env, stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
            # Do not abandon a mutating subprocess on request cancellation.
            # Hold the local operation lock until its actual exit; never replay.
            communication = asyncio.create_task(proc.communicate())
            try:
                stdout, _ = await asyncio.shield(communication)
            except asyncio.CancelledError:
                await communication
                raise
            if proc.returncode != 0:
                raise _error(409 if mutation else 503,
                             "MANAGER_REJECTED" if mutation else "MANAGER_UNAVAILABLE",
                             "Manager rejected the operation; inspect status and use the owner CLI for diagnostics." if mutation else
                             "Manager status could not be verified.")
            value = json.loads(stdout)
            if not isinstance(value, dict):
                raise ValueError("invalid result")
            return value
        except HTTPException:
            raise
        except (OSError, ValueError, RuntimeError):
            raise _error(503, "MANAGER_OUTCOME_UNKNOWN" if mutation else "MANAGER_UNAVAILABLE",
                         "Manager outcome is unknown; refresh and reconcile before any retry.") from None

    async def _status(self, t, c=None):
        if c is None:
            return await self._call(t, "status")
        try:
            profile = self._profile(t, c)
        except (OSError, ValueError):
            raise _error(503, "CONSUMER_UNAVAILABLE", "Configured Consumer is unavailable") from None
        result = await self._call(t, "status", "--workspace", profile)
        if result.get("consumer_profile") != {"consumer_id": c.id, "profile_role": c.role}:
            raise _error(503, "CONSUMER_IDENTITY", "Manager returned another Consumer")
        return result

    @staticmethod
    def _project(raw):
        # Only allowlisted identity/status fields. Never forward paths,
        # private configuration values or unrelated Manager data.
        keys = ("id", "module", "version", "revision", "installation_status",
                "installed", "retired", "managed_locally")
        return [{k: row[k] for k in keys} | {
            "configuration": [{k: f[k] for k in ("name", "kind", "required")}
                              for f in row["configuration"]]}
            for row in raw["installations"]]

    async def snapshot(self, tid):
        t = self._target(tid)
        try:
            raw = await self._status(t)
            consumers = []
            for c in t.consumers:
                try:
                    s = await self._status(t, c)
                    bindings = s["bindings"]
                    consumers.append({"id": c.id, "role": c.role, "status": "verified",
                        "generation": s["workspace"]["generation"],
                        "state": {k: s["workspace"][k] for k in ("pending_recovery", "binding_drift",
                                   "config_drift", "user_changes_pending")},
                        "bindings": None if bindings is None else [
                            {k: b[k] for k in ("installation_id", "module", "instance_id",
                                               "transport", "enabled", "tools", "contributions")}
                            | {"configuration_read": c.deployment is not None and b["transport"] == "local"
                                and "mcp" in b["contributions"] and "advisor" not in b["contributions"]}
                            for b in bindings]})
                except (HTTPException, OSError, ValueError, KeyError, TypeError):
                    consumers.append({"id": c.id, "role": c.role, "status": "unavailable",
                                      "bindings": None, "generation": None})
            return {"status": "verified", "id": tid, "scope": t.scope, "writable": t.writable,
                    "installations": self._project(raw), "module_conflicts": raw["module_conflicts"],
                    "consumers": consumers,
                    "recipes": [{"id": r.id, "operation": r.operation, "title": r.title}
                                for r in t.recipes] if t.writable else []}
        except (KeyError, TypeError, ValueError, OSError):
            raise _error(503, "MANAGER_UNAVAILABLE", "Manager response is not the current T4/T5 contract") from None

    async def configuration(self, tid, cid, installation, instance):
        t = self._target(tid)
        c = self._consumer(t, cid)
        if c.deployment is None:
            raise _error(409, "CONFIG_UNAVAILABLE", "No operator-prepared local deployment")
        try:
            profile, deployment = self._profile(t, c), self._private(c.deployment)
        except (OSError, ValueError):
            raise _error(503, "CONFIG_UNAVAILABLE", "Local configuration is unavailable") from None
        raw = await self._call(t, "show-config", profile, deployment, installation, instance)
        try:
            if (raw["installation_id"], raw["instance_id"], raw["configuration_target"]) != (
                    installation, instance, "local-mcp"):
                raise ValueError()
            return {k: raw[k] for k in ("module", "installation_id", "instance_id",
                                       "configuration_target", "state")} | {
                # Even ordinary values can contain private paths or unexpected
                # secrets. Show declared field state; edit via prepared recipe.
                "fields": [{k: f[k] for k in ("name", "kind", "required", "configured", "redacted")}
                           for f in raw["fields"]]}
        except (ValueError, KeyError, TypeError):
            raise _error(503, "CONFIG_UNAVAILABLE", "Configuration identity could not be verified") from None

    def _recipe_args(self, t, r):
        if r.operation == "install-stack":
            return ["install-stack", self._private(r.plan)]
        if r.operation == "upgrade":
            # Paths and checksums are trusted deployment choices, not user input.
            import re
            if not all(re.fullmatch(r"[0-9a-f]{64}", h or "") for h in
                       (r.wheel_sha256, r.lock_sha256)):
                raise ValueError("invalid artifact digests")
            if r.old_installation is None or r.new_installation is None:
                raise ValueError("missing release identity")
            return ["upgrade", r.old_installation, _canonical(r.manifest), r.new_installation,
                    "--source-repo", _canonical(r.source_repo, directory=True),
                    "--wheel", _canonical(r.wheel), "--wheel-sha256", r.wheel_sha256,
                    "--lock", _canonical(r.lock), "--lock-sha256", r.lock_sha256,
                    "--python", _canonical(r.python, system=True)]
        c = self._consumer(t, r.consumer)
        if c.deployment is None or r.installation is None or r.instance is None:
            raise ValueError("missing local configuration identity")
        return ["configure", self._profile(t, c), self._private(c.deployment),
                r.installation, r.instance, self._private(r.env_json)]

    async def action(self, tid, a: Action):
        t = self._target(tid)
        if not t.writable:
            raise _error(403, "MANAGER_READ_ONLY", "This Manager is read-only")
        # Only serializes this Web process; the Manager's own locks are still
        # the authority. No automatic replay, Hub start/stop, or bulk binding.
        if self.locks[tid].locked():
            raise _error(409, "MANAGER_BUSY", "Another local operation is in progress")
        async with self.locks[tid]:
            if a.operation == "recipe":
                r = next((r for r in t.recipes if r.id == a.recipe), None)
                if r is None:
                    raise _error(404, "RECIPE_UNKNOWN", "Operation is not operator prepared")
                try:
                    args = self._recipe_args(t, r)
                except (ValueError, OSError, TypeError):
                    raise _error(409, "RECIPE_UNAVAILABLE", "Prepared operation is unavailable; inspect with the owner CLI") from None
                if r.operation == "upgrade":
                    raw = await self._status(t)
                    old = next((item for item in raw["installations"] if item["id"] == r.old_installation), None)
                    if old is None or not old["managed_locally"] or old["retired"]:
                        raise _error(409, "RELEASE_CHANGED", "Local upgrade release is unavailable; refresh")
            else:
                c = self._consumer(t, a.consumer) if a.operation != "uninstall" else None
                raw = await self._status(t, c)
                release = next((r for r in raw["installations"] if r["id"] == a.installation), None)
                if release is None or release["revision"] != a.revision or release["retired"]:
                    raise _error(409, "RELEASE_CHANGED", "Release identity changed; refresh")
                if a.operation == "uninstall":
                    if not release["managed_locally"]:
                        raise _error(403, "NOT_LOCAL_RELEASE", "Remote provider is not locally managed")
                    args = ["uninstall", a.installation]
                else:
                    if (raw["workspace"]["generation"] != a.generation or raw["bindings"] is None or
                            not any((b["installation_id"], b["instance_id"]) ==
                                    (a.installation, a.instance) for b in raw["bindings"])):
                        raise _error(409, "BINDING_CHANGED", "Consumer binding changed; refresh")
                    args = ["unbind" if a.operation == "unbind" else "set-enabled",
                            self._profile(t, c), a.installation, a.instance]
                    if a.operation != "unbind":
                        args += ["true" if a.operation == "enable" else "false"]
                    args += ["--expected-generation", str(a.generation)]
            result = await self._call(t, *args, mutation=True)
            # CLI success is a recorded Manager operation, not a live refresh.
            return {"status": "manager-completed",
                    "refresh_required": bool(result.get("refresh_required", True)),
                    "operation": a.operation}


class _PrivateValidationRoute(APIRoute):
    """No echoed invalid request values in local administrative error responses."""
    def get_route_handler(self):
        handler = super().get_route_handler()
        async def handle(request: Request):
            try:
                return await handler(request)
            except RequestValidationError:
                raise _error(422, "MANAGER_REQUEST_INVALID", "Invalid local Manager request") from None
        return handle


def create_local_manager_router(settings: Settings):
    manager = LocalManager(settings)
    router = APIRouter(prefix="/api/local-modules", route_class=_PrivateValidationRoute)

    @router.get("")
    async def directory(response: Response):
        response.headers["Cache-Control"] = "no-store"
        return manager.directory()

    @router.get("/{target}")
    async def snapshot(target: Name, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return await manager.snapshot(target)

    @router.get("/{target}/config/{consumer}/{installation}/{instance}")
    async def configuration(target: Name, consumer: Name, installation: Name, instance: Name,
                            response: Response):
        response.headers["Cache-Control"] = "no-store"
        return await manager.configuration(target, consumer, installation, instance)

    @router.post("/{target}/action")
    async def action(target: Name, body: Action, request: Request, response: Response):
        # Local single-operator route only. Do not trust forwarded host/identity.
        # Cookie sessions are same-site strict; require a same-origin browser POST.
        origin = request.headers.get("origin")
        if origin is not None and origin != str(request.base_url).rstrip("/"):
            raise _error(403, "ORIGIN_REFUSED", "Cross-origin management is not permitted")
        response.headers["Cache-Control"] = "no-store"
        return await manager.action(target, body)

    return router
