# BioHarness Research Workspace — Architecture

**Current direction (owner ruling, 2026-12-10):** BioHarness-Web is a human-friendly visualization of research plus a light backend-for-frontend (BFF) that only calls owner interfaces. It no longer hosts the model/agent loop; that loop belongs to a separate UI-less Runner, BioHarness Receptor in Modules integration/receptor (O-1 ruling, 2026-12-11; implementation pending). Projects (Project/Cell) replaces Project Governance as the organization base. The implementation at `f5019a8` still contains the native runtime and Governance-based views; they are legacy and are removed by the phases in [the active roadmap](plans/2026-12-10-web-visualization-rebuild.md). Reference material (not a plan): [docs/design/web-design.md](design/web-design.md) (Chinese); sandbox evidence: [docs/design/simulation/](design/simulation/README.md).

## 1. Product purpose

BioHarness Research Workspace is the first-party researcher-facing view of BioHarness. It lets a researcher see a long-running research effort as Projects and Cells, follow each Core request through its plan, evidence, review and delivery, inspect what the Runner and Modules actually did, and adjust owner parameters through the owners' own write paths.

The central object is the research organization (Project → Cell → Request → conversation/run). A conversation is an interaction surface bound to a (Project, Cell); it is not the storage model or the navigation structure.

The product is a Project and Cell navigator; a viewer of Core's scientific workflow and evidence; a viewer of Runner execution; a capability and settings console over owner interfaces; and a persistent Web service that can later be packaged as a Desktop client.

It is not a Core replacement, a scientific database, a model/agent runtime, a module registry, a generic workflow engine or a laboratory information management system.

## 2. System responsibilities

| Component | Owns | Web consumes it through |
|---|---|---|
| **Core** | The only scientific authority: original question, Request, plan, next action, advisory review, submissions, evidence references, delivery, and the Agent-host hooks (`prompt`, `post-tool`, `stop`) | `bioharness-host` CLI (reads from the BFF; scientific writes only from the Runner) |
| **Modules** | Scientific capabilities (Memory, Literature, Scientific Review, Statistics, domain methods), Manager (installation, binding, configuration, model routes, secrets) and Hub (tool serving, identity) | Hub HTTP for reads; `bh-mod` subprocess for admin writes over the local-operator channel |
| **Projects** | Organization only: Project, Cell, T3 records and handoff, Cell → Request ownership, capability references. Called by its callers; it calls nobody | The `bioharness_projects.ProjectStore` library (same contract as the `bh-project` CLI) |
| **Runner** | The UI-less model/agent loop: custody of the user's verbatim text and the conversation, model calls through model-api routes, the five Core `science_*` calls and Hub tools, Core hooks, subagent delegation, the run ledger and event stream. Owner: Modules Receptor (O-1; implementation pending) | The Runner contract (§8), proxied by the BFF |
| **Web** | Human-friendly visualization and the thin BFF: authentication, parameter validation, owner calls, op_id derivation, caching, SSE invalidation, evidence previews, UI preferences | — |
| **Eval** | Independent evaluation; never a production dependency | — |

Web does not own scientific truth, a parallel plan, a second Memory, a second organization tree, a module registry, provider configuration, a second run ledger or a scientific verdict. It never reproduces Core's step eligibility, dependency, requirement coverage, goal-amendment or delivery checks, and it never starts a second scientific entry point (it does not call `science_begin` itself).

## 3. Research journey (summary)

The design's fourteen-step journey ([design §2](design/web-design.md); executed end to end in the [sandbox simulation](design/simulation.md)) maps to owners as follows. Gap ids refer to [gaps.tsv](design/gaps.tsv).

| Step | User sees / does | Reads | Writes (owner path) |
|---|---|---|---|
| 1 Create Project | Dialog: directory, name, question, purpose, scope (all required) | — | Projects `init` with uuid5 op_id; typed errors `ProjectExists`, `NestedProject`, `ContainsProject` drive the form |
| 2 Open / discover | Projects under scan roots; locate a path | Projects `discover(roots)`, `locate`, `open().project`; polled by the BFF while open (no push, G45) | Scan roots in Web user settings (G05) |
| 3 Enter entry Cell | Canvas with entry Cell highlighted; Cell panel | Projects `enter(cell_id)` incl. `damaged_records` and `warnings` (always shown) | Capability refs via `set_capability_refs`. Intent is read-only (G09) |
| 4 Start a Core request | Ask in a Cell; verbatim text | Runner `core.state` events | **Runner** performs begin + link (the `bh begin` semantics); Web never calls `science_begin` |
| 5 Link request to Cell | Request list; LINK_PENDING banner with "check and re-link" | `CellManifest.request_ids` + one `bioharness-host now <id>` per id (explicit id, G18) | Reconcile: `operation <link_op_id>` → if ABSENT, `request link` with the **same** op_id; never re-send `science_begin` |
| 6 Plan | Workflow: mainline, plan DAG (`depends_on`), step detail, plan review as advice | Core `now` (current plan); history needs G20 | — (the Runner's model submits `science_plan`) |
| 7 Module calls via Hub | Executions: tool, module/version/installation from `_meta.bioharness/hub`, timing, isError, raw result; Capabilities catalogue with unavailable reasons | Runner ledger; Hub `tools/list` `_meta`, `/management/v1/status`, `/probe` | — (Web no longer executes modules) |
| 8 Evidence | Per request → submission → evidence: id, kind, source, sha256, bytes; preview with integrity bar | Submit receipts in the Runner ledger + G20 history; preview via Web's verified reader | — |
| 9 Submit and review | Attempts with review verdicts, concerns, suggestions; open concerns; advisory styling only | Core `now` `step.last_review`, `open_concerns`; submit receipts | — |
| 10 Delivery | Delivery card with kind, limitations, review summary and Core's disclosure line verbatim; `execution_verified:false` / `scientific_truth_verified:false` stated | Core `now`; Runner `core.state`, `run.ended` | — (the Runner's model calls `science_deliver`) |
| 11 Handoff and T3 | Records tab: write Markdown, mark as handoff | `enter` `handoff_text`; `read_record` for others (G39); no record metadata (G40) | Projects `record --handoff` with op_id |
| 12 Child Cell | Canvas: new child Cell, then link parent records; parent edge solid; ref edges shown as unavailable until G42 | `list_cells` nodes and the public `parent_cell_id` field; ref edges need G42 (no Web derivation) | Projects `cell create`, `link` with op_ids |
| 13 Resume | Open a Request in a new conversation with context card (intent, handoff, Core state, next call) | Read-only composition equivalent to `bh resume` (`request owner` → `enter` → `now`) | Continuation is Runner `start(request_id=…)` |
| 14 Settings | See §7 | Owner read views | Owner write paths (admin) |

Facts from the simulation that shape the design: one real flow chains four owner CLIs (`bh-project`, `bioharness-host`, `bh-mod`, `bh-hub`) and one HTTP service (Hub); requests created in Projects mode carry no Governance scope, so the old Governance-based evidence/history views cannot read them (G20); in a Manager-managed workspace, editing Core `config.toml` directly causes drift and locks all further module writes (G32); the Stop semantics in §8.4 were observed directly.

## 4. Integration through the BFF

### 4.1 Owner call mapping and latency

Measured in the sandbox (design fact 1): owner CLI cold starts take about 170–310 ms (`cell list` ≈310 ms, `enter` ≈307 ms, `bioharness-host now` ≈173 ms, `bh-mod status` ≈274 ms); a Projects library call takes about 1.6 ms. Therefore:

- **Projects:** the library `bioharness_projects.ProjectStore` (same contract as the CLI, per Projects architecture §4). Organization writes (create Project/Cell, write T3, link) are ordinary research actions under the normal session.
- **Core:** the `bioharness-host` Host CLI, never a Core private package. The BFF issues read-only calls only; scientific writes come only from the Runner.
- **Modules:** Hub HTTP for reads (MCP `tools/list` with the MCP token; management endpoints with the separate management token); `bh-mod` subprocesses for admin writes through the existing `local_manager.py` wrapper on the local-operator channel.

The BFF only authenticates, validates request parameters, calls owners (subprocess or HTTP), derives op_ids (uuid5 keyed by conversation id + turn + action), caches, and sends SSE invalidation. Owner responses remain authoritative; ordinary browser reads use a narrow **safe metadata projection** when Hub outputs contain host paths (D-9), and suppress private path-bearing error details. All other non-private owner fields pass through unchanged. Every request-scoped call carries an explicit `request_id`; Core `now` responses are hashed for change detection (G21).

Three owner rulings bound the BFF (roadmap D-7–D-9):

- **Public interfaces only.** The BFF never reads owner-private stores or files (Core `.bioharness` request files, Projects `project.db`/`cells/`, Manager state and `user-overrides.toml`), never imports or calls unexported/private functions (for example Projects `store.py` `derived_edges`), and never reimplements owner business logic. A gap in a public interface goes to its owner; until resolved the view shows unavailable and Web does not fill in. Allowed workarounds are transport only: composing public calls, polling plus a hash, SSE invalidation, a transient argument file a public CLI requires.
- **No second management mechanism.** Admin writes invoke the owner's public CLI or library once per action: Modules through the Manager (`bh-mod`), Projects through `bh-project` or its library, Core configuration through an owner write path (G31/G33). Web keeps no operation queue or receipt store, no retries, no locks or generation bookkeeping, no config files, no re-validation of manifests or configuration and no module state. Secrets go to the owner process via stdin only. The owner's result, generation and drift are shown verbatim; an unclear exit (killed process, timeout, unparsable output) is shown as unknown, after which the BFF re-reads the Manager status and shows that.

### 4.2 Endpoints

**Projects** (library). The W1 GET rows are implemented in `backend/bioharness_web/bff/router.py`, and the W3 Cell/record/link/capability/request-reconciliation/owner/operation rows are implemented in `backend/bioharness_web/bff/w3_projects.py` (`POST /api/projects` init and `GET /api/projects/{root}/check` remain for the follow-up W3 slice). `{root}` is an absolute server path, URL-encoded (`%2F`) or with literal slashes, that must lie inside a scan root and be the Project root itself (`ProjectStore.locate(root) == root`; a sub-directory is refused, use `locate`). Responses wrap the owner's JSON dump unchanged as `{source, …identity, observed_at, data, content_sha256}`; library exceptions pass through as `detail.owner = {exception, message}` (404 not found, 409 invalid/damaged/conflict/owned, 422 invalid argument, 502 storage/unknown operation).

| BFF endpoint | Owner call | Note |
|---|---|---|
| `GET /api/projects` | `ProjectStore.discover(scan_roots)` | Scan roots from the Web UI preferences (G05) |
| `GET /api/projects/locate?path=` | `ProjectStore.locate(path)` | `path` inside a scan root; answer verbatim plus `within_scan_roots` |
| `POST /api/projects` | `ProjectStore.init(...)` or `bh-project init` | op_id; `--force` needs a second confirmation |
| `GET /api/projects/{root}/manifest` | `open().project` | `root` is a server path confined to scan roots |
| `GET /api/projects/{root}/cells` | `list_cells()` | |
| `GET /api/projects/{root}/graph` | `list_cells()` | `{nodes, edges:[{src,dst,kind:"parent",source_field}], entry_cell_id, unavailable:[{part:"ref_edges", gap:"G42", owner, reason}]}`; parent edges from the public `parent_cell_id` field only; ref edges unavailable until Projects publishes them (G42) |
| `GET /api/projects/{root}/cells/{cid}` | `get_cell(cid)` | |
| `GET /api/projects/{root}/cells/{cid}/enter` | `enter(cid)` | |
| `POST /api/projects/{root}/cells` | `create_cell(...)` | op_id |
| `GET /api/projects/{root}/records/{cid}/{rid}?sha256=` | `read_record(...)` | G39; `DamagedRecord` reported as is |
| `POST /api/projects/{root}/cells/{cid}/records` | `save_record(..., handoff=)` | op_id |
| `POST /api/projects/{root}/cells/{cid}/links` | `link_record(...)` | op_id |
| `PUT /api/projects/{root}/cells/{cid}/capabilities` | `set_capability_refs(cid, refs, op_id)` | |
| `POST /api/projects/{root}/cells/{cid}/requests` | `link_request(cid, rid, op_id)` | LINK_PENDING reconciliation only |
| `GET /api/projects/{root}/requests/{rid}/owner` | `cell_for_request(rid)` | |
| `GET /api/projects/{root}/operations/{op_id}` | `find_op(op_id)` / `bh-project operation` | |
| `GET /api/projects/{root}/check?deep=` | `check(deep)` | Manual trigger; `gc` is not offered |

**Core** (`bioharness-host`, read-only from the BFF):

| BFF endpoint | Owner call | Note |
|---|---|---|
| `GET /api/requests/{rid}?root=` | `bioharness-host now --workspace <root> <rid>` | Implemented (W1). `rid` required (G18); Core is asked only when Projects `cell_for_request(rid)` names a Cell of that Project, else 404 `REQUEST_NOT_IN_PROJECT` (G64: the Cell-link check does not prove Core state exists; an isolated real-owner test with a linked but nonexistent Request still made this GET initialize Core directories; do not connect real Projects until the owner read is non-mutating); Core's answer verbatim in `data` (or its refusal in `error.owner`), `owner_cell_id`, response hash `content_sha256` (G21); no `--config` is passed |
| `GET /api/requests/{rid}/history?root=` | **G20 MISSING** | Wired after O-2 |
| `GET /api/requests/{rid}/evidence/{submission}/{eid}/preview?sha256=` | Web's verified evidence reader | Only files inside evidence roots |
| `GET /api/core/doctor?root=` | `bioharness-host doctor --workspace <root>` | `--ask-advisor` operator-only, after a cost confirmation |
| `GET /api/core/rules` | `bioharness-host rules` | |

**Modules** (Hub HTTP reads; `bh-mod` writes, operator only):

| BFF endpoint | Owner call | Note |
|---|---|---|
| `GET /api/modules/catalog?workspace=` | Hub `POST /mcp` `tools/list` | Implemented (W1): every page verbatim incl. `_meta` identities and unavailable details; `workspace` selects the operator-configured Hub (`Settings.module_hub`) |
| `GET /api/modules/status?workspace=` | Hub `GET /management/v1/status` | Implemented (W1), verbatim; polling by the UI is W2+ |
| `GET /api/modules/probe?workspace=` | Hub `GET /management/v1/probe` | Implemented (W1) as a GET (the Hub read is a GET; W1 has no write methods); manual |
| `GET /api/modules/cli-bindings?workspace=` | Hub `GET /management/v1/cli-bindings` | Implemented (W1), browser-safe metadata (no release_root, argv, entrypoint or unknown fields), authoritative owner-response hash |
| `GET /api/modules/core-config?workspace=` | Hub `GET /management/v1/core-config` | Implemented (W1): presence/sha256/generation only; no host `path` in the browser, and the file is not opened |
| `GET /api/settings/modules/{ws}/{inst}/{instance}/config` | `bh-mod show-config` | Redacted |
| `POST /api/settings/modules/{ws}/{inst}/{instance}/config` | `bh-mod configure … <env_json file>` | The CLI only accepts a file (G63): a transient 0600 argument file outside the workspace, deleted after the call, never kept or read back |
| `POST /api/settings/modules/{ws}/{inst}/{instance}/enabled` | `bh-mod set-enabled --expected-generation` | G51 |
| `POST /api/settings/modules/{ws}/{inst}/{instance}/unbind` | `bh-mod unbind` | |
| `POST /api/settings/modules/{inst}/uninstall` | `bh-mod uninstall` | |
| `POST /api/settings/modules/install` | `bh-mod install` | Admin's arguments passed through; the Manager fetches, builds and verifies; errors opaque (G27) |
| `POST /api/settings/modules/{inst}/upgrade` | `bh-mod upgrade` | Admin's arguments passed through; the Manager owns release preparation and verification |
| `GET /api/settings/model-routes/{name}?kind=` | `bh-mod model-route-check` | No base_url or key |
| `GET /api/settings/model-routes` | **G47 MISSING** | |
| `PUT /api/settings/model-routes/{name}` | `bh-mod secret-stdin` (optional) → `bh-mod model-route` | Secret only via stdin |
| `GET /api/settings/hub/check` | `bh-hub --check` | |
| `GET`/`PUT /api/settings/core-overrides` | **G31 MISSING**: pending a Manager core-config CLI | Read-only with operator instructions; Web never touches `user-overrides.toml` |

Every operator write above is one `bh-mod` invocation: exit 0 returns the Manager's JSON verbatim; an owner error returns its JSON verbatim; an unclear exit returns `MANAGER_OUTCOME_UNKNOWN` together with a fresh `/management/v1/status` read. No pre-check, queue, lock, retry or replay.

**Runner proxy:** `POST /api/runner/runs`, `POST /api/runner/runs/{id}/continue`, `POST /api/runner/runs/{id}/interrupt`, `GET /api/runner/runs/{id}/events` (SSE pass-through), `GET /api/runner/conversations…` (read-only ledger). The BFF only authenticates and passes through; it does not interpret content.

**Web's own:** `/api/session`, `/api/health`, `/api/meta` (without runtime/model/subagent fields), `/api/ui-preferences` (scan roots, current Project, layout; W1 implements the GET for scan roots from the Web-owned file named by `BIOHARNESS_WEB_UI_PREFERENCES`, `{"schema_version":1,"scan_roots":[…]}`, re-read on each use; invalid roots are listed, never used; editing is W5), `/api/projects/{root}/stream?request_id=…` (implemented in W1; invalidation events only: `invalidate {owner, part, root, request_id?, content_sha256, observed_at}` and `source.stale`, "this owner's data changed, re-read"). The legacy `/api/workspaces/{ws}/stream` remains for the Governance-era views until they are removed.

Uploads are not part of the BFF until O-9 decides who writes attachments and where.

## 5. Views

### 5.1 Global structure

One adopted LibreChat sidebar (workspace/Project switch, new research, Project list and Cell tree with requests, conversations, open requests, capabilities, settings deep link), a header with the Project › Cell › Request breadcrumb and primary tabs (**Conversation / Workflow / Evidence / Execution**) with status and Runner state, one main route area, and a collapsible right panel (Cell panel, step, evidence or call detail). Routes:

| Route | View |
|---|---|
| `/` | Welcome: recent Projects, scan roots, empty-state card |
| `/p/:pid` | Project canvas |
| `/p/:pid/c/:cid` | Cell home (or the canvas with the Cell panel open) |
| `/c/:conversationId` | Conversation (LibreChat) |
| `/w/workflow?request=` | Workflow |
| `/w/evidence?request=` | Evidence |
| `/w/executions?…` | Execution |
| `/w/capabilities` | Capabilities (read-only) |
| Settings dialog (deep link) | Settings (§7) |

Route switches, back/forward and reload preserve explicit Project/Cell/Request identity, drafts, selections and return positions, and never trigger scientific actions. Narrow screens use one navigation drawer and give details the full primary area. Empty, loading, partial, unavailable and stale remain distinct; a 503 keeps the last confirmed view with its timestamp.

### 5.2 Project canvas

The Cells of one Project as a DAG on React Flow with dagre layout (extending the existing `BioHarnessPlanGraph.tsx` / `canvasViewport.ts` patterns). A custom `CellNode` shows the intent summary, request count and status dots, and last handoff time when available (G40). Two edge kinds:

- **parent** edges are solid, arrow parent → child;
- **ref** edges (once G42 is resolved) are dashed (`strokeDasharray: '6 4'`), arrow from the **source** Cell to the referencing Cell, with the record_id in a tooltip. Storage direction is referencing → source (Projects `store.py:185`); the display inverts it.

Dagre ranks on parent edges only; ref edges do not take part in ranking, so they cannot reshape the tree. Parent edges come from the public `parent_cell_id` field. **Ref edges are blocked on G42**: Projects keeps their semantics in the unexported `derived_edges`, so the BFF does not derive them from `record_refs`; until Projects publishes edges, the canvas shows "reference edges unavailable (G42)". No canvas editing: creating a child Cell or a link goes through the Projects write path and re-reads the graph.

### 5.3 Cell panel

Intent (read-only, G09), workdir, the full last handoff, own T3 records, referenced T3 records with their source Cell, the Request list with status, and capability references. Actions: write a T3 record, mark it as handoff, replace capability references, start a new request in this Cell, create a child Cell. `damaged_records` and `warnings` from `enter` are always shown; damage is never hidden. Capability references are references only, not proof of installation.

### 5.4 Conversation

LibreChat conversation, a Core state banner and Runner events. Sending, continuing and interrupting go to the Runner (§8). The Composer keeps input and attachment references; strategy, subagent and model-orchestration controls leave Web (route-name selection remains). Delegate batches and child progress are displayed from the Runner's ledger/events, never orchestrated by Web.

### 5.5 Workflow

Mainline card (objective and R1..Rn with lock marks), the plan DAG on `depends_on` (multiple predecessors drawn faithfully), and step detail (kind, serves, why, method, parameters, deliverable, check, needs with `use_resources`, `no_registered_module_for`). Plan review is shown as advice, not a gate. Each attempt shows status, summary, evidence and the review verdict (SUPPORTED / SUPPORTED_WITH_LIMITATIONS / CONCERNS / NOT_SUPPORTED / UNCLASSIFIED / unreviewed) with concerns and suggestions, in advisory styling only. Source: Core `now` (current plan, step, mainline, anchor, call); plan history and post-delivery progress wait for G20. Web computes no completion percentage.

### 5.6 Evidence

Per request → submission → evidence: id, kind, source, sha256, bytes; preview (text, table, PDF, image, code) with an integrity bar: matches the recorded SHA-256 / changed / unreadable. The list comes from Runner-ledger submit receipts for the current conversation plus the G20 history read; Governance serves only historical scoped requests. Previews follow the evidence transport boundary in the [roadmap §2.4](plans/2026-12-10-web-visualization-rebuild.md#24-evidence-transport-boundary-carried-forward). Existing `bh-evidence-*` testids are kept.

### 5.7 Execution

Model requests, tool calls (with Hub identity from `_meta.bioharness/hub`: module, version, installation id), start/end times, `is_error`, exit states and collapsed raw results, read from the Runner ledger. An observed call is not scientific validation; Core's `execution_verified:false` is never contradicted.

### 5.8 Capabilities

Bound modules, tools, unavailable reasons (for example Literature `UPSTREAM_UNAVAILABLE`), documents and resources, from Hub `tools/list` `_meta` (`bioharness/tool-identities`, `bioharness/unavailable-details`) and `/management/v1/status`; "live probe" calls `/probe`. Refresh every 5 minutes or when `hub_generation` changes. Declared, installed, callable and actually used remain distinct states.

### 5.9 Settings

See §7.

## 6. Visualization honesty

Keep these views distinct and do not collapse them into one generic graph: the Project canvas (organization), the scientific workflow (Core plan and progress), evidence/provenance, the execution trace (Runner observations) and the module/capability inspector.

- Do not invent causal edges, conclusions, module calls, Memory usage, model reasoning or execution states. Unknown stays unknown. Show only explicit or owner-recorded relationships as established edges.
- Attach an execution event to a plan step only with a trusted host-recorded step link and an owner-confirmed matching plan version; otherwise keep it at Request level.
- Distinguish availability, retrieval, selection, consumption, observed execution, validation and scientific conclusion. A Memory candidate is not proof of use; a tool call is not proof of a valid result.
- Default to plain scientific language with raw ids and JSON collapsed under technical details, auto-expanding on `partial`, `failed` or `UNKNOWN`.
- Never expose or fabricate private chain-of-thought; the Runner ledger stores no private model reasoning.
- Use a common invocation inspector with small optional domain renderers selected by returned output type; render what the owner returned and never reimplement module algorithms (e.g. Statistics report binding stays with Statistics).
- Any pending-items list is an aggregated read projection of items owners already record (Core `A#` confirmations, `WAIT_FOR_USER`/`QUESTION_FOR_USER`, Runner `link.pending`); clicking navigates and never confirms or mutates anything.
- If Memory views remain in Web (O-7), keep information depth (T1/T2/T3) separate from retrieval depth (FAST/STANDARD/DEEP), show unexposed DEEP as unavailable, and label retrieval as not equal to use.

## 7. Settings

Every owner parameter is shown with its owner, source and effective value. Secrets are redacted (configured / reference path only, never the value). Admin writes go only through the owner's write path. Parameters with no effect are flagged with the reason, not hidden and not given a control. Inventory size: Core 165, Modules 348, Projects 156, Web 190 parameters ([parameters/](design/parameters/)); only a few groups need forms.

| Group | Shown | Admin write path |
|---|---|---|
| A. General | LibreChat appearance, layout, notifications, send habits, about | Browser-level user settings, unchanged |
| B. Research projects | Scan roots, current Project (Web user setting; never default to `/` or `$HOME`); Project/Cell names and intent read-only (G61, G09); storage/permission constants under technical notes; diagnostics `bh-project check [--deep]` on demand | Cell capability refs via Projects (`bh-project cell capabilities` or library); `gc` not offered |
| C. Model routes (Modules Manager) | Routes by known name until a list exists (G47); headers/fallback/options key names read-only (G48); personal routes shown as not enabled (G50); Memory Curator's separate API config flagged as inconsistent | `bh-mod secret-stdin` → `secret_ref` → `bh-mod model-route --api-key-file`; `model-route-check` echo. `base_url` is write-only. Default `max_retries=10` with unbounded waiting is shown as a possible repeat-billing note |
| D. Modules (Manager/Hub) | Installed/bound modules, version, revision, callable state, missing external dependencies; `generation`, `config_drift`, `binding_drift`, `pending_recovery`, Hub `hub_current`, all as the Manager/Hub report them; module-private config files as "owner managed"; Hub deployment read-only (token presence only) | Manager only, one `bh-mod` call per action: `install`, `upgrade`, `set-enabled --expected-generation` (the generation just read from Manager status; the admin stops the Hub first, G51), `unbind`, `uninstall`, `configure` from a form rendered from Manifest `configuration` fields (the Manager validates; needs a binding with `config_ref`, G53; env_json file, G63); `show-config` is redacted by the Manager |
| E. Core | `advisor.factory` (only installed reviewer factories; equivalent to in-process code execution), `advisor.options` (secret), `evidence_roots` (existing absolute directories; over-read risk explained), `[[resources]]` (Manager-generated in managed workspaces), doctor | Owner write path only. Managed workspaces: the Manager owns `user-overrides.toml` + `bh-mod apply`, but has no public CLI for it yet (G31 MISSING), so Web shows this read-only with operator instructions and never reads or writes the Manager-private file. Unmanaged workspaces read-only (G33). Core-side path pending O-5. `doctor --ask-advisor` operator-only (model cost) |
| F. Runner | Conversation route name | Through the Runner's own configuration interface when the Receptor interface is implemented. The 35 legacy `SubagentLimits` and `slots.vision/speech/embedding`/`temperature` are removed with `model_config.py` |
| G. Diagnostics | `bh doctor`, `bioharness-host doctor`, `bh-hub --check`, `bh-project check`, Hub `/health` when deployed | Read-only |
| H. Web service | Non-secret `BIOHARNESS_WEB_*` values; access token as `token_length_ok` only | Deployment-time only |

No-effect examples flagged in the inventories: Core `hosts.presentation.*`, `--full`, `advisor.timeout_seconds`; Modules `BIOHARNESS_MEMORY_T1_OPTIMIZED` (not declared in the Manifest), Literature `paperseek`/`papersearch` (declared, not read), `BIOHARNESS_TEAM_TSP_SANDBOX_VERIFIED=true` (only `"1"` works), personal-route fields, Scientific Review `timeout_seconds`.

**Permissions.** In local-account mode, a normal browser signs in with a username and password checked against a salted scrypt verifier; the backend then issues a short-lived HttpOnly cookie. `BIOHARNESS_WEB_ACCESS_TOKEN` remains a separate private internal API credential and cookie-signing key, not a browser login field. Authentication does not grant scientific operator or admin authority. Every admin write uses the existing local-operator channel: loopback only, reverse-proxy headers refused, and a request header `x-bioharness-local-operator` that must match a separate credential in `BIOHARNESS_WEB_LOCAL_MANAGER_OPERATOR_TOKEN_FILE`. A remote admin role is open ruling O-4. After each write the BFF shows the owner's result, generation and drift verbatim; an unclear exit is shown as unknown and the Manager status is re-read. Web keeps no queue, receipts, retries, locks, generation bookkeeping, config files or module state, and does not re-validate manifests or configuration (roadmap D-7). Secrets travel from the browser through the BFF straight into the owner subprocess's stdin; they are not written to disk by Web, logged or echoed.

## 8. Runner boundary

The Runner is a UI-less execution host. It keeps the user's verbatim text and the conversation, calls the model through model-api routes, executes Core's five `science_*` calls and Hub tools, calls Core hooks, delegates to subagents, and writes the run ledger. O-1: BioHarness Receptor is an independently installable UI-less Modules package, integration/receptor, using the existing direct model loop and shared Model API. Foreground CLI first; local authenticated HTTP/SSE before W6. No separate Web runtime after verified parity; do not retire the legacy runtime before cutover acceptance. Web interacts with it only through the interfaces below, proxied by the BFF.

### 8.1 Interfaces Web needs

| Interface | Input | Output / semantics |
|---|---|---|
| `start` | `{project_root, cell_id, conversation_id?, request_id?, user_message (verbatim), attachments[{path inside the Project}], route?}` | `{run_id, conversation_id}`. Without `request_id` the Runner performs begin + link (the `bh begin` semantics; it derives `link_op_id`, G14). With `request_id` it starts from `science_now(request_id)` |
| `continue` | `{run_id or conversation_id, user_message?}` | New run_id. User text goes through Core's `prompt` hook; mainline amendment confirmation (`确认主线 A#`) can only come from there |
| `interrupt` | `{run_id}` | Ends the current turn as `INTERRUPTED`; the request stays OPEN and is not a delivery; an in-flight side-effecting tool call is recorded `OUTCOME_UNKNOWN` and not replayed |
| `events` (SSE or WebSocket) | `run_id` or `conversation_id`, `Last-Event-ID` resume | §8.2; monotonic `seq` and `ts` |
| `ledger` (read-only) | conversations, messages, runs, invocations, filter by `request_id` | §8.3; paginated; same id space as events |
| `info` | — | Version, available route names, tool-catalogue summary (from Hub `tools/list` and Core MCP) |

### 8.2 Events (minimum set)

`run.started{run_id, conversation_id, cell_id, request_id?}` · `user.message{text}` · `model.request{route, model}` · `model.delta{text}` · `model.response{usage}` · `tool.call{call_id, tool, server(core|hub), args}` · `tool.result{call_id, is_error, meta(bioharness/hub…), result_ref}` · `core.state{request_id, phase, action, must_not_stop, anchor, plan_version?}` (after every Core call) · `link.pending{request_id, link_op_id, reconcile_argv}` · `hook.result{event, outcome: none|context|block|HOOK_FAILED, exit_code}` · `stop.blocked{reason verbatim}` · `stop.no_progress{since_seq, evidence}` · `run.waiting_user{kind: QUESTION_FOR_USER|ask}` · `run.ended{reason: COMPLETED|DELIVERED|INTERRUPTED|NO_PROGRESS|HOOK_FAILED|ERROR, request_open: bool}` · `error{code, message, owner}`.

The minimum set does not yet name delegation events; their shape is agreed with the Receptor owner in R1.3b, and Web displays whatever batches and child progress the Runner records.

### 8.3 Ledger fields (read-only)

conversation `id, project_root, cell_id, created_at, title`; message `id, conversation_id, role, text (user text verbatim), ts`; run `id, conversation_id, request_id?, started_at, ended_at, end_reason, route`; invocation `id, run_id, tool, server, identity (_meta), args verbatim, started_at, ended_at, is_error, result verbatim or reference`; core_call `invocation_id, request_id, response verbatim`. The core_call records also give the Evidence view its submit receipts for the current conversation (partly easing G20). No private model reasoning is stored.

### 8.4 Stop semantics (Core R5-H)

1. When a model turn ends naturally, the Runner calls Core `hook stop` (the session is bound by `post-tool`; the tool response must contain `request_id`, G37).
2. `{"decision":"block"}` is returned on every call while `must_not_stop=true`. The Runner then checks for **factual progress** in its ledger since the previous block: at least one successful Core write (`science_plan`/`submit`/`deliver` with `ok:true`) or one successful non-Core tool call. With progress, it continues with the block `reason` as context; without progress it emits `stop.no_progress` and ends the run as `NO_PROGRESS` with the request OPEN, and the UI asks the user for direction. No count or duration cap (Core has removed `MAX_STOP_BLOCKS`; Web forbids artificial quotas). Fact-based no-progress detection lives in the Runner (G36), not in Web.
3. Empty output with exit 0 → normal end.
4. `HOOK_FAILED` (stdout `{"ok":false,"error":{"code":"HOOK_FAILED",…}}`, exit 1) → `hook.result` and `run.ended{HOOK_FAILED}`; Web surfaces the message verbatim (e.g. `REQUEST_UNREADABLE … preserve its state file and restore it before retrying`). No replay, no assumption of delivery, no assumption that side effects did not happen.
5. After `interrupt` the continue branch of the stop hook is not taken; the state is `INTERRUPTED` and the request stays OPEN.

All four behaviours (block while `must_not_stop`, release after delivery, `HOOK_FAILED` exit 1 on an unreadable request) were observed in the simulation (transcript.jsonl steps 10c, 11c, 10d).

### 8.5 Requirements carried to the Runner owner

These were Web host rules while Web ran the loop; they now bind the Runner and Web checks them only through what the Runner records: verbatim user text into Core intake and the `prompt` hook; explicit `request_id` on every continuation and mutation; never blindly replay `science_begin`, a mutating Core call, a side-effecting tool or a submission after an ambiguous response (refresh with `science_now`, reconcile, record UNKNOWN); browser/SSE disconnect is not cancellation; cancellation requested is distinct from cancellation confirmed; tools only from explicitly configured, documented adapters (no arbitrary shell, filesystem or network access); untrusted content cannot override Core or application rules; delegation keeps reviewed child-tool allowlists, one child layer and parent-only Core mutations; the Hub tool-identity pinning in [roadmap §2.5](plans/2026-12-10-web-visualization-rebuild.md#25-hub-consumer-identity-condensed-from-v2-181-t8-a); and no artificial request/token/turn/time/byte caps.

### 8.6 Candidate implementation facts (transcript.jsonl step 17a)

`Agent(FunctionModel)` + `MCPToolset(bioharness-host mcp --workspace)` + `MCPToolset(bh-hub --transport stdio)` listed 13 tools and completed real round trips. Missing: ledger persistence, event sequence and resume, hook calls, interrupt, no-progress detection, uuid5 op_ids. It needs `pydantic-ai-slim[mcp]==2.75.0` (fastmcp), which model-api does not declare (G58); `MCPServerStdio` is gone in that version and `MCPToolset` must be used.

## 9. Persistence and data authority

| Data | Authority |
|---|---|
| Request, plan, submission, review, delivery | Core workspace records via the public Host interface |
| Project, Cell, T3 records, handoff, Cell → Request ownership | Projects store |
| Module installations, bindings, configuration, model routes, secrets | Modules Manager |
| Memory content and usage feedback | Memory module store |
| Conversations, runs, invocations, events | Runner ledger |
| Scientific files and results | Configured project/HPC/data locations |
| Scan roots, current Project, layout | Web UI preferences |

Web keeps no scientific database and no run ledger. A visual graph is a projection; every node and edge carries an owner source or an explicit unknown status. Do not add a database, graph/vector database, queue or scheduler without a demonstrated requirement and an explicit architecture decision. Large data stays where it is configured; previews are bounded and disclosed.

## 10. Refresh, realtime and legacy implementation notes

### 10.1 Refresh path

HTTP for user actions; SSE for invalidation. The BFF reads owner snapshots, sends "owner X changed, re-read" events on `/api/workspaces/{ws}/stream`, and passes Runner events through. Projects reads (manifest + `list_cells`) are polled in-process every `BIOHARNESS_WEB_POLL_INTERVAL_SECONDS` (default 5 s) while a stream is open and compared by hash (G45); Core `now` responses are hashed per explicit request every third interval (G21); the capability catalogue refreshes every 5 minutes or on `hub_generation` change; Runner events arrive by push. An event is never proof of a change by itself: the UI re-reads the owner, shows the last successful snapshot and its age, and marks stale or disconnected state.

### 10.2 Execution lifecycle

Long operations, recovery, UNKNOWN outcomes and cancellation are Runner responsibilities (§8.5). Web shows what the Runner reports and re-reads Core after reconnect; it never infers that a remote job is still running or finished.

### 10.3 Legacy: implemented read side (historical W1)

> **Legacy — partially removed in rebuild phases W4/W6.** Describes code at `f5019a8`. The Governance views below (`tree`, `context`, `routes`, `evidence`) and the `open` view are retired as the organization model (D-5) and remain only for historical scoped requests until W4 replaces them. The evidence endpoints, authentication and SSE invalidation stay. Replacement design: §4–§5 and the [roadmap](plans/2026-12-10-web-visualization-rebuild.md).

- `GET /api/workspaces/{workspace}/views/{view}` returns one snapshot. Views: `now` (Core science_now for an exact request_id), `open` (the open requests Core names when science_now is asked without a request_id; never a selection), and Governance `tree`, `context`, `routes`, `evidence`. Each CLI runs with fixed argv, no shell, and a reduced environment (no service token, no provider credential, no inherited `BIOHARNESS_*` override). Core is not called for a workspace whose `.bioharness` state directories do not all exist, because the Core CLI would create them.
- A snapshot carries service, workspace, view, selector, owner and interface, observation time, the owner's data or refusal, the owner's version where exposed, and an opaque content digest that answers "same or different", never "newer".
- `GET /api/workspaces/{workspace}/evidence-preview` takes the exact recorded anchor, resolves it (currently through Governance), and reads the recorded file only inside a configured root and outside any Core state directory, re-checking the opened file. It reports recorded-reference match, Core snapshot integrity and current-file match as three separate facts; bounded text only, 64 MiB direct-hash bound.
- `GET/HEAD /api/workspaces/{workspace}/evidence-content` and `GET /api/workspaces/{workspace}/evidence-table` extend the same boundary to byte-range verified PDF/image/code/HTML delivery (`206`, `ETag`/`If-Range`, `409 EVIDENCE_CONTENT_DRIFT`, HTML forced to `text/plain`) and bounded CSV/TSV pagination (`total_rows: null` when truncated, `sort_scope: "loaded_rows_only"`).
- `GET /api/workspaces/{id}/evidence-history` (Governance 0.1.3 `include_content`) returns saved historical UTF-8 text for scoped requests, verified against the recorded SHA-256 and never replaced by the live file.
- Every data route requires the access token (bearer header or HttpOnly session cookie).

### 10.4 Legacy: native runtime (historical W2)

> **Legacy — removed in rebuild phase W6.** The in-repository model/tool loop (`runtime.py`, `ledger.py`, `provider.py`, `subagents.py`, `model_config.py`) and its conversation/run routes still exist at `f5019a8` but are no longer the architecture. Their description is in Git history (`git show f5019a8:docs/architecture.md`, §10.4). The replacement is the Runner boundary in §8.

### 10.5 Legacy: module observations and common inspectors (historical W3)

> **Legacy — data source replaced in rebuild phase W6.** The routes below read the Web technical ledger, which is deleted with the native runtime. The inspector UI is kept and re-pointed at the Runner ledger (§8.3) and Hub catalogue (§5.8).

- `GET /api/workspaces/{workspace}/conversations/{id}/invocations?limit=50&before=CURSOR` returns newest-first recorded operations with context, operation/run id, kind, tool/model name, server name, timing, observed state and redacted input/output/error; cursor pagination restarts from the new boundary after a stream reset.
- Payloads join by exact operation identity, not tool name; an operation without a recorded start or answer keeps null fields; restart leaves in-flight outcomes UNKNOWN.
- `GET .../conversations/{id}/modules` returns configured server names with their last recorded discovery (NOT_OBSERVED, LISTED, UNAVAILABLE); historical discovery is not current reachability, installation, use or validity.
- MCP `structured_content` is retained without reinterpretation; omitted oversized content is marked, never reconstructed.

## 11. Technology direction

| Layer | Selected direction | Boundary |
|---|---|---|
| Frontend | Pinned LibreChat v0.8.9 application with selected dsh-context presentation | Reuse matrix in [roadmap §2.3](plans/2026-12-10-web-visualization-rebuild.md#23-reuse-selection-matrix-condensed-from-v2-175-binding); host-only adaptation |
| Graphs and tree | React Flow + Dagre for the Project canvas and plan DAG; rc-tree for sidebar navigation | No graph editing, reparenting or custom layout |
| State and refresh | Donor React Query and routing over BFF HTTP + SSE | Owner snapshots stay authoritative |
| Conversation UI | LibreChat message/composer surfaces bound to Runner events | No client-owned transcript, no upstream Agent execution |
| Evidence | AG Grid Community, PDF.js generic viewer, donor Monaco and image views | Exact anchors, bounded previews, drift disclosure |
| Backend | Python 3.12+ / FastAPI thin BFF | Owner libraries/CLIs/HTTP only; no model calls |
| Persistence | Owner stores; Web UI preferences only | No scientific or run database in Web |
| Desktop | Thin Tauri client over the same remote API/SSE | Deferred |

Preserve upstream licences and modification notices. Do not introduce another execution framework, transcript authority or scientific database.

## 12. Desktop strategy and remote topology

The default topology is a remote Linux service with Browser and later Tauri clients. Owners, research data and compute live in configured service-side locations. The UI uses authenticated APIs and SSE with explicit Project/Cell/Request identity; a client path is not a server path; evidence resolves only authorized server-side references. Desktop reuses the same frontend and BFF; a local sidecar only after a demonstrated need.

## 13. Non-goals

Hosting a model/agent loop or subagent orchestration in Web; a new Core API or scientific domain model; a replacement for Projects, Memory or Manager; a module registry; a second organization tree; a generic workflow editor; a new graph/vector database by default; a full JupyterLab or Galaxy replacement; an HPC scheduler; collaborative multi-user editing; automatic publication or claim promotion; Desktop-first implementation.

## 14. Source references

Design references, not dependencies: [Galaxy](https://galaxyproject.org/) (Goecks et al., Genome Biology 2010, [doi:10.1186/gb-2010-11-8-r86](https://doi.org/10.1186/gb-2010-11-8-r86)); [AiiDA](https://www.aiida.net/) and [AiiDA-WorkGraph](https://github.com/aiidateam/aiida-workgraph); [JupyterLab](https://github.com/jupyterlab/jupyterlab); [React Flow](https://reactflow.dev/), [Dagre](https://github.com/dagrejs/dagre) and [ELK](https://github.com/kieler/elkjs); [Tauri](https://tauri.app/). Ghareeb et al., Nature 2026, [doi:10.1038/s41586-026-10652-y](https://doi.org/10.1038/s41586-026-10652-y) and Qu et al., BiomniBench preprint, [doi:10.64898/2026.05.12.724604](https://doi.org/10.64898/2026.05.12.724604) inform research-loop framing and process-level evaluation; evaluation authority stays with BioHarness-Eval.

## 15. Architecture change rule

A proposed change names the owner of the data or behaviour, why its public contract is insufficient, and whether the change belongs in Web, Core, Modules, Projects, the Runner or Eval. Do not add a state machine, database, registry, execution framework or scientific abstraction to simplify the frontend. Record decisions in the [active roadmap](plans/2026-12-10-web-visualization-rebuild.md).
