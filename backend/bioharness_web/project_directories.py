"""Same-host *technical* connection to explicitly approved existing folders.

No project-science registry, no Nexus operator credential, no generic filesystem
browser, no remote dispatch. Core alone writes scientific request history.
"""
from __future__ import annotations

import logging
import os
import stat
from dataclasses import replace
from pathlib import Path
from typing import Any

from .ledger import Ledger
from .settings import Settings, Workspace, WorkspaceUnavailable, locator_id

log = logging.getLogger(__name__)

_DOC_NAMES = ("README.md", "PROJECT_BRIEF.md", "AGENTS.md")
_DIR_FLAGS = (os.O_RDONLY | getattr(os, "O_DIRECTORY", 0)
              | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0))
_FILE_FLAGS = (os.O_WRONLY | os.O_CREAT | os.O_EXCL
               | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0))


class DirectoryError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def _directory_name(value: str) -> str:
    if (not isinstance(value, str) or value != value.strip() or not value
            or value in (".", "..") or value.startswith(".")
            or "/" in value or "\\" in value
            or any(ord(c) < 32 or 127 <= ord(c) < 160 for c in value)):
        raise DirectoryError(422, "INVALID_DIRECTORY_NAME", "Choose one visible directory name, not a path")
    return value


def _root(settings: Settings, root_id: str) -> Path:
    if os.name != "posix" or not hasattr(os, "O_DIRECTORY") or not hasattr(os, "O_NOFOLLOW"):
        raise DirectoryError(503, "LOCAL_UNSUPPORTED", "Only protected local Linux directory operations are supported")
    parent = settings.import_roots.get(root_id)
    if parent is None:
        raise DirectoryError(404, "ROOT_NOT_CONFIGURED", "No approved project parent is configured")
    try:
        if (parent.is_symlink() or parent.resolve(strict=True) != parent
                or not parent.is_dir()):
            raise DirectoryError(503, "ROOT_UNAVAILABLE", "Approved project parent is unavailable")
    except (OSError, RuntimeError, ValueError):
        raise DirectoryError(503, "ROOT_UNAVAILABLE", "Approved project parent is unavailable") from None
    return parent


def _open_root(parent: Path) -> int:
    try:
        fd = os.open(parent, _DIR_FLAGS)
        st = os.fstat(fd)
        if (not stat.S_ISDIR(st.st_mode) or parent.is_symlink()
                or parent.resolve(strict=True) != parent
                or (parent.stat(follow_symlinks=False).st_dev,
                    parent.stat(follow_symlinks=False).st_ino) != (st.st_dev, st.st_ino)):
            os.close(fd)
            raise DirectoryError(503, "ROOT_CHANGED", "Approved project parent changed during selection")
        return fd
    except OSError:
        raise DirectoryError(503, "ROOT_UNAVAILABLE", "Approved project parent could not be opened") from None


def _open_child(parent: Path, root_fd: int, name: str) -> tuple[Path, int, os.stat_result]:
    path = parent / name
    try:
        fd = os.open(name, _DIR_FLAGS, dir_fd=root_fd)
        st = os.fstat(fd)
        if (not stat.S_ISDIR(st.st_mode) or path.is_symlink()
                or path.resolve(strict=True) != path
                or (path.stat(follow_symlinks=False).st_dev,
                    path.stat(follow_symlinks=False).st_ino) != (st.st_dev, st.st_ino)):
            os.close(fd)
            raise DirectoryError(409, "DIRECTORY_CHANGED", "The selected directory has changed")
        return path, fd, st
    except FileNotFoundError:
        raise DirectoryError(404, "DIRECTORY_NOT_FOUND", "Selected directory no longer exists") from None
    except OSError:
        raise DirectoryError(409, "DIRECTORY_UNAVAILABLE", "Selected directory is not an accessible real directory") from None


def _missing_docs(child_fd: int) -> list[str]:
    missing = []
    for file in _DOC_NAMES:
        try:
            os.stat(file, dir_fd=child_fd, follow_symlinks=False)
        except FileNotFoundError:
            missing.append(file)
        except OSError:
            # Do not claim that an unreadable entry is absent.
            raise DirectoryError(503, "DOCUMENT_STATUS_UNKNOWN", "Cannot inspect project documentation") from None
    return missing


def restore_connections(settings: Settings, ledger: Ledger) -> Settings:
    """Rehydrate only technical bindings; an unapproved old root is unavailable.

    Missing/moved paths remain in the technical list for historical navigation,
    never silently rebase the old locator to another folder. A conflicting or
    stale row degrades only its own workspace (listed as unavailable with a
    diagnostic, never executed, never redirected); it does not stop the service.
    """
    connected = dict(settings.workspaces)
    for row in ledger.workspace_connections():
        path = Path(row["canonical_path"])
        node = row["node_id"]
        wid = row["workspace_id"]
        if wid in connected:
            # Already configured under the same id (for example a static locator
            # entry); the configured entry stays authoritative.
            log.warning("Persistent workspace connection %s duplicates a configured workspace; "
                        "kept the configured entry", wid)
            continue
        diagnostic = None
        if node != settings.local_node_id:
            diagnostic = "The project connection was recorded for another node identity"
        elif locator_id(node, path) != wid:
            diagnostic = "The recorded project locator does not match its directory"
        elif any(w.path == path and w.connection_diagnostic is None for w in connected.values()):
            diagnostic = "The recorded project directory conflicts with another workspace"
        if diagnostic is not None:
            log.warning("Persistent workspace connection %s is unavailable: %s", wid, diagnostic)
            connected[wid] = Workspace(
                wid, path, (path,), history_only=False, locator_node_id=node,
                display_name=row["display_name"], connected_parent=None,
                expected_directory_identity=(row["device_id"], row["inode"]),
                connection_authorized=False, connection_diagnostic=diagnostic,
            )
            continue
        root = settings.import_roots.get(row["root_id"])
        authorized = root is not None and path.parent == root
        connected[wid] = Workspace(
            wid, path, (path,), history_only=False, locator_node_id=node,
            display_name=row["display_name"], connected_parent=root if authorized else None,
            expected_directory_identity=(row["device_id"], row["inode"]),
            connection_authorized=authorized,
        )
    return replace(settings, workspaces=connected)


class ProjectDirectories:
    def __init__(self, settings: Settings, ledger: Ledger):
        self.settings, self.ledger = settings, ledger

    def roots(self) -> dict[str, Any]:
        return {"roots": [
            {"id": name, "status": "available" if self._available(name) else "unavailable"}
            for name in sorted(self.settings.import_roots)
        ]}

    def _available(self, root_id: str) -> bool:
        try:
            _root(self.settings, root_id)
            return True
        except DirectoryError:
            return False

    def candidates(self, root_id: str) -> dict[str, Any]:
        parent = _root(self.settings, root_id)
        root_fd = _open_root(parent)
        try:
            # Native one-level listing; directory names only, no file content.
            # The scan itself has no artificial result cap or truncation.
            with os.scandir(root_fd) as scan:
                names = sorted(entry.name for entry in scan
                               if not entry.name.startswith(".") and entry.is_dir(follow_symlinks=False))
            return {"root_id": root_id,
                    "candidates": [{"name": name,
                                    "connected": any(w.path == parent / name
                                                     for w in self.settings.workspaces.values())}
                                   for name in names],
                    "partial": False, "truncated": False}
        except OSError:
            raise DirectoryError(503, "DIRECTORY_LIST_UNAVAILABLE", "Cannot list the approved project parent") from None
        finally:
            os.close(root_fd)

    def _register(self, root_id: str, name: str, path: Path, st: os.stat_result,
                  child_fd: int, *, created: bool) -> dict:
        # Detect a rename/replacement before accepting a request origin.
        current = path.stat(follow_symlinks=False)
        if (path.is_symlink() or path.resolve(strict=True) != path or
                (current.st_dev, current.st_ino) != (st.st_dev, st.st_ino)):
            raise DirectoryError(409, "DIRECTORY_CHANGED", "Project path changed before connection")
        missing = _missing_docs(child_fd)
        # Check-then-add under the table's writer lock: two concurrent imports
        # of one folder must not both register it. Readers keep iterating the
        # previous snapshot meanwhile (copy-on-write).
        with self.settings.workspaces.lock:
            return self._register_locked(root_id, name, path, st, missing, created=created)

    def _register_locked(self, root_id: str, name: str, path: Path, st: os.stat_result,
                         missing: list[str], *, created: bool) -> dict:
        for existing in self.settings.workspaces.values():
            if existing.connection_diagnostic is not None:
                # A degraded startup row is history only; it never captures a new selection.
                continue
            if existing.path == path:
                if created:
                    raise DirectoryError(409, "DIRECTORY_ALREADY_CONNECTED", "Project already connected")
                try:
                    existing.require_available()
                except WorkspaceUnavailable:
                    raise DirectoryError(409, "HISTORICAL_LOCATION_CHANGED",
                                         "Previously connected directory identity has changed") from None
                return {"workspace_id": existing.id, "display_name": existing.display_name or existing.id,
                        "already_connected": True, "created": False, "missing_documents": missing}
        node = self.settings.local_node_id
        assert node is not None
        wid = locator_id(node, path)
        if wid in self.settings.workspaces:
            raise DirectoryError(409, "LOCATOR_CONFLICT", "A conflicting locator was already recorded")
        try:
            record = self.ledger.record_workspace_connection(
                wid, root_id, node, str(path), name, st.st_dev, st.st_ino)
        except ValueError:
            raise DirectoryError(409, "LOCATOR_CONFLICT", "A conflicting locator was already recorded") from None
        self.settings.workspaces.add(wid, Workspace(
            wid, path, (path,), locator_node_id=node, display_name=record["display_name"],
            connected_parent=path.parent, expected_directory_identity=(st.st_dev, st.st_ino)))
        return {"workspace_id": wid, "display_name": record["display_name"],
                "already_connected": False, "created": created, "missing_documents": missing}

    def import_existing(self, root_id: str, directory_name: str) -> dict:
        name = _directory_name(directory_name)
        parent = _root(self.settings, root_id)
        root_fd = _open_root(parent)
        try:
            path, child_fd, st = _open_child(parent, root_fd, name)
            try:
                return self._register(root_id, name, path, st, child_fd, created=False)
            finally:
                os.close(child_fd)
        finally:
            os.close(root_fd)

    def create_new(self, root_id: str, directory_name: str) -> dict:
        name = _directory_name(directory_name)
        if any(not (c.isalnum() or c in " -_.") for c in name) or name.endswith("."):
            raise DirectoryError(422, "INVALID_DIRECTORY_NAME", "Choose a simple research directory name")
        parent = _root(self.settings, root_id)
        root_fd = _open_root(parent)
        try:
            try:
                os.mkdir(name, 0o777, dir_fd=root_fd)
            except FileExistsError:
                raise DirectoryError(409, "DIRECTORY_ALREADY_EXISTS",
                                     "Directory exists; select Import instead of overwriting") from None
            except OSError:
                raise DirectoryError(503, "CREATE_FAILED", "The project directory could not be created") from None
            path, child_fd, st = _open_child(parent, root_fd, name)
            try:
                contents = {
                    "README.md": f"# {name}\n\nResearch project entry point. Original data and prior records stay in place.\n",
                    "PROJECT_BRIEF.md": "# Project brief\n\nScientific objective: To be supplied.\n\nInputs and sources: Not assessed.\n\nConstraints: To be confirmed.\n",
                    "AGENTS.md": "# Project-local notes\n\nFollow inherited lab and BioHarness rules. Preserve original data and source-backed evidence.\n",
                }
                try:
                    for fname, text in contents.items():
                        fd = os.open(fname, _FILE_FLAGS, 0o666, dir_fd=child_fd)
                        try:
                            with os.fdopen(fd, "w", encoding="utf-8") as target:
                                target.write(text)
                                target.flush()
                                os.fsync(target.fileno())
                        except BaseException:
                            raise
                    os.fsync(child_fd)
                except OSError:
                    # A partially initialized directory is valuable evidence,
                    # not disposable scratch. Do not delete or auto-complete it.
                    raise DirectoryError(503, "INITIALIZATION_PARTIAL",
                                         "The new directory may contain partial files; inspect before retry") from None
                return self._register(root_id, name, path, st, child_fd, created=True)
            finally:
                os.close(child_fd)
        finally:
            os.close(root_fd)
