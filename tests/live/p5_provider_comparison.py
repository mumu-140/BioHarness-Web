"""Real-provider P5 scientific pilot with NO artificial resource hard limits.

Run only on an authorized isolated Linux server, using frozen question.txt and
already-configured server API credentials. Run OFF, ON and AUTO as separate processes over the identical frozen input:
    python tests/live/p5_provider_comparison.py /private/isolated/run-root off
    python tests/live/p5_provider_comparison.py /private/isolated/run-root on
    python tests/live/p5_provider_comparison.py /private/isolated/run-root auto

The run has NO test-imposed request/token/turn/output/byte/wall-time ceilings.
Optional warning thresholds affect observations only and NEVER stop the run.
The operator can explicitly interrupt an experiment; it is then incomplete.
"""
from __future__ import annotations

import argparse
import asyncio
import csv
from decimal import Decimal
import hashlib
import inspect
import io
import json
import logging
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time
from threading import Lock
from urllib.parse import urlsplit

# Always test this checkout, not the previously installed production package.
WEB_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(WEB_ROOT / "backend"))

import httpx
from dotenv import dotenv_values
from fastapi.testclient import TestClient
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.providers.openai import OpenAIProvider

from bioharness_web.app import create_app
from bioharness_web.settings import ModelSettings, Settings, Workspace

logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)


class ModelClient:
    def __init__(self, settings):
        self.settings = settings


def reference_from_question(question: str) -> dict:
    """Compute all 30 public PlantGrowth rows independently, without sampling."""
    if "Data:\n" not in question:
        raise ValueError("Frozen question is missing its complete CSV data section.")
    rows = list(csv.DictReader(io.StringIO(question.split("Data:\n", 1)[1])))
    groups: dict[str, list[Decimal]] = {}
    for row in rows:
        groups.setdefault(row["group"], []).append(Decimal(row["weight"]))
    if len(rows) != 30 or {g: len(v) for g, v in groups.items()} != {
        "ctrl": 10, "trt1": 10, "trt2": 10
    }:
        raise ValueError("Input is not the complete frozen public PlantGrowth fixture.")
    means = {k: sum(v) / Decimal(len(v)) for k, v in groups.items()}
    ctrl = means["ctrl"]
    return {
        "rows": len(rows),
        "n": {g: len(values) for g, values in groups.items()},
        "mean": {g: str(means[g]) for g in groups},
        "signed_diff": {g: str(means[g] - ctrl) for g in ("trt1", "trt2")},
        "signed_pct": {g: str((means[g] - ctrl) * 100 / ctrl) for g in ("trt1", "trt2")},
        "pooled_mean": str(sum(groups["trt1"] + groups["trt2"]) / Decimal(20)),
    }


def score_public_table(answer: str, reference: dict) -> dict:
    """Format-specific numeric checks only; NEVER claim full scientific verification."""
    rows = [line.replace("**", "").replace("−", "-").strip()
            for line in answer.splitlines() if line.strip().startswith("|")]
    def group_row(group: str) -> str:
        pat = (r"^\|\s*trt1\s*\+\s*trt2\s+pooled\s*\|"
               if group == "pooled" else r"^\|\s*" + group + r"\s*\|")
        return next((line for line in rows if re.match(pat, line)), "")
    checks: dict[str, bool] = {}
    for group in ("ctrl", "trt1", "trt2"):
        line = group_row(group)
        checks["n_" + group] = bool(re.search(
            r"\|\s*" + str(reference["n"][group]) + r"\s*\|", line))
        checks["mean_" + group] = reference["mean"][group] in line
    for group in ("trt1", "trt2"):
        line = group_row(group)
        diff = Decimal(reference["signed_diff"][group])
        pct = Decimal(reference["signed_pct"][group]).quantize(Decimal(".01"))
        checks["diff_" + group] = (("+" if diff > 0 else "-") + str(abs(diff))) in line
        checks["percent_" + group] = bool(re.search(
            re.escape(("+" if pct > 0 else "-") + str(abs(pct))) + r"\s*%", line))
    checks["pooled_mean"] = reference["pooled_mean"] in group_row("pooled")
    return {"correct": sum(checks.values()), "total": len(checks), "checks": checks,
            "scope": "Independent table-row arithmetic only; not evidence validation or causal inference."}


def soft_advisories(*, model_requests: int, reported_tokens: int,
                    elapsed_seconds: float, warn_requests: int | None = None,
                    warn_tokens: int | None = None,
                    warn_seconds: float | None = None) -> list[dict]:
    """Observe and warn only. Never influences API dispatch, data or verdict."""
    checks = (("model_requests", model_requests, warn_requests),
              ("reported_tokens", reported_tokens, warn_tokens),
              ("elapsed_seconds", elapsed_seconds, warn_seconds))
    return [{"code": "SOFT_THRESHOLD_OBSERVED", "metric": name, "observed": actual,
             "warning_threshold": threshold, "action": "record_only"}
            for name, actual, threshold in checks if threshold is not None and actual >= threshold]


def public_core_now(workspace: Path, request_id: str) -> dict:
    """Read public Core authority without a test-enforced subprocess deadline."""
    done = subprocess.run(
        ["bioharness-host", "call", f"--workspace={workspace}", "science_now", "-"],
        input=json.dumps({"request_id": request_id}), capture_output=True, text=True)
    if not done.stdout.strip():
        raise RuntimeError("Core public science_now did not return JSON.")
    answer = json.loads(done.stdout)
    if not isinstance(answer, dict) or answer.get("ok") is not True:
        raise RuntimeError("Core public science_now did not confirm current state.")
    return answer


def accept_settings(settings: Settings) -> None:
    """Refuse an accidental historical quota in the test definition, not a running job."""
    active = settings.default_subagent_limits().model_dump()
    if active.pop("context_compaction_tokens") != 500_000 or any(v is not None for v in active.values()):
        raise ValueError("Live acceptance must use default unlimited Web resources.")
    if settings.model is None:
        raise ValueError("Live acceptance needs a configured model.")
    if hasattr(settings.model, "max_tokens") or hasattr(settings.model, "request_timeout_seconds"):
        raise ValueError("Live acceptance model settings must not expose human resource caps.")


def run(root: Path, mode: str, *, warn_requests: int | None = None,
        warn_tokens: int | None = None, warn_seconds: float | None = None) -> dict:
    """Create new results only; do not overwrite inputs, old receipts or production."""
    root = root.resolve()
    if root == WEB_ROOT or root.is_relative_to(WEB_ROOT) or not (root / "question.txt").is_file():
        raise ValueError("Provide an existing isolated run directory outside the Web source tree.")
    question = (root / "question.txt").read_text(encoding="utf-8")
    reference = reference_from_question(question)
    digest = hashlib.sha256(question.encode("utf-8")).hexdigest()
    output = root / mode
    output.mkdir(mode=0o700, parents=False, exist_ok=False)
    workspace = output / "ws"
    workspace.mkdir(mode=0o700)
    result: dict = {
        "mode": mode, "status": "UNVERIFIED", "question_sha256": digest,
        "source_commit": subprocess.run(["git", "-C", str(WEB_ROOT), "rev-parse", "HEAD"],
                                        capture_output=True, check=True, text=True).stdout.strip(),
        "resource_policy": "no_artificial_limits", "model_api": "configured_direct",
    }
    wire: list[dict] = []
    clients: list[httpx.AsyncClient] = []
    guard = Lock()
    start = time.monotonic()
    key = None
    original_build = ModelClient._build_model
    try:
        code_file = Path(inspect.getfile(Settings)).resolve()
        if not code_file.is_relative_to(WEB_ROOT / "backend"):
            raise RuntimeError("Unexpected Web backend source: prevent version drift.")
        envroot = Path.home() / ".local/share/bioharness-live/web"
        cfg = {**dotenv_values(envroot / "settings.env"),
               **dotenv_values(envroot / "secrets.env")}
        api_base = cfg["BIOHARNESS_WEB_MODEL_BASE_URL"]
        key = cfg["BIOHARNESS_WEB_MODEL_API_KEY"]
        name = cfg["BIOHARNESS_WEB_MODEL_NAME"]
        del cfg
        if not all((api_base, key, name)) or urlsplit(api_base).scheme not in {"http", "https"}:
            raise RuntimeError("Configured provider API endpoint, key or model is unavailable.")
        model = ModelSettings(base_url=api_base, api_key=key, name=name)
        token = secrets.token_urlsafe(32)
        settings = Settings(
            service_id="s5-unlimited-" + mode, access_token=token,
            workspaces={"pilot": Workspace("pilot", workspace, (workspace,))},
            model=model, ledger_path=output / "ledger.sqlite3", subagents_enabled=True)
        accept_settings(settings)
        result["model_alias"] = name
        result["provider_endpoint_sha256"] = hashlib.sha256(
            api_base.rstrip("/").encode("utf-8")).hexdigest()
        result["effective_resource_limits"] = settings.default_subagent_limits().model_dump()

        async def capture(request: httpx.Request) -> None:
            # Read only metadata. Never record prompts, credentials, headers or replies.
            body = json.loads(request.content)
            if body.get("model") != name:
                raise RuntimeError("The requested model differs from the frozen model.")
            if any(field in body for field in ("max_tokens", "max_completion_tokens", "max_output_tokens", "timeout")):
                raise RuntimeError("Web requested an artificial token or time cap.")
            messages = body.get("messages") or []
            system = next((m.get("content", "") for m in messages if m.get("role") == "system"), "")
            with guard:
                wire.append({
                    "index": len(wire) + 1, "role": "child" if "Report JSON Schema:" in str(system) else "parent",
                    "model_alias": body.get("model"), "request_bytes_observed": len(request.content),
                    "requested_output_cap": body.get("max_completion_tokens", body.get("max_tokens")),
                    "has_tools": bool(body.get("tools")),
                    "requested_reasoning_effort": body.get("reasoning_effort"),
                    "start_seconds": round(time.monotonic() - start, 3),
                })

        def instrument(snapshot: ModelSettings) -> OpenAIChatModel:
            if snapshot.name != name or snapshot.base_url != api_base:
                raise RuntimeError("Model settings drift detected.")
            if hasattr(snapshot, "max_tokens") or hasattr(snapshot, "request_timeout_seconds"):
                raise RuntimeError("Unexpected Web-generated resource limit in model settings.")
            client = httpx.AsyncClient(timeout=None, trust_env=False, event_hooks={"request": [capture]})
            clients.append(client)
            return OpenAIChatModel(snapshot.name, provider=OpenAIProvider(
                base_url=snapshot.base_url, api_key=snapshot.api_key, http_client=client))

        ModelClient._build_model = staticmethod(instrument)
        auth = {"Authorization": "Bearer " + token}
        with TestClient(create_app(settings)) as client:
            base = "/api/workspaces/pilot/conversations"
            opts = {"mode": mode}
            if mode == "on":
                opts["reasoning_effort"] = "default"
            created = client.post(base, headers=auth, json={"text": question, "subagents": opts})
            result["start_http"] = created.status_code
            if created.status_code != 201:
                raise RuntimeError("Web public admission refused the frozen question.")
            cid = created.json()["conversation"]["id"]
            result["conversation_id"] = cid
            # No deadline. The ONLY early exit is the Web run's natural terminal state
            # or an operator's explicit interruption of this process.
            while True:
                response = client.get(f"{base}/{cid}", headers=auth)
                if response.status_code != 200:
                    raise RuntimeError("Web conversation status endpoint failed.")
                state = response.json()
                if state["active_run"] is None:
                    break
                time.sleep(0.5)
            events = client.app.state.runtime.ledger.events(cid)
            request_id = state["conversation"]["request_id"]
            now = public_core_now(workspace, request_id)
            all_events = json.dumps(events, ensure_ascii=False)
            public_view = json.dumps(now, ensure_ascii=False)
            if key in all_events or key in public_view:
                raise RuntimeError("Credential appeared in an observation; refusing to persist it.")
            if hashlib.sha256((root / "question.txt").read_bytes()).hexdigest() != digest:
                raise RuntimeError("Frozen input changed while running.")
            (output / "observed-events.json").write_text(
                json.dumps(events, ensure_ascii=False, indent=2), encoding="utf-8")
            (output / "core-public-final.json").write_text(
                json.dumps(now, ensure_ascii=False, indent=2), encoding="utf-8")
            finished = [e["data"] for e in events if e["type"] == "run.finished"]
            model_end = [e["data"] for e in events
                         if e["type"] == "operation.finished" and e["data"].get("kind") == "model"]
            model_start = [e["data"] for e in events
                           if e["type"] == "operation.started" and e["data"].get("kind") == "model"]
            child_end = [e["data"] for e in events
                         if e["type"] == "operation.finished" and e["data"].get("kind") == "subagent"]
            numeric = (score_public_table(now.get("answer") or "", reference)
                       if now.get("phase") == "DELIVERED" else None)
            input_tokens = sum((e.get("usage") or {}).get("input_tokens") or 0 for e in model_end)
            output_tokens = sum((e.get("usage") or {}).get("output_tokens") or 0 for e in model_end)
            terminal = finished[-1]["state"] if finished else None
            result.update({
                "request_id": request_id, "core_phase": now.get("phase"), "web_run_state": terminal,
                "model_starts": len(model_start), "model_finishes": len(model_end),
                "provider_input_tokens": input_tokens, "provider_output_tokens": output_tokens,
                "model_results": [{k: e.get(k) for k in ("state", "finish_reason", "reported_model",
                                                         "usage", "parent_operation_id")}
                                  for e in model_end],
                "delegate_results": [{"state": e.get("state"), "structured": bool(
                    (e.get("output") or {}).get("report"))} for e in child_end],
                "numeric_table_checks": numeric,
                "scientific_validation": "NOT_INDEPENDENTLY_VERIFIED",
                "transport": {
                    "requests": wire,
                    "observed_bytes": sum(item["request_bytes_observed"] for item in wire),
                    "provider_request_output_cap_observed": any(
                        item["requested_output_cap"] is not None for item in wire),
                },
                "resource_soft_advisories": soft_advisories(
                    model_requests=len(wire), reported_tokens=input_tokens + output_tokens,
                    elapsed_seconds=time.monotonic() - start, warn_requests=warn_requests,
                    warn_tokens=warn_tokens, warn_seconds=warn_seconds),
            })
            natural = (terminal == "FINISHED" and now.get("phase") == "DELIVERED" and
                       len(model_end) == len(model_start) == len(wire) and all(
                           m.get("state") == "SUCCEEDED" for m in model_end))
            # Resource observations / soft warnings have NO role in verdict.
            result["status"] = ("TECHNICALLY_COMPLETE" if natural else "UNRESOLVED")
            result["independent_numeric_check"] = (numeric is not None and
                                                   numeric["correct"] == numeric["total"])
    except BaseException as exc:
        # Exception messages can contain private provider response details.
        result["error_type"] = type(exc).__name__
        result["status"] = "OPERATOR_INTERRUPTED" if isinstance(
            exc, (KeyboardInterrupt, SystemExit)) else "TECHNICAL_ERROR"
    finally:
        ModelClient._build_model = staticmethod(original_build)
        for client in clients:
            try:
                asyncio.run(client.aclose())
            except Exception:
                pass
        result["elapsed_seconds"] = round(time.monotonic() - start, 3)
        result["request_count_observed"] = len(wire)
        result["soft_thresholds_are_nonblocking"] = True
        (output / "summary.json").write_text(
            json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps({
            k: result.get(k) for k in (
                "mode", "status", "core_phase", "web_run_state", "model_starts",
                "model_finishes", "provider_input_tokens", "provider_output_tokens",
                "request_count_observed", "elapsed_seconds", "error_type")},
            ensure_ascii=False), flush=True)
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run_root", type=Path)
    parser.add_argument("mode", choices=("off", "on", "auto"))
    parser.add_argument("--warn-requests", type=int, default=None,
                        help="Soft telemetry warning only. Never stops a run.")
    parser.add_argument("--warn-tokens", type=int, default=None,
                        help="Soft telemetry warning only. Never stops a run.")
    parser.add_argument("--warn-seconds", type=float, default=None,
                        help="Soft telemetry warning only. Never stops a run.")
    args = parser.parse_args()
    result = run(args.run_root, args.mode, warn_requests=args.warn_requests,
                 warn_tokens=args.warn_tokens, warn_seconds=args.warn_seconds)
    return 0 if result["status"] == "TECHNICALLY_COMPLETE" else 1


if __name__ == "__main__":
    raise SystemExit(main())
