"""Tiny MCP stdio client used only for the simulation.
usage: mcpcall.py OUTPREFIX -- server argv...  ; reads calls JSON list from stdin: [{"tool":..,"args":{..},"meta":{..}}]
writes OUTPREFIX.list.json and OUTPREFIX.<n>.<tool>.json
"""
import asyncio, json, sys
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


def dump(o):
    if hasattr(o, "model_dump"):
        return o.model_dump(mode="json", by_alias=True, exclude_none=True)
    return o


async def main():
    i = sys.argv.index("--")
    prefix = sys.argv[1]
    argv = sys.argv[i + 1:]
    calls = json.load(sys.stdin)
    params = StdioServerParameters(command=argv[0], args=argv[1:], env=None)
    async with stdio_client(params) as (r, w):
        async with ClientSession(r, w) as s:
            init = await s.initialize()
            tl = await s.list_tools()
            json.dump({"initialize": dump(init), "tools_list": dump(tl)}, open(prefix + ".list.json", "w"), ensure_ascii=False, indent=1)
            print("tools:", [t.name for t in tl.tools])
            for n, c in enumerate(calls):
                try:
                    kw = {}
                    if c.get("meta"):
                        kw["meta"] = c["meta"]
                    res = await s.call_tool(c["tool"], c.get("args", {}), **kw)
                    out = dump(res)
                except Exception as e:  # record the failure as observed
                    out = {"client_exception": f"{type(e).__name__}: {e}"}
                json.dump(out, open(f"{prefix}.{n}.{c['tool']}.json", "w"), ensure_ascii=False, indent=1)
                print(c["tool"], "->", json.dumps(out, ensure_ascii=False)[:600])


asyncio.run(main())
