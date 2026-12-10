"""Invalidation SSE: "owner X changed, re-read" and nothing else (G45, G21).

Neither Projects nor Core pushes changes, so the BFF polls their public reads
in-process and compares response hashes: the Projects library (project
manifest + ``list_cells``) every interval, and Core ``now`` for each explicit
request_id every ``CORE_POLL_EVERY`` intervals (it re-hashes evidence files).
An event carries only the owner, the part, the opaque hash and the time; the
browser re-reads the owner endpoint for data. The first observation of each
part is sent too, so a (re)connecting browser always re-reads once. A failed
read is announced once as ``source.stale`` and never ends the stream.
"""
from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from typing import AsyncIterator, Awaitable, Callable, Sequence

from ..stream import CORE_POLL_EVERY, format_sse
from .common import BffError, observed_at
from .core_now import CoreNow
from .projects import ProjectsAdapter

log = logging.getLogger(__name__)


async def invalidation_stream(projects: ProjectsAdapter, core: CoreNow, root: Path,
                              request_ids: Sequence[str], interval: float) -> AsyncIterator[str]:
    watches: list[tuple[dict, Callable[[], Awaitable[str]], int]] = [
        ({"owner": "bioharness-projects", "part": "project", "root": str(root)},
         lambda: projects.state_sha256(root), 1),
    ]
    for request_id in request_ids:
        watches.append(({"owner": "core", "part": "now", "root": str(root), "request_id": request_id},
                        (lambda rid=request_id: core.state_sha256(root, rid)), CORE_POLL_EVERY))
    seen: dict[int, str] = {}
    stale: set[int] = set()
    tick = 0
    while True:
        for index, (where, read, every) in enumerate(watches):
            if tick % every:
                continue
            try:
                digest = await read()
            except Exception as error:  # one failing owner never ends the stream
                code = error.code if isinstance(error, BffError) else "INTERNAL_ERROR"
                if not isinstance(error, BffError):
                    log.exception("unexpected failure while polling %s", where["part"])
                if index not in stale:
                    stale.add(index)
                    yield format_sse("source.stale", {**where, "code": code, "observed_at": observed_at()})
                continue
            if seen.get(index) != digest or index in stale:
                seen[index] = digest
                stale.discard(index)
                yield format_sse("invalidate", {**where, "content_sha256": digest,
                                                "observed_at": observed_at()})
        yield ": keep-alive\n\n"  # lets the server notice a closed connection
        tick += 1
        await asyncio.sleep(interval)
