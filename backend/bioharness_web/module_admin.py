"""Local-admin Module lifecycle actions that shell out to the Manager's own ``bh-mod``.

No installation, verification, binding or configuration logic lives here: every
mutation is one or more ``bh-mod`` invocations (install-module, bind, upgrade,
uninstall --unbind, configure, set-enabled), run as background jobs on the event
loop's subprocess support. Off unless the operator sets BIOHARNESS_WEB_MODULE_ADMIN.
Secret values are passed to ``bh-mod configure --secrets-stdin`` and never stored,
logged or returned.
"""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import re
import secrets as _secrets
import time
from typing import Annotated, Literal, Mapping

from pydantic import BaseModel, ConfigDict, Field, field_validator

_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
_MODULE = re.compile(r"^[a-z][a-z0-9-]{0,63}$")
_VERSION = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+(?:[A-Za-z0-9.+-]+)?$")
_KINDS = ("path", "string", "number", "boolean", "secret_ref", "entrypoint_ref")


class AdminError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def _absolute(value: str) -> str:
    if not isinstance(value, str) or not os.path.isabs(value) or "\x00" in value:
        raise ValueError("expected an absolute path")
    return value


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


class AdminWorkspace(_Strict):
    """Operator wiring of one Web workspace to its Manager workspace and Hub."""
    deployment: str  # the Hub deployment JSON bh-mod keeps in step
    hub_stop: list[str] = Field(min_length=1)
    hub_start: list[str] = Field(min_length=1)

    _paths = field_validator("deployment")(_absolute)

    @field_validator("hub_stop", "hub_start")
    @classmethod
    def fixed_argv(cls, argv: list[str]) -> list[str]:
        _absolute(argv[0])
        return argv


class ModuleAdminConfig(_Strict):
    bh_mod: str
    root: str
    node: str
    modules_checkout: str
    wheelhouse: str | None = None
    python: str | None = None
    workspaces: dict[str, AdminWorkspace] = Field(min_length=1)

    _paths = field_validator("bh_mod", "root", "modules_checkout")(_absolute)

    @field_validator("wheelhouse", "python")
    @classmethod
    def optional_path(cls, value: str | None) -> str | None:
        return None if value is None else _absolute(value)

    @field_validator("node")
    @classmethod
    def node_name(cls, value: str) -> str:
        if not _NAME.fullmatch(value):
            raise ValueError("invalid Manager node id")
        return value


def parse_module_admin(raw: str, workspaces: Mapping[str, object]) -> ModuleAdminConfig | None:
    if not raw:
        return None
    config = ModuleAdminConfig.model_validate_json(raw)
    if set(config.workspaces) - set(workspaces):
        raise ValueError("BIOHARNESS_WEB_MODULE_ADMIN names an unconfigured workspace")
    if not Path(config.bh_mod).is_file() or not Path(config.modules_checkout, "packages").is_dir():
        raise ValueError("BIOHARNESS_WEB_MODULE_ADMIN requires an existing bh-mod and Modules checkout")
    return config


def _version_key(version: str):
    return tuple(int(x) if x.isdigit() else x for x in re.split(r"[.+-]", version))


def available_manifests(config: ModuleAdminConfig) -> dict[str, dict[str, dict]]:
    """packages/*/manifests/*.json of the configured checkout, keyed by module id and version.

    Only public descriptor fields are read; bh-mod verifies everything again.
    """
    found: dict[str, dict[str, dict]] = {}
    for path in sorted(Path(config.modules_checkout, "packages").glob("*/manifests/*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            module, version = data["id"], data["version"]
            revision = data["source"]["revision"]
            fields = [{"name": c["name"], "kind": c["kind"], "required": bool(c["required"])}
                      for c in data.get("configuration", [])]
            tools = sorted(n for c in data.get("contributes", {}).get("mcp", []) for n in c["allowlist"])
        except (OSError, ValueError, KeyError, TypeError):
            continue
        if (not isinstance(module, str) or not _MODULE.fullmatch(module)
                or not isinstance(version, str) or not _VERSION.fullmatch(version)
                or path.stem != version
                or any(f["kind"] not in _KINDS or not _NAME.fullmatch(f["name"]) for f in fields)):
            continue
        found.setdefault(module, {})[version] = {
            "version": version, "revision": revision, "path": path,
            "configuration": fields, "mcp_tools": tools,
            "dependencies": [f"{d['id']}@{d['version']}"
                             for d in data.get("dependencies", {}).get("modules", [])],
        }
    return found


class Job(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    workspace_id: str
    action: str
    module: str | None = None
    state: Literal["queued", "running", "succeeded", "failed"] = "queued"
    created_at: float
    finished_at: float | None = None
    steps: list[dict] = Field(default_factory=list)
    result: dict | None = None
    error: str | None = None


class ModuleAdmin:
    """Background bh-mod jobs; one at a time per workspace so Hub stop/start never interleave."""

    def __init__(self, config: ModuleAdminConfig, workspace_paths: Mapping[str, Path]):
        self.config = config
        self.paths = dict(workspace_paths)
        self.jobs: dict[str, Job] = {}
        self.locks: dict[str, asyncio.Lock] = {}
        self.tasks: set[asyncio.Task] = set()

    def enabled_for(self, workspace_id: str) -> bool:
        return workspace_id in self.config.workspaces and workspace_id in self.paths

    def _wiring(self, workspace_id: str) -> AdminWorkspace:
        if not self.enabled_for(workspace_id):
            raise AdminError(404, "MODULE_ADMIN_DISABLED", "Module administration is not enabled for this workspace")
        return self.config.workspaces[workspace_id]

    def _base(self) -> list[str]:
        return [self.config.bh_mod, "--root", self.config.root, "--node", self.config.node]

    async def _run(self, argv: list[str], stdin: bytes | None = None,
                   redact: tuple[str, ...] = ()) -> tuple[int, str, str]:
        process = await asyncio.create_subprocess_exec(
            *argv, stdin=asyncio.subprocess.PIPE if stdin is not None else asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            env={k: v for k, v in os.environ.items()
                 if not k.startswith("BIOHARNESS_WEB_")})
        out, err = await process.communicate(stdin)
        text_out, text_err = out.decode("utf-8", "replace"), err.decode("utf-8", "replace")
        for value in redact:
            text_out, text_err = text_out.replace(value, "[redacted]"), text_err.replace(value, "[redacted]")
        return process.returncode, text_out, text_err

    async def _control(self, argv: list[str], timeout: float = 300.0) -> int:
        """Run an operator Hub control command and return its exit code.

        A start command leaves the Hub running in the background. Its output is
        not captured: a detached grandchild can keep inherited pipe ends open,
        and waiting for pipe EOF would then never finish (seen under uvloop).
        """
        process = await asyncio.create_subprocess_exec(
            *argv, stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
            env={k: v for k, v in os.environ.items()
                 if not k.startswith("BIOHARNESS_WEB_")})
        try:
            return await asyncio.wait_for(process.wait(), timeout)
        except asyncio.TimeoutError:
            process.kill()
            await process.wait()
            raise AdminError(504, "HUB_CONTROL_TIMEOUT", "Hub control command did not finish") from None

    async def bh_mod(self, *args: str, stdin: bytes | None = None,
                     redact: tuple[str, ...] = ()) -> dict:
        code, out, err = await self._run([*self._base(), *args], stdin, redact)
        if code != 0:
            # bh-mod prints static, operator-safe diagnostics only.
            message = err.strip().splitlines()[-1] if err.strip() else f"bh-mod exited {code}"
            raise AdminError(409, "MODULE_MANAGER_REFUSED", message.removeprefix("module management failed: "))
        try:
            return json.loads(out)
        except ValueError:
            raise AdminError(502, "MODULE_MANAGER_OUTPUT", "bh-mod returned an unreadable result") from None

    # ---- read view -------------------------------------------------------

    async def view(self, workspace_id: str) -> dict:
        self._wiring(workspace_id)
        status = await self.bh_mod("status", "--workspace", str(self.paths[workspace_id]))
        manifests = await asyncio.to_thread(available_manifests, self.config)
        active = {r["module"]: r for r in status["installations"] if not r["retired"]}
        bindings = {b["module"]: b for b in status["bindings"] or []}
        modules = []
        for module in sorted(set(manifests) | set(active)):
            versions = sorted(manifests.get(module, {}), key=_version_key)
            installed = active.get(module)
            binding = bindings.get(module)
            latest = versions[-1] if versions else None
            config = None
            if binding is not None and installed is not None:
                try:
                    config = await self.bh_mod("configuration", str(self.paths[workspace_id]),
                                               binding["installation_id"], binding["instance_id"])
                except AdminError:
                    config = None
            declared = (manifests.get(module, {}).get(installed["version"], {}).get("configuration")
                        if installed else None)
            modules.append({
                "module": module,
                "available_versions": versions,
                "latest_version": latest,
                "installed": None if installed is None else {
                    "installation_id": installed["id"], "version": installed["version"],
                    "revision": installed["revision"],
                    "installation_status": installed["installation_status"]},
                "binding": None if binding is None else {
                    "instance_id": binding["instance_id"], "enabled": binding["enabled"],
                    "tools": binding["tools"]},
                "upgrade_to": (latest if installed and latest and installed["version"] in versions
                               and _version_key(latest) > _version_key(installed["version"]) else None),
                "configuration": (config["fields"] if config else
                                  [dict(f, set=False) for f in declared] if declared else []),
                "mcp_tools_latest": manifests.get(module, {}).get(latest, {}).get("mcp_tools", []) if latest else [],
            })
        return {"workspace_id": workspace_id, "manager_workspace_id": status["workspace_id"],
                "generation": (status["workspace"] or {}).get("generation"),
                "duplicate_active_modules": status.get("duplicate_active_modules", {}),
                "modules": modules,
                "jobs": [j.model_dump() for j in self.recent(workspace_id)]}

    def recent(self, workspace_id: str) -> list[Job]:
        jobs = [j for j in self.jobs.values() if j.workspace_id == workspace_id]
        return sorted(jobs, key=lambda j: j.created_at, reverse=True)[:20]

    def job(self, workspace_id: str, job_id: str) -> Job:
        job = self.jobs.get(job_id)
        if job is None or job.workspace_id != workspace_id:
            raise AdminError(404, "JOB_NOT_FOUND", "No such module administration job")
        return job

    # ---- jobs --------------------------------------------------------------

    def _start(self, workspace_id: str, action: str, module: str | None, work) -> Job:
        self._wiring(workspace_id)
        job = Job(id="job-" + _secrets.token_hex(8), workspace_id=workspace_id, action=action,
                  module=module, created_at=time.time())
        self.jobs[job.id] = job
        lock = self.locks.setdefault(workspace_id, asyncio.Lock())

        async def runner():
            async with lock:
                job.state = "running"
                try:
                    job.result = await work(job)
                    job.state = "succeeded"
                except AdminError as error:
                    job.error, job.state = error.message, "failed"
                except Exception as error:  # never leak raw subprocess/env details
                    job.error, job.state = type(error).__name__, "failed"
                finally:
                    job.finished_at = time.time()

        task = asyncio.get_running_loop().create_task(runner())
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)
        return job

    async def _step(self, job: Job, label: str, coroutine):
        entry = {"step": label, "state": "running"}
        job.steps.append(entry)
        try:
            value = await coroutine
        except AdminError as error:
            entry.update(state="failed", error=error.message)
            raise
        entry["state"] = "succeeded"
        return value

    async def _hub(self, job: Job, workspace_id: str, which: Literal["stop", "start"]):
        argv = getattr(self._wiring(workspace_id), "hub_" + which)

        async def run():
            code = await self._control(list(argv))
            if code != 0:
                raise AdminError(502, "HUB_CONTROL_FAILED", f"Hub {which} command exited {code}")
        await self._step(job, "hub-" + which, run())

    async def _with_hub_stopped(self, job: Job, workspace_id: str, work):
        await self._hub(job, workspace_id, "stop")
        try:
            return await work()
        finally:
            await self._hub(job, workspace_id, "start")

    def _manifest(self, module: str, version: str) -> dict:
        if not _MODULE.fullmatch(module) or not _VERSION.fullmatch(version):
            raise AdminError(422, "INVALID_MODULE", "Invalid module id or version")
        entry = available_manifests(self.config).get(module, {}).get(version)
        if entry is None:
            raise AdminError(404, "MANIFEST_NOT_FOUND", "No such module release in the configured checkout")
        return entry

    def _build_args(self) -> list[str]:
        args = ["--source-repo", self.config.modules_checkout]
        if self.config.wheelhouse:
            args += ["--wheelhouse", self.config.wheelhouse]
        if self.config.python:
            args += ["--python", self.config.python]
        return args

    async def install(self, workspace_id: str, module: str, version: str) -> Job:
        self._wiring(workspace_id)
        entry = await asyncio.to_thread(self._manifest, module, version)
        ws = str(self.paths[workspace_id])

        async def work(job: Job):
            installed = await self._step(job, "install-module", self.bh_mod(
                "install-module", str(entry["path"]), *self._build_args()))
            # A module with required configuration starts disabled until configured.
            disabled = any(f["required"] for f in entry["configuration"])

            async def bind():
                return await self._step(job, "bind", self.bh_mod(
                    "bind", ws, installed["installation_id"], *(["--disabled"] if disabled else [])))
            bound = await self._with_hub_stopped(job, workspace_id, bind)
            return {"installation_id": installed["installation_id"], "generation": bound["generation"],
                    "enabled": not disabled}
        return self._start(workspace_id, "install", module, work)

    async def upgrade(self, workspace_id: str, module: str, version: str) -> Job:
        self._wiring(workspace_id)
        entry = await asyncio.to_thread(self._manifest, module, version)

        async def work(job: Job):
            async def upgrade():
                return await self._step(job, "upgrade", self.bh_mod(
                    "upgrade", str(entry["path"]), *self._build_args()))
            return await self._with_hub_stopped(job, workspace_id, upgrade)
        return self._start(workspace_id, "upgrade", module, work)

    def uninstall(self, workspace_id: str, installation_id: str) -> Job:
        self._wiring(workspace_id)
        if not _NAME.fullmatch(installation_id):
            raise AdminError(422, "INVALID_INSTALLATION", "Invalid installation id")

        async def work(job: Job):
            async def uninstall():
                return await self._step(job, "uninstall", self.bh_mod("uninstall", installation_id, "--unbind"))
            return await self._with_hub_stopped(job, workspace_id, uninstall)
        return self._start(workspace_id, "uninstall", None, work)

    def set_enabled(self, workspace_id: str, installation_id: str, instance_id: str,
                    enabled: bool) -> Job:
        self._wiring(workspace_id)
        if not _NAME.fullmatch(installation_id) or not _NAME.fullmatch(instance_id):
            raise AdminError(422, "INVALID_BINDING", "Invalid installation or instance id")
        ws = str(self.paths[workspace_id])

        async def work(job: Job):
            async def toggle():
                status = await self.bh_mod("status", "--workspace", ws)
                generation = status["workspace"]["generation"]
                return await self._step(job, "set-enabled", self.bh_mod(
                    "set-enabled", ws, installation_id, instance_id, "true" if enabled else "false",
                    "--expected-generation", str(generation)))
            return await self._with_hub_stopped(job, workspace_id, toggle)
        return self._start(workspace_id, "enable" if enabled else "disable", None, work)

    async def configure(self, workspace_id: str, installation_id: str, instance_id: str,
                        values: dict[str, str], secrets: dict[str, str], unset: list[str]) -> Job:
        wiring = self._wiring(workspace_id)
        if not _NAME.fullmatch(installation_id) or not _NAME.fullmatch(instance_id):
            raise AdminError(422, "INVALID_BINDING", "Invalid installation or instance id")
        ws = str(self.paths[workspace_id])
        # Validate against the installed manifest's declared configuration.
        current = await self.bh_mod("configuration", ws, installation_id, instance_id)
        declared = {f["name"]: f["kind"] for f in current["fields"]}
        names = [*values, *secrets, *unset]
        if len(names) != len(set(names)) or set(names) - set(declared):
            raise AdminError(422, "UNDECLARED_CONFIGURATION", "Configuration names must be declared by the module")
        if any(declared[n] == "secret_ref" for n in values) or any(declared[n] != "secret_ref" for n in secrets):
            raise AdminError(422, "SECRET_FIELD_MISMATCH", "Secret fields are write-only and separate from values")
        if any(declared[n] == "entrypoint_ref" for n in values):
            raise AdminError(422, "OPERATOR_ONLY_FIELD", "Entrypoint references stay with the host operator")
        if any(not isinstance(v, str) or "\n" in v or "\x00" in v for v in [*values.values(), *secrets.values()]):
            raise AdminError(422, "INVALID_VALUE", "Configuration values must be single-line strings")
        args = ["configure", ws, installation_id, instance_id, "--deployment", wiring.deployment]
        for name, value in values.items():
            args += ["--set", f"{name}={value}"]
        for name in unset:
            args += ["--unset", name]
        stdin = None
        redact = tuple(v for v in secrets.values() if v)
        if secrets:
            args.append("--secrets-stdin")
            stdin = json.dumps(secrets).encode()

        async def work(job: Job):
            async def run():
                return await self._step(job, "configure", self.bh_mod(*args, stdin=stdin, redact=redact))
            result = await self._with_hub_stopped(job, workspace_id, run)
            return {k: result[k] for k in ("generation", "configured", "secrets_set", "missing_required")
                    if k in result}
        return self._start(workspace_id, "configure", None, work)
