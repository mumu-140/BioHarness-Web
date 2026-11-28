"""Stateful MCP HTTP fixture using the same public SDK as Modules Hub."""
import argparse
import json
import os
from pathlib import Path

import uvicorn
from mcp.server.lowlevel import Server
from starlette.responses import Response

from echo_mcp import list_tools, call_tool


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, required=True)
    p.add_argument("--trace", type=Path, required=True)
    args = p.parse_args()
    token = os.environ["BH_TEST_HUB_TOKEN"]

    async def invoke(context, params):
        with args.trace.open("a") as f:
            f.write(json.dumps({"tool": params.name}) + "\n")
        return await call_tool(context, params)

    server = Server("echo-hub", version="0.3.0", on_list_tools=list_tools, on_call_tool=invoke)
    app = server.streamable_http_app(host="127.0.0.1")

    async def authorized(scope, receive, send):
        if scope["type"] == "http":
            headers = dict(scope["headers"])
            if headers.get(b"authorization") != ("Bearer " + token).encode():
                return await Response(status_code=401)(scope, receive, send)
            with args.trace.open("a") as f:
                f.write(json.dumps({"method": scope["method"],
                                    "session": headers.get(b"mcp-session-id", b"").decode()}) + "\n")
        await app(scope, receive, send)

    uvicorn.run(authorized, host="127.0.0.1", port=args.port, access_log=False, log_level="warning")


if __name__ == "__main__":
    main()
