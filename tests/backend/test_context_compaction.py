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
