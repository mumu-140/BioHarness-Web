"""Native delegate fan-out over the actual Web runtime, public Core CLI and scripted HTTP provider."""
import asyncio
import json
import shutil
import threading
import time

import pytest

from bioharness_web import subagents
from bioharness_web.provider import ToolSpec
from support.fake_openai import FakeOpenAI
from test_runtime import AUTH, DELIVER, ECHO, Harness, PLAN, QUESTION, SUBMIT, Script, finished, operations, tool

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
            schema = json.loads(messages[0]["content"].split("Report JSON Schema:\n", 1)[1])
            assert schema == subagents.ChildReport.model_json_schema()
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
            assert "delegation is enabled for this run" in messages[0]["content"]
            assert "not offered during Core's plan-setting phase" in messages[0]["content"]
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
    reviewed = ToolSpec("structured", "Structured fixture result.", {"type": "object", "properties": {}},
                        read_only_hint=True)
    unannotated = ToolSpec("big", "Return a very long text.", {"type": "object", "properties": {}})
    contradictory = ToolSpec("contradictory", "Contradictory fixture.",
                             {"type": "object", "properties": {}},
                             read_only_hint=True, destructive_hint=True)
    with Harness(tmp_path, script, subagents_enabled=True,
                 mcp_servers={"echo": ECHO},
                 subagent_tools={"echo/structured": subagents.fingerprint(reviewed),
                                 "echo/big": subagents.fingerprint(unannotated),
                                 "echo/contradictory": subagents.fingerprint(contradictory)}) as h:
        response = h.post(text=QUESTION, subagents={"mode": "on"})
        assert response.status_code == 201
        conversation_id = response.json()["conversation"]["id"]
        state = h.wait(conversation_id)
        events = h.events(conversation_id)
        assert h.now(state["conversation"]["request_id"])["phase"] == "DELIVERED"
        assert finished(events)[-1]["state"] == "FINISHED"
        assert operations(events, "tool") == [("structured", "SUCCEEDED")]
        assert operations(events, "core").count(("science_submit", "SUCCEEDED")) == 1
        assert all(offered == ["structured"] or (task == "invalid" and offered == [])
                   for task, _, offered in script.children)
        assert any(task == "invalid" and offered == [] for task, _, offered in script.children)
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
        assert len(end["output"][2]["report_validation"]) == 2  # repeated identical invalid report: no progress
        assert all(a["status"] == "rejected" for a in end["output"][2]["report_validation"])
        assert end["shared_budget"]["reserved_tokens"] == 0
        assert all(r["report_sha256"] == subagents.digest({k: v for k, v in r.items()
                                                         if k != "report_sha256"}) for r in end["output"])
        assert [e["data"]["text"] for e in events if e["type"] == "assistant.text"] == []
        assert len([q for q in h.provider.requests
                    if "You are a bounded research delegate" not in
                    q["messages"][0]["content"]]) == 4
        # Parent receives only batch output, never the children's individual messages.
        parent_requests = [q for q in h.provider.requests if "You are a bounded research delegate" not in
                           q["messages"][0]["content"]]
        returned = json.loads(parent_requests[2]["messages"][-1]["content"])
        assert returned["context_current"] is True and len(returned["results"]) == 3
        instruction = parent_requests[1]["messages"][0]["content"]
        assert "user explicitly enabled delegation" in instruction
        assert "Proactively delegate independently executable work" in instruction
        assert "reviewed read-only tools" in instruction
        assert any("Tool is not authorized for this delegate." in str(q["messages"]) for q in h.provider.requests)
        page = h.client.get(f"{h.url}/{conversation_id}/invocations", headers=AUTH).json()
        assert any(i["kind"] == "subagent" and i["parent_operation_id"] for i in page["items"])


def test_selected_reusable_and_dynamic_roles_use_one_runtime_and_snapshot(tmp_path):
    """Two roles; stable preset is host-reviewed, dynamic task has no profile."""
    children = []
    parent_calls = 0

    def parent(messages, tools):
        nonlocal parent_calls
        if "You are a bounded research delegate" in messages[0]["content"]:
            context = json.loads(next(m["content"] for m in messages if m["role"] == "user"))
            children.append(context)
            return {"text": report("Source-labeled bounded candidate")}
        parent_calls += 1
        if parent_calls == 1:
            assert "delegate_subagents" not in names(tools)
            return tool("science_plan", {"plan": PLAN})
        if parent_calls == 2:
            assert "delegate_subagents" in names(tools)
            assert "evidence-auditor" in messages[0]["content"]
            return tool(subagents.NAME, {"tasks": [
                {"task": "Check provided evidence", "deliverable": "Provenance review",
                 "check": "Identify unknowns", "role_profile_id": "evidence-auditor"},
                {"task": "Consider unrelated candidate alternative", "deliverable": "Ad hoc review",
                 "check": "List limitations"},
            ]})
        if parent_calls == 3:
            return tool("science_submit", SUBMIT)
        if parent_calls == 4:
            return tool("science_deliver", DELIVER)
        return {"text": "Parent delivered."}

    with Harness(tmp_path, parent, subagents_enabled=True) as h:
        metadata = h.client.get("/api/meta", headers=AUTH).json()["runtime"]["subagents"]
        assert {x["id"] for x in metadata["role_presets"]} == {
            "evidence-auditor", "method-checker", "critical-reviewer",
        }
        refused = h.post(text=QUESTION, subagents={
            "mode": "off", "preferred_role_ids": ["evidence-auditor"],
        })
        assert refused.status_code == 422
        response = h.post(text=QUESTION, subagents={
            "mode": "on", "preferred_role_ids": ["evidence-auditor"],
        })
        assert response.status_code == 201
        cid = response.json()["conversation"]["id"]
        state = h.wait(cid)
        assert h.now(state["conversation"]["request_id"])["phase"] == "DELIVERED"
        events = h.events(cid)
        assert finished(events)[-1]["state"] == "FINISHED"
        active = next(event["data"]["subagents"] for event in events
                      if event["type"] == "run.started")
        assert active["preferred_role_ids"] == ["evidence-auditor"]
        child_ops = [event["data"] for event in events
                     if event["type"] == "operation.started"
                     and event["data"].get("kind") == "subagent"]
        assert len(child_ops) == 2
        assert child_ops[0]["role"]["origin"] == "preset"
        assert child_ops[0]["role"]["id"] == "evidence-auditor"
        assert child_ops[0]["role"]["version"] == 1
        assert child_ops[1]["role"]["origin"] == "dynamic"
        assert child_ops[1]["role"].get("id") is None
        assert {context["role"]["origin"] for context in children} == {"preset", "dynamic"}
        assert len(children) == 2
        assert all(context["assigned_task"]["task"] for context in children)
        assert all(event["data"].get("allowed_tools") == [] for event in events
                   if event["type"] == "operation.started"
                   and event["data"].get("kind") == "subagent")
        items = h.client.get(f"{h.url}/{cid}/invocations", headers=AUTH).json()["items"]
        roles = [i["details"]["role"] for i in items if i["kind"] == "subagent"]
        assert {r["origin"] for r in roles} == {"preset", "dynamic"}
        assert next(r for r in roles if r["origin"] == "preset")["id"] == "evidence-auditor"
        page = h.client.get(f"{h.url}/{cid}/invocations", headers=AUTH).json()
        persisted = [item["details"]["role"] for item in page["items"]
                     if item["kind"] == "subagent"]
        assert {role["origin"] for role in persisted} == {"preset", "dynamic"}
        assert next(role for role in persisted if role["origin"] == "preset")["id"] == "evidence-auditor"


def test_report_normalization_and_retry_share_child_budget_and_cannot_dispatch(tmp_path):
    parent = Script(tool("science_plan", {"plan": PLAN}),
                    tool(subagents.NAME, batch("fenced", "correctable", "refused correction")),
                    tool("science_submit", SUBMIT), tool("science_deliver", DELIVER))
    counts = {}
    corrected = report("Original candidate with negative evidence.")

    def answer(messages, tools):
        if "You are a bounded research delegate" not in messages[0]["content"]:
            return parent(messages, tools)
        context = json.loads(next(m["content"] for m in messages if m["role"] == "user"))
        task = context["assigned_task"]["task"]
        counts[task] = counts.get(task, 0) + 1
        if task == "fenced":
            return {"text": "```json\n" + corrected + "\n```"}
        if counts[task] == 1:
            assert names(tools) == ["structured"]
            bad = json.loads(corrected)
            bad["unresolved_questions"] = "not an array"
            return {"text": json.dumps(bad)}
        assert tools == []
        assert "unresolved_questions" in messages[-1]["content"]
        assert "list_type" in messages[-1]["content"]
        assert any(m["role"] == "assistant" and "unresolved_questions" in m["content"] for m in messages)
        if task == "refused correction":
            return tool("structured", {})
        return {"text": corrected}

    reviewed = ToolSpec("structured", "Structured fixture result.", {"type": "object", "properties": {}},
                        read_only_hint=True)
    with Harness(tmp_path, answer, subagents_enabled=True, mcp_servers={"echo": ECHO},
                 subagent_tools={"echo/structured": subagents.fingerprint(reviewed)}) as h:
        cid = h.post(text=QUESTION, subagents={"mode": "on"}).json()["conversation"]["id"]
        state = h.wait(cid)
        events = h.events(cid)
        end = next(e["data"] for e in events if e["type"] == "operation.finished" and
                   e["data"].get("kind") == "delegation")
        outputs = end["output"]
        assert counts == {"fenced": 1, "correctable": 2, "refused correction": 2}
        assert [r["status"] for r in outputs] == ["SUCCEEDED", "SUCCEEDED", "FAILED"]
        assert outputs[0]["report"] == outputs[1]["report"] == json.loads(corrected)
        for output in outputs[:2]:
            manifest = output["report_artifact"]
            assert manifest["scientific_verification"] == "unverified"
            assert manifest["sha256"] == subagents.digest(output["report"])
            endpoint = f"{h.url}/{cid}/runs/{manifest['run_id']}/subagents/{manifest['operation_id']}/report"
            response = h.client.get(endpoint, headers=AUTH, params={
                "request_id": state["conversation"]["request_id"], "sha256": manifest["sha256"]})
            assert response.status_code == 200
            assert response.json() == {"manifest": manifest, "report": output["report"]}
        assert "report_artifact" not in outputs[2]
        assert outputs[0]["report_validation"] == [{"turn": 1, "status": "accepted", "envelope": "json_fence"}]
        assert outputs[1]["report_validation"] == [
            {"turn": 1, "status": "rejected", "errors": [{"field": "unresolved_questions", "code": "list_type"}]},
            {"turn": 2, "status": "accepted", "envelope": "json"},
        ]
        assert outputs[2]["report_validation"][-1]["errors"] == [{"code": "correction_tool_call"}]
        assert "unresolved_questions" in outputs[2]["unstructured_output"]
        assert not operations(events, "tool")
        assert end["shared_budget"]["model_requests"] == 7  # 2 parent calls and 5 child attempts
        assert end["shared_budget"]["reserved_tokens"] == 0
        assert h.now(state["conversation"]["request_id"])["phase"] == "DELIVERED"


def test_configured_batch_exceeds_former_four_child_cap(tmp_path):
    script = Script(tool("science_plan", {"plan": PLAN}),
                    tool(subagents.NAME, batch("a", "b", "c", "d", "e")),
                    tool("science_submit", SUBMIT), tool("science_deliver", DELIVER))

    def answer(messages, tools):
        if "You are a bounded research delegate" in messages[0]["content"]:
            return {"text": report("fixture candidate"), "delay": 0.003}
        return script(messages, tools)

    with Harness(tmp_path, answer, subagents_enabled=True) as h:
        save = h.client.put("/api/settings/models", headers=AUTH, json={
            "providers": [{"id": "env-default", "name": "Parent", "base_url": h.provider.base_url,
                           "models": ["fake-model"]}],
            "slots": {"chat": {"provider_id": "env-default", "model": "fake-model"}},
            "subagent_limits": {"max_concurrency": 6, "max_children": 5, "max_requests": 40,
                                "token_budget": 50_000_000, "timeout_seconds": 7200},
        })
        assert save.status_code == 200
        response = h.post(text=QUESTION, subagents={"mode": "on"})
        assert response.status_code == 201
        cid = response.json()["conversation"]["id"]
        state = h.wait(cid)
        assert h.now(state["conversation"]["request_id"])["phase"] == "DELIVERED"
        events = h.events(cid)
        starts = [e for e in events if e["type"] == "operation.started" and
                  e["data"].get("kind") == "model" and e["data"].get("parent_operation_id")]
        ends = [e for e in events if e["type"] == "operation.finished" and
                e["data"].get("kind") == "model" and e["data"].get("parent_operation_id")]
        assert len(starts) == len(ends) == 5
        assert starts[-1]["seq"] < ends[0]["seq"]
        parents = [q for q in h.provider.requests if "You are a bounded research delegate" not in
                   q["messages"][0]["content"]]
        spec = next(t for t in parents[1]["tools"] if t["function"]["name"] == subagents.NAME)
        assert "maxItems" not in spec["function"]["parameters"]["properties"]["tasks"]
        # Soft resource thresholds do not hide an authorized delegation tool.
        assert subagents.NAME in names(parents[2]["tools"])
        ended = next(e["data"] for e in events if e["type"] == "operation.finished" and
                     e["data"].get("kind") == "delegation")
        assert len(ended["output"]) == 5
        assert all(r["status"] == "SUCCEEDED" for r in ended["output"])


def test_configured_resource_thresholds_do_not_stop_autonomous_delegation(tmp_path):
    parent = Script(tool("science_plan", {"plan": PLAN}),
                    tool(subagents.NAME, batch("first", "second")),
                    tool("science_submit", SUBMIT), tool("science_deliver", DELIVER))
    def answer(messages, tools):
        if "You are a bounded research delegate" in messages[0]["content"]:
            return {"text": report("Complete scientific candidate, not ground truth.")}
        return parent(messages, tools)
    with Harness(tmp_path, answer, subagents_enabled=True) as h:
        saved = h.client.put("/api/settings/models", headers=AUTH, json={
            "providers": [{"id": "env-default", "name": "Parent",
                           "base_url": h.provider.base_url, "models": ["fake-model"]}],
            "slots": {"chat": {"provider_id": "env-default", "model": "fake-model"}},
            "subagent_limits": {
                "max_concurrency": 1, "max_children": 1, "max_requests": 1,
                "max_parent_turns": 1, "max_child_turns": 1, "token_budget": 1,
                "timeout_seconds": 0.001, "parent_output_tokens": 1,
                "child_output_tokens": 1, "report_max_chars": 1,
            },
        })
        assert saved.status_code == 200
        cid = h.post(text=QUESTION, subagents={"mode": "on"}).json()["conversation"]["id"]
        state = h.wait(cid)
        events = h.events(cid)
        assert finished(events)[-1]["state"] == "FINISHED"
        assert h.now(state["conversation"]["request_id"])["phase"] == "DELIVERED"
        batch_end = next(e["data"] for e in events if e["type"] == "operation.finished"
                         and e["data"].get("kind") == "delegation")
        assert len(batch_end["output"]) == 2
        assert all(x["status"] == "SUCCEEDED" for x in batch_end["output"])
        assert batch_end["shared_budget"]["resource_policy"] == "soft_observation_only"
        assert batch_end["shared_budget"]["soft_thresholds_exceeded"]
        run_start = next(e["data"] for e in events if e["type"] == "run.started")
        assert run_start["subagents"]["limits"]["token_budget"] == 1
        assert run_start["resource_policy"] == "soft_observation_only"
        assert len([q for q in h.provider.requests if
                    "You are a bounded research delegate" not in
                    q["messages"][0]["content"]]) == 4
        assert all(req.get("max_tokens") is None and req.get("max_completion_tokens") is None
                   for req in h.provider.requests)


@pytest.mark.parametrize("transport", ["stdio", "http-hub"])
def test_parent_reads_large_batch_and_recorded_tool_output_without_reexecution(tmp_path, transport):
    from contextlib import nullcontext
    from support.hub_fixture import http_hub

    parent_turn = 0
    children = []
    observed = {}
    candidate = json.loads(report("Candidate, not independent validation."))
    candidate["findings"] = ["a" * 1000, "b" * 1000, "c" * 1000, "d" * 1000]
    candidate["evidence_refs"] = ["unverified-source-hint"]
    candidate["counterevidence"] = ["Synthetic negative finding."]

    def answer(messages, tools):
        nonlocal parent_turn
        if "You are a bounded research delegate" in messages[0]["content"]:
            assert not subagents.READ_TOOLS.intersection(names(tools))
            context = json.loads(next(m["content"] for m in messages if m["role"] == "user"))
            task = context["assigned_task"]["task"]
            children.append(task)
            assert context["core_context"]["provenance"]["source_refs"] == "unverified_parent_hints"
            if task == "child-8" and not any(m["role"] == "tool" for m in messages):
                return tool("structured", {})
            return {"text": json.dumps(candidate), "delay": 0.001}
        parent_turn += 1
        if parent_turn == 1:
            assert not subagents.READ_TOOLS.intersection(names(tools))
            return tool("science_plan", {"plan": PLAN})
        if parent_turn == 2:
            assert not subagents.READ_TOOLS.intersection(names(tools))
            return tool(subagents.NAME, batch(*(f"child-{i}" for i in range(9))))
        assert subagents.READ_TOOLS.issubset(names(tools))
        returned = [json.loads(m["content"]) for m in messages if m["role"] == "tool"]
        if parent_turn == 3:
            result = returned[-1]
            assert result["results"] == {"omitted_by_host": True, "count": 9}
            assert result["outcome_counts"] == {"SUCCEEDED": 9}
            observed["batch"] = result["batch_id"]
            observed["version_status"] = result["context_version_status"]
            return tool(subagents.LIST_RECORDS, {"parent_operation_id": observed["batch"]})
        if parent_turn == 4:
            page = returned[-1]
            assert len(page["items"]) == 8 and page["next_before"] is not None
            observed["first"] = page["items"]
            return tool(subagents.LIST_RECORDS, {"parent_operation_id": observed["batch"],
                                                 "before": page["next_before"]})
        if parent_turn == 5:
            page = returned[-1]
            assert len(page["items"]) == 1 and page["next_before"] is None
            all_items = observed["first"] + page["items"]
            assert len({i["operation_id"] for i in all_items}) == 9
            selected = next(i for i in all_items if i["task_excerpt"] == "child-8")
            observed["selected"] = selected
            return {"tool_calls": [
                {"name": subagents.READ_RECORD, "arguments": {"operation_id": selected["operation_id"],
                                                                "sha256": selected["sha256"]}},
                {"name": subagents.LIST_RECORDS, "arguments": {"parent_operation_id": selected["operation_id"]}},
                {"name": "science_submit", "arguments": SUBMIT},
            ]}
        if parent_turn == 6:
            assert returned[-3]["report"] == candidate
            assert returned[-3]["manifest"]["evidence_refs_verification"] == "unverified_model_claims"
            assert returned[-1].get("host_error")
            entries = returned[-2]["items"]
            assert len(entries) == 1 and entries[0]["tool"] == "structured"
            assert entries[0]["output_status"] == "complete"
            observed["tool"] = entries[0]
            return tool(subagents.READ_RECORD, {"operation_id": entries[0]["operation_id"],
                                                "sha256": entries[0]["sha256"]})
        if parent_turn == 7:
            payload = returned[-1]
            assert payload["kind"] == "observed_tool_return" and payload["next_offset"] is None
            assert payload["scientific_verification"] == "unverified"
            assert subagents.digest(json.loads(payload["json_excerpt"])) == observed["tool"]["sha256"]
            assert "synthetic only" in payload["json_excerpt"]
            return tool("science_submit", SUBMIT)
        if parent_turn == 8:
            return tool("science_deliver", DELIVER)
        return {"text": "Synthetic parent completed."}

    reviewed = ToolSpec("structured", "Structured fixture result.", {"type": "object", "properties": {}},
                        read_only_hint=True)
    trace = tmp_path / "parent-read-hub.jsonl"
    hub_context = http_hub(trace) if transport == "http-hub" else nullcontext(None)
    with hub_context as endpoint:
        server = "bioharness-modules" if endpoint is not None else "echo"
        routes = ({"module_hubs": {"pilot": endpoint},
                   "mcp_servers": {"legacy": ("unavailable-legacy-command",)}} if endpoint is not None
                  else {"mcp_servers": {"echo": ECHO}})
        with Harness(tmp_path, answer, subagents_enabled=True,
                     subagent_tools={f"{server}/structured": subagents.fingerprint(reviewed)}, **routes) as h:
            _assert_parent_read_run(h, observed, children)
        if endpoint is not None:
            rows = [json.loads(x) for x in trace.read_text().splitlines()]
            assert len({r["session"] for r in rows if r.get("session")}) == 1
            assert [r["tool"] for r in rows if "tool" in r] == ["structured"]


def _assert_parent_read_run(h, observed, children):
    save = h.client.put("/api/settings/models", headers=AUTH, json={
        "providers": [{"id": "env-default", "name": "Parent", "base_url": h.provider.base_url,
                       "models": ["fake-model"]}],
        "slots": {"chat": {"provider_id": "env-default", "model": "fake-model"}},
        "subagent_limits": {"max_concurrency": 9, "max_children": 9, "max_requests": 80,
                            "max_parent_turns": 15, "token_budget": 50_000_000},
    })
    assert save.status_code == 200
    cid = h.post(text=QUESTION, subagents={"mode": "on"}).json()["conversation"]["id"]
    state = h.wait(cid)
    events = h.events(cid)
    assert finished(events)[-1]["state"] == "FINISHED"
    assert h.now(state["conversation"]["request_id"])["phase"] == "DELIVERED"
    assert len(children) == 10 and len(set(children)) == 9
    assert operations(events, "core").count(("science_submit", "SUCCEEDED")) == 1
    assert operations(events, "tool").count(("structured", "SUCCEEDED")) == 1
    assert operations(events, "host_read").count((subagents.READ_RECORD, "SUCCEEDED")) == 2
    assert operations(events, "host_read").count((subagents.LIST_RECORDS, "SUCCEEDED")) == 3
    usage = h.client.app.state.runtime.ledger.observed_module_usage("pilot")
    assert usage["tools"] == {"structured": 1}
    assert usage["total_tool_calls"] == 1
    start = next(e["data"] for e in events if e["type"] == "operation.started"
                 and e["data"].get("kind") == "delegation")
    ctx = start["input"]["core_context"]
    assert start["context_sha256"] == subagents.digest(ctx)
    if type(ctx.get("plan_version")) is int and ctx["plan_version"] > 0:
        assert start["step_link"]["plan_version"] == ctx["plan_version"]
    else:
        assert "step_link" not in start
        assert observed["version_status"] == "unknown"


def test_delegate_stream_disconnect_replays_completed_report_and_cancel_preserves_it(tmp_path):
    from bioharness_web.stream import conversation_stream

    parent = Script(tool("science_plan", {"plan": PLAN}),
                    tool(subagents.NAME, batch("fast", "slow")),
                    tool("science_submit", SUBMIT))

    def answer(messages, tools):
        if "You are a bounded research delegate" in messages[0]["content"]:
            context = json.loads(next(m["content"] for m in messages if m["role"] == "user"))
            fast = context["assigned_task"]["task"] == "fast"
            return {"text": report("fast candidate" if fast else "slow candidate"),
                    "delay": 0.05 if fast else 0.15}
        return parent(messages, tools)

    with Harness(tmp_path, answer, subagents_enabled=True) as h:
        runtime = h.client.app.state.runtime
        cid = h.post(text=QUESTION, subagents={"mode": "on"}).json()["conversation"]["id"]

        async def until(after, predicate):
            stream = conversation_stream(runtime, cid, after)
            seen = []
            try:
                async with asyncio.timeout(25):
                    async for frame in stream:
                        data = next((line[6:] for line in frame.splitlines() if line.startswith("data: ")), None)
                        if data is None:
                            continue
                        event = json.loads(data)
                        if event.get("seq") is not None:
                            seen.append(event)
                        if predicate(seen):
                            return seen
                raise AssertionError("stream did not reach its expected event")
            finally:
                await stream.aclose()

        def child_model_started(events):
            return sum(e["type"] == "operation.started" and e["data"].get("kind") == "model"
                       and bool(e["data"].get("parent_operation_id")) for e in events) == 2

        first = h.client.portal.call(until, 0, child_model_started)
        cursor = first[-1]["seq"]
        rid = first[-1]["run_id"]
        # The SSE reader is closed, but the backend still owns both children.
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            completed = [e for e in h.events(cid) if e["type"] == "operation.finished"
                         and e["data"].get("kind") == "subagent" and e["data"]["state"] == "SUCCEEDED"]
            if completed:
                break
            time.sleep(0.03)
        else:
            pytest.fail("child did not complete while disconnected")
        assert h.conversation(cid)["active_run"]["id"] == rid
        replay = h.client.portal.call(until, cursor, lambda seen: any(
            e["type"] == "operation.finished" and e["data"].get("kind") == "subagent"
            and e["data"]["state"] == "SUCCEEDED" for e in seen))
        assert replay[-1] == completed[0] and replay[0]["seq"] > cursor
        cancel = h.client.post(f"{h.url}/{cid}/runs/{rid}/cancel", headers=AUTH)
        assert cancel.status_code == 202
        state = h.wait(cid)
        tail = h.client.portal.call(until, replay[-1]["seq"], lambda seen: any(
            e["type"] == "run.finished" for e in seen))
        all_seen = first + replay + tail
        assert all_seen == h.events(cid)
        assert len({e["seq"] for e in all_seen}) == len(all_seen)
        end = next(e["data"] for e in all_seen if e["type"] == "operation.finished"
                   and e["data"].get("kind") == "delegation")
        assert end["state"] == "CANCELLED"
        assert len(end["output"]) == 1 and end["output"][0]["report"]["summary"] == "fast candidate"
        assert end["shared_budget"]["reserved_tokens"] == 0
        assert end["shared_budget"]["unknown_requests"] == 1
        assert finished(all_seen)[-1]["state"] == "CANCELLED"
        assert not any(name == "science_submit" for name, _ in operations(all_seen, "core"))
        assert h.now(state["conversation"]["request_id"])["phase"] == "WORK"
        assert all(o["state"] != "STARTED" for o in runtime.ledger.operations(rid))


def test_parent_cancel_awaits_children_and_does_not_submit(tmp_path):
    script = DelegateScript(cancel=True)
    with Harness(tmp_path, script, subagents_enabled=True) as h:
        response = h.post(text=QUESTION, subagents={"mode": "auto"})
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


def test_auto_can_delegate_one_serial_investigation_without_granting_writes(tmp_path):
    script = Script(tool("science_plan", {"plan": PLAN}),
                    tool(subagents.NAME, batch("Inspect environment then check dependency versions")),
                    tool("science_submit", SUBMIT), tool("science_deliver", DELIVER))
    child_calls = []

    def answer(messages, tools):
        if "You are a bounded research delegate" in messages[0]["content"]:
            child_calls.append(names(tools))
            return {"text": report("Environment inspected; no installation performed")}
        return script(messages, tools)

    with Harness(tmp_path, answer, subagents_enabled=True) as h:
        meta = h.client.get("/api/meta", headers=AUTH).json()["runtime"]["subagents"]
        assert meta["default_mode"] == "auto"
        created = h.post(text=QUESTION, subagents={"mode": meta["default_mode"]})
        assert created.status_code == 201
        cid = created.json()["conversation"]["id"]
        state = h.wait(cid)
        events = h.events(cid)
        assert h.now(state["conversation"]["request_id"])["phase"] == "DELIVERED"
        assert len(child_calls) == 1 and child_calls == [[]]
        assert operations(events, "delegation") == [(subagents.NAME, "SUCCEEDED")]
        parent = [q for q in h.provider.requests
                  if "You are a bounded research delegate" not in q["messages"][0]["content"]]
        assert "even if a single child must work sequentially" in parent[1]["messages"][0]["content"]
        spec = next(t for t in parent[1]["tools"] if t["function"]["name"] == subagents.NAME)
        assert "A batch may contain one task" in spec["function"]["description"]
        assert "maxItems" not in spec["function"]["parameters"]["properties"]["tasks"]
        assert operations(events, "core").count(("science_submit", "SUCCEEDED")) == 1


@pytest.mark.parametrize("selection", [{}, {"subagents": {"mode": "off"}}])
def test_off_does_not_offer_or_dispatch_even_when_server_allows_delegation(tmp_path, selection):
    script = Script(tool("science_plan", {"plan": PLAN}), tool(subagents.NAME, batch("not allowed")),
                    tool("science_submit", SUBMIT), tool("science_deliver", DELIVER))
    with Harness(tmp_path, script, subagents_enabled=True) as h:
        conversation_id = h.post(text=QUESTION, **selection).json()["conversation"]["id"]
        state = h.wait(conversation_id)
        events = h.events(conversation_id)
        assert h.now(state["conversation"]["request_id"])["phase"] == "DELIVERED"
        assert not operations(events, "delegation") and not operations(events, "subagent")
        run_start = next(e["data"] for e in events if e["type"] == "run.started")
        assert run_start["subagents"]["mode"] == "off"
        assert run_start["resource_policy"] == "soft_observation_only"
        assert run_start["subagents"]["limits"]["token_budget"] is None
        assert run_start["resource_limits_origin"] in ("settings_defaults", "resolved_run_configuration")
        for request in h.provider.requests:
            assert subagents.NAME not in names(request.get("tools", []))
            assert request.get("max_tokens") is None and request.get("max_completion_tokens") is None
        tool_result = json.loads(h.provider.requests[2]["messages"][-1]["content"])
        assert "not authorized" in tool_result["host_error"]


def test_unavailable_mode_refused_before_intake_and_on_resume(tmp_path):
    script = Script(tool("science_plan", {"plan": PLAN}))
    with Harness(tmp_path, script) as h:
        meta = h.client.get("/api/meta", headers=AUTH).json()["runtime"]["subagents"]
        assert meta["available"] is False and meta["modes"] == ["off"]
        for mode in ("on", "auto"):
            refused = h.post(text=QUESTION, subagents={"mode": mode})
            assert refused.status_code == 422 and refused.json()["detail"]["code"] == "SUBAGENTS_DISABLED"
        assert h.client.get(h.url, headers=AUTH).json() == []
        assert not h.provider.requests
        conversation_id = h.post(text=QUESTION).json()["conversation"]["id"]
        h.wait(conversation_id)
        for mode in ("on", "auto"):
            refused = h.post(f"/{conversation_id}/runs", subagents={"mode": mode})
            assert refused.status_code == 422 and refused.json()["detail"]["code"] == "SUBAGENTS_DISABLED"
        assert sum(e["type"] == "run.started" for e in h.events(conversation_id)) == 1


@pytest.mark.parametrize("effort", ["default", "low", "high"])
def test_explicit_authorized_child_model_is_pinned_and_uses_its_own_http_provider(tmp_path, effort):
    child_key = "fixture-child-key-not-real"
    entered, proceed = threading.Event(), threading.Event()
    script = Script(tool("science_plan", {"plan": PLAN}), tool(subagents.NAME, batch("check")),
                    tool("science_submit", SUBMIT), tool("science_deliver", DELIVER))

    def parent(messages, tools):
        if not entered.is_set():
            entered.set()
            assert proceed.wait(15), "test must release the first parent call"
        return script(messages, tools)

    with FakeOpenAI(lambda *_: {"text": report(f"candidate {child_key}")}) as child:
        with Harness(tmp_path, parent, subagents_enabled=True,
                     subagent_efforts={f"{child.base_url.rstrip('/')}|fixture-child-model": ("low", "high")}) as h:
            providers = [
                {"id": "env-default", "name": "Parent", "base_url": h.provider.base_url, "models": ["fake-model"]},
                {"id": "child-fixture", "name": "Child", "base_url": child.base_url,
                 "models": ["fixture-child-model"], "api_key": child_key},
            ]

            limits = {"max_concurrency": 12, "max_children": 40, "max_requests": 160,
                      "token_budget": 40_000_000, "timeout_seconds": 1800,
                      "child_output_tokens": 16384, "parent_output_tokens": 32768}

            def update_model_config():
                return h.client.put("/api/settings/models", headers=AUTH, json={
                    "providers": providers, "slots": {"chat": {"provider_id": "env-default", "model": "fake-model"}},
                    "subagent_limits": limits,
                })

            assert update_model_config().status_code == 200
            override = {"provider_id": "child-fixture", "model": "fixture-child-model"}
            models = h.client.get("/api/meta", headers=AUTH).json()["runtime"]["available_models"]
            assert next(m for m in models if m["provider_id"] == "child-fixture")["reasoning_efforts"] == ["low", "high"]
            assert "reasoning_efforts" not in next(m for m in models if m["provider_id"] == "env-default")
            bad_model = h.post(text=QUESTION, subagents={
                "mode": "auto", "model_override": {**override, "model": "not-configured"},
            })
            assert bad_model.status_code == 422 and bad_model.json()["detail"]["code"] == "MODEL_NOT_CONFIGURED"
            unverified = h.post(text=QUESTION, subagents={"mode": "auto", "reasoning_effort": "high"})
            assert unverified.status_code == 422 and unverified.json()["detail"]["code"] == "SUBAGENT_EFFORT_UNVERIFIED"
            unsupported = h.post(text=QUESTION, subagents={
                "mode": "auto", "model_override": override, "reasoning_effort": "medium",
            })
            assert unsupported.status_code == 422 and unsupported.json()["detail"]["code"] == "SUBAGENT_EFFORT_UNVERIFIED"
            created = h.post(text=QUESTION, subagents={
                "mode": "auto", "model_override": override, "reasoning_effort": effort,
            })
            assert created.status_code == 201
            conversation_id = created.json()["conversation"]["id"]
            try:
                assert entered.wait(7)
                providers[1]["enabled"] = False
                limits["max_concurrency"] = 1
                limits["child_output_tokens"] = 64
                limits["token_budget"] = 1
                assert update_model_config().status_code == 200
            finally:
                proceed.set()

            state = h.wait(conversation_id)
            assert h.now(state["conversation"]["request_id"])["phase"] == "DELIVERED"
            assert [request["model"] for request in child.requests] == ["fixture-child-model"]
            assert child.authorization == [f"Bearer {child_key}"]
            if effort == "default":
                assert "reasoning_effort" not in child.requests[0]
            else:
                assert child.requests[0]["reasoning_effort"] == effort
            assert "Automatic delegation is enabled" in h.provider.requests[1]["messages"][0]["content"]
            assert "even if a single child must work sequentially" in h.provider.requests[1]["messages"][0]["content"]
            assert all(request["model"] == "fake-model" for request in h.provider.requests)
            assert all("reasoning_effort" not in request for request in h.provider.requests)
            assert child_key not in json.dumps(h.provider.requests)
            events = h.events(conversation_id)
            assert child_key not in json.dumps(events)
            start = next(e["data"]["subagents"] for e in events if e["type"] == "run.started")
            assert start["provider_id"] == "child-fixture" and start["model"] == "fixture-child-model"
            assert start["limits"]["max_concurrency"] == 12
            assert start["limits"]["token_budget"] == 40_000_000
            assert start["limits"]["child_output_tokens"] == 16384
            offered = next(t for t in h.provider.requests[1]["tools"] if t["function"]["name"] == subagents.NAME)
            assert "maxItems" not in offered["function"]["parameters"]["properties"]["tasks"]
            assert child.requests[0].get("max_completion_tokens", child.requests[0].get("max_tokens")) is None
            assert h.client.get("/api/settings/models", headers=AUTH).json()["subagent_limits"]["token_budget"] == 1
            expected = {"requested": effort, "effective": None, "provider_reported": None}
            if effort != "default":
                expected["configured"] = effort
            assert start["reasoning_effort"] == expected
            if effort != "default":
                child_finished = next(e["data"] for e in events if e["type"] == "operation.finished"
                                      and e["data"].get("kind") == "model" and e["data"].get("parent_operation_id"))
                assert child_finished["reasoning_effort"] == {
                    "configured": effort, "effective": None, "provider_reported": None,
                }

def test_native_delegate_uses_shared_http_hub_without_legacy_fallback(tmp_path):
    from support.hub_fixture import http_hub
    trace = tmp_path / "http-hub.jsonl"
    reviewed = ToolSpec("structured", "Structured fixture result.",
                        {"type": "object", "properties": {}}, read_only_hint=True)
    with http_hub(trace) as endpoint:
        script = DelegateScript()
        with Harness(tmp_path, script, subagents_enabled=True,
                     mcp_servers={"legacy": ("unavailable-legacy-command",)},
                     managed_stdio_servers=("legacy",),
                     module_hubs={"pilot": endpoint},
                     subagent_tools={"bioharness-modules/structured": subagents.fingerprint(reviewed)}) as h:
            response = h.post(text=QUESTION, subagents={"mode": "on"})
            assert response.status_code == 201
            cid = response.json()["conversation"]["id"]
            state = h.wait(cid)
            events = h.events(cid)
            assert h.now(state["conversation"]["request_id"])["phase"] == "DELIVERED"
            assert finished(events)[-1]["state"] == "FINISHED"
            assert operations(events, "tool") == [("structured", "SUCCEEDED")]
            assert all(offered == ["structured"] or (task == "invalid" and offered == [])
                       for task, _, offered in script.children)
            assert any(task == "invalid" and offered == [] for task, _, offered in script.children)
            assert sum(e["type"] == "run.finished" for e in events) == 1
            discovered = [e["data"]["server"] for e in events if e["type"] == "module.discovery"]
            assert discovered == ["bioharness-modules"]
            assert not h.client.app.state.runtime._module_routes
        rows = [json.loads(x) for x in trace.read_text().splitlines()]
        assert len({r["session"] for r in rows if r.get("session")}) == 1
        assert [r["tool"] for r in rows if "tool" in r] == ["structured"]


def test_parent_must_observe_delegate_result_before_submitting_to_core(tmp_path):
    """A model may propose delegation + science_submit simultaneously, but the latter is stale."""
    class CandidateThenSubmit:
        parents = 0

        def __call__(self, messages, tools):
            if "You are a bounded research delegate" in messages[0]["content"]:
                return {"text": report("Candidate result to be reviewed by parent.")}
            self.parents += 1
            if self.parents == 1:
                return tool("science_plan", {"plan": PLAN})
            if self.parents == 2:
                return {"tool_calls": [
                    {"name": subagents.NAME, "arguments": batch("independent research")},
                    {"name": "science_submit", "arguments": SUBMIT},
                ]}
            if self.parents == 3:
                assert any("Candidate result" in str(m) for m in messages)
                return tool("science_submit", SUBMIT)
            if self.parents == 4:
                return tool("science_deliver", DELIVER)
            return {"text": "Parent delivered after review."}

    with Harness(tmp_path, CandidateThenSubmit(), subagents_enabled=True) as h:
        created = h.post(text=QUESTION, subagents={"mode": "on"})
        assert created.status_code == 201
        cid = created.json()["conversation"]["id"]
        done = h.wait(cid)
        assert h.now(done["conversation"]["request_id"])["phase"] == "DELIVERED"
        events = h.events(cid)
        delegated = next(e for e in events if e["type"] == "operation.finished" and
                         e["data"].get("kind") == "delegation")
        submit = next(e for e in events if e["type"] == "operation.started" and
                      e["data"].get("name") == "science_submit")
        parent_reassessment = [e for e in events if
                               e["type"] == "operation.started" and e["data"].get("kind") == "model"
                               and not e["data"].get("parent_operation_id")
                               and delegated["seq"] < e["seq"] < submit["seq"]]
        assert parent_reassessment, "Core mutation must follow a new parent model turn"
        assert operations(events, "core").count(("science_submit", "SUCCEEDED")) == 1


def test_delegate_skips_later_same_turn_calls_after_refusal(tmp_path):
    class RefusalThenReport:
        parents = 0
        def __call__(self, messages, tools):
            if "You are a bounded research delegate" in messages[0]["content"]:
                if not any(m["role"] == "tool" for m in messages):
                    return {"tool_calls": [
                        {"name": "science_submit", "arguments": SUBMIT},
                        {"name": "structured", "arguments": {}},
                    ]}
                return {"text": report("The first tool was rejected; no candidate was verified.")}
            self.parents += 1
            if self.parents == 1:
                return tool("science_plan", {"plan": PLAN})
            if self.parents == 2:
                return tool(subagents.NAME, batch("refusal sequence"))
            if self.parents == 3:
                return {"text": "No Core submission without independent evidence."}
            return {"text": "End."}

    reviewed = ToolSpec("structured", "Structured fixture result.", {"type": "object", "properties": {}},
                        read_only_hint=True)
    with Harness(tmp_path, RefusalThenReport(), subagents_enabled=True, mcp_servers={"echo": ECHO},
                 subagent_tools={"echo/structured": subagents.fingerprint(reviewed)}) as h:
        created = h.post(text=QUESTION, subagents={"mode": "on"})
        assert created.status_code == 201
        cid = created.json()["conversation"]["id"]
        h.wait(cid)
        events = h.events(cid)
        assert not operations(events, "tool")
        assert not any(e["type"] == "operation.started" and e["data"].get("name") == "science_submit"
                       for e in events)
        result = next(e["data"] for e in events if e["type"] == "operation.finished"
                      and e["data"].get("kind") == "delegation")["output"][0]
        assert result["status"] == "SUCCEEDED"
        assert any("Not called: an earlier call" in str(q["messages"])
                   for q in h.provider.requests if "bounded research delegate" in q["messages"][0]["content"])


def test_oversized_parent_tool_return_referenced_and_retrieved_without_reexecution(tmp_path):
    """Public Core + actual stdio MCP + scripted HTTP provider, no live model claim."""
    from bioharness_web import subagents
    from bioharness_web.settings import SubagentLimits

    observed = {}
    turns = 0

    def answer(messages, tools):
        nonlocal turns
        turns += 1
        if turns == 1:
            return tool("science_plan", {"plan": PLAN})
        if turns == 2:
            return tool("big", {})
        if turns == 3:
            pointer = json.loads(messages[-1]["content"])
            ref = pointer["recorded_tool_return"]
            observed.update(ref)
            assert ref["characters"] > 200000
            assert subagents.READ_TOOL_RETURN in names(tools)
            return tool(subagents.READ_TOOL_RETURN, {
                "run_id": ref["run_id"], "operation_id": ref["operation_id"],
                "sha256": ref["sha256"], "offset": 0, "characters": 1500})
        if turns == 4:
            page = json.loads(messages[-1]["content"])
            assert page["sha256"] == observed["sha256"]
            assert page["next_offset"] == 1500
            assert len(page["json_excerpt"]) == 1500
            return tool("science_submit", SUBMIT)
        if turns == 5:
            return tool("science_deliver", DELIVER)
        return {"text": "Recorded return inspected; fixture delivery."}

    with Harness(tmp_path, answer, mcp_servers={"echo": ECHO}) as h:
        saved = h.client.put("/api/settings/models", headers=AUTH, json={
            "providers": [{"id": "env-default", "name": "Parent", "base_url": h.provider.base_url,
                           "models": ["fake-model"]}],
            "slots": {"chat": {"provider_id": "env-default", "model": "fake-model"}},
            "subagent_limits": {"context_compaction_tokens": 20000}})
        assert saved.status_code == 200
        response = h.post(text=QUESTION, subagents={"mode": "off"})
        assert response.status_code == 201
        cid = response.json()["conversation"]["id"]
        state = h.wait(cid)
        events = h.events(cid)
        assert h.now(state["conversation"]["request_id"])["phase"] == "DELIVERED"
        assert operations(events, "tool") == [("big", "SUCCEEDED")]
        assert operations(events, "host_read") == [(subagents.READ_TOOL_RETURN, "SUCCEEDED")]
        assert operations(events, "core").count(("science_submit", "SUCCEEDED")) == 1
        replacements = [e for e in events if e["type"] == "context.tool_references"]
        assert len(replacements) == 1
        assert replacements[0]["data"]["after_tokens"] < replacements[0]["data"]["before_tokens"]
        assert not any(e["type"] == "context.compacted" for e in events)
        row = h.client.app.state.runtime.ledger.invocation_page(cid, None, 1,
            run_id=observed["run_id"], operation_id=observed["operation_id"])["items"][0]
        assert row["output"]["text"] == "x" * 200000
        assert subagents.digest(row["output"]) == observed["sha256"]
        restored = h.client.app.state.runtime._history(cid)
        assert observed in h.client.app.state.runtime._referenced_tool_records(restored)


def test_oversized_child_tool_return_stays_in_its_own_context(tmp_path):
    from bioharness_web.provider import ToolSpec

    parent = Script(tool("science_plan", {"plan": PLAN}),
                    tool(subagents.NAME, batch("Inspect one large structured result")),
                    tool("science_submit", SUBMIT), tool("science_deliver", DELIVER))
    observed = {}
    child_turns = 0

    def answer(messages, tools):
        nonlocal child_turns
        if "You are a bounded research delegate" not in messages[0]["content"]:
            return parent(messages, tools)
        child_turns += 1
        if child_turns == 1:
            assert names(tools) == ["big_structured"]
            return tool("big_structured", {})
        if child_turns == 2:
            ref = json.loads(messages[-1]["content"])["recorded_tool_return"]
            observed.update(ref)
            assert subagents.READ_TOOL_RETURN in names(tools)
            assert "science_submit" not in names(tools) and subagents.NAME not in names(tools)
            return tool(subagents.READ_TOOL_RETURN, {"run_id": ref["run_id"],
                "operation_id": ref["operation_id"], "sha256": ref["sha256"], "characters": 2000})
        assert json.loads(messages[-1]["content"])["sha256"] == observed["sha256"]
        return {"text": report("Read exact owned record, fixture only.")}

    spec = ToolSpec("big_structured", "Structured fixture result.", {"type": "object", "properties": {}},
                    read_only_hint=True)
    with Harness(tmp_path, answer, subagents_enabled=True, mcp_servers={"echo": ECHO},
                 subagent_tools={"echo/big_structured": subagents.fingerprint(spec)}) as h:
        saved = h.client.put("/api/settings/models", headers=AUTH, json={
            "providers": [{"id": "env-default", "name": "Parent", "base_url": h.provider.base_url,
                           "models": ["fake-model"]}],
            "slots": {"chat": {"provider_id": "env-default", "model": "fake-model"}},
            "subagent_limits": {"context_compaction_tokens": 20000}})
        assert saved.status_code == 200
        response = h.post(text=QUESTION, subagents={"mode": "auto"})
        assert response.status_code == 201
        cid = response.json()["conversation"]["id"]
        state = h.wait(cid)
        events = h.events(cid)
        assert h.now(state["conversation"]["request_id"])["phase"] == "DELIVERED"
        assert operations(events, "tool") == [("big_structured", "SUCCEEDED")]
        assert operations(events, "host_read") == [(subagents.READ_TOOL_RETURN, "SUCCEEDED")]
        assert operations(events, "core").count(("science_submit", "SUCCEEDED")) == 1
        replacements = [e["data"] for e in events if e["type"] == "context.tool_references"]
        assert len(replacements) == 1 and replacements[0]["parent_operation_id"]
        assert replacements[0]["references"] == [observed]
        rt = h.client.app.state.runtime
        row = rt.ledger.invocation_page(cid, None, 1, run_id=observed["run_id"],
                                       operation_id=observed["operation_id"])["items"][0]
        assert row["parent_operation_id"] == replacements[0]["parent_operation_id"]
        assert row["output"]["structured_content"] == {"blob": "x" * 200000}
        assert subagents.digest(row["output"]) == observed["sha256"]
        assert rt._referenced_tool_records(rt._history(cid)) == []
