"""Envelope and error shapes shared by the W1 owner adapters."""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any


def content_sha256(value: Any) -> str:
    """Opaque identity of an owner answer: equal or different, never newer or older."""
    text = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def observed_at() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def envelope(owner: str, interface: str, data: Any, **identity: Any) -> dict:
    """The owner's data unchanged, with what was asked, of whom and when."""
    return {
        "source": {"owner": owner, "interface": interface},
        **identity,
        "observed_at": observed_at(),
        "data": data,
        "content_sha256": content_sha256(data),
    }


class BffError(Exception):
    """A request the BFF answers with an HTTP error.

    ``origin`` is ``web`` for Web's own parameter checks and the owner's name
    otherwise; ``owner`` carries the owner's error verbatim when there is one.
    """

    def __init__(self, status: int, origin: str, code: str, message: str,
                 owner: Any = None):
        super().__init__(message)
        self.status = status
        self.origin = origin
        self.code = code
        self.message = message
        self.owner = owner

    def detail(self) -> dict:
        body = {"origin": self.origin, "code": self.code, "message": self.message}
        if self.owner is not None:
            body["owner"] = self.owner
        return body
