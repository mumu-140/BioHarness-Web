"""SIMULATION ONLY: Runner candidate spike.
pydantic-ai Agent + FunctionModel (FAKE model, no provider) + Core MCP + Modules Hub toolsets.
Records the event stream types a UI-less Runner would expose. Not a design of the Runner itself.
"""
import asyncio, json, os, sys
from fastmcp.client import Client
from fastmcp.client.transports import StdioTransport
from pydantic_ai import Agent
from pydantic_ai.mcp import MCPToolset
from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import FunctionModel, AgentInfo

W = sys.argv[1]
RID = sys.argv[2]
OUT = sys.argv[3]
# Manager root and ops files live under the simulation root (was a sandbox temp dir).
SIM_ROOT = os.environ.get("SIM_ROOT") or sys.exit("set SIM_ROOT to the simulation root (<sim-root>)")

core = MCPToolset(Client(StdioTransport("bioharness-host", ["mcp", "--workspace", W])), id="core")
hub = MCPToolset(Client(StdioTransport("bh-hub", ["--root", os.path.join(SIM_ROOT, "mgr"), "--node", "sim1", "--workspace", W,
                                                     "--deployment", os.path.join(SIM_ROOT, "ops", "deployment.json"), "--transport", "stdio"])), id="hub")

turn = {"n": 0}


def fake(messages, info: AgentInfo):
    # FAKE model: deterministic script. 1) science_now  2) memory_status  3) final text.
    turn["n"] += 1
    names = [t.name for t in info.function_tools]
    if turn["n"] == 1:
        return ModelResponse(parts=[ToolCallPart("science_now", {"request_id": RID})])
    if turn["n"] == 2 and "memory_status" in names:
        return ModelResponse(parts=[ToolCallPart("memory_status", {})])
    return ModelResponse(parts=[TextPart(f"FAKE model saw {len(names)} tools: {sorted(names)}")])


agent = Agent(FunctionModel(fake), toolsets=[core, hub])


async def main():
    events = []
    async with agent:
        async with agent.iter("继续这个 Cell 的科研请求") as run:
            async for node in run:
                rec = {"node": type(node).__name__}
                req = getattr(node, "request", None)
                resp = getattr(node, "model_response", None)
                msg = req or resp
                if msg is not None:
                    rec["parts"] = []
                    for part in msg.parts:
                        d = {"part": type(part).__name__}
                        if getattr(part, "tool_name", None):
                            d["tool_name"] = part.tool_name
                        c = getattr(part, "content", None) if not hasattr(part, "args") else part.args
                        if c is not None:
                            d["head"] = json.dumps(c, ensure_ascii=False, default=str)[:160]
                        rec["parts"].append(d)
                events.append(rec)
            events.append({"final_output": run.result.output if run.result else None,
                           "usage": str(run.usage())})
    json.dump(events, open(OUT, "w"), ensure_ascii=False, indent=1)
    for e in events:
        print(json.dumps(e, ensure_ascii=False)[:400])


asyncio.run(main())
