"""Isolated HTTP MCP server lifecycle for transport/Runtime tests."""
from contextlib import contextmanager
import os
from pathlib import Path
import socket
import subprocess
import sys
import time

from bioharness_web.settings import HubEndpoint

TOKEN = "fixture-hub-token-not-a-production-secret"


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@contextmanager
def http_hub(trace: Path, port=None):
    port = free_port() if port is None else port
    with trace.with_suffix(".log").open("w") as log:
        proc = subprocess.Popen(
            [sys.executable, str(Path(__file__).with_name("echo_http_hub.py")),
             "--port", str(port), "--trace", str(trace)],
            env={**os.environ, "BH_TEST_HUB_TOKEN": TOKEN, "PYTHONDONTWRITEBYTECODE": "1"},
            stdout=log, stderr=log,
        )
        try:
            for _ in range(200):
                if proc.poll() is not None:
                    raise RuntimeError("fixture HTTP Hub failed to start")
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=.1):
                        break
                except OSError:
                    time.sleep(.05)
            else:
                raise RuntimeError("fixture HTTP Hub startup timed out")
            yield HubEndpoint(f"http://127.0.0.1:{port}/mcp", TOKEN)
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
