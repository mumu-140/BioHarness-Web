# BioHarness-Web — Visualization Rebuild Roadmap

**Status (2026-12-10):** active; W1 implemented and sandbox-verified (§3.1). This is the single active BioHarness-Web roadmap. It replaces the V2 product plan and its R3/R4.1 subordinate plans, which remain in Git history at `f5019a8` (see [history index](../history/README.md)). Design input: [web-design.md](../design/web-design.md) (Chinese), gap register [gaps.tsv](../design/gaps.tsv), sandbox evidence [simulation.md](../design/simulation.md) and [simulation/transcript.jsonl](../design/simulation/transcript.jsonl) (fixture limits and rerun: [simulation/README.md](../design/simulation/README.md)), parameter inventories [parameters/](../design/parameters/). Source baselines read for the design: Core `2a9f368`, Modules `93822d2`, Projects `4c214eb`, Web `f5019a8`.

Stable rules live in [AGENTS.md](../../AGENTS.md); architecture lives in [docs/architecture.md](../architecture.md). This file holds decisions, phases, gaps and open rulings only. [web-design.md](../design/web-design.md) is reference material (IA, Settings inventory, journey walk-through, line counts), not a plan; it carries no phases, decisions or gap status of its own.

## 1. Purpose

Rebuild BioHarness-Web as a human-friendly visualization of research organized by Projects and progressed by Core, with a light backend-for-frontend (BFF) that only calls owner interfaces. Web stops hosting the model/agent loop; that loop moves to a separate UI-less Runner whose ownership is open (O-1).

A researcher should be able to open a Project, see its Cells as a graph, open a Cell to read its intent, handoff, records and requests, follow a Core request through plan, evidence, review and delivery, inspect the tool calls the Runner made, browse available capabilities, and — as admin — inspect and change owner parameters through each owner's own write path.

## 2. Fixed decisions

### 2.1 Owner ruling (2026-12-10)

| ID | Decision |
|---|---|
| D-1 | Web's responsibility is (1) human-friendly visualization and (2) a light backend: a thin BFF that only calls owner interfaces. It holds no scientific state, module registry, provider configuration or second ledger. |
| D-2 | Web no longer hosts the model/agent loop. The Runner is a separate UI-less component. Its owner is not ratified (O-1); the candidate is a Modules runner package on shared/model-api `routes.chat_agent()` + Core MCP + Hub. |
| D-3 | Subagent delegation is loop behaviour and belongs to the Runner. Web only displays delegate batches and progress from the Runner's ledger/events. |
| D-4 | Settings is open to the admin, but execution authority stays with the owners. Install, upgrade, configure, enable/disable, unbind, uninstall and model-route belong to the Modules Manager (`bh-mod`), invoked over the existing local-operator channel. Projects settings go only through `bh-project` or the public `bioharness_projects` library. Core configuration goes only through an owner write path: the Manager for managed workspaces once it publishes one (G31), a Core-side path pending O-5 (G33); read-only until then. |
| D-5 | Project Governance tree/scope/routes are retired as Web's organization model. Projects (Project/Cell) is the organization base; Web is one of its consumers. Governance reads remain only for historical scoped requests. |
| D-6 | Governing documents are rewritten in place so no contradictory text remains; Git history keeps the old versions. |

### 2.1a Owner ruling (2026-12-10 18:37)

| ID | Decision |
|---|---|
| D-7 | Web does not create a second management mechanism. There is no Web-side operation queue or receipt store, no retries, no locks or generation bookkeeping, no config files, no re-validation of manifests or configuration, and no module state. Web invokes the owner's public CLI or interface once per admin action, passes secrets only via stdin, and shows the owner's own result, generation and drift verbatim. An unclear exit is shown as unknown, then Web re-reads the Manager status. The same holds for Projects and Core settings: owner write paths only. |
| D-8 | Public-interface gaps go to the owning component. Web does not access owner-private stores, does not import or call unexported/private functions, and does not reimplement owner business logic (for example Projects' ref-edge semantics in the unexported `derived_edges`). Only pure transport workarounds over public calls are allowed (polling plus a hash, SSE invalidation, a transient argument file a public CLI requires). |
| D-9 | **Browser host-path disclosure (owner ruling, 2026-12-10).** A logged-in Web session is not an operator authorization. Hub keeps and returns its canonical host paths to trusted server consumers, but Web's regular browser-facing `cli-bindings` and `core-config` GETs provide explicit safe metadata only. Hash the full owner answer before projection; never send `release_root`, executable `argv`, `entrypoint` (which may be a path), or config `path`. New owner fields are excluded by default; path-bearing errors and other Hub reads fail closed. No Core/Hub schema changes or parallel permission system. Raw paths may be added only under a separately authorized operator channel after O-4 is resolved. |

### 2.2 Standing decisions carried forward

- **Gaps in public interfaces are raised to the owner; until resolved the view shows unavailable, Web does not fill in.** (D-8; this is the single statement of the rule, referenced from §4 and §8.)
- **Core authority.** Core is the sole scientific authority (original question, Request, plan, evidence, advisory review, delivery). Web makes no scientific judgment: no coverage computation, dependency validation or inferred verdicts. Always pass an explicit `request_id`; a `now` without one silently picks a request (G18).
- **Mature components, no hand-built complex UI.** Reuse LibreChat v0.8.9 (fork and `@librechat/client`), the existing `--bh-*` theme, `@xyflow/react` 13.0.3 + `@dagrejs/dagre` 2.0.0. Preserve the UI style and existing `data-testid` values (§6). The selection matrix in §2.3 stays binding.
- **No artificial limits.** [tests/README.md](../../tests/README.md) remains the top testing rule: no Web-imposed request/token/turn/time/byte caps, automatic cancellation or truncation of scientific results; soft thresholds only observe.
- **Remote-service topology.** A remote Linux service accessed by browser (later a thin Tauri client), explicit service/workspace/request identity, server-resolved evidence, loopback or authenticated HTTPS proxy; no public exposure without an authentication and transport-security design.
- **Public repository.** No private scientific inputs/results, host identifiers, credentials or private receipts in Git.

### 2.3 Reuse selection matrix (condensed from V2 §17.5; binding)

| Capability | Fixed implementation | Boundary |
|---|---|---|
| Application shell, sidebar, routes, settings navigation | LibreChat `v0.8.9` / `d4e85d2205c78413ee27d631d7e3b7313556f21d` (MIT root licence; ISC package metadata disclosed): `routes/Root.tsx`, `components/UnifiedSidebar/`, `components/Nav/Settings/` | Adapt items, identities and theme. No new shell, drawer/resize engine or parallel UI system. Keep React 18.3.1, React Router 7.18.2, React Query 4.36.1 from the donor lock; no parallel query cache. |
| Messages, composer, streamed text | LibreChat `components/Chat/{ChatView,Input,Messages}`, `packages/chat` | Bind to Runner events through host-provider seams. No self-written composer, stream animation or virtual list. Remove unsupported edit/replay/branch/Agent/sandbox actions. |
| Markdown, GFM, math, code blocks | LibreChat Markdown stack (react-markdown 9.0.1, remark-gfm 4.0.0, remark-math 6.0.0, rehype-katex 6.0.3, KaTeX 0.18.10, DOMPurify 3.4.17) | Restricted plugin set; no executable artifact directives, private-reasoning rendering or custom sanitizer. Core disclosure lines render verbatim. |
| Dialogs, tabs, menus, popovers, form controls | Donor `packages/client` components on pinned Radix/Ariakit | No second primitive family. shadcn/ui (`0e5b2e6`, Radix variant) only for a concrete donor gap. |
| Project canvas and plan graph | `@xyflow/react 13.0.3` (`9635a06`) + `@dagrejs/dagre 2.0.0` (`9f8ee8b`) | Built-in zoom/pan/selection/fit/accessible focus; thin node templates. No connect/delete/reparent editing, no custom hit-testing, edge routing or layout engine, no local cycle/dependency validator. |
| Sidebar tree navigation | `@rc-component/tree 1.5.3` (`b31625a`) | Map Project/Cell nodes to stable keys; `draggable=false`, no editing or reparenting. |
| Event selection and inspection | dsh-context 0.87.2 (`dafccf2`, Apache-2.0) selected presentation | Presentation only; no Harness runtime, persistence or timeline engine. |
| Complex tables vs ordinary lists | AG Grid Community 36.2.0 (`ag-grid-react` + `ag-grid-community`); donor `Table.tsx` for bounded lists | No home-built grid; no `ag-grid-enterprise`. Client sorting applies only to fetched rows unless the server supports full-set sorting. |
| PDF evidence | Mozilla PDF.js generic viewer v6.5.438, self-hosted | Document scripting and arbitrary file opening disabled; authenticated server-resolved bytes only. |
| Code/text/JSON evidence | Donor read-only Monaco (`@monaco-editor/react 4.7.0`, `monaco-editor 0.56.0`) | Save/execute/AI-edit disabled; self-hosted workers. |
| Images and safe static HTML | Donor `ImagePreview.tsx`; isolated iframe + DOMPurify | No script-enabled artifact runtime. |
| Settings forms | Donor fields/dialogs, React Hook Form/Zod | Forms render owner schemas (e.g. Manifest `configuration`) and submit what the admin entered (Zod only types the request shape, never owner rules); the owner validates and its verdict is shown verbatim (no Web re-validation, D-7); no generic form builder; secrets never persisted in browser storage. |

Allowed: field mapping, identity/cache keys, route wiring, narrow host adapters, labels, theme tokens and simple composition. Prohibited: a fresh shell around imported buttons, rewriting complex components to avoid stripping donor features, copying a donor backend or state model, silently adding another framework/store/runtime. A selection change requires a documented failing case and a comparison of mature alternatives recorded in this section. Preserve upstream licences, notices and modification marks.

### 2.4 Evidence transport boundary (carried forward)

- `evidence-preview` is a bounded text preview (binary → `BINARY_PREVIEW_NOT_SUPPORTED`; oversized → head/tail excerpt; direct hashing bounded at 64 MiB). Never feed excerpts to a full-document viewer or present them as a complete table.
- Every content/table read uses the authenticated workspace and the exact request/submission/evidence/SHA-256 anchor taken from an owner record, the allowed-root and opened-file checks, and no credentials or private paths in URLs. Serve bytes as the recorded version only when their identity verifies; otherwise disclose drift, unverified or partial status. No arbitrary client path or URL fetch.
- Tables return bounded structured rows with explicit sample/truncation semantics and unknown totals when not known; sorting/filtering scope is disclosed.
- Self-host viewer assets; isolate active content from the application origin.

### 2.5 Hub consumer identity (condensed from V2 §18.1, T8-A)

Modules Manager/Hub own installation, binding, release identity and runtime tool identity. Consumers parse and check:

- management HTTP `schema_version=1` and MCP/CLI `identity_schema_version=1` are separate; a semantic change bumps `identity_schema_version`;
- `consumer_id`/`profile_role` appear together or not at all;
- authoritative fields (workspace_id, generation, consumer identity, installation/module/instance, revision/tree, authority, CLI path/UID/digest) are validated; a version or tree mismatch is `invalid_release`, never guessed;
- `tools/list` `_meta.bioharness/tool-identities` is the exact per-tool release identity. Whoever dispatches calls (now the Runner) pins the discovered identity and sends `bioharness/expected-tool-identity`; the Hub refuses on change and the caller does not auto-retry;
- managed CLI execution requires both Manager status and the CLI plan to agree on generation, consumer, binding, version and tree.

Web shows these identities verbatim (catalogue, Executions `_meta`) and shows the Hub's or Runner's own refusal when one occurs; it does not re-validate identities and does not dispatch tools.

## 3. Phases

Every phase is testable in a sandbox, without the authorized regression host, using the fixture described in [simulation/README.md](../design/simulation/README.md): owner repositories cloned at their pins, editable installs, `bh-mod` local installs of Literature 0.2.2 / Memory 0.0.6 / Statistics 0.1.1 (O-10), an HTTP Hub, a fake advisor and a `FunctionModel`. **Memory 0.0.6 is a temporary test fixture only** (G26): sandbox results with it are engineering evidence for these phases and are not acceptance evidence for any formal Memory or BioHarness release. The model and the reviewer in the fixture are fake. After all phases, run regression on the authorized regression host. W1–W3 and most of W5 do not depend on the Runner ruling; the history part of W4 waits for G20; W6 waits for O-1.

| Phase | Scope | Sandbox acceptance | Gap dependencies |
|---|---|---|---|
| **W1** BFF read adapters | Serves only what public owner calls return. Projects public-library adapter: discover, locate, open, `list_cells`, `get_cell`, enter, read_record; the graph read returns the Cells from `list_cells` and parent edges only, taken from the public `CellManifest.parent_cell_id` field (the same edges the public `cell_graph()` returns), and reports ref edges as unavailable (G42); no edge derivation from `record_refs`. Core `now` adapter with an explicit request_id. Hub HTTP read adapter (catalog/status/probe/cli-bindings/core-config). Scan roots as a Web user setting. Invalidation SSE fed by in-process polling of the public Projects library plus a response hash (G45) and hashed Core `now` responses (G21) | pytest asserts JSON shapes against the fixture workspace, matching the transcript records; the graph has parent edges only and marks ref edges unavailable with G42; no write routes; no read of owner store files and no import of unexported functions | G04–G06, G45 (transport-only workaround); G42 (MISSING: ref edges unavailable) |
| **W2** Project canvas and Cell panel | Sidebar tree becomes Project/Cell; `/p/:pid` canvas (React Flow + dagre, parent solid / ref dashed); read-only Cell panel (intent, handoff, records, requests, capability refs) | Jest + screenshots: two-Cell fixture renders 1 solid parent edge and a visible "reference edges unavailable (G42)" state; testid regression; damaged records and warnings visible. The dashed ref edges are **blocked on G42** and are added only after Projects publishes them | G09 (read-only wording), **G42 (blocks dashed ref edges)**, G39, G40, G43 |
| **W3** Projects writes | init (with force confirmation), create Cell, record/handoff, link, capability refs, LINK_PENDING reconciliation; uuid5 op_ids | pytest: replaying the same op_id gives the same result; fault injection (read-only `project.db`) reproduces LINK_PENDING and reconciles it (transcript.jsonl steps 18a–18d) | G10, G44 |
| **W4** Request views on new sources | Workflow/Evidence/Conclusion read Core `now` + submit receipts from the Runner ledger + the G20 history read; Governance only for historical scoped requests | Fixture request `sci-…9d99f7`: plan, three submissions, reviews, delivery and disclosure all visible; unscoped requests no longer 404 | **G20 (blocks history)**, G17, G21, G28 |
| **W5** Settings rebuild | Admin actions invoke the Modules Manager's public CLI over the local-operator channel, one `bh-mod` call per action: install, upgrade, configure (Manifest `configuration` form; env_json passed as a transient 0600 argument file, G63), set-enabled, unbind, uninstall, `secret-stdin` + `model-route` + `model-route-check`. Web shows the Manager's result, generation and drift verbatim; an unclear exit is shown as unknown and the Manager status is re-read. `local_manager.py` keeps only the subprocess call: its process lock, release/binding/generation pre-checks, private-file reads and output filtering are removed (D-7). Core settings read-only (doctor, managed-config instructions) until G31/G33. Projects settings through `bh-project`/library only. Operator gating; SubagentLimits panel removed | Fixture walks transcript.jsonl steps 16a–16l; set-enabled while the Hub runs shows the Manager's refusal verbatim; a killed `bh-mod` shows unknown and re-reads status with no retry; no Web-side queue, lock, generation check or config file in the code; no secret in any response or log | G27, G31, G33, G47, G48, G51, G55, G56, G63 |
| **W6** Runner integration | Delete runtime/ledger/provider/subagents/model_config and related code; conversation reads Runner events; Composer sends start/continue/interrupt; Stop / no-progress / HOOK_FAILED banners | Fake Runner on `FunctionModel` (extends transcript.jsonl step 17a with ledger and hooks): block→continue, no progress→ends with request OPEN, HOOK_FAILED→ends, interrupt→OPEN | **O-1, G57, G36, G58**, G14, G23 |
| **W7** Cleanup and docs | Remove remaining dead code and settings; update this roadmap, architecture and tests/README; list removed testids | Full Jest/pytest, then regression on the authorized regression host | G62 |

### 3.1 Phase status

| Phase | Status (2026-12-10) |
|---|---|
| **W1** | **Implemented; isolated Linux regression and loopback staging verified, not production-ready.** Core read side effect G64 is reproduced even for a linked nonexistent Request; real research Projects remain disconnected. Code: `backend/bioharness_web/bff/` and router registration in `app.py`. Earlier fixture: [w1-sandbox-evidence.md](../design/w1-sandbox-evidence.md). |
| W2–W7 | Not started. |

**W1 — what was built.** GET-only routes (architecture §4.2): `/api/ui-preferences` (scan roots, G05, read from the Web-owned file named by `BIOHARNESS_WEB_UI_PREFERENCES`; editing them is W5); Projects `/api/projects` (discover over the scan roots), `/api/projects/locate`, `/api/projects/{root}/manifest|cells|graph|cells/{cid}|cells/{cid}/enter|records/{cid}/{rid}?sha256=` (public library only; graph = `list_cells` nodes + parent edges from `CellManifest.parent_cell_id`, ref edges `unavailable` with G42, nothing derived from `record_refs`); Core `/api/requests/{rid}?root=` (`bioharness-host now --workspace <root> <rid>`, explicit request_id, verbatim answer, response hash for G21, asked only for a request a Cell of that Project owns, G64); Hub `/api/modules/catalog|status|probe|cli-bindings|core-config?workspace=` (owner public reads; D-9 browser-safe projections for CLI bindings and Core config, with the full owner answer hashed before projection; the config file is not opened); invalidation SSE `/api/projects/{root}/stream?request_id=…` (in-process polling of the Projects library and of Core `now` per explicit request_id, hash comparison, invalidation events only, G45/G21).

**W1 — what was tested.** Sandbox (fresh root, fresh venvs, owner clones at the pins, editable installs, `bh-mod` installs of Literature 0.2.2 / **Memory 0.0.6 (temporary fixture only; not acceptance evidence for any formal Memory or BioHarness release)** / Statistics 0.1.1, real HTTP Hub, a real two-Cell Project, a real Core request begun through `bioharness-host`): every W1 endpoint over HTTP against the running backend; SSE invalidations observed after a `bh-project record` and after a Core `science_plan` made outside Web; 405 for write methods, 401 without a token, 403 outside the scan roots. pytest: `tests/backend/test_w1_bff.py` 19 passed (shapes compared with transcript.jsonl steps 02a–02e, 03a, 05f, 07l-hub.list, 07m-*, 10e, 13g, 14d; ref edges unavailable; router has no write method; a guard fails any Web-side open under `.bioharness`; AST checks that only `bioharness_projects.__all__` names and no underscore names are used); `tests/contract/test_w1_real_owners.py` 2 passed with the real owners. Existing suites: `tests/backend` 344 passed / 8 skipped / 2 failed, the same 2 failing on base `6bc7112` (Governance CLI not provisioned; an existing runtime interruption test); `tests/contract` + top-level 20 passed / 79 skipped.

**W1 — remaining unverified.** Formal regression with released Memory; a shared Hub profile with an execution directory; multi-page `tools/list`; Core `now` under Manager Consumer config (W1 passes no `--config`); frontend Jest and browser UI (no UI consumes W1 routes until W2). The prior fixture used Memory 0.0.6, which is not release acceptance evidence. The staging service is API-only and uses a synthetic Project.

**W1 — gaps and review items.** New gap G64 (Core: `now` on a directory without Core state creates it, even if Projects has linked a nonexistent request; Web's `cell_for_request` precheck is not sufficient, so real-data Core reads remain blocked pending a non-initializing owner interface). G42 stays MISSING (ref edges unavailable). The initial concern that Hub `cli-bindings` and `core-config` exposed absolute host paths to ordinary authenticated sessions is resolved by D-9 below; no administrator identity is inferred from ordinary login. The legacy Governance-era routes (`/api/workspaces/{ws}/views/…`, `/api/workspaces/{ws}/stream`, `/api/workspaces/{ws}/modules/manager`) are unchanged and coexist until W4/W6/W7 remove them.

**W1 — D-9 follow-up (2026-12-10, draft):** Hub's two path-bearing management responses now use safe-field browser projections, while their `content_sha256` remains a hash of the complete Hub response. Path-bearing Hub errors are not forwarded; other Hub management/catalogue reads fail closed if they contain absolute host paths. This is a browser presentation/security boundary, not re-validation of Hub configuration. Separate authorized raw-path access is deferred to O-4. G64 remains Core-owned. The follow-up Hub tests include file-URI path leakage and the AST public-owner import guard; Web's Hub responses remain browser projections, not replacements for the owner contract. The isolated Linux follow-up evidence is recorded below; no production acceptance is claimed.

**W1 — isolated Linux review and staging evidence (2026-12-10):** A clean external Python 3.12 environment installed this Web branch plus the public Projects library at `4c214eb`, the public Core Host CLI (package 0.2.1), and the public Governance CLI (package 0.1.3). The complete `tests/backend tests/contract` run finished **431 passed / 8 skipped / 0 failed**; the Governance integration that had failed without its CLI was separately confirmed passing. A W1-focused run passed **21** tests with two real-owner tests initially skipped for missing CLI; after the CLI was available, both real-owner tests passed. Loopback-only, authenticated API staging served a synthetic two-Cell Project: health 200, unauthenticated Projects 401, discovery/cells/graph 200, unlinked Request 404, Hub unconfigured 503 and forbidden write 405. It has no real research Project, no Hub credential, no Runner and no built W2 frontend. A separate synthetic Project deliberately linked a nonexistent Core Request through Projects' public API; a subsequent Web GET created Core `requests/evidence/sessions` directories: **G64 remains MISSING and blocks real-data rollout**. The initial D-9 browser-path projection now also rejects `file://` URIs; the owner stores and contracts were not changed. This is engineering staging verification, not a release, scientific Eval or production acceptance.

Deletion estimate (from Web `f5019a8`, design §5): about 6,660 backend lines (whole files `runtime.py`, `ledger.py`, `model_config.py`, `subagents.py`, `provider.py`, `project_directories.py`; partial cuts in `api.py`, `domain_modules.py`, `inputs.py`, `settings.py`, `core.py`, `stream.py`, `capabilities.py`, `module_bindings.py`); additions of roughly 300 (Projects adapter) + 150 (Runner proxy) + 250 (Settings) lines. Frontend: `BioHarnessModelsSettings.tsx` and `BioHarnessScopePicker.tsx` removed; Composer, DomainModulesPanel, Capabilities, chat/sidebar/workspace bindings slimmed; about 7,200 lines of Workflow/Evidence/Executions/PlanGraph/Conclusion/DomainRenderers kept with new data sources; about 1,200 new lines (`ProjectCanvas`, `CellNode`, `CellPanel`, `ModelRoutesSettings`, `CoreSettings`, `ProjectsSettings`). These are estimates, not acceptance facts.

## 4. Cross-repo gap register (summary)

[gaps.tsv](../design/gaps.tsv) lists 64 needs on the research journey: 36 FOUND, 10 WORKAROUND, 18 MISSING. Re-audit 2026-12-10 against D-8: G31, G42 and G55 moved from WORKAROUND to MISSING (each filled the gap with Web-side logic: writing a Manager-private file, re-deriving Projects' ref edges, Web-side binding-hash bookkeeping); G63 was added as a transport-only WORKAROUND. W1 sandbox verification (2026-12-10) added G64. An isolated real-owner test reproduced the side effect even after the public Projects Cell-link check; G64 is therefore MISSING, not a safe WORKAROUND. The remaining WORKAROUND rows (G07, G10, G17, G21, G28, G39, G43, G44, G45, G63) only compose public calls, pass owner output verbatim or add transport (polling, hashing, SSE invalidation, a transient argument file). The MISSING items, by owner:

| Owner | ID | Gap | Blocks | Minimal ask |
|---|---|---|---|---|
| Projects | G09 | Cell intent (question/purpose/scope) cannot be changed after creation | W2 wording | Ruling O-3: keep immutable, or append-only intent revisions |
| Projects | G40 | T3 record list has no metadata (time, title, handoff flag) | W2 | `saved_at` (optional title/kind) in `RecordRef` or a read view |
| Projects | G42 | No public read of Cell graph edges beyond parent; ref-edge semantics are in the unexported `store.py` `derived_edges` | W2 dashed ref edges | `cell list` with edges, or a read-only graph command, or export `derived_edges` |
| Core or Modules (project-governance) | G20 | No public read of a request's full history (plan history, all submissions with evidence/review, deliveries), including after delivery and for unscoped requests | W4 | Ruling O-2 |
| Core | G33 | No configuration write interface for workspaces not managed by Manager | W5 | Ruling O-5 |
| Modules (Manager) | G31 | No public write path for Core advisor/evidence_roots in managed workspaces (only the Manager-private `user-overrides.toml` + `apply`) | W5 | `bh-mod core-config set/show` with expected-generation |
| Modules (integration) | G14 | `bh begin` cannot take a caller-derived `link_op_id` | W6 | Optional `--link-op-id` (UUID), derived by uuid5 |
| Modules (Hub) | G23 | Failed `tools/call` returns text only, no structured code | W6 | Code in error `_meta`, same shape as `bioharness/unavailable-details` |
| Modules | G26 | Memory 0.1.0/0.1.1 Manifest pins source revisions absent from repository history | W5 fixture | Publish the revisions or fix the Manifest (O-10) |
| Modules (Manager) | G27 | `bh-mod install` failure is opaque (`RuntimeError` only) | W5 | Redacted owner exit code and stderr tail in the JSON error |
| Modules (Manager) | G47 | No list of model routes | W5 | `bh-mod model-route-list` without base_url/key |
| Modules (Manager) | G48 | No route deletion; headers/fallback/options not writable | W5 | `model-route-delete`; field exposure per O-8 |
| Modules (Manager) | G55 | `apply` with unchanged bindings still increments generation | W5 | No generation bump when nothing changed, or a no-op flag |
| Modules (Manager/Hub) | G51 | set-enabled/unbind require stopping the Hub; no drain interface | W5 | Hub management drain (O-6) |
| Modules (shared/model-api) / Runner package | G58 | Candidate Runner needs an MCP client dependency model-api does not declare | W6 | Declare `pydantic-ai-slim[mcp]==2.75.0`; check coexistence with Core `mcp==2.3.0` |
| Runner | G36 | No fact-based no-progress detection | W6 | `stop.no_progress` event and its evidence (architecture §8.4) |
| Runner | G57 | The Runner interface as a whole (events, ledger reads, start/continue/interrupt) | W6 | Architecture §8 contract |

The standing rule in §2.2 applies to every row: until the owner delivers, the affected view shows unavailable (or stays read-only) and names the gap.

## 5. Open rulings

| ID | Question | Options (recommended first) | Affects |
|---|---|---|---|
| O-1 | Where the Runner lives and who owns it | (a) a new UI-less Modules runner package on `routes.chat_agent` + Core MCP + Hub; (b) kept in the Web backend as a separate process; (c) other | W6; how much Web code is deleted |
| O-2 | Public read of full request history (G20) | (a) project-governance adds a read-only `request` view and allows evidence-snapshot reads for unscoped requests; (b) Core Host adds a read-only `show` (CLI, not an MCP tool) | W4 |
| O-3 | Whether Cell intent may be revised (G09) | (a) keep immutable; (b) append-only revision history | W2 wording, W3 |
| O-4 | Source of the "admin" identity | (a) keep the local-operator channel (loopback + separate credential; server console or SSH tunnel only); (b) design a remote admin role with transport security first | W5 |
| O-5 | Write entry for Core managed configuration (G31/G33) | (a) every Web workspace is adopted by Manager first and Manager provides `core-config set`; (b) Core ships its own config-write CLI | W5 |
| O-6 | Who triggers Hub drain/restart (G51) | (a) Hub management provides drain; (b) manual operations, Web only prompts | W5 |
| O-7 | Whether Memory interaction stays in Web (recall/expand read-only inspector) | (a) keep read-only; (b) hand it all to the Runner | W5/W6 |
| O-8 | Whether route headers/fallback/options and route deletion are opened (G48) | Modules decides | W5 |
| O-9 | Ownership of attachment uploads (target directory in the Project, writer) | (a) Runner writes under the Cell workdir `inputs/`; (b) Web keeps an upload endpoint | W6 |
| O-10 | Sandbox fixture uses Memory 0.0.6 (0.1.x revisions unreachable, G26) | Accept as a temporary test fixture only (never acceptance evidence for a formal release), or Modules fixes the Manifest first | All phase fixtures |

## 6. Test-identity rules

1. Keep the existing 665 testids (list in [simulation/web-testids.txt](../design/simulation/web-testids.txt), 270 with the `bh-` prefix) unless their feature is deleted; list every deleted testid in the PR description.
2. Change keys, not names: `bh-project-item-{id}` keys by project_id instead of a Governance scope_id; `bh-tree-scope-{id}` becomes a Cell node keyed by cell_id; `bh-new-subproject-btn-{id}` creates a child Cell; `bh-ask-in-scope-btn-{id}` asks in a Cell; `bh-tree-req-{request_id}` and `bh-open-req-{request_id}` are unchanged.
3. New ids use one prefix family (the `ref` variant of `bh-cell-edge-*` appears only after G42 is resolved; until then the canvas carries the unavailable state): `bh-project-canvas`, `bh-cell-node-{cell_id}`, `bh-cell-edge-{parent|ref}-{src}-{dst}[-{record_id}]`, `bh-cell-panel`, `bh-cell-intent`, `bh-cell-handoff`, `bh-cell-records`, `bh-cell-requests`, `bh-cell-capabilities`, `bh-link-pending-banner`, `bh-stop-no-progress-banner`, `bh-settings-model-routes`, `bh-settings-core`, `bh-settings-projects`.
4. Fixture identity: tests and PR reports that use the sandbox fixture name Memory 0.0.6 as a temporary test fixture. A pass against it is engineering evidence for a phase only; it is not acceptance evidence for a formal Memory or BioHarness release, and it never substitutes for regression on the authorized regression host with released versions.

## 7. Superseded material

- The V2 plan, R3 and R4.1 plans are removed from the working tree (history at `f5019a8`). Their deployment snapshots, test counts and receipts are historical evidence, not current acceptance.
- No longer in Web's scope: the native model/tool loop, direct provider adapters and server-side model configuration, the technical SQLite ledger as a run store, OFF/ON/AUTO delegation and its role presets/limits, Web-executed domain modules (`/modules/literature/run`, `/statistics/report-binding`, `/protein/run`, Memory propose/report-use), project-directory import/create, and Governance scope trees. Their behavioural requirements that still matter (verbatim user text through the Core `prompt` hook, no blind replay, UNKNOWN outcome reconciliation, explicit cancellation semantics, child-tool allowlists, one delegation layer, parent-only Core mutations, no artificial caps) now bind the Runner owner and are restated in the Runner contract (architecture §8).
- The T6 rule that Web would not dispatch `install-stack`/`upgrade`/`configure` until the Manager exposes durable operation receipts is superseded by D-4 and D-7: the Manager is the execution authority and keeps its own operation records; W5 invokes `bh-mod` and shows what it returns. Kept from T6: the separate operator credential on the loopback-only channel, proxy-origin refusal, an abnormal CLI exit shown as unknown (`MANAGER_OUTCOME_UNKNOWN`) followed by a Manager status re-read, no retry or replay, and no automatic Hub restart. Dropped as a second management mechanism: Web-side generation guards and release/binding pre-checks, the Web process lock, owner-private `O_NOFOLLOW` reads, cache clearing on lock and the hash-before-apply skip (former G55 workaround).
- Remaining open items from the old plans that are not Web work any more (S1 explicit provider effort, S5 matched OFF/ON/AUTO utility, Module-owned Memory Curator/source registration/DEEP recall, Literature upstream deployment) belong to the Runner or Module owners and to independent Eval.

## 8. Change control

- This is the only active roadmap. Update it in place; do not create competing TODO lists, duplicate architecture plans or run logs. Phase status, decisions and gap status change here; stable rules change in AGENTS.md; architecture changes in docs/architecture.md.
- A change to D-1…D-8 or to an open ruling's outcome needs the owner's explicit decision, recorded here with its date.
- A Core, Modules, Projects or Runner gap goes to its owner as a minimal ask under the standing rule in §2.2; its status changes in gaps.tsv and §4 only.
- Each phase PR records: source SHA, owner pins used, sandbox acceptance actually run, removed testids, and what remains unverified. Engineering acceptance is not scientific evaluation and not a production deployment; a release switch needs separate owner approval.
- The files under [docs/design/](../design/) are dated design inputs and evidence. web-design.md is reference material only. When this roadmap or the architecture diverges from them by ruling, the roadmap and architecture win; record the divergence here. Divergences recorded 2026-12-10: web-design.md R-1…R-6, its phase plan, open rulings, gap list, endpoint table and Runner contract were removed in favour of §2–§6 here and architecture §4/§8; its Settings write paths now follow D-7.
