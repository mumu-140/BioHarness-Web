"""Technical contracts for native delegation."""
import json

import pytest
from pydantic import ValidationError

from bioharness_web.ledger import Ledger
from bioharness_web.subagents import (
    BudgetPool, CHILD_INSTRUCTIONS, ChildReport, Delegation, MAX_CHILD_RESULT_CHARS,
    ReportFormatError, parse_child_report, report_retry_notice, spec_for_batch,
    observed_step_link, version_relation,
)
from bioharness_web.settings import Settings, SubagentLimits


def test_role_presets_are_host_reviewed_briefs_not_permissions():
    from bioharness_web.subagents import ChildTask, public_role_presets, resolved_role

    profiles = public_role_presets()
    assert {p["id"] for p in profiles} == {
        "evidence-auditor", "method-checker", "critical-reviewer",
    }
    assert all(p["version"] == 1 for p in profiles)
    assert all("token" not in p and "tools" not in p and "brief" not in p for p in profiles)
    fixed = ChildTask.model_validate({
        "task": "Audit sequence sources", "deliverable": "Provenance summary",
        "check": "No invented evidence", "role_profile_id": "evidence-auditor",
    })
    dynamic = ChildTask.model_validate({
        "task": "Check an independent hypothesis", "deliverable": "Candidate review",
        "check": "Distinguish hypothesis and observation",
    })
    assert fixed.role_profile_id == "evidence-auditor"
    assert dynamic.role_profile_id is None
    assert resolved_role(fixed.role_profile_id)["version"] == 1
    assert resolved_role(dynamic.role_profile_id)["origin"] == "dynamic"
    with pytest.raises(ValidationError):
        ChildTask.model_validate({
            "task": "Unauthorized role", "deliverable": "Invalid",
            "check": "Refuse unknown role", "role_profile_id": "arbitrary-privileged-agent",
        })


def test_step_link_requires_explicit_public_core_version_and_matching_request():
    now = {"ok": True, "request_id": "sci-a", "phase": "WORK", "action": "DO_STEP",
           "step": {"id": "survey"}, "plan_version": 3}
    assert observed_step_link(now, "sci-a") == {
        "request_id": "sci-a", "step_id": "survey", "plan_version": 3, "source": "science_now"}
    assert observed_step_link(now, "sci-other") is None
    for version in (None, True, "3", 0, -1, 3.0):
        assert observed_step_link({**now, "plan_version": version}, "sci-a") is None
        assert version_relation(now, {**now, "plan_version": version}) == "unknown"
    assert observed_step_link({**now, "waiting_for_user": {"question": "fixture"}}, "sci-a") is None
    assert observed_step_link({**now, "phase": "DELIVERED"}, "sci-a") is None
    assert version_relation(now, dict(now)) == "matched"
    assert version_relation(now, {**now, "plan_version": 4}) == "changed"


def test_shared_reservations_and_unknown_usage():
    # All operator thresholds are warnings. Usage estimates are in tokens, not bytes.
    pool = BudgetPool(SubagentLimits(max_requests=2, token_budget=50, parent_reserve_percent=20), 1000)
    a = pool.reserve("a", [], [], True)
    b = pool.reserve("b", [], [], True)
    c = pool.reserve("c", [], [], True)
    assert a and b and c and pool.requests == 3
    before = pool.observed()
    assert before["resource_policy"] == "soft_observation_only"
    assert {warning["metric"] for warning in before["soft_thresholds_exceeded"]} == {
        "model_requests", "reported_or_estimated_tokens"}
    assert all(warning["action"] == "record_only" for warning in before["soft_thresholds_exceeded"])
    pool.settle(a, {"input_tokens": 50, "output_tokens": 50})
    pool.settle(b, None)
    pool.settle(c, {"input_tokens": 15, "output_tokens": 5})
    assert pool.reserved == 0 and pool.unknown == b.tokens
    assert pool.charged == b.tokens + 120
    # A long request may exceed the advisory estimate and must still be admitted.
    assert pool.reserve("x" * 20000, [], [], False) is not None


def test_budget_estimate_uses_model_context_tokens_not_utf8_bytes():
    from bioharness_web.provider import context_tokens
    message = "科研中文子任务 " * 500
    pool = BudgetPool(SubagentLimits(token_budget=1, max_requests=1), None)
    reservation = pool.reserve(message, [], [], False)
    assert reservation.tokens == context_tokens([], message, [])
    assert reservation.tokens > 0
    assert reservation.tokens != len(message.encode("utf-8"))
    assert pool.reserve(message, [], [], True) is not None
    pool.settle(reservation, {"input_tokens": 1, "output_tokens": 1})
    observed = pool.observed()
    assert observed["reported_input_tokens"] == 1
    assert observed["soft_thresholds_exceeded"]


def test_configurable_budget_and_capacity_account_for_parent_request_and_usage():
    limits = SubagentLimits(max_concurrency=16, max_children=12, max_requests=14,
                            parent_reserve_requests=2, parent_reserve_percent=0,
                            token_budget=50_000_000, timeout_seconds=7200)
    pool = BudgetPool(limits, 1000)
    assert pool.batch_capacity(pending_parent_requests=1) is None
    parent = pool.reserve("parent", [], [], False, provider_id="parent", model="a")
    assert parent and pool.batch_capacity() is None
    child = pool.reserve("child", [], [], True, provider_id="child", model="b")
    assert child
    pool.settle(parent, {"input_tokens": 100, "output_tokens": 50})
    pool.settle(child, None)
    observed = pool.observed()
    assert observed["reported_input_tokens"] == 100 and observed["reported_output_tokens"] == 50
    assert observed["unknown_requests"] == 1 and observed["unknown_usage_reserved"] == child.tokens
    assert observed["reserved_tokens"] == 0
    assert observed["by_model"][0]["provider_id"] == "parent"
    assert observed["by_model"][1]["provider_id"] == "child"
    assert observed["by_model"][1]["unknown_requests"] == 1
    with pytest.raises(ValidationError):
        SubagentLimits(max_concurrency=0)
    with pytest.raises(ValidationError):
        SubagentLimits(token_budget=-1)


def test_task_contract_rejects_model_supplied_identity_without_batch_cap():
    t = {"task": "inspect", "deliverable": "report", "check": "sources"}
    with pytest.raises(ValidationError):
        Delegation.model_validate({"tasks": [{**t, "request_id": "forged"}]})
    assert len(Delegation.model_validate({"tasks": [t] * 13},
                                         context={"max_tasks": 4}).tasks) == 13
    assert "maxItems" not in spec_for_batch(4).schema["properties"]["tasks"]


def test_child_report_prompt_uses_the_actual_validation_schema():
    schema = json.loads(CHILD_INSTRUCTIONS.split("Report JSON Schema:\n", 1)[1])
    assert schema == ChildReport.model_json_schema()
    assert "maxItems" not in schema["properties"]["unresolved_questions"]
    assert schema["additionalProperties"] is False
    valid = {"summary": "A candidate finding.", "findings": [], "evidence_refs": [],
             "counterevidence": [], "limitations": [], "unresolved_questions": ["Unknown"] * 4}
    ChildReport.model_validate_json(json.dumps(valid))
    large = {**valid, "unresolved_questions": ["Unknown"] * 50, "findings": ["x" * 9000]}
    assert parse_child_report(json.dumps(large))[0] == large
    assert parse_child_report(
        json.dumps(large), SubagentLimits(report_max_unresolved_questions=4))[0] == large


REPORT = {"summary": "表达量: 17 vs 23", "findings": ["A \"quoted\" value"],
          "evidence_refs": ["doi:fixture"], "counterevidence": ["Negative finding"],
          "limitations": ["Unknown source"], "unresolved_questions": ["What is the denominator?"]}


@pytest.mark.parametrize("wrap", ["plain", "fence", "bom", "pretty"])
def test_report_normalization_preserves_all_fields(wrap):
    raw = json.dumps(REPORT, ensure_ascii=False)
    if wrap == "fence":
        raw = "```JSON\n" + raw + "\n```"
    elif wrap == "bom":
        raw = "\ufeff" + raw
    elif wrap == "pretty":
        raw = json.dumps(REPORT, ensure_ascii=False, indent=4)
    parsed, envelope = parse_child_report(raw)
    assert parsed == REPORT
    assert envelope == ("json_fence" if wrap == "fence" else "json")


@pytest.mark.parametrize("case,code", [
    ("duplicate", "duplicate_key"), ("partial", "invalid_json"), ("prose", "invalid_json"),
    ("multiple", "invalid_json"), ("array", "expected_object"), ("nan", "non_json_constant"),
    ("extra", "extra_forbidden"), ("missing", "missing"),
    ("wrong_type", "list_type"), ("blank", "invalid_json"),
])
def test_report_rejects_ambiguous_or_lossy_repairs(case, code):
    raw = json.dumps(REPORT)
    if case == "duplicate":
        raw = '{"summary":"conflicting value",' + raw[1:]
    elif case == "partial":
        raw = raw[:-1]
    elif case == "prose":
        raw = "An important additional limitation.\n```json\n" + raw + "\n```"
    elif case == "multiple":
        raw += raw
    elif case == "array":
        raw = "[" + raw + "]"
    elif case == "nan":
        raw = '{"summary":NaN,' + raw[1:]
    elif case == "extra":
        raw = json.dumps({**REPORT, "private-untrusted-key": "private-untrusted-value"})
    elif case == "missing":
        raw = json.dumps({k: v for k, v in REPORT.items() if k != "limitations"})
    elif case == "overfull":
        raw = json.dumps({**REPORT, "unresolved_questions": ["unresolved"] * 5})
    elif case == "wrong_type":
        raw = json.dumps({**REPORT, "findings": "not an array"})
    elif case == "blank":
        raw = "   "
    elif case == "oversize":
        raw = json.dumps({**REPORT, "findings": ["x" * 1200] * 6})
    with pytest.raises(ReportFormatError) as exc:
        parse_child_report(raw, SubagentLimits(report_max_unresolved_questions=4, report_max_chars=MAX_CHILD_RESULT_CHARS))
    assert code in [e["code"] for e in exc.value.errors]
    assert "private-untrusted" not in report_retry_notice(exc.value.errors)


def test_report_size_thresholds_do_not_reject_full_candidate():
    raw = json.dumps({**REPORT, "unresolved_questions": ["complete"] * 25,
                      "findings": ["science observations " * 2000]})
    report, _ = parse_child_report(
        raw, SubagentLimits(report_max_unresolved_questions=4, report_max_chars=100))
    assert len(report["unresolved_questions"]) == 25
    assert len(report["findings"][0]) > 100


def test_config_defaults_off_and_validates_reviewed_tool_identity(tmp_path):
    env = {"BIOHARNESS_WEB_WORKSPACES": json.dumps({"pilot": str(tmp_path)}),
           "BIOHARNESS_WEB_ACCESS_TOKEN": "token-for-fixture-012345"}
    assert Settings.from_env(env).subagents_enabled is False
    with pytest.raises(ValueError):
        Settings.from_env({**env, "BIOHARNESS_WEB_SUBAGENT_TOOLS": '{"missing/tool": "invalid"}'})
    with pytest.raises(ValueError):
        Settings.from_env({**env, "BIOHARNESS_WEB_SUBAGENTS_ENABLED": "yes"})


def test_parent_association_same_run_and_recovery(tmp_path):
    book = Ledger(tmp_path / "delegation.sqlite3")
    c = book.create_conversation("pilot")["id"]
    r = book.start_run(c)
    b = book.start_operation(r, "delegation", "delegate_subagents")
    child = book.start_operation(r, "subagent", "research_delegate", b)
    model = book.start_operation(r, "model", "fixture", child)
    other = book.start_run(book.create_conversation("pilot")["id"])
    with pytest.raises(ValueError):
        book.start_operation(other, "model", "fixture", child)
    book.close()
    book = Ledger(tmp_path / "delegation.sqlite3")
    book.recover()
    rows = {o["id"]: o for o in book.operations(r)}
    assert rows[child]["parent_operation_id"] == b and rows[model]["parent_operation_id"] == child
    assert all(rows[i]["state"] == "UNKNOWN" for i in (b, child, model))
    book.close()

def test_reviewed_fingerprint_covers_readonly_attestation():
    from bioharness_web.provider import ToolSpec
    from bioharness_web.subagents import fingerprint
    schema = {"type": "object", "properties": {"name": {"type": "string"}}}
    unknown = ToolSpec("candidate", "Read a candidate.", schema)
    declared = ToolSpec("candidate", "Read a candidate.", schema, read_only_hint=True)
    assert unknown.read_only_hint is False
    assert declared.read_only_hint is True
    assert fingerprint(unknown) != fingerprint(declared)
    contradictory = ToolSpec("candidate", "Read a candidate.", schema,
                             read_only_hint=True, destructive_hint=True)
    assert fingerprint(declared) != fingerprint(contradictory)


@pytest.mark.asyncio
@pytest.mark.parametrize("change", ["destructive", "schema", "missing"])
async def test_delegate_rechecks_tool_contract_in_call_session(monkeypatch, change):
    from bioharness_web import mcp_tools
    from bioharness_web.cli import ToolError
    from bioharness_web.provider import ToolSpec
    from mcp.types import ListToolsResult, Tool, ToolAnnotations

    reviewed = ToolSpec("candidate", "Read a candidate.", {"type": "object"},
                        read_only_hint=True)
    calls = []

    class Session:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            pass

        async def list_tools(self):
            tool = Tool(name="candidate", description="Read a candidate.",
                        inputSchema={"type": "object"} if change != "schema"
                        else {"type": "object", "properties": {"path": {"type": "string"}}},
                        annotations=ToolAnnotations(readOnlyHint=True, destructiveHint=change == "destructive"))
            return ListToolsResult(tools=[] if change == "missing" else [tool])

        async def call_tool(self, *args):
            calls.append(args)
            raise AssertionError("refused delegate must not invoke the tool")

    monkeypatch.setattr(mcp_tools, "Client", lambda *_: Session())
    with pytest.raises(ToolError) as refused:
        await mcp_tools.call_tool(["fixture"], "candidate", {}, timeout=2, reviewed_spec=reviewed)
    assert refused.value.code == "TOOL_CONTRACT_CHANGED"
    assert calls == []
