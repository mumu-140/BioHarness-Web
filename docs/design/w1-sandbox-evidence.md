# W1 BFF read adapters — sandbox verification evidence (2026-12-10)

Engineering evidence for roadmap phase **W1** ([roadmap §3](../plans/2026-12-10-web-visualization-rebuild.md#3-phases)). It is **not** acceptance: it was run in an isolated sandbox, not on the authorized regression host, and the Modules fixture uses **Memory 0.0.6, a temporary test fixture only** (G26, O-10). A pass here is **not acceptance evidence for any formal Memory or BioHarness release**. No model provider, reviewer or Runner was involved. Paths are shown as `<sbx>` (a fresh `mktemp -d` root); credentials were never printed (`<token>`).

## Environment

| Item | Value |
|---|---|
| Sandbox root | fresh `<sbx>`; nothing reused from earlier fixtures except the release inputs below |
| Owner sources | clones at the roadmap pins: Core `2a9f368`, Projects `4c214eb`, Modules `93822d2` |
| Owner venv `<sbx>/venv` (Python 3.12, uv) | editable `bioharness[mcp]` 0.2.1, `bioharness-projects` 0.1.0, `bioharness-module-integration[hub]` 0.4.1 (`bh`, `bh-mod`, `bh-hub`, `bh-project`, `bioharness-host`) |
| Web venv `<sbx>/venv-web` | editable `bioharness-web[dev]` (this branch) + editable `bioharness-projects` 0.1.0 (the public library W1 consumes) |
| Module releases (`bh-mod install`, Manager root `<sbx>/mgr`, node `sim1`) | Literature 0.2.2 (`literature-022`), **Memory 0.0.6 (`memory-006`, temporary fixture)**, Statistics 0.1.1 (`statistics-011`). Wheels and hashed locks are the simulation's release inputs (wheel SHA-256 `58c518f6…`, `d05a833f…`, `dd3fc4db…`, as in transcript.jsonl steps 07a–07c); the Manager verified and installed them into the fresh root |
| Hub | real `bh-hub --transport http --port 18791` for the adopted workspace (generation 1) |
| Web | `python -m bioharness_web` on `127.0.0.1:18792`, `BIOHARNESS_WEB_UI_PREFERENCES` → `{"schema_version":1,"scan_roots":["<sbx>/scan"]}`, `BIOHARNESS_WEB_WORKSPACES={"tf": "<W>"}`, `BIOHARNESS_WEB_MODULE_HUBS` with the Hub URL, MCP and management token files, `BIOHARNESS_WEB_POLL_INTERVAL_SECONDS=1` |

`<W>` = `<sbx>/scan/tf-peptide-motif`.

## Fixture built through owner CLIs only

```
bh-project --root <W> init --name "TF peptide motif" --question … --purpose … --scope …        rc=0
bh-project --root <W> record <entry> --file handoff.md --handoff                               rc=0
bh-project --root <W> cell create --parent <entry> --name confound … --workdir analysis/confound --op-id 254d756e-…  rc=0
bh-project --root <W> link <child> --from-cell <entry> --record <rid> --sha256 <sha>          rc=0
bioharness-host call --workspace <W> science_begin @begin.json                                rc=0  → sci-20261210-b56f02
bh-project --root <W> request link <entry> sci-20261210-b56f02                                 rc=0
bh-mod --root <sbx>/mgr --node sim1 install … literature-022 / memory-006 / statistics-011       rc=0 ×3
bh-mod … adopt <W>                                                                             rc=0  → ws-a30110b0…
bioharness-memory-init --db … --scope-ref user:sim                                             rc=0  CREATED
bh-mod … configure <W> deployment.json memory-006 memory mem-env.json                          rc=1  "expected one binding with a config reference" (before apply)
bh-mod … apply <W> bindings.toml                                                               rc=0  generation 1
bh-mod … configure … (memory, literature) after apply                                          rc=0  refresh_required
bh-hub … --check                                                                               rc=0  {"status":"ready","generation":1,"unavailable":[]}
```

Two Cells: entry `71825987…` (handoff record, request linked) and child `bf9bd89a…` (parent = entry, links the entry's handoff record).

## W1 endpoints over HTTP (authenticated with the service token)

| Request | HTTP | Observed (owner data verbatim inside the W1 envelope) |
|---|---|---|
| `GET /api/ui-preferences` | 200 | `scan_roots:["<sbx>/scan"]`, `invalid_scan_roots:[]`, `source:{owner:web, kind:ui-preferences, configured:true, present:true}` |
| `GET /api/projects` | 200 | `ProjectStore.discover`: `{"projects":[{"root":"<W>","store":"sqlite"}],"scan_errors":{}}` (shape of step 02a/02e) |
| `GET /api/projects/locate?path=<W>/data` | 200 | `{"root":"<W>"}`, `within_scan_roots:true` (step 02b) |
| `GET /api/projects/{W}/manifest` | 200 | `schema_version, project_id, name, workspace_root, entry_cell_id` (step 02c) |
| `GET /api/projects/{W}/cells` | 200 | two `CellManifest`s, entry first; keys as step 02d |
| `GET /api/projects/{W}/graph` | 200 | nodes = the two Cells; `edges:[{src:71825987…, dst:bf9bd89a…, kind:parent, source_field:CellManifest.parent_cell_id}]`; `unavailable:[{part:ref_edges, gap:G42, owner:bioharness-projects, …}]` — no ref edge although the child links a parent record (step 13g, not 13h) |
| `GET /api/projects/{W}/cells/{child}` | 200 | `ProjectStore.get_cell` |
| `GET /api/projects/{W}/cells/{entry}/enter` | 200 | `project, cell, workdir, handoff_text, damaged_records:[], warnings:[]` (step 03a); full handoff text |
| `GET /api/projects/{W}/records/{entry}/{rid}?sha256=…` | 200 | `{"ref":{…},"text":"# handoff\nsynthetic study, entry cell\n"}` (step 14d) |
| `GET /api/requests/sci-20261210-b56f02?root={W}` | 200 | `bioharness-host now --workspace <W> sci-20261210-b56f02`: `ok:true, phase:NEEDS_PLAN`, `owner_cell_id:71825987…`, `content_sha256` (step 05f); repeated reads hash identically |
| `GET /api/requests/sci-unlinked?root={W}` | 404 | `REQUEST_NOT_IN_PROJECT` — Core not called |
| `GET /api/modules/catalog?workspace=tf` | 200 | one `tools/list` page: 8 Memory tools; `_meta` keys `bioharness/hub`, `bioharness/tool-identities`, `bioharness/unavailable`, `bioharness/unavailable-details` = Literature `UPSTREAM_UNAVAILABLE` (step 07l-hub.list) |
| `GET /api/modules/status?workspace=tf` | 200 | installations literature-022 0.2.2, memory-006 0.0.6, statistics-011 0.1.1 (step 07m-mgmt-status) |
| `GET /api/modules/probe?workspace=tf` | 200 | `hub_generation:1, hub_current:true`, 8 observed tools, Literature unavailable (step 07m-mgmt-probe) |
| `GET /api/modules/cli-bindings?workspace=tf` | 200 | Literature and Statistics CLI entries verbatim (step 07m-mgmt-cli-bindings) |
| `GET /api/modules/core-config?workspace=tf` | 200 | `schema_version, workspace_id, generation, path, present:true, sha256` only; the file is not opened by Web (step 07m-mgmt-core-config) |

Negative checks: no token → 401; `POST /api/projects`, `PUT /api/ui-preferences`, `POST /api/projects/{W}/cells`, `POST /api/modules/probe` → 405; a root outside the scan roots → 403 `OUTSIDE_SCAN_ROOTS`.

## Invalidation SSE

`curl -N '/api/projects/{W}/stream?request_id=sci-20261210-b56f02'`, then two owner changes made outside Web:

```
event: invalidate {"owner":"bioharness-projects","part":"project","content_sha256":"fe274cc2…"}   first observation
event: invalidate {"owner":"core","part":"now","request_id":"sci-20261210-b56f02","content_sha256":"70f5bfd1…"}   first observation
$ bh-project --root <W> record <child> --file note.md                                  rc=0
event: invalidate {"owner":"bioharness-projects","part":"project","content_sha256":"0a9b850c…"}
$ bioharness-host call --workspace <W> science_plan @plan.json   (fixture standing in for the Runner)   ok=true phase=WORK
event: invalidate {"owner":"core","part":"now","request_id":"sci-20261210-b56f02","content_sha256":"caa2d046…"}
```

Each event carries only owner, part, root, request_id, hash and time; no owner data.

## Tests run in the same sandbox

- `tests/backend/test_w1_bff.py`: 19 passed (real Projects library fixture; stand-in Core CLI answering the step-05f shape; recorded step-07m Hub answers; isolated HTTP MCP fixture for `tools/list`; router introspection; owner-private open guard; AST checks for public names only).
- `tests/contract/test_w1_real_owners.py`: 2 passed (real `bioharness-host` begin + `now`, real `bh-project` change observed by the invalidation stream).
- Full backend suite `tests/backend`: 344 passed, 8 skipped, 2 failed; the same 2 fail on the base commit `6bc7112` without W1 (governance CLI not provisioned; an existing runtime interruption test). `tests/contract` + top-level tests: 20 passed, 79 skipped (base: 18 passed, 79 skipped).

## Not verified here

Regression on the authorized regression host with released versions; released Memory (only the 0.0.6 fixture); a shared (default) Hub profile with an execution directory; multi-page `tools/list`; Core `now` for workspaces whose Core config comes from a Manager Consumer path rather than `<W>/.bioharness/config.toml`; frontend use of these endpoints (W2); the frontend Jest suite (not run: no frontend change, and it did not complete in the sandbox's time per command).

## Finding

Core `bioharness-host now --workspace <dir> <id>` on a directory with no Core state creates `.bioharness/{requests,evidence,sessions}` — a read with a side effect. W1 therefore asks Core only about a request that a Cell of the Project owns (Projects `cell_for_request`). Recorded as gap G64.
