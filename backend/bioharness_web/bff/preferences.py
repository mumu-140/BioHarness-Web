"""Scan roots as a Web user setting (gap G05).

Projects does not keep scan roots; its caller does. They are Web-owned UI
preference data, not scientific data. W1 only reads them: the file named by
``BIOHARNESS_WEB_UI_PREFERENCES`` holds ``{"schema_version": 1, "scan_roots":
["/abs/dir", ...]}``. Editing them from the browser belongs to the Settings
rebuild (W5). The file is re-read on every use, so an edit applies without a
restart. Every Projects path the BFF accepts must lie inside one of these roots.
"""
from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path

from .common import BffError

ENV = "BIOHARNESS_WEB_UI_PREFERENCES"


@dataclass(frozen=True)
class ScanRoots:
    roots: tuple[Path, ...]
    invalid: tuple[dict, ...]
    configured: bool
    present: bool

    def public(self) -> dict:
        return {
            "schema_version": 1,
            "scan_roots": [str(root) for root in self.roots],
            "invalid_scan_roots": list(self.invalid),
            "source": {"owner": "web", "kind": "ui-preferences",
                       "configured": self.configured, "present": self.present},
        }


def _check_root(raw: object) -> tuple[Path | None, str | None]:
    if not isinstance(raw, str) or not raw.startswith("/") or "\x00" in raw:
        return None, "not an absolute path"
    try:
        path = Path(raw).resolve(strict=True)
    except (OSError, RuntimeError):
        return None, "does not exist"
    if not path.is_dir():
        return None, "not a directory"
    if path == Path(path.anchor) or path == Path.home().resolve():
        return None, "/ and the home directory are never scan roots"
    if ".bioharness" in path.parts:
        return None, "inside owner-private metadata"
    return path, None


class Preferences:
    def __init__(self, file: Path | None):
        self.file = file

    @classmethod
    def from_env(cls, env=os.environ) -> "Preferences":
        raw = env.get(ENV, "").strip()
        return cls(Path(raw) if raw else None)

    def scan_roots(self) -> ScanRoots:
        if self.file is None:
            return ScanRoots((), (), configured=False, present=False)
        try:
            data = json.loads(self.file.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return ScanRoots((), (), configured=True, present=False)
        except (OSError, UnicodeError, ValueError):
            raise BffError(500, "web", "UI_PREFERENCES_UNREADABLE",
                           "the Web UI preferences file is not readable JSON") from None
        if not isinstance(data, dict) or data.get("schema_version") != 1 \
                or not isinstance(data.get("scan_roots", []), list):
            raise BffError(500, "web", "UI_PREFERENCES_INVALID",
                           "the Web UI preferences file needs schema_version 1 and a scan_roots list")
        roots: list[Path] = []
        invalid: list[dict] = []
        for raw in data.get("scan_roots", []):
            path, reason = _check_root(raw)
            if path is None:
                invalid.append({"value": raw, "reason": reason})
            elif path not in roots:
                roots.append(path)
        return ScanRoots(tuple(roots), tuple(invalid), configured=True, present=True)

    def confine(self, raw: str, what: str = "path") -> Path:
        """The resolved path when it lies inside a scan root, else a refusal.

        Resolution follows symlinks first, so a link that leaves every scan root
        is refused as well.
        """
        if not isinstance(raw, str) or not raw.startswith("/") or "\x00" in raw \
                or any(ord(c) < 32 for c in raw):
            raise BffError(422, "web", "PATH_INVALID", f"{what} must be an absolute server path")
        try:
            path = Path(raw).resolve(strict=True)
        except (OSError, RuntimeError):
            raise BffError(404, "web", "PATH_NOT_FOUND", f"{what} does not exist") from None
        roots = self.scan_roots().roots
        if not any(path == root or path.is_relative_to(root) for root in roots):
            raise BffError(403, "web", "OUTSIDE_SCAN_ROOTS",
                           f"{what} is not inside a configured scan root")
        return path
