"""Technical contracts for native delegation."""
import json

import pytest
from pydantic import ValidationError

from bioharness_web.ledger import Ledger
from bioharness_web.subagents import BudgetPool, CHILD_INSTRUCTIONS, ChildReport, Delegation, MAX_CHILD_RESULT_CHARS
from bioharness_web.settings import Settings


def test_shared_reservations_and_unknown_usage():
    pool = BudgetPool(6, 10000, 1000)
    a = pool.reserve("a", [], [], True)
    b = pool.reserve("b", [], [], True)
    assert a and b
    assert pool.reserve("c", [], [], True) is None
    pool.settle(a, {"input_tokens": 50, "output_tokens": 50})
    pool.settle(b, None)
    assert pool.reserved == 0 and pool.unknown == b.tokens and pool.charged == b.tokens + 100
    assert pool.reserve("x" * 20000, [], [], False) is None


def test_task_contract_rejects_model_supplied_identity_and_unbounded_batch():
    t = {"task": "inspect", "deliverable": "report", "check": "sources"}
    with pytest.raises(ValidationError):
        Delegation.model_validate({"tasks": [{**t, "request_id": "forged"}]})
    with pytest.raises(ValidationError):
        Delegation.model_validate({"tasks": [t] * 5})


def test_child_report_prompt_uses_the_actual_validation_schema():
    schema = json.loads(CHILD_INSTRUCTIONS.split("Report JSON Schema:\n", 1)[1])
    assert schema == ChildReport.model_json_schema()
    assert f"at most {MAX_CHILD_RESULT_CHARS} characters" in CHILD_INSTRUCTIONS
    assert schema["additionalProperties"] is False
    assert schema["properties"]["unresolved_questions"]["maxItems"] == 4
    valid = {"summary": "A candidate finding.", "findings": [], "evidence_refs": [],
             "counterevidence": [], "limitations": [], "unresolved_questions": ["Unknown"] * 4}
    ChildReport.model_validate_json(json.dumps(valid))
    with pytest.raises(ValidationError):
        ChildReport.model_validate_json(json.dumps({**valid, "unresolved_questions": ["Unknown"] * 5}))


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
    from types import SimpleNamespace
    from bioharness_web import mcp_tools
    from bioharness_web.cli import ToolError
    from bioharness_web.provider import ToolSpec
    from mcp.types import Tool, ToolAnnotations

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
            return SimpleNamespace(tools=[] if change == "missing" else [tool])

        async def call_tool(self, *args):
            calls.append(args)
            raise AssertionError("refused delegate must not invoke the tool")

    monkeypatch.setattr(mcp_tools, "Client", lambda *_: Session())
    with pytest.raises(ToolError) as refused:
        await mcp_tools.call_tool(["fixture"], "candidate", {}, timeout=2, reviewed_spec=reviewed)
    assert refused.value.code == "TOOL_CONTRACT_CHANGED"
    assert calls == []
