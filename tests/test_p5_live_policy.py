"""P5 test policy: a warning must never become an artificial runtime cutoff."""
import ast
from pathlib import Path

from live.p5_provider_comparison import (
    WEB_ROOT, accept_settings, reference_from_question, score_public_table,
    soft_advisories,
)
from bioharness_web.settings import ModelSettings, Settings, SubagentLimits, Workspace


QUESTION = WEB_ROOT / "tests/live/fixtures/plantgrowth_question.txt"
HARNESS = WEB_ROOT / "tests/live/p5_provider_comparison.py"


def test_comparison_cli_admits_off_on_and_auto_without_new_resource_caps():
    tree = ast.parse(HARNESS.read_text())
    options = [node for node in ast.walk(tree)
               if isinstance(node, ast.Call)
               and isinstance(node.func, ast.Attribute)
               and node.func.attr == "add_argument"
               and node.args
               and isinstance(node.args[0], ast.Constant)
               and node.args[0].value == "mode"]
    assert len(options) == 1
    choices = next(item.value for item in options[0].keywords if item.arg == "choices")
    assert isinstance(choices, ast.Tuple)
    assert [n.value for n in choices.elts] == ["off", "on", "auto"]


def test_frozen_public_question_is_complete_and_identical():
    import hashlib
    data = QUESTION.read_bytes()
    assert hashlib.sha256(data).hexdigest() == (
        "bfbe0f55768ee942fcc42654d12332d89bdc71e9a0cb14ac49e8a9f1eeb02363"
    )
    expected = reference_from_question(data.decode("utf-8"))
    assert expected["rows"] == 30
    assert expected["n"] == {"ctrl": 10, "trt1": 10, "trt2": 10}
    assert expected["mean"] == {"ctrl": "5.032", "trt1": "4.661", "trt2": "5.526"}
    assert expected["signed_diff"] == {"trt1": "-0.371", "trt2": "0.494"}
    assert expected["pooled_mean"] == "5.0935"


def test_independent_table_scoring_with_full_input():
    ref = reference_from_question(QUESTION.read_text())
    answer = (
        "| group | n | arithmetic mean | signed difference vs ctrl | signed % difference vs ctrl |\n"
        "|---|---|---|---|---|\n"
        "| ctrl | 10 | **5.032** | — | — |\n"
        "| trt1 | 10 | **4.661** | **−0.371** | **−7.37 %** |\n"
        "| trt2 | 10 | **5.526** | **+0.494** | **+9.82 %** |\n"
        "| trt1 + trt2 pooled | 20 | **5.0935** | +0.0615 | +1.22 % |\n"
    )
    result = score_public_table(answer, ref)
    assert result["correct"] == result["total"] == 11
    bad = score_public_table(answer.replace("−0.371", "+0.371"), ref)
    assert bad["correct"] == 10
    assert bad["checks"]["diff_trt1"] is False


def test_soft_thresholds_only_record_observations():
    warnings = soft_advisories(
        model_requests=75, reported_tokens=1_000_000, elapsed_seconds=50_000,
        warn_requests=1, warn_tokens=1, warn_seconds=1)
    assert len(warnings) == 3
    assert all(item["action"] == "record_only" for item in warnings)
    assert soft_advisories(
        model_requests=75, reported_tokens=1_000_000,
        elapsed_seconds=50_000) == []


def test_live_harness_runtime_defaults_have_no_artificial_quotas():
    settings = Settings(
        service_id="test-default-limits",
        workspaces={"pilot": Workspace("pilot", QUESTION.parent, (QUESTION.parent,))},
        access_token="test-unlimited-contract",
        model=ModelSettings(
            base_url="https://example.org/v1",
            api_key="fixture-only-not-real", name="fixture",
        ),
    )
    accept_settings(settings)
    assert settings.max_model_turns_per_run is None
    assert settings.subagent_token_budget is None
    assert settings.subagent_timeout_seconds is None
    assert SubagentLimits().max_requests is None
    assert SubagentLimits().max_children is None


def test_live_harness_source_does_not_inject_hard_limits():
    tree = ast.parse(HARNESS.read_text())
    function_calls = [n for n in ast.walk(tree) if isinstance(n, ast.Call)]
    forbidden_calls = {"SubagentLimits", "BudgetPool", "asyncio.timeout",
                       "asyncio.wait_for", "time.sleep_until", "sys.settrace"}
    def named(node):
        if isinstance(node, ast.Name):
            return node.id
        if isinstance(node, ast.Attribute):
            parent = named(node.value)
            return parent + "." + node.attr if parent else node.attr
        return ""
    assert not any(named(call.func) in forbidden_calls for call in function_calls)
    for call in function_calls:
        if named(call.func) == "ModelSettings":
            kw = {k.arg: k.value for k in call.keywords}
            assert "max_tokens" not in kw
            assert "request_timeout_seconds" not in kw
        if named(call.func) == "Settings":
            disallowed = {
                "max_model_turns_per_run", "subagent_token_budget", "subagent_timeout_seconds",
                "model_context_chars", "max_upload_bytes",
            }
            assert not (disallowed & {k.arg for k in call.keywords})
        if named(call.func) == "httpx.AsyncClient":
            kw = {k.arg: k.value for k in call.keywords}
            assert "timeout" in kw and isinstance(kw["timeout"], ast.Constant)
            assert kw["timeout"].value is None
    source = HARNESS.read_text()
    assert "S5_PILOT_TRANSPORT_BOUND" not in source
    assert "reserved_bytes" not in source
    assert "wall_clock_ceiling_seconds" not in source
    assert "timeout=100" not in source
    assert "max_requests=12" not in source


def test_testing_spec_starts_with_nonblocking_rule():
    doc = (WEB_ROOT / "tests/README.md").read_text()
    first = doc.splitlines()[0]
    assert "禁止任何人为资源硬限制" in first
    assert "自动截断" in first
    assert "软阈值" in first
    assert "不得" in first
