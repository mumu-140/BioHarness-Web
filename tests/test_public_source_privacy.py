"""Prevent accidental publication of private deployment identities or credentials.

This checks first-party source and examples, not retained historical Git objects,
third-party upstream code, or operator-owned runtime settings outside this repository.
Synthetic secrets intentionally used to test redaction are allowed by explicit
fixture markers, not by blindly exempting every test file.
"""
from __future__ import annotations

import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OWNED = (
    ROOT / "backend",
    ROOT / "docs",
    ROOT / "tests",
    ROOT / "ui/client/src/host",
)
TOP_LEVEL = (ROOT / "AGENTS.md", ROOT / "README.md", ROOT / "ui/README.md")
TEXT_SUFFIXES = {".md", ".txt", ".py", ".sh", ".ts", ".tsx", ".json", ".cjs"}

PERSONAL_HOME = re.compile(r"/(?:home|Users)/[A-Za-z0-9._-]+(?:/|\\)", re.I)
PRIVATE_HOST = re.compile(r"\b(?:fw" + r"q\d{2}(?:ys)?|shengwu\d+)\b", re.I)
PRIVATE_IPV4 = re.compile(r"(?<!\d)(?:192\.168\.(?:\d{1,3}\.)\d{1,3}|10\.(?:\d{1,3}\.){2}\d{1,3})(?!\d)")
SECRET_SHAPES = re.compile(
    r"(?i)\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{18,}|"
    r"\bgh[pousr]_[A-Za-z0-9_]{20,}|"
    r"\bgithub_pat_[A-Za-z0-9_]{30,}|"
    r"\bAIza[A-Za-z0-9_-]{30,}|"
    r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"
)
SYNTHETIC_MARKERS = ("test", "fixture", "fake", "dummy", "example", "secret")


def test_public_first_party_files_have_no_private_identifiers():
    problems: list[str] = []
    files = list(TOP_LEVEL)
    files.extend(
        p for owned in OWNED for p in owned.rglob("*")
        if p.is_file() and not p.is_symlink() and p.suffix in TEXT_SUFFIXES
        and not any(part in {"__pycache__", ".pytest_cache", ".venv"} for part in p.parts)
    )
    for path in files:
        if not path.exists():
            continue
        content = path.read_bytes()
        if b"\0" in content:
            continue
        for number, line in enumerate(content.decode("utf-8", errors="replace").splitlines(), 1):
            for name, pattern in (
                ("personal-home", PERSONAL_HOME),
                ("internal-host", PRIVATE_HOST),
                ("private-ipv4", PRIVATE_IPV4),
            ):
                if pattern.search(line):
                    problems.append(f"{path.relative_to(ROOT)}:{number}: {name}")
            for found in SECRET_SHAPES.finditer(line):
                synthetic = ("tests" in path.relative_to(ROOT).parts
                             and any(m in found.group(0).lower() for m in SYNTHETIC_MARKERS))
                if not synthetic:
                    problems.append(f"{path.relative_to(ROOT)}:{number}: secret-shape")
    assert not problems, "Private information patterns in public first-party files:\n" + "\n".join(problems)
