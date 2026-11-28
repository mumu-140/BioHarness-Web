"""Native delegate fan-out over the actual Web runtime, public Core CLI and scripted HTTP provider."""
import json
import shutil
import time

import pytest

from bioharness_web import subagents
from bioharness_web.provider import ToolSpec
from test_runtime import AUTH, DELIVER, ECHO, Harness, PLAN, QUESTION, SUBMIT, finished, operations, tool

pytestmark = pytest.mark.skipif(
    not (shutil.which("bioharness-host") and shutil.which("bioharness-governance")),
    reason="public BioHarness CLIs are not installed")


def report(summary):
    return json.dumps({"summary": summary, "findings": [summary], "evidence_refs": [],
                       "counterevidence": [], "limitations": ["scripted fixture only"],
                       "unresolved_questions": []})


def batch(*names):
    return {"tasks": [{"task": name, "deliverable": "bounded candidate report",
                       "check": "distinguish evidence from conjecture"} for name in names]}


def names(tools):
    return [t["function"]["name"] for t in tools]


class DelegateScript:
    def __init__(self, cancel=False):
        self.parent = 0
        self.cancel = cancel
        self.children = []

    def __call__(self, messages, tools):
        if "You are a bounded research delegate" in messages[0]["content"]:
            context = json.loads(next(m["content"] for m in messages if m["role"] == "user"))
            task = context["assigned_task"]["task"]
            self.children.append((task, context, names(tools)))
            returns = [m for m in messages if m["role"] == "tool"]
            if self.cancel:
                return {"text": report("delayed delegate"), "delay": 0.08}
            if task == "allowed" and not returns:
                return tool("structured", {})
            if task == "forbidden" and not returns:
                return {"tool_calls": [
                    {"name": "science_submit", "arguments": SUBMIT},
                    {"name": subagents.NAME, "arguments": batch("recursive")},
                    {"name": "big", "arguments": {}},
                ]}
            if task == "invalid":
                return {"text": "Unstructured candidate output, not a completed report."}
            if task == "allowed":
                return {"text": report("allowed fixture inspected"), "delay": 0.003}
            return {"text": report("unauthorized calls refused"), "delay": 0.003}
        self.parent += 1
        if self.parent == 1:
            assert subagents.NAME not in names(tools)
            return tool("science_plan", {"plan": PLAN})
        if self.parent == 2:
            assert subagents.NAME in names(tools)
            return tool(subagents.NAME, batch("allowed", "forbidden", "invalid") if not self.cancel
                        else batch("slow-one", "slow-two"))
        if self.parent == 3:
            return tool("science_submit", SUBMIT)
        if self.parent == 4:
            return tool("science_deliver", DELIVER)
        return {"text": "Parent delivered the fixture."}


def test_native_batch_overlaps_preserves_partial_results_and_core_authority(tmp_path):
    script = DelegateScript()
    reviewed = ToolSpec("structured", "Structured fixture result.", {"type": "object", "properties": {}})
    with Harness(tmp_path, script, subagents_enabled=True,
                 mcp_servers={"echo": ECHO},
                 subagent_tools={"echo/structured": subagents.fingerprint(reviewed),
                                 "echo/big": "0" * 64}) as h:
        response = h.post(text=QUESTION)
        assert response.status_code == 201
        conversation_id = response.json()["conversation"]["id"]
        state = h.wait(conversation_id)
        events = h.events(conversation_id)
        assert h.now(state["conversation"]["request_id"])["phase"] == "DELIVERED"
        assert finished(events)[-1]["state"] == "FINISHED"
        assert operations(events, "tool") == [("structured", "SUCCEEDED")]
        assert operations(events, "core").count(("science_submit", "SUCCEEDED")) == 1
        assert all(offered == ["structured"] for _, _, offered in script.children)
        assert {c[1]["core_context"]["request_id"] for c in script.children} == {state["conversation"]["request_id"]}
        assert all(c[1]["core_context"]["question"] == QUESTION for c in script.children)
        child_start = [e for e in events if e["type"] == "operation.started" and
                       e["data"].get("kind") == "model" and e["data"].get("parent_operation_id")]
        child_finish = [e for e in events if e["type"] == "operation.finished" and
                        e["data"].get("kind") == "model" and e["data"].get("parent_operation_id")]
        assert len(child_start) >= 3 and len(child_finish) == len(child_start)
        assert child_start[1]["seq"] < child_finish[0]["seq"], "model requests must overlap"
        end = next(e["data"] for e in events if e["type"] == "operation.finished" and
                   e["data"].get("kind") == "delegation")
        assert [r["status"] for r in end["output"]] == ["SUCCEEDED", "SUCCEEDED", "FAILED"]
        assert end["output"][2]["unstructured_output"].startswith("Unstructured")
        assert end["shared_budget"]["reserved_tokens"] == 0
        assert all(r["report_sha256"] == subagents.digest({k: v for k, v in r.items()
                                                         if k != "report_sha256"}) for r in end["output"])
        assert [e["data"]["text"] for e in events if e["type"] == "assistant.text"] == [
            "Parent delivered the fixture."]
        # Parent receives only batch output, never the children's individual messages.
        parent_requests = [q for q in h.provider.requests if "You are a bounded research delegate" not in
                           q["messages"][0]["content"]]
        returned = json.loads(parent_requests[2]["messages"][-1]["content"])
        assert returned["context_current"] is True and len(returned["results"]) == 3
        assert any("Tool is not authorized for this delegate." in str(q["messages"]) for q in h.provider.requests)
        page = h.client.get(f"{h.url}/{conversation_id}/invocations", headers=AUTH).json()
        assert any(i["kind"] == "subagent" and i["parent_operation_id"] for i in page["items"])


def test_parent_cancel_awaits_children_and_does_not_submit(tmp_path):
    script = DelegateScript(cancel=True)
    with Harness(tmp_path, script, subagents_enabled=True) as h:
        response = h.post(text=QUESTION)
        assert response.status_code == 201
        conversation_id = response.json()["conversation"]["id"]
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            events = h.events(conversation_id)
            started = [e for e in events if e["type"] == "operation.started" and
                       e["data"].get("kind") == "model" and e["data"].get("parent_operation_id")]
            if len(started) >= 2:
                break
            time.sleep(0.03)
        else:
            pytest.fail("children never started")
        run_id = started[0]["run_id"]
        cancel = h.client.post(f"{h.url}/{conversation_id}/runs/{run_id}/cancel", headers=AUTH)
        assert cancel.status_code == 202
        state = h.wait(conversation_id)
        events = h.events(conversation_id)
        assert finished(events)[-1]["state"] == "CANCELLED"
        assert not any(name == "science_submit" for name, _ in operations(events, "core"))
        assert h.now(state["conversation"]["request_id"])["phase"] == "WORK"
        ledger = h.client.app.state.runtime.ledger
        assert all(o["state"] != "STARTED" for o in ledger.operations(run_id))
