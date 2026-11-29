"""One streamed request to the configured model provider.

A thin adapter over Pydantic AI's direct request API: it translates the
runtime's plain history into provider messages and the provider's stream into
text and tool calls. It runs no agent loop and makes no decisions.
"""
from __future__ import annotations

import json
import time
from dataclasses import dataclass, field, replace
from typing import Any, Awaitable, Callable, Sequence

from pydantic_ai.direct import model_request_stream
from pydantic_ai.exceptions import ModelAPIError, ModelConnectionError, ModelHTTPError
from pydantic_ai.messages import (
    ModelMessage, ModelMessagesTypeAdapter, ModelRequest, ModelResponse, PartDeltaEvent, PartStartEvent, TextPart,
    TextPartDelta, ToolCallPart, ToolReturnPart, UserPromptPart,
)
from pydantic_ai.models import ModelRequestParameters
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.models.wrapper import WrapperModel
from pydantic_ai.providers.openai import OpenAIProvider
from pydantic_ai.tools import RunContext, ToolDefinition
from pydantic_ai.usage import RequestUsage, RunUsage, UsageLimits
from pydantic_ai_harness.compaction import SummarizingCompaction, estimate_context_tokens, estimate_token_count

from .settings import ModelSettings, SUBAGENT_EFFORT_LEVELS

HOST_NOTICE = "[Notice from the BioHarness host, not from the user]\n"


class ProviderError(Exception):
    """The provider could not be reached or refused the request."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    schema: dict[str, Any]
    # MCP readOnlyHint is advisory, not proof; delegation ALSO requires a pinned
    # admin-reviewed server/name/contract fingerprint. Missing annotations fail closed.
    read_only_hint: bool = False
    destructive_hint: bool = False


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any] | None  # None: the model's arguments were not a JSON object
    raw_arguments: str = ""


@dataclass
class Turn:
    text: str
    tool_calls: list[ToolCall]
    model: str
    finish_reason: str | None
    usage: dict[str, int] = field(default_factory=dict)
    seconds: float = 0.0
    provider_reported_effort: str | None = None


def _messages(history: Sequence[dict[str, Any]], instructions: str) -> list[ModelMessage]:
    """history items: {"role": "user"|"host", "text"} | {"role": "assistant", "text", "tool_calls"}
    | {"role": "tool", "id", "name", "result"}."""
    messages: list[ModelMessage] = []

    def request() -> ModelRequest:
        if not messages or not isinstance(messages[-1], ModelRequest):
            messages.append(ModelRequest(parts=[]))
        return messages[-1]  # type: ignore[return-value]

    for item in history:
        role = item["role"]
        if role == "compacted":
            # Only the host creates this typed, derived context from its own ledger.
            messages.extend(ModelMessagesTypeAdapter.validate_python(item["messages"]))
        elif role == "user":
            request().parts.append(UserPromptPart(item["text"]))  # type: ignore[attr-defined]
        elif role == "host":
            request().parts.append(UserPromptPart(HOST_NOTICE + item["text"]))  # type: ignore[attr-defined]
        elif role == "tool":
            content = item["result"] if isinstance(item["result"], str) else json.dumps(
                item["result"], ensure_ascii=False)
            request().parts.append(  # type: ignore[attr-defined]
                ToolReturnPart(tool_name=item["name"], content=content, tool_call_id=item["id"]))
        else:
            parts: list[Any] = [TextPart(item["text"])] if item.get("text") else []
            parts += [ToolCallPart(tool_name=call["name"], args=call["arguments"], tool_call_id=call["id"])
                      for call in item.get("tool_calls", ())]
            usage = item.get("usage") or {}
            counts = {k: usage[k] for k in ("input_tokens", "output_tokens")
                      if type(usage.get(k)) is int and usage[k] >= 0}
            messages.append(ModelResponse(parts=parts, usage=RequestUsage(**counts)))
    request().instructions = instructions
    return messages


def _request_context_tokens(messages: Sequence[ModelMessage],
                            parameters: ModelRequestParameters) -> int:
    # Direct API tools are not deferred capability reveals. The SDK's historical
    # usage anchor may already count earlier schemas, but an unanchored estimate
    # must explicitly include all CURRENT tool definitions, including new ones.
    definitions = [{"name": t.name, "description": t.description,
                    "parameters": t.parameters_json_schema}
                   for t in (*parameters.function_tools, *parameters.output_tools)]
    extra = [ModelRequest(parts=[UserPromptPart(json.dumps(definitions, ensure_ascii=False))])] if definitions else []
    # SDK Agent (used only by the summarizer) can carry its system instructions
    # separately in parameters. Count them if present, conservatively.
    if parameters.instruction_parts:
        extra.append(ModelRequest(parts=[UserPromptPart(
            "\n".join(str(p.content) for p in parameters.instruction_parts))]))
    fresh = estimate_token_count([*messages, *extra])
    anchored = estimate_context_tokens(messages, model_request_parameters=parameters)
    return max(fresh, anchored)


def context_tokens(history: Sequence[dict[str, Any]], instructions: str,
                   tools: Sequence[ToolSpec]) -> int:
    parameters = ModelRequestParameters(function_tools=[
        ToolDefinition(name=t.name, description=t.description, parameters_json_schema=t.schema)
        for t in tools])
    return _request_context_tokens(_messages(history, instructions), parameters)


class _SummaryWindowGuard(WrapperModel):
    """Check the actual formatted summarization request, not the old transcript size.

    Reuse the SDK wrapper and normal summarizer; never dispatch tools, change
    configured output tokens, or create a second research loop here.
    """
    def __init__(self, model, input_capacity: int):
        super().__init__(model)
        self.input_capacity = input_capacity

    async def request(self, messages, model_settings, model_request_parameters):
        estimated = _request_context_tokens(messages, model_request_parameters)
        if estimated > self.input_capacity:
            raise ProviderError("COMPACTION_INPUT_TOO_LARGE",
                                "Estimated summary input exceeds the reviewed provider input window; original context retained.")
        return await super().request(messages, model_settings, model_request_parameters)


class ModelClient:
    def __init__(self, settings: ModelSettings, *, _model: OpenAIChatModel | None = None):
        self._binding = (settings, _model if _model is not None else self._build_model(settings))

    @staticmethod
    def _build_model(settings: ModelSettings) -> OpenAIChatModel:
        return OpenAIChatModel(
            settings.name,
            provider=OpenAIProvider(base_url=settings.base_url, api_key=settings.api_key),
        )

    @property
    def settings(self) -> ModelSettings:
        return self._binding[0]

    def snapshot(self) -> ModelClient:
        """Return an isolated client pinned to the current settings and provider for one run."""
        settings, model = self._binding
        return ModelClient(settings, _model=model)

    def with_output_limit(self, limit: int | None) -> ModelClient:
        settings, model = self._binding
        if limit is None:
            return self.snapshot()
        cap = min(limit, settings.max_tokens) if settings.max_tokens is not None else limit
        return ModelClient(replace(settings, max_tokens=cap), _model=model)

    def with_reasoning_effort(self, effort: str | None) -> ModelClient:
        settings, model = self._binding
        return ModelClient(replace(settings, reasoning_effort=effort), _model=model)

    def reconfigure(self, settings: ModelSettings) -> None:
        """Hot-swap the settings and provider together for subsequent snapshots."""
        self._binding = (settings, self._build_model(settings))

    async def compact_history(self, history: Sequence[dict[str, Any]], instructions: str,
                              tools: Sequence[ToolSpec], threshold: int,
                              keep_tokens: int | None = None, *,
                              input_capacity: int | None = None) -> dict[str, Any]:
        """Reuse the upstream Pydantic AI summarizer, not an Agent research runner.

        Its internal text-only call has no scientific tools. The host keeps the
        original ledger, current Core instruction, and exact tool pairing.
        """
        settings, model = self._binding
        before = context_tokens(history, instructions, tools)
        messages = _messages(history, "")
        usage = RunUsage()
        ctx = RunContext(deps=None, model=model, usage=usage,
                         usage_limits=UsageLimits(request_limit=None), messages=messages)
        model_settings = {"timeout": settings.request_timeout_seconds}
        if settings.max_tokens is not None:
            model_settings["max_tokens"] = settings.max_tokens
        if settings.reasoning_effort is not None:
            model_settings["openai_reasoning_effort"] = settings.reasoning_effort
        summary_model = _SummaryWindowGuard(model, input_capacity) if input_capacity is not None else model
        compact = SummarizingCompaction(
            model=summary_model, max_tokens=threshold,
            keep_tokens=keep_tokens if keep_tokens is not None else threshold // 2,
            tool_return_max_chars=None, preserve_first_user_message=True,
            preserve_loaded_capabilities=False, receipts=False,
            model_settings=model_settings, retries=0,
            instructions=("Summarize prior conversation context without executing scientific work. "
                          "Organize: research objective; current constraints and superseded decisions; "
                          "data and provenance; methods and parameters; quantitative findings; "
                          "counterevidence and limitations; execution and artifacts; unresolved work. "
                          "Preserve exact measurements, numerator, denominator, subgroup, units, "
                          "comparator, sample size, statistical method, conditions and source references. "
                          "Keep tool observations distinct from hypotheses, user instructions and "
                          "model claims. Do not invent missing numbers, evidence or validation; "
                          "a summary is never scientific authority."))
        result = await compact.compact(messages, ctx)
        changed = result != messages
        # Historical provider usage describes the old, uncompressed prefix.
        # Do not use it as an anchor for a newly compressed context.
        result = [replace(m, usage=RequestUsage()) if isinstance(m, ModelResponse) else m
                  for m in result]
        candidate = [{"role": "compacted",
                      "messages": ModelMessagesTypeAdapter.dump_python(result, mode="json")}]
        after = context_tokens(candidate, instructions, tools)
        return {"before_tokens": before, "after_tokens": after,
                "history": candidate if after < before and changed else None,
                "requests": usage.requests,
                "usage": {"input_tokens": usage.input_tokens, "output_tokens": usage.output_tokens}}

    async def turn(
        self,
        *,
        instructions: str,
        history: Sequence[dict[str, Any]],
        tools: Sequence[ToolSpec],
        on_text: Callable[[str], Awaitable[None]],
    ) -> Turn:
        parameters = ModelRequestParameters(function_tools=[
            ToolDefinition(name=tool.name, description=tool.description,
                           parameters_json_schema=tool.schema)
            for tool in tools
        ])
        settings, model = self._binding
        started = time.monotonic()
        req_settings: dict[str, Any] = {"timeout": settings.request_timeout_seconds}
        if settings.temperature is not None:
            req_settings["temperature"] = settings.temperature
        if settings.max_tokens is not None:
            req_settings["max_tokens"] = settings.max_tokens
        if settings.reasoning_effort is not None:
            req_settings["openai_reasoning_effort"] = settings.reasoning_effort
        try:
            async with model_request_stream(
                model, _messages(history, instructions),
                model_request_parameters=parameters,
                model_settings=req_settings,
            ) as stream:
                async for event in stream:
                    # Only answer text is forwarded; provider "thinking" parts are never shown or kept.
                    if isinstance(event, PartStartEvent) and isinstance(event.part, TextPart):
                        if event.part.content:
                            await on_text(event.part.content)
                    elif isinstance(event, PartDeltaEvent) and isinstance(event.delta, TextPartDelta):
                        if event.delta.content_delta:
                            await on_text(event.delta.content_delta)
                response = stream.get()
                usage = stream.usage  # a property in this SDK version
                finish_reason = stream.finish_reason
        except ModelHTTPError as error:
            raise ProviderError("PROVIDER_HTTP_ERROR", f"provider answered HTTP {error.status_code}") from None
        except ModelConnectionError as error:
            raise ProviderError("PROVIDER_UNREACHABLE", f"provider connection failed ({type(error).__name__})") from None
        except ModelAPIError:
            # A failed response/stream is not proof that the endpoint was unreachable.
            # Provider diagnostics may contain credentials or raw content; do not forward them.
            raise ProviderError("PROVIDER_RESPONSE_ERROR", "provider returned an invalid or failed response") from None
        except Exception as error:  # connection, timeout, malformed stream: the type says enough
            raise ProviderError("PROVIDER_UNREACHABLE", f"provider request failed ({type(error).__name__})") from None

        # The SDK can infer "stop"/"tool_call" after a quiet EOF. Its public
        # provider_details retains whether the provider actually supplied a reason.
        raw_finish_reason = (response.provider_details or {}).get("finish_reason")
        if not raw_finish_reason or finish_reason not in ("stop", "tool_call"):
            # Valid JSON in an early call does not make a truncated/filtered turn complete.
            # In particular, a quiet HTTP EOF is not confirmation to execute its calls.
            raise ProviderError("PROVIDER_INCOMPLETE",
                                "provider response did not finish normally; no tool calls were executed")

        text = "".join(part.content for part in response.parts if isinstance(part, TextPart))
        calls: list[ToolCall] = []
        for part in response.parts:
            if not isinstance(part, ToolCallPart):
                continue
            raw = part.args if isinstance(part.args, str) else json.dumps(part.args or {}, ensure_ascii=False)
            try:
                arguments = json.loads(raw) if raw.strip() else {}
            except ValueError:
                arguments = None
            calls.append(ToolCall(id=part.tool_call_id, name=part.tool_name, raw_arguments=raw[:2000],
                                  arguments=arguments if isinstance(arguments, dict) else None))
        reported_effort = (response.provider_details or {}).get("reasoning_effort")
        if reported_effort not in SUBAGENT_EFFORT_LEVELS:
            reported_effort = (response.provider_details or {}).get("effective_reasoning_effort")
        return Turn(
            text=text, tool_calls=calls, model=response.model_name or settings.name,
            finish_reason=finish_reason,
            usage={"input_tokens": usage.input_tokens or 0, "output_tokens": usage.output_tokens or 0},
            seconds=round(time.monotonic() - started, 3),
            provider_reported_effort=reported_effort if reported_effort in SUBAGENT_EFFORT_LEVELS else None,
        )
