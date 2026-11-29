"""Bounded preview of one recorded evidence file.

The browser never supplies a path. It names an exact recorded evidence version
(request, submission, evidence id, sha256); Project Governance resolves that to
the recorded item, and only then is the recorded source path opened, and only
inside the configured roots of that workspace.

A preview shows the file as it is now. Whether it still is the recorded version
is reported separately; neither says anything about scientific validity.
"""
from __future__ import annotations

import csv
import hashlib
import io
import re
import json
import os
import stat
import sys
import tempfile
from pathlib import Path
from typing import Any

from .settings import Workspace

# Legacy advisory constant; it does not gate cryptographic verification.
HASH_LIMIT_BYTES = 64 * 1024 * 1024
_OMITTED = "\n\n…… 中间内容已省略 ……\n\n".encode("utf-8")


def _format_for(name: str) -> str:
    suffix = Path(name).suffix.lower()
    if suffix == ".json":
        return "json"
    if suffix in {".tsv", ".csv"}:
        return "table"
    if suffix in {".fa", ".fasta", ".faa", ".fna"}:
        return "fasta"
    if suffix in {".tree", ".treefile", ".nwk", ".newick"}:
        return "newick"
    return "text"


def _permitted(workspace: Workspace, resolved: Path) -> bool:
    """Whether an already resolved path may be previewed."""
    # Core state, of this or any other workspace, is read through Core and never
    # previewed; that includes a state directory reached through a symlink.
    if ".bioharness" in resolved.parts:
        return False
    try:
        core_state = (workspace.path / ".bioharness").resolve()
    except (OSError, RuntimeError):
        return False
    if resolved == core_state or core_state in resolved.parents:
        return False
    return any(root == resolved or root in resolved.parents for root in workspace.evidence_roots)


def path_permitted(workspace: Workspace, raw: str) -> bool:
    """Whether a path a model proposed may be handed to Core or a module tool: inside a
    configured root, outside every Core state directory, after resolving links and '..'."""
    try:
        path = Path(raw).expanduser()  # as Core does for an evidence path
        resolved = (path if path.is_absolute() else workspace.path / path).resolve()
    except (OSError, RuntimeError, ValueError):
        return False
    return _permitted(workspace, resolved)


def _allowed_file(workspace: Workspace, source: str) -> Path | None:
    """The real path of `source` if it lies inside a configured root."""
    if not os.path.isabs(source):
        return None
    try:
        resolved = Path(source).resolve(strict=True)
    except (OSError, RuntimeError, ValueError):
        return None
    return resolved if _permitted(workspace, resolved) else None


def _open_checked(workspace: Workspace, path: Path) -> int | None:
    """Open `path` for reading and return the descriptor only if what was
    actually opened is a regular file that is still permitted.

    The path was checked before opening, but a directory on it can be replaced
    by a symlink in between; the check is therefore repeated on the descriptor.
    O_NONBLOCK keeps a FIFO from blocking the open.
    """
    try:
        descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError:
        return None
    try:
        opened = Path(os.readlink(f"/proc/self/fd/{descriptor}"))
        if stat.S_ISREG(os.fstat(descriptor).st_mode) and _permitted(workspace, opened):
            return descriptor
    except OSError:
        pass
    os.close(descriptor)
    return None


def preview(workspace: Workspace, item: dict[str, Any], max_bytes: int) -> dict[str, Any]:
    """`item` is the evidence object returned by Governance `evidence`."""
    kind = str(item.get("kind"))
    source = str(item.get("source") or "")
    result: dict[str, Any] = {
        "evidence_id": item.get("id"),
        "kind": kind,
        "name": Path(source).name if kind == "file" else source,
        "recorded_sha256": item.get("sha256"),
        "recorded_bytes": item.get("bytes"),
        "content_available": False,
        "unavailable_reason": None,
        "current_file_identity": "NOT_CHECKED",
    }
    if kind != "file":
        # Text evidence lives only in Core's snapshot store; no public call returns it.
        result["unavailable_reason"] = "CONTENT_NOT_EXPOSED_BY_PUBLIC_INTERFACE"
        return result
    path = _allowed_file(workspace, source)
    descriptor = _open_checked(workspace, path) if path is not None else None
    if descriptor is None:
        result["unavailable_reason"] = "NOT_AVAILABLE_IN_CONFIGURED_ROOTS"
        return result
    with os.fdopen(descriptor, "rb") as handle:
        before = os.fstat(handle.fileno())
        hasher = hashlib.sha256()
        head = bytearray()
        tail = bytearray()
        whole = bytearray()
        left = max(0, max_bytes // 2)
        right = max(0, max_bytes - left)
        total = 0
        while chunk := handle.read(1024 * 1024):
            hasher.update(chunk)
            total += len(chunk)
            if len(head) < left:
                head.extend(chunk[:left - len(head)])
            if right:
                tail = (tail + chunk)[-right:]
            if len(whole) <= max_bytes:
                whole.extend(chunk[:max(0, max_bytes + 1 - len(whole))])
        after = os.fstat(handle.fileno())
        identity = lambda st: (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)
        if total != before.st_size or identity(before) != identity(after):
            result.update(size_bytes=total, unavailable_reason="SOURCE_CHANGED_DURING_VERIFICATION",
                          current_file_identity="NOT_CHECKED", truncated=False)
            return result
        result["current_file_identity"] = (
            "MATCHES_RECORD" if hasher.hexdigest() == item.get("sha256") else "DIFFERS_FROM_RECORD")
        size = total
        truncated = size > max_bytes
        raw = (bytes(head) + _OMITTED + bytes(tail)) if truncated else bytes(whole)
    result.update(size_bytes=size, truncated=truncated, format=_format_for(path.name))
    if b"\x00" in raw:
        result["unavailable_reason"] = "BINARY_PREVIEW_NOT_SUPPORTED"
        return result
    text = raw.decode("utf-8", errors="replace")
    if result["format"] == "json" and not truncated:
        try:
            pretty = json.dumps(json.loads(text), ensure_ascii=False, indent=2)
        except ValueError:
            pretty = text
        if len(pretty.encode("utf-8")) <= max_bytes:  # indentation must not exceed the bound
            text = pretty
    result.update(content_available=True, content=text)
    return result


# Legacy UI paging knobs. No numeric threshold can reject or lose file content.
# Authenticated evidence-content download streams complete verified snapshots.
MAX_CONTENT_RANGE_BYTES = 8 * 1024 * 1024
TABLE_PARSE_LIMIT_BYTES = 16 * 1024 * 1024
TABLE_MAX_COLUMNS = 200
TABLE_MAX_CELL_CHARS = 4096

_CONTENT_MIME_BY_SUFFIX: dict[str, tuple[str, bool]] = {
    ".pdf": ("application/pdf", True),
    ".png": ("image/png", True),
    ".jpg": ("image/jpeg", True),
    ".jpeg": ("image/jpeg", True),
    ".gif": ("image/gif", True),
    ".webp": ("image/webp", True),
    # Static HTML is served strictly as text/plain on the API origin; browser renders inside sandboxed iframe.
    ".html": ("text/plain; charset=utf-8", True),
    ".htm": ("text/plain; charset=utf-8", True),
    ".txt": ("text/plain; charset=utf-8", True),
    ".tsv": ("text/plain; charset=utf-8", True),
    ".tab": ("text/plain; charset=utf-8", True),
    ".csv": ("text/plain; charset=utf-8", True),
    ".json": ("text/plain; charset=utf-8", True),
    ".md": ("text/plain; charset=utf-8", True),
    ".log": ("text/plain; charset=utf-8", True),
    ".fa": ("text/plain; charset=utf-8", True),
    ".fasta": ("text/plain; charset=utf-8", True),
    ".faa": ("text/plain; charset=utf-8", True),
    ".fna": ("text/plain; charset=utf-8", True),
    ".tree": ("text/plain; charset=utf-8", True),
    ".treefile": ("text/plain; charset=utf-8", True),
    ".nwk": ("text/plain; charset=utf-8", True),
    ".newick": ("text/plain; charset=utf-8", True),
    ".py": ("text/plain; charset=utf-8", True),
    ".r": ("text/plain; charset=utf-8", True),
    ".sh": ("text/plain; charset=utf-8", True),
    ".yaml": ("text/plain; charset=utf-8", True),
    ".yml": ("text/plain; charset=utf-8", True),
    ".xml": ("text/plain; charset=utf-8", True),
}

_TABLE_DELIMITERS: dict[str, str] = {
    ".csv": ",",
    ".tsv": "\t",
    ".tab": "\t",
}

# Text and structured inputs remain downloadable under the same exact
# workspace/request/evidence/SHA-256 anchor; a short UI preview is not the
# only route to the full original text.
for _suffix in (".csv", ".tsv", ".json", ".txt", ".md", ".log",
                ".fasta", ".fa", ".faa", ".fna", ".fastq", ".fq",
                ".bed", ".gff", ".gff3", ".gtf", ".vcf", ".sam",
                ".tree", ".treefile", ".nwk", ".newick"):
    _CONTENT_MIME_BY_SUFFIX[_suffix] = ("text/plain; charset=utf-8", False)

_RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")
_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")


class EvidenceContentError(Exception):
    """Structured refusal when verified evidence bytes cannot be streamed."""

    def __init__(self, status: int, code: str, message: str, **extra: Any):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.extra = extra


def safe_disposition_name(filename: str) -> str:
    cleaned = _SAFE_FILENAME_RE.sub("_", Path(filename).name).strip("._")
    return cleaned[:120] or "evidence"


def parse_byte_range(
    header_value: str | None,
    size: int,
    *,
    max_chunk: int = MAX_CONTENT_RANGE_BYTES,
) -> tuple[int, int, bool]:
    """Parse a single HTTP byte Range header.

    Returns `(start, end_inclusive, is_partial)`. Raises `EvidenceContentError(416, ...)`
    when the range is malformed, multi-range, or unsatisfiable.
    """
    if not header_value:
        return (0, max(size - 1, 0), False)
    raw = header_value.strip()
    if "," in raw:
        raise EvidenceContentError(416, "INVALID_RANGE", "multiple byte ranges are not supported", size_bytes=size)
    match = _RANGE_RE.fullmatch(raw)
    if not match or (not match.group(1) and not match.group(2)):
        raise EvidenceContentError(416, "INVALID_RANGE", "malformed Range header", size_bytes=size)
    if size <= 0:
        raise EvidenceContentError(416, "RANGE_NOT_SATISFIABLE", "empty evidence file", size_bytes=0)
    start_s, end_s = match.group(1), match.group(2)
    if start_s and end_s:
        start, end = int(start_s), int(end_s)
        if start > end or start >= size:
            raise EvidenceContentError(416, "RANGE_NOT_SATISFIABLE", "requested byte range out of bounds", size_bytes=size)
        end = min(end, size - 1)
    elif start_s:
        start = int(start_s)
        if start >= size:
            raise EvidenceContentError(416, "RANGE_NOT_SATISFIABLE", "requested byte range out of bounds", size_bytes=size)
        end = size - 1
    else:
        suffix = int(end_s)
        if suffix <= 0:
            raise EvidenceContentError(416, "RANGE_NOT_SATISFIABLE", "requested byte range out of bounds", size_bytes=size)
        length = min(suffix, size)
        start = size - length
        end = size - 1
    return (start, end, True)


def open_verified_snapshot(workspace: Workspace, item: dict[str, Any]):
    """Stream a cryptographically checked, immutable temporary file snapshot.

    No size quota or in-memory full-file capture. The caller must close the
    returned anonymous file; it is never substituted with a changed source.
    """
    kind = str(item.get("kind"))
    source = str(item.get("source") or "")
    expected_sha = str(item.get("sha256") or "")
    if kind != "file":
        raise EvidenceContentError(404, "CONTENT_NOT_EXPOSED_BY_PUBLIC_INTERFACE",
                                   "only recorded file evidence has authenticated bytes")
    path = _allowed_file(workspace, source)
    descriptor = _open_checked(workspace, path) if path is not None else None
    if descriptor is None or path is None:
        raise EvidenceContentError(404, "NOT_AVAILABLE_IN_CONFIGURED_ROOTS",
                                   "recorded evidence unavailable in configured workspace roots")
    suffix = path.suffix.lower()
    mime_entry = _CONTENT_MIME_BY_SUFFIX.get(suffix)
    if mime_entry is None:
        os.close(descriptor)
        raise EvidenceContentError(415, "UNSUPPORTED_MEDIA_FORMAT",
                                   "file format is not enabled for authenticated download")
    try:
        snapshot = tempfile.TemporaryFile(mode="w+b")
    except BaseException:
        os.close(descriptor)
        raise
    try:
        with os.fdopen(descriptor, "rb") as handle:
            before = os.fstat(handle.fileno())
            hasher = hashlib.sha256()
            total = 0
            while chunk := handle.read(1024 * 1024):
                snapshot.write(chunk)
                hasher.update(chunk)
                total += len(chunk)
            after = os.fstat(handle.fileno())
            identity = lambda st: (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)
            if total != before.st_size or identity(before) != identity(after):
                raise EvidenceContentError(409, "EVIDENCE_CONTENT_DRIFT",
                    "source file changed while creating the verified snapshot",
                    current_file_identity="NOT_CHECKED", size_bytes=total)
        digest = hasher.hexdigest()
        if digest != expected_sha:
            raise EvidenceContentError(409, "EVIDENCE_CONTENT_DRIFT",
                "current file differs from recorded SHA-256",
                current_file_identity="DIFFERS_FROM_RECORD",
                recorded_sha256=expected_sha, size_bytes=total)
        snapshot.seek(0)
        mime, inline = mime_entry
        return snapshot, {
            "name": path.name, "safe_name": safe_disposition_name(path.name),
            "media_type": mime, "inline": inline, "size_bytes": total,
            "sha256": digest, "current_file_identity": "MATCHES_RECORD"}
    except BaseException:
        snapshot.close()
        raise


def read_verified_content(workspace: Workspace, item: dict[str, Any]) -> tuple[bytes, dict[str, Any]]:
    """Compatibility reader; the HTTP route uses open_verified_snapshot directly."""
    snapshot, meta = open_verified_snapshot(workspace, item)
    with snapshot:
        return snapshot.read(), meta


def table_page(
    workspace: Workspace,
    item: dict[str, Any],
    *,
    offset: int = 0,
    limit: int = 100,
    parse_limit_bytes: int | None = None,
) -> dict[str, Any]:
    """Page a complete SHA-256-verified CSV/TSV snapshot without truncation.

    Paging affects only which rows are displayed in this request, never which
    input rows are parsed or counted. Past parse-limit values are inert.
    """
    kind = str(item.get("kind"))
    source = str(item.get("source") or "")
    expected_sha = str(item.get("sha256") or "")
    result: dict[str, Any] = {
        "evidence_id": item.get("id"), "kind": kind,
        "name": Path(source).name if kind == "file" else source,
        "recorded_sha256": expected_sha,
        "recorded_bytes": item.get("bytes"),
        "content_available": False, "unavailable_reason": None,
        "current_file_identity": "NOT_CHECKED",
        "columns": [], "rows": [], "offset": offset,
        "limit": limit, "returned_rows": 0, "has_more": False,
        "total_rows": None, "total_rows_known": False, "truncated": False,
        "row_semantics": "complete_file_paginated",
        "sort_scope": "loaded_rows_only", "filter_scope": "loaded_rows_only"}
    if kind != "file":
        result["unavailable_reason"] = "CONTENT_NOT_EXPOSED_BY_PUBLIC_INTERFACE"
        return result
    delimiter = _TABLE_DELIMITERS.get(Path(source).suffix.lower())
    if delimiter is None:
        result["unavailable_reason"] = "UNSUPPORTED_TABLE_FORMAT"
        return result
    try:
        snapshot, meta = open_verified_snapshot(workspace, item)
    except EvidenceContentError as error:
        result.update(error.extra)
        result["unavailable_reason"] = (
            "CONTENT_DIFFERS_FROM_RECORD" if error.code == "EVIDENCE_CONTENT_DRIFT" else error.code)
        return result
    result["size_bytes"] = meta["size_bytes"]
    result["current_file_identity"] = "MATCHES_RECORD"
    with snapshot:
        prefix = snapshot.read(4096)
        if b"\x00" in prefix:
            result["unavailable_reason"] = "BINARY_PREVIEW_NOT_SUPPORTED"
            return result
        snapshot.seek(0)
        text_stream = io.TextIOWrapper(snapshot, encoding="utf-8-sig", newline="", errors="strict")
        # The csv module has a legacy ~128 KiB cell default; that is an
        # artificial content cutoff for sequence-bearing scientific tables.
        csv.field_size_limit(sys.maxsize)
        reader = csv.reader(text_stream, delimiter=delimiter, strict=True)
        try:
            header = next(reader)
        except StopIteration:
            result.update(content_available=True, delimiter="tab" if delimiter == "\t" else "comma",
                          total_rows=0, total_rows_known=True, preview_rows=0)
            return result
        except (UnicodeError, csv.Error):
            result["unavailable_reason"] = "TABLE_PARSE_ERROR"
            return result
        columns = [{"id": f"c{idx}", "name": col.strip() or f"col_{idx + 1}", "index": idx}
                   for idx, col in enumerate(header)]
        page_rows = []
        total = 0
        try:
            for raw_row in reader:
                if not raw_row and total == 0:
                    continue
                if total >= offset and len(page_rows) < limit:
                    entry = {"__row_index": total + 1}
                    for idx, column in enumerate(columns):
                        entry[column["id"]] = raw_row[idx] if idx < len(raw_row) else ""
                    page_rows.append(entry)
                total += 1
        except (UnicodeError, csv.Error):
            result["unavailable_reason"] = "TABLE_PARSE_ERROR"
            return result
    result.update(
        content_available=True, delimiter="tab" if delimiter == "\t" else "comma",
        columns=columns, columns_truncated=False,
        cells_truncated=False, rows=page_rows, returned_rows=len(page_rows),
        has_more=total > offset + len(page_rows),
        preview_rows=total, total_rows=total, total_rows_known=True, truncated=False)
    return result
