# Sandbox simulation fixture

This directory is the **sandbox fixture** behind [../simulation.md](../simulation.md) and the design input [../web-design.md](../web-design.md). It records one end-to-end research journey (the synthetic "TF peptide motif" study) run against the owner repositories at their pins (Core `2a9f368`, Modules `93822d2`, Projects `4c214eb`; Web `f5019a8` read only, not run). It is engineering evidence for the [rebuild roadmap](../../plans/2026-12-10-web-visualization-rebuild.md) phase fixtures, not acceptance and not scientific evaluation.

## Limits of this evidence

- **Memory 0.0.6 is a temporary test fixture only.** It was installed because the source revisions pinned by the Memory 0.1.0/0.1.1 Manifests are not reachable (gaps.tsv G26, ruling O-10). It is **not** acceptance evidence for any formal Memory or BioHarness release; formal acceptance needs the released Memory version on the authorized regression host.
- **The model and the reviewer were fake.** Plan, submission and delivery texts were written by hand from Core's returned `call`; the Runner probe used a scripted pydantic-ai `FunctionModel`; the advisor was `scripts/sim_fake_advisor.py`, which returns canned verdicts. No model provider was called and no real Scientific Review ran.
- All data are synthetic (60 peptides, seed 7). Literature was unavailable in the sandbox (`UPSTREAM_UNAVAILABLE`). No private host, no real module data and no Web runtime were used.
- Step `13h-derived-edges` was a design-study derivation of ref edges from `cell list` record_refs. It re-implements Projects' unexported edge semantics and is **not** a Web workaround; ref edges wait for G42.

## Contents

| Path | What it is |
|---|---|
| `transcript.jsonl` | One JSON record per step: `step`, `kind` (`command`, `operator_action`, `artifact`), `command` (from the run's command log; `null` for calls made outside `r.sh`, with a `note`), `attempts` and `log_lines` (every command-log line of the step; only the last attempt's output survived), `rc`, `stdout`, `stderr`, `content` (artifact JSON), and `files` mapping each original file name to its `sha256` and `bytes`. The command log is fully represented by `attempts`/`log_lines` and the `operator_action` record. |
| `scripts/r.sh` | The step wrapper: runs a command and saves `<step>.{out,err,rc}` plus a command-log line. |
| `scripts/mcpcall.py` | Minimal stdio MCP client used for step `07l-hub`. |
| `scripts/runner_spike.py` | Runner candidate probe (step `17a-runner-spike`). |
| `scripts/sim_fake_advisor.py` | The fake advisor (simulation only). |
| `scripts/motif_test.py` | The Agent-side analysis (scipy) that produced the submitted results. |
| `scripts/payloads/` | Core call and hook payloads (`plan`, `submit-*`, `deliver`, `h-*`). |
| `scripts/transcript.py` | `build` (raw run directory → transcript), `check` (recompute every sha256), `render` (per-step Markdown log). |
| `web-testids.txt` | The 665 `data-testid` values of Web `f5019a8` (roadmap §6). |

**Referencing steps.** Documents cite steps as "transcript.jsonl step NNx" (for example `13g`, `07l-hub.list`). A short id resolves to the record whose `step` equals it or begins with `NNx-` or `NNx.`; a range such as `16a–16l` covers the records in between.

Verify and read:

```sh
python docs/design/simulation/scripts/transcript.py check            # 0 mismatches expected
python docs/design/simulation/scripts/transcript.py render | less    # readable per-step log
jq -c 'select(.step|startswith("13g"))' docs/design/simulation/transcript.jsonl
```

## How to rerun

1. Pick a scratch simulation root outside this repository (`SIM_ROOT`, shown as `<sim-root>` in the record). Clone Core, Modules and Projects at the pins above into `$SIM_ROOT/src/` and create `$SIM_ROOT/venv` (Python 3.12, uv) with editable installs of Core (`bioharness`), `bioharness-projects`, `bioharness-module-integration[hub]`, `bioharness-model-api`, scipy, and `pydantic-ai-slim[mcp]==2.75.0` for the Runner probe; project-governance only for steps `15a`/`15b`.
2. Install Literature 0.2.2, Memory 0.0.6 and Statistics 0.1.1 through the Manager's own path (`git archive` at the Manifest revision → `uv build` → hashed lock → `bh-mod --root $SIM_ROOT/mgr --node sim1 install`); download wheels for the host's platform (G27 was a platform-tag mismatch).
3. Copy `scripts/sim_fake_advisor.py` into the venv as `bioharness_plugins.sim_fake_advisor` and configure it through the Manager's `user-overrides.toml` + `bh-mod apply` (never by editing the managed Core `config.toml`, which causes drift, step `08b`).
4. `export SIMDIR=<raw-output-dir>; . scripts/r.sh`, then run each command from the `command`/`attempts` fields in step order, replacing `<sim-root>` with `$SIM_ROOT` and `$W` with `$SIM_ROOT/ws/tf-peptide-motif`. Records with `command: null` are described by their `note` and by [simulation.md](../simulation.md) §3.
5. Consolidate and sanitise: `python scripts/transcript.py build "$SIMDIR" --sim-root "$SIM_ROOT" > transcript.jsonl`. Before committing, `git grep` the result for private host names, absolute sandbox or temp paths, and API/GitHub key patterns; none may remain.

Request and Cell identifiers, generations and timings will differ on a rerun; the shapes, error codes and owner behaviours are what the phases assert.
