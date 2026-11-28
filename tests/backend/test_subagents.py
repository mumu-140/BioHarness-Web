"""Technical contracts for native delegation."""
import json

import pytest
from pydantic import ValidationError

from bioharness_web.ledger import Ledger
from bioharness_web.subagents import BudgetPool, Delegation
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
