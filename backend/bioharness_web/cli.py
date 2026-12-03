"""Run a configured public CLI without resource quotas or output truncation.

The command/arguments are fixed by the authorized host; no model shell.
Only explicit cancellation or real OS/tool failure ends its exchange.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
from typing import Sequence

log = logging.getLogger(__name__)

# The child gets only what it needs to start. It never sees this service's
# token or any provider credential, and no inherited BIOHARNESS_* override can
# redirect a call to another workspace, state directory or config.
_CHILD_ENV = ("PATH", "HOME", "USER", "LOGNAME", "LANG", "LANGUAGE", "TMPDIR", "TZ")
_REAP_SECONDS = 5.0


def _child_env(extra: Sequence[str] = ()) -> dict[str, str]:
    return {name: value for name, value in os.environ.items()
            if name != "BIOHARNESS_ADVISOR_BINDINGS"
            and (name in _CHILD_ENV or name in extra or name.startswith("LC_"))}


class ToolError(Exception):
    """The tool could not be run or did not answer with a JSON object."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _kill(process: asyncio.subprocess.Process) -> None:
    if process.returncode is None:
        try:
            process.kill()
        except ProcessLookupError:
            pass


async def _reap(process: asyncio.subprocess.Process, tool: str) -> None:
    """Kill a process whose exchange was abandoned and wait, bounded, for it to go."""
    _kill(process)

    async def discard(stream: asyncio.StreamReader | None) -> None:
        while stream is not None and await stream.read(65536):
            pass

    try:
        await asyncio.wait_for(
            asyncio.gather(discard(process.stdout), discard(process.stderr), process.wait()),
            _REAP_SECONDS,
        )
    except asyncio.TimeoutError:
        log.warning("%s did not exit within %ss of being killed", tool, _REAP_SECONDS)


class CliRunner:
    def __init__(
        self,
        *,
        timeout_seconds: float | None = None,
        max_output_bytes: int | None = None,
        concurrency: int | None = None,
        env_passthrough: Sequence[str] = (),
        core_cli: str | None = None,
    ):
        self.timeout_seconds = timeout_seconds
        self.max_output_bytes = max_output_bytes
        self.env_passthrough = tuple(env_passthrough)
        self.core_cli = core_cli
        # Legacy numeric settings remain accepted for source compatibility
        # but are deliberately never enforced as runtime cutoffs.

    async def run_json(self, argv: Sequence[str], stdin: dict | None = None, *,
                       timeout: float | None = None, empty_ok: bool = False) -> dict | None:
        """The JSON object the tool printed, whatever its exit status.

        These tools report a refusal as a JSON object with ok=false and a
        non-zero exit, so the object is the answer and the exit code is not.
        With empty_ok, a tool that prints nothing (a Core hook with nothing to
        say) yields None.
        """
        stdout, stderr, code = await self._run(argv, stdin, timeout)
        tool = os.path.basename(argv[0])
        if empty_ok and not stdout.strip() and code == 0:
            return None
        try:
            answer = json.loads(stdout)
        except ValueError:
            answer = None
        if not isinstance(answer, dict):
            # stderr may hold server paths: it goes to the service log, not the browser.
            # The child has no credentials in its environment to print.
            log.warning(
                "%s exited %s without a JSON object; stderr tail: %s",
                tool, code, stderr[-500:].decode("utf-8", "replace"),
            )
            raise ToolError("TOOL_BAD_OUTPUT", f"{tool} did not return a JSON object")
        return answer

    async def run_raw(self, argv: Sequence[str], stdin: dict | None = None, *,
                      timeout: float | None = None) -> tuple[bytes, bytes, int | None]:
        """Run one authorized CLI and return complete stdout/stderr/returncode."""
        return await self._run(argv, stdin, timeout)

    async def run_text(self, argv: Sequence[str], *, timeout: float | None = None) -> str:
        """What a tool printed, for the few public commands that print text."""
        stdout, _, code = await self._run(argv, None, timeout)
        if code != 0:
            raise ToolError("TOOL_FAILED", f"{os.path.basename(argv[0])} exited with status {code}")
        return stdout.decode("utf-8", "replace")

    async def _run(self, argv: Sequence[str], stdin: dict | None,
                   timeout: float | None) -> tuple[bytes, bytes, int | None]:
        payload = b"" if stdin is None else json.dumps(stdin, ensure_ascii=False).encode()
        tool = os.path.basename(argv[0])
        env = _child_env(self.env_passthrough)
        # Legacy 0.6.7/0.7.x worker path only (process_advisor bridge to the
        # Hub /advisor/v1): pass the external deployment reference to Core's
        # trusted executable alone. The in-process 0.9.0 reviewer needs none.
        if self.core_cli is not None and argv[0] == self.core_cli:
            reference = os.environ.get("BIOHARNESS_ADVISOR_BINDINGS")
            if reference:
                env["BIOHARNESS_ADVISOR_BINDINGS"] = reference
        # Numerical timeout/output/concurrency settings are NONBINDING. A CLI
        # must never be killed merely because it ran longer or wrote more bytes.
        try:
            process = await asyncio.create_subprocess_exec(
                *argv,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env=env,
            )
        except (OSError, ValueError):
            raise ToolError("TOOL_UNAVAILABLE", f"{tool} could not be started") from None
        try:
            stdout, stderr = await process.communicate(payload)
        finally:
            # Reap only an abandoned/cancelled process, not a live research task
            # that reached an arbitrary numeric policy.
            if process.returncode is None:
                await asyncio.shield(_reap(process, tool))
        return stdout, stderr, process.returncode
