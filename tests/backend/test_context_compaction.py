"""Exercise the actual upstream summarizer and the host's durable context seam."""
import asyncio

import pytest
from pydantic_ai.models.function import FunctionModel
from pydantic_ai.messages import ModelResponse, TextPart
from bioharness_web.ledger import Ledger
from bioharness_web.provider import ModelClient, context_tokens
from bioharness_web.runtime import Runtime
from bioharness_web.settings import ModelSettings, Settings, SubagentLimits


def test_default_resource_policy_has_no_quota():
    values = SubagentLimits().model_dump()
    assert values.pop("context_compaction_tokens") == 500_000
    assert all(value is None for value in values.values())


@pytest.mark.asyncio
async def test_upstream_compaction_checkpoint_preserves_raw_conversation(tmp_path):
    seen = []
    def summarize(messages, info):
        assert not info.function_tools
        seen.append(messages)
        return ModelResponse(parts=[TextPart("Prior observations retained; uncertainty remains.")])
    model = ModelClient(ModelSettings("http://127.0.0.1:1", "fixture-secret", "fixture"),
                        _model=FunctionModel(summarize))
    book = Ledger(tmp_path / "ledger.sqlite3")
    try:
        conversation = book.create_conversation("pilot")["id"]
        run = book.start_run(conversation)
        runtime = Runtime(Settings("fixture", {}, "fixture-access-token"), book, None, model, None)
        runtime._cancels[run] = asyncio.Event()
        original = "Original question: preserve exactly."
        book.append(conversation, run, "user.message", {"text": original})
        for i in range(15):
            book.append(conversation, run, "assistant.text", {"text": ("Observation %d. " % i) * 180})
            book.append(conversation, run, "user.message", {"text": "Continue with evidence."})
        raw_events = book.events(conversation)
        history = runtime._history(conversation)
        before = context_tokens(history, "Current Core instruction", [])
        assert before > 1000
        await runtime._compact_context(conversation, run, history, "Current Core instruction", [],
                                       model, 1000, 300, None, None, None)
        assert len(seen) == 1
        checkpoints = [e for e in book.events(conversation) if e["type"] == "context.compacted"]
        assert len(checkpoints) == 1
        receipt = checkpoints[0]["data"]
        assert receipt["after_tokens"] < receipt["before_tokens"]
        assert original in str(history)
        assert runtime._history(conversation) == history
        assert book.events(conversation)[:len(raw_events)] == raw_events
        book.append(conversation, run, "user.message", {"text": "Resume exact context."})
        assert runtime._history(conversation)[-1]["text"] == "Resume exact context."
    finally:
        book.close()


def test_reviewed_window_binds_endpoint_and_model_and_respects_output_semantics():
    from dataclasses import replace
    from bioharness_web.settings import ModelWindow
    import pydantic

    route = ModelSettings("https://gateway.example/v1/", "fixture-secret", "alias")
    contract = {"shared_context_tokens": 128000, "output_tokens": 32000,
                "source": "fixture verified shared-window contract"}
    settings = Settings("fixture", {}, "fixture-access-token",
                        model_windows={"https://gateway.example/v1|alias": contract})
    window = settings.verified_model_window(route)
    assert window.usable_input(None) == 96000
    assert window.usable_input(8000) == 120000
    assert window.usable_input(40000) == 96000
    assert settings.verified_model_window(replace(route, name="other")) is None
    assert settings.verified_model_window(replace(route, base_url="https://other.example/v1")) is None
    assert ModelWindow(input_tokens=128000, output_tokens=32000,
                       source="separate input/output limits").usable_input(None) == 128000
    assert ModelWindow(shared_context_tokens=128000,
                       source="unknown output rule").usable_input(None) is None
    assert ModelWindow(shared_context_tokens=128000,
                       source="shared").usable_input(8000) == 120000
    with pytest.raises(pydantic.ValidationError):
        ModelWindow(shared_context_tokens=128000, output_tokens=128000, source="invalid")
    with pytest.raises(ValueError):
        Settings("fixture", {}, "fixture-access-token", model_windows={"alias": contract})


def test_context_estimate_includes_current_direct_api_tool_schemas():
    from bioharness_web.provider import ToolSpec
    history = [{"role": "user", "text": "Question"}]
    schema = {"type": "object", "properties": {"input": {
        "type": "string", "description": "experimental method " * 4000}}}
    before = context_tokens(history, "Current Core state", [])
    after = context_tokens(history, "Current Core state", [ToolSpec("observe", "Read evidence", schema)])
    assert after > before + 10000
    history.append({"role": "assistant", "text": "Previous reply", "usage": {
        "input_tokens": 100, "output_tokens": 20}})
    assert context_tokens(history, "Current Core state", [
        ToolSpec("observe", "Read evidence", schema)]) > before + 10000


@pytest.mark.asyncio
async def test_downshift_uses_verified_input_ceiling_and_never_guesses(tmp_path):
    from dataclasses import replace

    calls = []
    def summarize(messages, info):
        assert not info.function_tools
        calls.append(messages)
        return ModelResponse(parts=[TextPart("Earlier observations remain candidate evidence.")])

    route = ModelSettings("http://127.0.0.1:1", "fixture-secret", "fixture")
    model = ModelClient(route, _model=FunctionModel(summarize))
    history = [{"role": "user", "text": "Original question"}]
    for i in range(14):
        history.extend([{"role": "assistant", "text": ("Observation %d. " % i) * 250},
                        {"role": "user", "text": "Continue with evidence."}])
    before = context_tokens(history, "Current Core instruction", [])
    capacity = before - 600
    settings = Settings("fixture", {}, "fixture-access-token", model_windows={
        "http://127.0.0.1:1|fixture": {"input_tokens": capacity, "source": "fixture verified"}})
    book = Ledger(tmp_path / "ledger.sqlite3")
    try:
        cid = book.create_conversation("pilot")["id"]
        run = book.start_run(cid)
        runtime = Runtime(settings, book, None, model, None)
        runtime._cancels[run] = asyncio.Event()
        unknown = ModelClient(replace(route, name="unreviewed-alias"), _model=FunctionModel(summarize))
        await runtime._compact_context(cid, run, history, "Current Core instruction", [],
                                       unknown, 500000, None, None, None, None)
        assert not calls
        await runtime._compact_context(cid, run, history, "Current Core instruction", [],
                                       model, None, None, None, None, None)
        assert not calls  # explicit disable remains authoritative
        await runtime._compact_context(cid, run, history, "Current Core instruction", [],
                                       model, 500000, None, None, None, None)
        assert len(calls) == 1
        checkpoint = next(e["data"] for e in book.events(cid) if e["type"] == "context.compacted")
        assert checkpoint["configured_threshold_tokens"] == 500000
        assert checkpoint["threshold_tokens"] == capacity
        assert checkpoint["reviewed_input_capacity_tokens"] == capacity
        assert checkpoint["after_tokens"] < capacity
        assert "Original question" in str(history)
    finally:
        book.close()


@pytest.mark.asyncio
async def test_summary_guard_refuses_oversized_formatted_input_without_provider_call(tmp_path):
    calls = []
    def summarize(messages, info):
        calls.append(messages)
        return ModelResponse(parts=[TextPart("Should never be called")])
    route = ModelSettings("http://127.0.0.1:1", "fixture-secret", "fixture")
    model = ModelClient(route, _model=FunctionModel(summarize))
    settings = Settings("fixture", {}, "fixture-access-token", model_windows={
        "http://127.0.0.1:1|fixture": {"input_tokens": 100, "source": "fixture verified"}})
    history = [{"role": "user", "text": "Original question"}]
    for i in range(6):
        history += [{"role": "assistant", "text": ("Large observation %d " % i)*1000},
                    {"role": "user", "text": "Continue"}]
    original = list(history)
    book = Ledger(tmp_path / "ledger.sqlite3")
    try:
        cid = book.create_conversation("pilot")["id"]
        run = book.start_run(cid)
        runtime = Runtime(settings, book, None, model, None)
        runtime._cancels[run] = asyncio.Event()
        await runtime._compact_context(cid, run, history, "Core", [], model, 500000,
                                       0, None, None, None)
        assert not calls and history == original
        assert not any(e["type"] == "context.compacted" for e in book.events(cid))
        assert any(e["data"].get("code") == "COMPACTION_INPUT_TOO_LARGE"
                   for e in book.events(cid) if e["type"] == "notice")
    finally:
        book.close()
