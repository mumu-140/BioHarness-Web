#!/usr/bin/env python3
"""Generate core.tsv (BioHarness Core settings inventory) with verified file:line refs.

Each row gives a locator (relative file, regex); the script resolves the first
matching line in the clone at REPO and fails loudly if a locator does not match.
"""
import csv
import re
import sys
from pathlib import Path

# Usage: build_core_tsv.py [CORE_REPO] [OUT_TSV]
#   CORE_REPO defaults to $BH_CORE_REPO; OUT_TSV defaults to core.tsv next to this script.
import os
_HERE = Path(__file__).resolve().parent
_core = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("BH_CORE_REPO")
if not _core:
    sys.exit("usage: build_core_tsv.py CORE_REPO [OUT_TSV]  (or set BH_CORE_REPO)")
REPO = Path(_core)
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else _HERE / "core.tsv"

S = "src/bioharness/"
H = "src/bioharness_host/"

COLS = ["owner", "component", "parameter", "kind", "source_name", "type", "default",
        "validation_or_range", "scope", "apply", "consumed_at", "settings_group", "secret", "notes"]

rows = []


def r(owner, component, parameter, kind, source_name, typ, default, validation, scope, apply,
      loc, group, secret, notes):
    rows.append(dict(owner=owner, component=component, parameter=parameter, kind=kind,
                     source_name=source_name, type=typ, default=default,
                     validation_or_range=validation, scope=scope, apply=apply, loc=loc,
                     settings_group=group, secret=secret, notes=notes))


HOST = "bioharness_host"
KER = "bioharness.science"
MGD = "bioharness (managed-record library)"
APPLY_CFG = "restart"
CFG_NOTE = ("Read by load_settings at process start: `mcp` server needs restart; each CLI/hook invocation re-reads it. ")

# ---------------------------------------------------------------- Host: env
r(HOST, "settings", "workspace directory (env)", "env", "BIOHARNESS_WORKSPACE", "path", "unset",
  "expanded+resolved; existence only checked by doctor", "deployment_admin", "restart",
  (H + "settings.py", r'os\.environ\.get\("BIOHARNESS_WORKSPACE"\)'), "Storage", "no",
  "Precedence: --workspace > BIOHARNESS_WORKSPACE > hook payload cwd (hook only) > os.getcwd(). Determines evidence root #1 and default state dir. Removed fallback CLAUDE_PROJECT_DIR in 1c6f663.")
r(HOST, "settings", "state directory (env)", "env", "BIOHARNESS_STATE", "path", "<workspace>/.bioharness",
  "expanded+resolved; must be writable (doctor 'state' check)", "deployment_admin", "restart",
  (H + "settings.py", r'os\.environ\.get\("BIOHARNESS_STATE"\)'), "Storage", "no",
  "Holds requests/, evidence/ (content-addressed snapshots), sessions/ (+ .receipts.jsonl), scope.lock, hook-errors.log, default config.toml. No CLI flag for it. Always private: never accepted as evidence.")
r(HOST, "settings", "config file path (env)", "env", "BIOHARNESS_CONFIG", "path", "<state>/config.toml",
  "if explicitly set (flag or env) and missing -> warning, defaults used", "deployment_admin", "restart",
  (H + "settings.py", r'os\.environ\.get\("BIOHARNESS_CONFIG"\) or state'), "Storage", "no",
  "Precedence: --config > BIOHARNESS_CONFIG > <state>/config.toml. Config path is private (never evidence).")

# ---------------------------------------------------------------- Host: CLI
r(HOST, "cli", "subcommand", "cli_flag", "init|doctor|mcp|now|call|rules|hook", "enum", "(required)",
  "argparse choices", "deployment_admin", "per_call", (H + "cli.py", r'add_subparsers\(dest="command"'), "Diagnostics", "no",
  "`install` subcommand (claude/codearts/codex/auto) removed in 1c6f663. Web should call kernel via MCP/`call`, not shell subcommands where avoidable.")
r(HOST, "cli", "workspace (flag)", "cli_flag", "--workspace", "path", "cwd",
  "any path", "deployment_admin", "per_call", (H + "cli.py", r'add_argument\("--workspace"'), "Storage", "no",
  "Common to all subcommands. Highest precedence for workspace.")
r(HOST, "cli", "config path (flag)", "cli_flag", "--config", "path", "<workspace>/.bioharness/config.toml (actually <state>/config.toml)",
  "missing explicit file -> warning", "deployment_admin", "per_call", (H + "cli.py", r'add_argument\("--config"'), "Storage", "no",
  "Help text says <workspace>/.bioharness/config.toml; real default is <state>/config.toml, which differs if BIOHARNESS_STATE is set.")
r(HOST, "cli", "doctor live advisor call", "cli_flag", "doctor --ask-advisor", "bool", "false",
  "store_true", "deployment_admin", "per_call", (H + "cli.py", r'add_argument\("--ask-advisor"'), "Model/Review", "no",
  "Sends one real AdviceRequest(stage=PLAN, request_id='doctor') -> may incur model cost; no timeout (waits for adapter terminal status).")
r(HOST, "cli", "now: request id", "cli_flag", "now [request_id]", "str", "none (session/unique open request)",
  "optional positional", "per_run", "per_call", (H + "cli.py", r'now\.add_argument\("request_id"'), "Diagnostics", "no",
  "CLI passes session=None (no binding).")
r(HOST, "cli", "now --full (legacy)", "cli_flag", "now --full", "bool", "false",
  "store_true; ignored", "user", "per_call", (H + "cli.py", r'now\.add_argument\("--full"'), "Presentation", "no",
  "Legacy no-op since 1c6f663: responses are always complete. Do not expose.")
r(HOST, "cli", "call: tool", "cli_flag", "call <tool>", "enum", "(required)",
  "science_now|science_begin|science_plan|science_submit|science_deliver; bare 'now','begin',... accepted (prefixed science_)", "per_call", "per_call",
  (H + "cli.py", r'call\.add_argument\("tool"'), "Diagnostics", "no", "Unknown -> UNKNOWN_TOOL error.")
r(HOST, "cli", "call: arguments", "cli_flag", "call <tool> [arguments]", "JSON object | @file | -", "{}",
  "must parse to JSON object else ARGUMENTS_INVALID", "per_call", "per_call",
  (H + "cli.py", r'call\.add_argument\("arguments"'), "Diagnostics", "no",
  "LIMIT: no size cap on argument JSON/@file/stdin. Unknown keys are ignored and echoed as ignored_arguments.")
r(HOST, "cli", "call --full (legacy)", "cli_flag", "call --full", "bool", "false", "store_true; ignored",
  "user", "per_call", (H + "cli.py", r'call\.add_argument\("--full"'), "Presentation", "no", "Legacy no-op since 1c6f663.")
r(HOST, "cli", "hook event", "cli_flag", "hook <event>", "enum", "(required)",
  "session-start|prompt|post-tool|batch|stop", "per_call", "per_call", (H + "cli.py", r'hook\.add_argument\("event"'), "Hooks", "no",
  "Reads JSON on stdin. `pre-tool` and `turn-end` events and `--agent-host` flag removed in 1c6f663.")

# ---------------------------------------------------------------- Host: config.toml
r(HOST, "config.toml", "config file trust check", "constant_hardcoded", "(file owner/mode)", "rule",
  "must be owned by euid and not group/other-writable", "else whole config ignored with warning", "deployment_admin", APPLY_CFG,
  (H + "settings.py", r'def _trusted'), "Security", "no",
  "Safeguard because config can name code to import (advisor.factory). A Web settings writer must create the file 0600 owned by the service user or the whole config silently falls back to defaults (doctor shows PROBLEM).")
r(HOST, "config.toml", "evidence roots", "config_key", "evidence_roots", "list[abs dir path]", "[] (workspace is always root #1)",
  "list required; each entry absolute + existing dir else ignored with warning; de-duplicated", "workspace", APPLY_CFG,
  (H + "settings.py", r'raw_roots = data\.get\("evidence_roots"\)'), "Security", "no",
  CFG_NOTE + "Widens which host files Core will read, hash and snapshot as evidence (and pass full text to the advisor). State dir and config path stay excluded. Treat as admin-level (path traversal / data exposure). Enforced at science/evidence.py _resolve.")
r(HOST, "config.toml", "advisor table", "config_key", "[advisor]", "TOML table", "{} (no advisor)",
  "must be table else ignored", "deployment_admin", APPLY_CFG, (H + "settings.py", r'advisor = data\.get\("advisor", \{\}\)'), "Model/Review", "no",
  CFG_NOTE + "No advisor => every review recorded as UNREVIEWED (未评审); never blocks.")
r(HOST, "config.toml", "advisor factory", "config_key", "advisor.factory", "str '<module>:<function>'", "None",
  "must contain ':' and start with bioharness_modules. or bioharness_plugins. (TRUSTED_FACTORY_PREFIXES) else ignored", "deployment_admin", APPLY_CFG,
  (H + "settings.py", r'factory = advisor\.get\("factory"\)'), "Model/Review", "no",
  CFG_NOTE + "Imported lazily on first review (science.py LazyAdvisor.build) => arbitrary code execution in the Core process. Deployment-only; Web may show a pick-list of pre-installed factories at most.")
r(HOST, "config.toml", "advisor options", "config_key", "advisor.options", "TOML table (opaque)", "{}",
  "must be table else ignored; passed unchanged (copied) to factory(options)", "deployment_admin", APPLY_CFG,
  (H + "settings.py", r'options = advisor\.get\("options"\)'), "Model/Review", "yes",
  CFG_NOTE + "Core never interprets it; module-defined (e.g. model, endpoint, API key). Treat as possibly secret: mask/never echo to Web users; config file is excluded from evidence for this reason.")
r(HOST, "config.toml", "advisor timeout (legacy)", "config_key", "advisor.timeout_seconds", "number", "n/a",
  "ignored; doctor reports INFO", "deployment_admin", APPLY_CFG, (H + "settings.py", r'"timeout_seconds" in advisor'), "Model/Review", "no",
  "LIMIT: Core has NO advisor deadline; it waits for the adapter's terminal status. Only MCP cancellation is forwarded (cooperative adapters). Any timeout must live in the advisor module or the Web consumer.")
r(HOST, "config.toml", "hosts table", "config_key", "[hosts]", "TOML table", "{}",
  "only 'presentation' known; other keys -> 'unknown hosts key' warning", "deployment_admin", APPLY_CFG,
  (H + "settings.py", r'hosts = data\.get\("hosts"\)'), "Presentation", "no",
  "[hosts.codearts] mcp_tool_timeout_ms removed in 1c6f663 (now produces a warning).")
for key, old in (("response_chars", "45000"), ("response_tokens", "20000"), ("error_chars", "10000"),
                 ("hook_full_chars", "8500"), ("hook_compact_chars", "3200")):
    r(HOST, "config.toml", f"presentation {key} (legacy)", "config_key", f"hosts.presentation.{key}", "int|None", "None",
      "accepted; any truthy value -> 'legacy ... ignored' warning; no effect", "user", APPLY_CFG,
      (H + "settings.py", r'legacy hosts\.presentation\.'), "Presentation", "no",
      f"LIMIT removed: before 1c6f663 default {old} truncated tool answers/hook context. Now Core always returns complete content; display shortening is the Web client's job. Do not expose.")
r(HOST, "config.toml", "resources array", "config_key", "[[resources]]", "array of tables", "[]",
  "must be array else ignored", "workspace", APPLY_CFG, (H + "settings.py", r'raw_resources = data\.get\("resources"\)'), "Resources", "no",
  CFG_NOTE + "Shown to the Agent as available_resources (NEEDS_PLAN) and step.use_resources (ordered memory>knowledge>data>workflow>compute>service).")
r(HOST, "config.toml", "resource id", "config_key", "resources[].id", "str", "(required)",
  "required, non-empty; duplicate id -> later entry ignored", "workspace", APPLY_CFG, (H + "settings.py", r'for k in \("id", "kind", "how_to_use"\)'), "Resources", "no", "")
r(HOST, "config.toml", "resource kind", "config_key", "resources[].kind", "enum", "(required)",
  "memory|knowledge|data|workflow|compute|service (RESOURCE_KINDS)", "workspace", APPLY_CFG, (H + "settings.py", r'item\["kind"\] not in RESOURCE_KINDS'), "Resources", "no", "")
r(HOST, "config.toml", "resource title", "config_key", "resources[].title", "str", "= id",
  "any", "workspace", APPLY_CFG, (H + "settings.py", r'title=str\(item\.get\("title"\)'), "Resources", "no", "")
r(HOST, "config.toml", "resource how_to_use", "config_key", "resources[].how_to_use", "str", "(required)",
  "required, non-empty; no length cap", "workspace", APPLY_CFG, (H + "settings.py", r'how_to_use=str\(item\["how_to_use"\]\)'), "Resources", "no",
  "LIMIT: none; passed verbatim to the Agent in every step needing that kind.")
r(HOST, "config.toml", "resource extra details", "config_key", "resources[].<any other key>", "any TOML value", "{}",
  "passthrough", "workspace", APPLY_CFG, (H + "settings.py", r'details = \{k: v for k, v in item\.items\(\)'), "Resources", "no",
  "Returned to the Agent as resource.details; never place credentials here (they become Agent-visible).")
r(HOST, "config.toml", "unknown top-level keys", "constant_hardcoded", "(any other top-level key)", "-", "-",
  "known = evidence_roots, advisor, resources, hosts; others -> warning", "deployment_admin", APPLY_CFG,
  (H + "settings.py", r'known = \{"evidence_roots"'), "Diagnostics", "no", "")

# ---------------------------------------------------------------- Host: constants
r(HOST, "settings", "state dir name", "constant_hardcoded", "STATE_DIR", "str", ".bioharness", "-", "deployment_admin", "restart",
  (H + "settings.py", r'^STATE_DIR = '), "Storage", "no", "Overridable only via BIOHARNESS_STATE.")
r(HOST, "settings", "config file name", "constant_hardcoded", "CONFIG_NAME", "str", "config.toml", "-", "deployment_admin", "restart",
  (H + "settings.py", r'^CONFIG_NAME = '), "Storage", "no", "Overridable via --config/BIOHARNESS_CONFIG.")
r(HOST, "settings", "trusted advisor factory prefixes", "constant_hardcoded", "TRUSTED_FACTORY_PREFIXES", "tuple[str]",
  "('bioharness_modules.', 'bioharness_plugins.')", "-", "deployment_admin", "restart",
  (H + "settings.py", r'^TRUSTED_FACTORY_PREFIXES'), "Security", "no", "Security allow-list; keep code-only (do not make Web-configurable).")
r(HOST, "settings", "config template", "constant_hardcoded", "CONFIG_TEMPLATE", "str", "(commented template)", "-", "deployment_admin", "restart",
  (H + "settings.py", r'^CONFIG_TEMPLATE'), "Diagnostics", "no", "`init` writes it with O_EXCL, mode 0600, never overwrites (cli.py init).")
r(HOST, "cli", "init file mode", "constant_hardcoded", "0o600 (init)", "int", "0o600", "-", "deployment_admin", "restart",
  (H + "cli.py", r'os\.O_EXCL, 0o600'), "Security", "no", "Matches the trust check.")
r(HOST, "hooks", "anchor recitation interval", "constant_hardcoded", "ANCHOR_EVERY", "int", "5",
  "count % ANCHOR_EVERY == 0, or step change, or payload.force", "workspace", "restart",
  (H + "hooks.py", r'^ANCHOR_EVERY'), "Hooks", "no",
  "CANDIDATE: should become configurable (e.g. [hooks] anchor_every, >=1). Throttles `batch` mainline reminder; per-session counter stored in sessions/<id>.json (batches, anchor_step).")
r(HOST, "hooks", "stop-block cap (removed)", "constant_hardcoded", "MAX_STOP_BLOCKS", "int", "removed (was 2)",
  "-", "deployment_admin", "restart", (H + "hooks.py", r'if event == "stop":'), "Hooks", "no",
  "LIMIT removed in 76684a4: `stop` now returns decision=block every time must_not_stop is true, with no count. The Web consumer must own its loop guard / max continuations. stop_blocks session keys no longer written.")
r(HOST, "hooks", "hook events", "constant_hardcoded", "EVENTS", "tuple[str]", "session-start,prompt,post-tool,batch,stop", "-",
  "deployment_admin", "restart", (H + "hooks.py", r'^EVENTS = '), "Hooks", "no", "Output envelopes: hookSpecificOutput.{hookEventName: SessionStart|UserPromptSubmit|PostToolBatch, additionalContext}; stop -> {decision:'block', reason}.")
r(HOST, "hooks", "hook failure envelope", "constant_hardcoded", "HOOK_FAILED", "JSON+exit code",
  "stdout {ok:false,error:{code:HOOK_FAILED,message}}; exit 1", "-", "deployment_admin", "restart",
  (H + "hooks.py", r'"code": "HOOK_FAILED"'), "Hooks", "no",
  "New in 76684a4/2a9f368 (before: silent, exit 0, no stdout). message adds '(REQUEST_UNREADABLE): <safe reason with request id>' or '(SESSION_UNREADABLE): preserve and restore...'; other errors generic. Success with no action = no stdout, exit 0.")
r(HOST, "hooks", "hook error log", "constant_hardcoded", "<state>/hook-errors.log", "path", "<state>/hook-errors.log",
  "append-only; one line 'ts event ExcType [CODE[: msg]]'", "deployment_admin", "restart",
  (H + "cli.py", r'state_dir / "hook-errors\.log"$'), "Diagnostics", "no",
  "LIMIT: no rotation/size cap; doctor reports PROBLEM until deleted. Timestamp is local time without zone. Fallback: stderr.")
r(HOST, "hooks", "MCP tool-name prefix", "constant_hardcoded", "mcp__bioharness__", "str", "mcp__bioharness__", "-", "deployment_admin", "restart",
  (H + "hooks.py", r'removeprefix\("mcp__bioharness__"\)'), "Hooks", "no",
  "CANDIDATE: post-tool binds only tool_name == science_* or mcp__bioharness__science_*. A Web consumer registering the server under another name must normalise tool_name.")
r(HOST, "hooks", "discipline text", "constant_hardcoded", "_DISCIPLINE", "str", "(English paragraph)", "-", "deployment_admin", "restart",
  (H + "hooks.py", r'^_DISCIPLINE = '), "Presentation", "no", "Appended to every brief() context.")
r(HOST, "mcp_server", "MCP server name/version", "constant_hardcoded", "Server('bioharness', version=__version__)", "str", "bioharness / 0.2.1", "-",
  "deployment_admin", "restart", (H + "mcp_server.py", r'Server\("bioharness"'), "Transport", "no", "Version now from bioharness.__version__ (was hardcoded 0.2.0).")
r(HOST, "mcp_server", "MCP worker concurrency", "constant_hardcoded", "asyncio.to_thread (default executor)", "int",
  "Python default min(32, cpu+4)", "-", "deployment_admin", "restart", (H + "mcp_server.py", r'asyncio\.to_thread\(dispatch'), "Transport", "no",
  "LIMIT (implicit): non-read-only calls (begin/plan/submit/deliver) run in the default thread pool and may block indefinitely on the advisor; science_now runs on the event loop so it is never starved. CANDIDATE: explicit max concurrent reviews.")
r(HOST, "science", "Agent instructions", "constant_hardcoded", "INSTRUCTIONS", "str", "(English)", "-", "deployment_admin", "restart",
  (H + "science.py", r'^INSTRUCTIONS = '), "Presentation", "no", "MCP server instructions and hook text when no request is bound.")
r(HOST, "science", "tool schemas", "constant_hardcoded", "TOOLS", "dict", "5 tools", "-", "deployment_admin", "restart",
  (H + "science.py", r'^TOOLS: dict'), "Transport", "no", "read_only only for science_now. Unchanged between 227da40 and 2a9f368 except science_now description.")
r(HOST, "science", "research rules", "constant_hardcoded", "RESEARCH_RULES.md", "markdown (package data)", "v9 (zh)", "-", "deployment_admin", "restart",
  (H + "science.py", r'def research_rules'), "Model/Review", "no",
  "Returned in science_begin.research_rules and AdviceRequest.rules; printed by `rules`. v8->v9 in 1c6f663..2a9f368. Not overridable (consider a per-workspace appendix only if product requires).")

# ---------------------------------------------------------------- Hook stdin inputs
for name, typ, notes, pat in (
    ("session_id", "str", "Consumer's own conversation id; empty => no binding/receipts. Same id must be used across events.", r'payload\.get\("session_id"\)'),
    ("prompt", "str", "prompt event only: the real user message (not Agent text). Exact '确认主线 A#'/'confirm mainline A#' or 拒绝/reject resolves a pending amendment, consumed once per (request,text).", r'payload\["prompt"\]'),
    ("tool_name", "str", "post-tool: Core tool name, optionally mcp__bioharness__-prefixed.", r'payload\.get\("tool_name"'),
    ("tool_input", "object", "post-tool: original arguments; if request_id supplied it must equal the response's.", r'payload\.get\("tool_input"\)'),
    ("tool_response", "object|str|list", "post-tool: successful Core response (ok:true + request_id); error/isError ignored. Unreadable request => HOOK_FAILED.", r'payload\.get\("tool_response"\)'),
    ("force", "bool", "batch: true forces anchor emission regardless of ANCHOR_EVERY.", r'payload\.get\("force"\) is True'),
    ("agent_host", "any", "Retired: presence of the key (any value) makes the event a silent no-op. Web must omit it.", r'if "agent_host" in payload'),
):
    r(HOST, "hooks (stdin JSON)", f"hook payload {name}", "call_input", name, typ, "absent", "-", "per_call", "per_call",
      (H + "hooks.py", pat), "Hooks", "no", notes)
r(HOST, "cli (hook stdin JSON)", "hook payload cwd", "call_input", "cwd", "path", "absent",
  "used only if --workspace and BIOHARNESS_WORKSPACE unset", "per_call", "per_call", (H + "cli.py", r'payload\.get\("cwd"\)'), "Hooks", "no",
  "Workspace fallback for hooks; note hook-errors.log path is computed WITHOUT cwd fallback (may differ).")

# ---------------------------------------------------------------- Five tools (call_input)
T = (H + "science.py")
def tool(tool_name, param, typ, default, validation, pat, notes, group="Model/Review", locfile=T):
    r(HOST + " -> " + KER, tool_name, f"{tool_name}.{param}", "call_input", param, typ, default, validation,
      "per_call", "per_call", (locfile, pat), group, "no", notes)

tool("science_now", "request_id", "str", "session binding / single open request", "unknown -> REQUEST_NOT_FOUND; >1 open & unbound -> REQUEST_AMBIGUOUS",
     r'"science_now": \{', "read_only; never consults advisor. Returns full plan, question, mainline, initial_scientific_guidance.", "Transport")
tool("science_begin", "question", "str", "(required)", "non-blank else BEGIN_INVALID; LIMIT: no length cap", r'"question": \{"type": "string", "description": "The user',
     "Stored verbatim. Same session + same question + matching scope => resumed=true (idempotent).", "Transport")
tool("science_begin", "original_task_text", "str", "= question", "LIMIT: no length cap", r'"original_task_text": \{"type": "string"', "Authoritative full task text for mainline source hash.", "Transport")
tool("science_begin", "scope", "object|str", "None", "str => {id}; id required", r'"scope": \{"type": "object"', "Optional research scope; unknown keys -> ignored_scope_fields.", "Transport")
tool("science_begin", "scope.id", "str", "(required in scope)", "non-empty, <=120 chars, no control chars", r'_identifier\(value\.get\("id"\)', "", "Transport", S + "science/scope.py")
tool("science_begin", "scope.create", "bool|'true'|'false'", "false", "bool; existing id with create -> BEGIN_INVALID", r'create = value\.get\("create", False\)', "", "Transport", S + "science/scope.py")
tool("science_begin", "scope.parent_id", "str", "None", "<=120 chars; must be existing scope origin; cannot change parent", r'parent = value\.get\("parent_id"\)', "", "Transport", S + "science/scope.py")
tool("science_begin", "scope.related_request_ids", "list[str]|str", "[]", "each <=120 chars; must be scoped requests in same project", r'related = value\.get\("related_request_ids"\)', "Context only, not evidence.", "Transport", S + "science/scope.py")
tool("science_plan", "plan", "object|JSON string", "(required)", "pydantic Plan; PLAN_INVALID lists problems + example", r'"plan": \{"type": "object", "description":', "Unknown keys -> ignored_fields. Shape-normalised (string<->list).", "Transport")
P = S + "science/records.py"
tool("science_plan", "plan.question_type", "enum", "(required)", "EXPLAIN|EVALUATE|ANALYZE (case-insensitive)", r'question_type: Literal', "", "Transport", P)
tool("science_plan", "plan.objective", "str", "(required)", "min_length 1; locked as mainline purpose once requirements given", r'^    objective: str = Field\(min_length=1\)\n    requirements', "", "Transport", P)
tool("science_plan", "plan.requirements", "list[str|{text}|'R1: ..']", "[]", "R ids positional; locked with objective", r'requirements: tuple\[str, \.\.\.\] = Field', "Later changes go through mainline_amendment (else recorded as deviation).", "Transport", P)
tool("science_plan", "plan.significance", "str", "''", "-", r'significance: str = Field', "", "Transport", P)
tool("science_plan", "plan.knowledge_gap", "str", "''", "-", r'knowledge_gap: str = Field', "", "Transport", P)
tool("science_plan", "plan.expected_findings", "list[str]", "[]", "-", r'expected_findings: tuple', "", "Transport", P)
tool("science_plan", "plan.limits", "list[str]", "[]", "-", r'^    limits: tuple', "Change after steps done -> re-check instruction.", "Transport", P)
tool("science_plan", "plan.steps", "list[Step]", "(required)", "min 1; unique ids; depends_on known, no self/cycle", r'steps: tuple\[Step, \.\.\.\] = Field\(min_length=1\)', "LIMIT: no max step count.", "Transport", P)
tool("science_plan", "plan.steps[].id", "str", "s<index>", "regex ^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$ (<=40 chars)", r'id: str = Field\(pattern', "LIMIT: 40 chars.", "Transport", P)
tool("science_plan", "plan.steps[].kind", "enum", "KNOWLEDGE", "KNOWLEDGE|ANALYSIS|EXPLORE", r'kind: Literal\["KNOWLEDGE"', "EXPLORE optional unless a required step depends on it.", "Transport", P)
tool("science_plan", "plan.steps[].objective", "str", "(required)", "min_length 1", r'^    objective: str = Field\(min_length=1\)$', "", "Transport", P)
tool("science_plan", "plan.steps[].serves", "list[R id]", "[]", "upper-cased; unknown ids reported", r'serves: tuple', "", "Transport", P)
tool("science_plan", "plan.steps[].why", "str", "''", "-", r'why: str = Field', "", "Transport", P)
tool("science_plan", "plan.steps[].needs", "list[enum]", "[]", "memory|knowledge|data|workflow|compute|service", r'needs: tuple\[Literal', "Selects registered [[resources]].", "Transport", P)
tool("science_plan", "plan.steps[].method", "str", "''", "-", r'method: str = Field', "", "Transport", P)
tool("science_plan", "plan.steps[].parameters", "object|str", "{}", "str -> {note: str}", r'parameters: dict\[str, Any\]', "Compared with parameters_used at submit.", "Transport", P)
tool("science_plan", "plan.steps[].deliverable", "str", "''", "-", r'deliverable: str = Field', "", "Transport", P)
tool("science_plan", "plan.steps[].check", "str", "''", "-", r'check: str = Field', "Shown in anchor line.", "Transport", P)
tool("science_plan", "plan.steps[].depends_on", "list[step id]", "[]", "known ids, acyclic", r'depends_on: tuple\[str, \.\.\.\] = \(\)\n\n\nclass Plan', "", "Transport", P)
tool("science_plan", "response_to_concerns", "str", "''", "-", r'"response_to_concerns": \{', "Passed to advisor as extra.", "Transport")
tool("science_plan", "mainline_amendment", "object|str", "None", "{objective?, requirements?, reason}; needs locked mainline", r'"mainline_amendment": \{', "Only the user's own prompt '确认主线 A#' applies it.", "Transport")
tool("science_plan", "request_id", "str", "session binding", "closed -> REQUEST_CLOSED", r'"request_id": _REQUEST\}\},\n    \},\n    "science_submit"', "Concurrent change -> STATE_CHANGED.", "Transport")
tool("science_submit", "summary", "str", "(required)", "non-blank else SUBMIT_INVALID", r'"summary": \{"type": "string", "description": "What you found', "", "Transport")
tool("science_submit", "step_id", "str", "current step", "must be in plan else STEP_NOT_FOUND", r'"step_id": \{"type": "string"', "", "Transport")
tool("science_submit", "status", "enum", "DONE", "DONE|PARTIAL|SKIPPED|FAILED + aliases (COMPLETED,OK,IN_PROGRESS,SKIP,ERROR,BLOCKED...)", r'"status": \{"type": "string", "enum": \["DONE"', "DONE/PARTIAL require >=1 evidence (EVIDENCE_REQUIRED); only those are reviewed.", "Transport")
tool("science_submit", "evidence", "list[{path}|{text,source}|str]", "[]", "files must exist, be regular, non-empty, stable while read, under evidence roots, not private", r'"evidence": \{"type": "array"', "LIMIT: no file-size or item-count cap; whole file hashed, snapshotted and its full UTF-8 text sent to the advisor. Aliases: file, url/ref, note/description.", "Transport")
tool("science_submit", "method_used", "str", "''", "-", r'"method_used": \{', "ANALYSIS steps.", "Transport")
tool("science_submit", "parameters_used", "object", "{}", "non-object ignored", r'"parameters_used": \{', "Diff vs planned -> parameter_changes.", "Transport")
tool("science_submit", "deviations", "str", "''", "-", r'"deviations": \{"type": "string", "description": "Optional\. Where', "", "Transport")
tool("science_submit", "request_id", "str", "session binding", "-", r'"request_id": _REQUEST\}\},\n    \},\n    "science_deliver"', "", "Transport")
tool("science_deliver", "answer", "str", "(required unless QUESTION_FOR_USER)", "non-blank else DELIVER_INVALID", r'"answer": \{"type": "string"', "FINAL needs >=1 DONE/PARTIAL step (DELIVERY_WITHOUT_EVIDENCE); FINAL with unresolved required steps is normalised to PARTIAL (kind_normalized_from).", "Transport")
tool("science_deliver", "kind", "enum", "FINAL", "FINAL|PARTIAL|QUESTION_FOR_USER|ABANDONED + aliases (DONE,ANSWER,ASK,CANCEL...)", r'"kind": \{"type": "string", "enum": \["FINAL"', "QUESTION_FOR_USER keeps request OPEN with waiting_for_user, must_not_stop=false.", "Transport")
tool("science_deliver", "limitations", "list[str]|str", "[]", "-", r'"limitations": _STRINGS', "", "Transport")
tool("science_deliver", "question_for_user", "str", "= answer", "required (or answer) for QUESTION_FOR_USER", r'"question_for_user": \{', "", "Transport")
tool("science_deliver", "request_id", "str", "session binding", "-", r'"request_id": _REQUEST\}\},\n    \},\n\}', "", "Transport")

# ---------------------------------------------------------------- Kernel constants
K = S + "science/"
def kc(component, parameter, name, typ, default, pat, file, group, notes, candidate=False, validation="-"):
    r(KER, component, parameter, "constant_hardcoded", name, typ, default, validation, "deployment_admin", "restart",
      (K + file, pat), group, "no", ("CANDIDATE configurable: " if candidate else "") + notes)

kc("advisor", "advisor deadline", "(none)", "-", "no timeout", r'Core has no elapsed-time deadline', "advisor.py", "Model/Review",
   "LIMIT: no Core-side timeout or retry. Failure/exception/non-terminal status => UNREVIEWED. Web needs its own UX for long reviews.")
kc("advisor", "verdict vocabulary", "VERDICTS / _ALIASES", "tuple/dict", "SUPPORTED, SUPPORTED_WITH_LIMITATIONS, CONCERNS, NOT_SUPPORTED, UNCLASSIFIED", r'^VERDICTS = ', "advisor.py", "Model/Review",
   "Negative = CONCERNS|NOT_SUPPORTED triggers rework instructions (advice only).")
kc("advisor", "agent status sets", "_AGENT_NONTERMINAL/_AGENT_FAILURE/_AGENT_UNKNOWN", "set", "QUEUED,PENDING,RUNNING...; FAILED,TIMEOUT...; UNKNOWN,DISCONNECTED...", r'^_AGENT_NONTERMINAL', "advisor.py", "Model/Review", "Any such status => UNREVIEWED.")
kc("kernel", "submit status aliases", "_STATUS_ALIASES", "dict", "COMPLETED/OK/SUCCESS->DONE, IN_PROGRESS->PARTIAL, ERROR/BLOCKED->FAILED ...", r'^_STATUS_ALIASES', "kernel.py", "Transport", "")
kc("kernel", "deliver kind aliases", "_KIND_ALIASES", "dict", "DONE/ANSWER->FINAL, ASK->QUESTION_FOR_USER, CANCEL->ABANDONED ...", r'^_KIND_ALIASES', "kernel.py", "Transport", "")
kc("kernel", "request id format", "sci-YYYYMMDD-<6 hex>", "str", "datetime.now() local date + secrets.token_hex(3)", r'rid = f"sci-', "kernel.py", "Storage",
   "Uses server LOCAL date (record timestamps are UTC). 24 random bits per day.")
kc("store", "record schema", "SCHEMA", "str", "bioharness.science.v1", r'^SCHEMA = ', "store.py", "Storage", "Other schema => REQUEST_UNREADABLE.")
kc("store", "safe filename cap", "_safe_name", "int", "120 chars verbatim; else '~'+50-char prefix+sha256", r'len\(safe\) <= 120', "store.py", "Storage", "LIMIT: ids >120 chars or with unsafe chars are hashed to filenames.")
kc("store", "I/O block size", "1024*1024", "int", "1 MiB", r'stream\.read\(1024 \* 1024\)', "store.py", "Storage", "Streaming hash/snapshot chunk; not a size cap.")
kc("store", "receipt log", "<state>/sessions/<sid>.receipts.jsonl (0600)", "file", "append-only, fsync", r'os\.O_APPEND \| os\.O_CREAT, 0o600', "store.py", "Storage",
   "LIMIT: unbounded growth — every session-start/prompt/batch context appended in full. CANDIDATE: retention/rotation setting.", candidate=True)
kc("evidence", "reserved private names", "requests,evidence,sessions,scope.lock,hook-errors.log", "tuple", "-", r'\("requests", "evidence", "sessions", "scope\.lock", "hook-errors\.log"\)', "evidence.py", "Security",
   "Never accepted as evidence even under an evidence root.")
kc("evidence", "evidence size limit", "(none)", "-", "no cap", r'def _file_item', "evidence.py", "Storage",
   "LIMIT: none on file size, count, or text evidence length; files must be non-empty. Full content snapshotted (disk) and full text sent to advisor (excerpts budget arg ignored since 1c6f663). Recommend a max_evidence_bytes / max advisor excerpt setting.", candidate=True)
kc("mainline", "amendment decision phrases", "_CONFIRM/_REJECT/_DECISION_PREFIX", "regex", "'确认主线 A#' | 'confirm mainline A#' | '拒绝主线 A#' | 'reject mainline A#', optional 好的/ok/yes... prefix", r'^_DECISION_PREFIX', "mainline.py", "Hooks",
   "Whole-message match only. A Web 'Confirm amendment' button must send exactly this text as the prompt event (no tool exists).")
kc("scope", "scope identifier cap", "_identifier", "int", "120 chars, no control chars", r'len\(value\.strip\(\)\) > 120', "scope.py", "Transport", "LIMIT: 120 chars.")
kc("records", "kind vocabularies", "QUESTION_TYPES/STEP_KINDS/RESOURCE_KINDS/SUBMIT_STATUSES/DELIVERY_KINDS", "tuple", "see records.py", r'^RESOURCE_KINDS = ', "records.py", "Transport", "")
kc("records", "plan examples & field help", "PLAN_EXAMPLES / PLAN_FIELDS", "dict", "-", r'^PLAN_EXAMPLES', "records.py", "Presentation", "ANALYZE example 'inputs' needs now include knowledge (0d2be63).")
kc("guidance", "guidance texts", "CONTRACT/QUESTION_TYPES/PLANNING_COVERAGE/JUDGEMENT/PLANNING/STEP/DELIVERY", "str tuples", "(English)", r'^CONTRACT = ', "guidance.py", "Presentation", "Strengthened in daa36e3 (question fidelity, failure analysis, bidirectional delivery check).")
kc("guidance", "resource order", "ORDER_OF_RESOURCES", "tuple", "memory,knowledge,data,workflow,compute,service", r'^ORDER_OF_RESOURCES', "guidance.py", "Resources", "")
kc("progress", "disclosure line language", "disclosure()", "str", "Chinese template '科学评审状态：...'", r'def disclosure', "progress.py", "Presentation",
   "Hardcoded zh text the Agent must show verbatim. CANDIDATE: locale setting if Web serves non-zh users.", candidate=True)
kc("progress", "rework / attempt limits", "(none)", "-", "no max attempts / no review rounds cap", r'def _work_now', "progress.py", "Model/Review",
   "LIMIT: no count-driven rework limit (removed in ef87eee before 227da40); PARTIAL/FAILED steps stay current until settled or delivered PARTIAL.")

# ---------------------------------------------------------------- Managed-record library
def m(component, parameter, kind, name, typ, default, validation, scope, apply, loc, group, secret, notes):
    r(MGD, component, parameter, kind, name, typ, default, validation, scope, apply, loc, group, secret, notes)

m("settings.Settings", "database URL", "call_input", "Settings.database_url", "str", "(required)", "pydantic, extra=forbid, frozen",
  "deployment_admin", "restart", (S + "settings.py", r'database_url: str'), "Storage", "yes",
  "Model defined but not loaded anywhere in Core (no env/file loader); deployment composition supplies it. May embed a password.")
m("settings.Settings", "run root", "call_input", "Settings.run_root", "Path", "(required)", "-", "deployment_admin", "restart",
  (S + "settings.py", r'run_root: Path'), "Storage", "no", "Not consumed inside Core.")
m("settings.Settings", "artifact root", "call_input", "Settings.artifact_root", "Path", "(required)", "-", "deployment_admin", "restart",
  (S + "settings.py", r'artifact_root: Path'), "Storage", "no", "Not consumed inside Core.")
m("settings.Settings", "protected roots", "call_input", "Settings.protected_roots", "tuple[Path]", "()", "-", "deployment_admin", "restart",
  (S + "settings.py", r'protected_roots'), "Security", "no", "Not consumed inside Core.")
m("migrations", "database URL (env)", "env", "BIOHARNESS_DATABASE_URL", "str (SQLAlchemy URL)", "unset => bioharness-db errors",
  "postgresql+psycopg; db not postgres/template0/template1; host localhost/127.0.0.1/::1 without query, or only ?host=/abs/socket",
  "deployment_admin", "restart", (S + "migrations/env.py", r'os\.environ\.get\("BIOHARNESS_DATABASE_URL"\)'), "Storage", "yes",
  "Used only by bioharness-db / Alembic (migrations/cli.py also checks). Fails closed: DATABASE_NOT_LOCAL_DEDICATED.")
m("adapters.postgres", "libpq overrides (env)", "env", "PGHOSTADDR / PGSERVICE", "str", "unset", "if set => URL rejected",
  "deployment_admin", "restart", (S + "adapters/postgres/connection_url.py", r'PGHOSTADDR'), "Security", "no", "Guard against redirecting a local URL.")
m("migrations", "bioharness-db command", "cli_flag", "bioharness-db current|upgrade", "enum", "(required)", "argparse choices",
  "deployment_admin", "per_call", (S + "migrations/cli.py", r'choices=\("current", "upgrade"\)'), "Storage", "no", "upgrade -> head. Operator-only.")
m("migrations", "alembic script location", "config_key", "alembic.ini [alembic] script_location", "str", "bioharness:migrations", "-",
  "deployment_admin", "restart", ("alembic.ini", r'^script_location'), "Storage", "no", "Also set programmatically in migrations/cli.py.")
m("adapters.postgres", "engine cache size", "constant_hardcoded", "_ENGINES LRU", "int", "8", "-", "deployment_admin", "restart",
  (S + "adapters/postgres/session.py", r'len\(_ENGINES\) > 8'), "Storage", "no", "Evicted engines disposed (since 1c6f663).")
m("adapters.postgres", "pool options", "constant_hardcoded", "create_engine(pool_pre_ping=True, pool_timeout=None)", "-", "pre_ping on; pool_timeout None (wait forever); SQLAlchemy default pool_size 5/max_overflow 10",
  "-", "deployment_admin", "restart", (S + "adapters/postgres/session.py", r'pool_timeout=None'), "Storage", "no",
  "LIMIT: no checkout timeout (changed in 1c6f663). CANDIDATE: pool_size/timeout config for a multi-user Web deployment.")
C = S + "cli/main.py"
for opt, typ, default, val, notes, pat in (
    ("--question", "str", "(required)", "non-blank", "task create", r'"--question"'),
    ("--inference", "str", "(required)", "non-blank", "task create -> requested_inference", r'"--inference"'),
    ("--analysis-class", "str", "(required)", "non-blank", "task create", r'"--analysis-class"'),
    ("--resource", "list[str]", "[]", "unique, subset of deployment.allowed_resources", "task create (repeatable)", r'"--resource"'),
    ("--output-intent", "enum", "candidate", "exploratory|candidate|official", "task create", r'"--output-intent"'),
    ("--scientific-change-mode", "enum", "reviewed", "strict|reviewed|exploratory", "task create", r'"--scientific-change-mode"'),
    ("--unresolved", "list[str]", "[]", "-", "task create (repeatable) -> unresolved_fields", r'"--unresolved"'),
    ("--instruction-file", "path", "(required)", "UTF-8 readable", "task create. LIMIT removed: 8192-byte cap dropped in 1c6f663 (now unbounded)", r'"--instruction-file"'),
    ("--instruction-source", "str", "None", "min_length 1 if given", "task create -> task_source_ref", r'"--instruction-source"'),
    ("--parameters", "path (JSON object)", "None", "JSON object", "plan. LIMIT removed: 1 MiB proposal cap dropped in 1c6f663", r'"--parameters"'),
    ("--actor", "str", "(required)", "must equal deployment.principal", "run start / run reconcile / run cleanup", r'"--actor"'),
    ("--input", "path (JSON object)", "(required)", "JSON object", "finding record / decision record (no size cap)", r'"--input"'),
    ("--recovery-artifact-id", "str", "(required)", "-", "run cleanup", r'"--recovery-artifact-id"'),
):
    m("cli (bioharness)", f"bioharness {opt}", "cli_flag", opt, typ, default, val, "per_run", "per_call", (C, pat), "Managed", "no",
      notes + ". Requires a runtime composition in ctx.obj (none bundled).")
m("cli (bioharness)", "positional record ids", "cli_flag", "task_id | run_spec_id | attempt_id", "UUID str", "(required)", "parse_id -> INVALID_INPUT",
  "per_run", "per_call", (C, r'def task_show'), "Managed", "no", "")
m("cli (bioharness)", "output format", "constant_hardcoded", "_invoke(output_format)", "enum", "json", "json|text", "user", "restart",
  (C, r'def _invoke'), "Presentation", "no", "No CLI option exposes 'text'; always JSON.")
MA = S + "application/managed_access.py"
for f, typ, val, pat in (("principal", "str", "non-empty, exact (no surrounding whitespace)", r'principal: str = Field'),
                         ("project_scope_ref", "str", "non-empty, exact", r'project_scope_ref: str = Field'),
                         ("allowed_resources", "tuple[str]", "non-empty, unique, exact", r'allowed_resources: tuple'),
                         ("capability_id", "str", "non-empty", r'capability_id: str = Field'),
                         ("capability_revision", "int", ">=1", r'capability_revision: int = Field'),
                         ("binding_id", "UUID", "-", r'binding_id: UUID'),
                         ("validation_profile", "(str,str)", "exact identifiers", r'validation_profile: tuple')):
    m("ManagedDeployment", f"deployment {f}", "call_input", f"ManagedDeployment.{f}", typ, "(required)", val, "deployment_admin", "restart",
      (MA, pat), "Managed", "no", "Deployment-bound identity/authorization scope for ManagedResearchRuntime; actors must equal principal.")
MR = S + "application/managed_runtime.py"
m("ManagedResearchRuntime", "artifact roots", "call_input", "ManagedResearchRuntime(artifact_roots=)", "tuple[Path]", "()", "must exist (resolve strict)",
  "deployment_admin", "restart", (MR, r'self\._artifact_roots = tuple'), "Security", "no", "Empty => artifact collection/evidence refused.")
m("ManagedResearchRuntime", "legacy memory options", "call_input", "memory_provider_factory / default_memory_pathway_id / memory_settings_factory", "any", "None",
  "must be None else DEPENDENCY_UNAVAILABLE", "deployment_admin", "restart", (MR, r'memory_provider_factory, default_memory_pathway_id'), "Managed", "no", "Legacy, fail closed.")
m("ManagedResearchRuntime", "reviewers", "call_input", "alignment_reviewer / completion_reviewer", "object", "None", "-",
  "deployment_admin", "restart", (MR, r'alignment_reviewer=None, completion_reviewer=None'), "Model/Review", "no", "Optional managed-path reviewers.")
m("ManagedResearchRuntime", "task defaults", "call_input", "TaskInput.output_intent / scientific_change_mode", "enum", "candidate / reviewed",
  "OutputIntent / ScientificChangeMode", "per_run", "per_call", (MR, r'output_intent: OutputIntent = '), "Managed", "no", "")
AH = S + "application/agent_handoff.py"
m("CoreAgentHandoffService", "actor / scope_ref", "call_input", "CoreAgentHandoffService(actor=, scope_ref=)", "str", "(required)", "non-empty, exact, <=128 chars",
  "deployment_admin", "restart", (AH, r'len\(v\) > 128'), "Security", "no", "")
m("CoreAgentHandoffService", "allowed resources / artifact roots", "call_input", "allowed_resources / artifact_roots", "tuple", "(required)",
  "resource_id regex [a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,255}", "deployment_admin", "restart", (AH, r'artifact_roots: tuple\[Path'), "Security", "no", "")
m("CoreAgentHandoffService", "handoff ticket TTL", "constant_hardcoded", "_ISSUED_FOR", "timedelta", "10 minutes", "-",
  "deployment_admin", "restart", (AH, r'^_ISSUED_FOR'), "Security", "no", "CANDIDATE configurable (ticket validity).")
m("CoreAgentHandoffService", "text/ref caps (removed)", "constant_hardcoded", "_text / _refs", "-", "no length/count caps",
  "non-blank, no control chars except \\n\\r\\t; refs regex unbounded", "deployment_admin", "restart", (AH, r'def _refs'), "Security", "no",
  "LIMIT removed in 1c6f663: objective/summary 2048, purpose 256, ref 512 chars, 16 refs.")
m("domain/ports", "field length caps", "constant_hardcoded", "max_length fields", "int",
  "project_scope_ref 128, resource_id 256, memory provider_id 96, concept_key 96, recorded_by 128, reviewer_id 128, reviewer_revision 64, requirement_id 64, check_id 160, run_spec_hash 128, intake step_id 32",
  "pydantic validation", "deployment_admin", "restart", (S + "domain/agent_handoff.py", r'max_length=128'), "Managed", "no", "Spread over domain/*.py and ports/*.py.")
m("MemoryIndexService", "locate limit", "call_input", "locate(limit=)", "int|None", "None (all)", ">=1", "per_call", "per_call",
  (S + "application/memory_index.py", r'if limit is not None and'), "Managed", "no", "")
m("adapters.capability_invocation", "governed-run adapter key", "constant_hardcoded", "('bioharness.governed-run','1')", "tuple", "-", "-",
  "deployment_admin", "restart", (S + "adapters/capability_invocation/governed_run.py", r'bioharness\.governed-run'), "Managed", "no", "")
m("adapters.local_process", "process env", "call_input", "InvocationSpec.env", "dict", "(composition)", "-", "per_run", "per_call",
  (S + "adapters/local_process/runner.py", r'env=invocation\.env'), "Managed", "yes", "May carry secrets for the launched workflow; process.json does not record env.")


# ---------------------------------------------------------------- resolve + write
def locate(loc):
    rel, pat = loc
    text = (REPO / rel).read_text(encoding="utf-8")
    rx = re.compile(pat, re.M)
    mt = rx.search(text)
    if not mt:
        sys.exit(f"locator not found: {rel} /{pat}/")
    return f"{rel}:{text.count(chr(10), 0, mt.start()) + 1}"


OUT.parent.mkdir(parents=True, exist_ok=True)
with OUT.open("w", encoding="utf-8", newline="") as fh:
    w = csv.writer(fh, delimiter="\t", lineterminator="\n", quoting=csv.QUOTE_MINIMAL)
    w.writerow(COLS)
    for row in rows:
        row = dict(row)
        row["consumed_at"] = locate(row.pop("loc"))
        w.writerow([str(row[c]).replace("\t", " ").replace("\n", " ") for c in COLS])
print(len(rows), "rows ->", OUT)
