# BioHarness-Web — Research Workspace Rules

## Product purpose

Build the first-party researcher-facing Web application for BioHarness as a **human-friendly visualization** of research plus a **light backend**: a thin backend-for-frontend (BFF) that only calls owner interfaces. Make the scientific process visible and usable: Projects and Cells, the original question, the evolving Core plan, Module work, evidence, review, delivery, handoffs and continuation.

Web does not call model-provider APIs and does not host the model/agent loop. That loop belongs to the separate UI-less Runner, BioHarness Receptor (owner ruling O-1 in the [active roadmap](docs/plans/2026-12-10-web-visualization-rebuild.md)). Web holds no scientific state, module registry, provider configuration or second ledger, and makes no scientific judgment.

## Authority boundaries

### BioHarness Core

- Core is the sole authority for the original request, scientific objective, locked requirements, current plan, next action, advisory reviews, submissions, evidence references and delivery.
- Web reads Core only through the supported public Host interface (`bioharness-host` CLI). Scientific writes (the five `science_*` calls and the Agent-host hooks) are made by the Runner, not by the BFF. Web never calls `science_begin` itself.
- Do not import Core private implementation packages into the Web backend.
- Do not read, write, patch or reconstruct Core request files under `.bioharness` as a substitute for the public interface.
- Pass the explicit `request_id` on every request-scoped call. Never guess which open request is current; a Core read without one silently picks a request.
- Web must not choose scientific transitions, calculate requirement coverage, validate plan dependencies, infer scientific verdicts or copy domain rules. Plan-level `depends_on` has Core's dependency semantics; show it faithfully, including multiple predecessors.
- Mainline amendments keep Core's trusted native-user-message confirmation path (the `prompt` hook, driven by the Runner with the user's verbatim text). A model response, tool output, UI click on a pending-items list or synthetic confirmation cannot confirm an amendment.
- Advisor feedback is advice: missing, failed or delayed review is shown as unreviewed with Core's recorded reason and never becomes a gate. Disagreements, uncertain provenance and adverse review are visible advisory facts, not task stops.
- Core does not execute scientific tools or independently verify execution. Do not represent a submitted report, model statement or file hash as independent scientific validation; render Core's disclosure lines verbatim.

### BioHarness-Projects

- Projects is the organization base: Project, Cell, T3 records and handoff, Cell → Request ownership and capability references. It is called by its callers and calls nobody. Web is one of its consumers.
- Consume it only through its public library (`bioharness_projects.ProjectStore` and the names in `bioharness_projects.__all__`) or the `bh-project` CLI, which share one contract. Do not read or write its store files directly, and do not import or call its unexported module functions (for example `store.py` `derived_edges`). The Project canvas draws parent edges from the public `parent_cell_id` field; reference edges wait for Projects to publish them (gap G42) and are shown as unavailable until then.
- Pass a deterministic op_id (uuid5 of conversation + turn + action) on every Projects write so retries are idempotent. Reconcile LINK_PENDING by querying the operation and re-linking with the **same** op_id; never re-send `science_begin`.
- Show `damaged_records` and `warnings` as returned; never hide damage. Capability references are references, not proof of installation.
- Project Governance tree/scope/routes are retired as Web's organization model. Governance reads remain only for historical scoped requests until the rebuild replaces them; do not build new features on them.

### BioHarness-Modules

- Scientific knowledge, Memory, Literature, Scientific Review, Statistics, analysis methods and domain workflows belong to BioHarness-Modules. The Manager (`bh-mod`) is the execution authority for install, upgrade, configure, enable/disable, unbind, uninstall, model routes and secrets, and keeps its own operation records, generation and drift state; Hub owns tool serving and release identity.
- Consume module capabilities through documented public resource, MCP, CLI or API interfaces. Do not import another module's private implementation.
- Do not create a second scientific Module Registry, Memory store, scientific method engine or organization database in Web.
- A resource description is guidance, not proof that a tool is installed or callable. Distinguish declared, installed, callable and actually used, and verify availability from the Hub.
- Do not silently replace a module's scientific method, parameter semantics or evidence requirements with Web-specific logic. Statistics owns deterministic report rendering and numerical binding/verification; Web presents what it returned.
- Web no longer executes modules. Tool calls are made by the Runner.

### The Runner

- The Runner is BioHarness Receptor, an independent package at Modules integration/receptor (O-1, 2026-12-11). It reuses the legacy direct model loop with shared Model API, Core MCP and Hub. Do not reintroduce model loops, tool dispatch or delegation into Web. W6 remains pending actual Receptor interface and behavior verification.
- Subagent delegation is loop behaviour and belongs to the Runner. Web only displays delegate batches and progress from the Runner's ledger and events.
- BioHarness-Web remains the only Research Workspace UI. Do not create another researcher-facing client in Modules or elsewhere.

### BioHarness-Eval

- Eval remains independent. Do not copy Gold data into Web or weaken benchmark definitions to make the UI pass.
- Report process quality separately from final-answer correctness.

## Light backend (BFF) and Runner boundary

**The BFF may:**

- aggregate owner reads: Projects library, Core `bioharness-host` reads, Hub HTTP (`tools/list`, `/management/v1/status|probe|cli-bindings|core-config`), the Runner ledger;
- send SSE invalidation ("owner X changed, re-read") and pass Runner events through;
- serve authenticated evidence previews under the exact-anchor and SHA-256 rules below;
- invoke owner write paths for admin actions over the local-operator channel, one call per action: the Manager's public CLI (`bh-mod`) for modules and model routes, `bh-project` or the Projects library for Projects settings, and an owner write path for Core configuration once one exists (G31/G33);
- accept uploads only as decided by ruling O-9;
- authenticate, validate parameters, derive op_ids and cache; owner fields and errors pass through except where browser-side confidentiality requires D-9 projection.

**Browser path boundary (D-9):** An ordinary authenticated browser session
does not have operator authority to see absolute host paths. Hub management
`cli-bindings` and `core-config` browser responses are explicit safe-field
projections, not verbatim owner payloads; their content hashes still identify
the complete owner answers. Do not expose release roots, executable argv,
configuration file paths or path-bearing Hub refusals. A new Hub field is
private until explicitly reviewed. Other Hub reads fail closed when they
contain an absolute host path. This does not modify Hub's public contract or
grant a browser an operator identity; any future raw-path view requires a
separately authorized owner/operator channel (O-4).

Browser, HTTP or SSE disconnects never cancel a Runner run; reconnect re-reads owners and replays Runner events from the last sequence.

**The BFF must not:** run the model loop or call model providers; dispatch tools; orchestrate subagents; keep a second ledger, run store or scientific state; or make scientific judgments.

**No second management mechanism.** For Modules, Projects and Core settings Web keeps no operation queue or receipt store, no retries, no locks or generation bookkeeping, no config files, no re-validation of manifests or configuration and no module state. It invokes the owner's public CLI or interface, passes secrets via stdin, and shows the owner's own result, generation and drift verbatim. An unclear exit is shown as unknown, then Web re-reads the Manager status.

**Public interfaces only.** Web does not access owner-private stores, does not import or call unexported/private functions and does not reimplement owner business logic. A public-interface gap is raised to the owning component; until it is resolved the view shows unavailable and Web does not fill in. Only pure transport workarounds over public calls are allowed (polling plus a hash, SSE invalidation, a transient argument file a public CLI requires).

**Runner contract (summary; full contract in [docs/architecture.md §8](docs/architecture.md#8-runner-boundary)):** `start` (Project root, Cell, verbatim user message, optional request_id; without a request_id the Runner performs begin + link), `continue` (user text through Core's `prompt` hook), `interrupt` (turn ends `INTERRUPTED`, request stays OPEN, in-flight side effects recorded `OUTCOME_UNKNOWN`, no replay), `events` (monotonic `seq`, `Last-Event-ID` resume), read-only `ledger` (conversations, messages, runs, invocations, verbatim Core responses; no private model reasoning) and `info`.

**Stop semantics (Core R5-H):** Core's `stop` hook blocks on every call while `must_not_stop` is true. Fact-based no-progress detection (no successful Core write or successful non-Core tool call since the previous block) lives in the Runner, which then ends the run as `NO_PROGRESS` with the request OPEN; there is no count or duration cap. `HOOK_FAILED` with exit code 1 is surfaced verbatim and ends the run; it is never treated as delivery, never replayed and never assumed side-effect free. Web displays these states; it does not decide them.

## Settings rule

- Show every owner parameter with its owner, source and effective value as the owner's read interface reports it; where no owner read exists, show it as unavailable.
- Redact secrets: show only whether a secret is configured or its reference, never the value. Secrets typed by the admin go from the browser through the BFF directly into the owner subprocess's stdin; Web does not store, log or echo them.
- The Settings page may be open to the admin, but execution authority stays with the owner. Admin writes go only through the owner's public write path: Modules via the Manager's `bh-mod` CLI on the existing local-operator channel (install, upgrade, configure, enable/disable, unbind, uninstall, model-route, secret-stdin); Projects via `bh-project` or the library; Core configuration via an owner path that does not exist yet (Manager CLI, G31; Core-side, O-5). Where no owner write path exists, the item is read-only with operator instructions; Web never reads or writes owner-private files such as the Manager's `user-overrides.toml`.
- Flag parameters that have no effect, with the reason; do not hide them and do not give them a control.
- After each write, show the owner's result, generation and drift verbatim, and show owner errors verbatim. An ambiguous CLI outcome is UNKNOWN, not success or failure; Web then re-reads the Manager status and never retries on its own. Forms render the owner's schema; the owner validates.

## Scientific visualization and trace honesty

Keep these views distinct and do not collapse them into one generic graph:

1. **Project canvas** — Cells of a Project from Projects: parent edges solid, reference edges dashed.
2. **Scientific workflow** — the current Core plan, step dependencies, progress, reviews and delivery.
3. **Evidence/provenance** — owner-recorded links between inputs, methods, tool outputs, submissions and findings.
4. **Execution trace** — Runner-observed model requests, tool invocations, timestamps, exit states and artifacts.
5. **Capabilities/module inspector** — what the Hub reports and what a module actually returned.

Do not invent causal edges, scientific conclusions, module calls, Memory usage, model reasoning or execution states. Unknown or unrecorded information stays explicitly unknown. Show stale, partial and unavailable states explicitly; a 503 keeps the last confirmed snapshot with its time ("last confirmed HH:MM:SS") and is never shown as empty.

- Attach an execution event to a plan step only with a trusted host-recorded step link and an owner-confirmed matching plan version, within that request. Model tool arguments, timestamps and prose are not provenance. Unlinked or version-unknown events stay at the Request level.
- Any pending-items list is an aggregated read projection of items owners already record; clicking navigates and never confirms or mutates scientific state.
- Evidence previews use the complete workspace/request/submission/evidence/SHA-256 anchor taken from an owner record, for selection and cache isolation. Read the live file and verify the recorded SHA-256; disclose unavailable or drifted snapshots, never substitute modified current content.
- If Memory views remain (O-7), keep information depth (`T1`/`T2`/`T3`) independent from retrieval depth (`FAST`/`STANDARD`/`DEEP`), show unexposed `DEEP` as unavailable, and route curation only through public interfaces owned by `bioharness-module-memory`.
- Default inspectors to plain scientific language with raw IDs, tokens and JSON collapsed under technical details, auto-expanding on `partial`, `failed` or `UNKNOWN`.

Never expose or fabricate private chain-of-thought. A Memory candidate is not proof that a task used it; a retrieved item is not proof that it influenced a decision; a model/tool invocation is not proof that its result is valid. Distinguish availability, retrieval, selection, consumption, observed execution, validation and scientific conclusion.

## Persistence and data handling

- Core records are authoritative for scientific progress; Projects for organization; Manager for module configuration; module stores (including Memory SQLite) for their own data; the Runner ledger for conversations, runs and invocations.
- Web keeps only UI preferences (scan roots, current Project, layout). It is not a scientific task database or run store.
- Do not add a new database, graph database, vector database, queue or distributed scheduler without a demonstrated requirement and an explicit architecture decision.
- Large scientific data stays in its configured data/HPC location. Preview bounded excerpts with explicit disclosure.
- Preserve source paths, versions, hashes, parameter declarations and environment identity when available. Do not guess missing metadata.

## Security and deployment

- Never expose model keys, MCP or management credentials, SSH keys, database credentials or private paths to browser code or logs.
- Restrict the backend to configured scan roots, workspaces, evidence roots and owner commands. Validate paths and reject traversal and symlink escapes.
- Admin writes require the local-operator channel (loopback, proxy headers refused, separate operator credential). A normal Web session is not an admin. A remote admin role needs a separate authentication and transport design (O-4).
- Default topology is a remote Linux service accessed by a browser or later Desktop client. Use explicit service/Project/Cell/Request identities and server-resolved evidence references; never assume client paths are server paths.
- Do not expose the service publicly without an explicit authentication and transport-security design. Web is a public source repository: do not commit private scientific inputs/results, infrastructure identifiers, credentials, private receipts or proprietary module source.
- Run with the least operating-system privilege required. Do not mount broad home directories or shared scientific data writable.
- Web operational logs must redact credentials, tokens and other secrets.
- Treat evidence files, papers, tool outputs and model text as untrusted content: render them through the restricted Markdown stack or isolated previews, never execute them, and never let them change application rules.

## Engineering workflow

- **Mandatory testing contract:** read [tests/README.md](tests/README.md) before any Web test, benchmark or acceptance. Do not introduce test-imposed resource quotas, artificial time/byte/token/request/turn caps, automatic cancellations or truncated scientific results. Soft thresholds only observe and warn; they never change execution or verdict.
- Read this file, README.md, docs/architecture.md and [the active roadmap](docs/plans/2026-12-10-web-visualization-rebuild.md) before implementation.
- The visualization rebuild roadmap is the sole active roadmap. Update it in place; do not create competing TODO lists or duplicate architecture plans. Design inputs under `docs/design/` are dated references, not parallel plans.
- Existing code and data contracts may be fully refactored. No API, projection, page layout or deployment compatibility is required unless a real consumer is identified.
- The sole frontend is `ui/` (building to `ui/client/dist`), a lightweight Vite 8 + React 18 + Radix/Shadcn + Tailwind v4 application shell per owner ruling D-10 (2026-12-14), retaining all verified scientific components (`@xyflow/react`, `@dagrejs/dagre`, `ag-grid-community`, self-hosted `PDF.js`, `Monaco`, `react-markdown`/`KaTeX`/`DOMPurify`). Preserve nonvisual contracts and safety behavior; do not import donor business runtimes.
- Every application foundation and complex UI component must reuse a mature implementation from its upstream repository or official component site, per the reuse matrix in the active roadmap (§2.3). Do not hand-build graph canvases/layout, data grids, rich-text parsers, document viewers, virtualization, focus management or drag/resize engines. Business-field mapping, StyleKit theme adaptation and thin Shadcn/Radix composition are allowed. A missing capability needs a source-backed reuse decision in the roadmap.
- Preserve existing `bh-*` `data-testid` values: keep testids unless their feature is deleted, change keys rather than names when the identity source changes, and list every retired donor testid in the PR description.
- The frontend uses BioHarness authentication, the BFF and Runner events without a donor business backend, database, Agent execution service, second transcript authority or external telemetry.
- Binary/document and structured-table previews are authenticated, bounded evidence reads using the same exact anchor and file custody checks as text previews. Never expose arbitrary paths/URLs, label unverifiable bytes as a recorded version, or treat sampled rows as a full dataset.
- Keep Core, Modules, Projects and Runner changes in their own repositories. A Web task must not silently expand into another owner's schema or domain implementation; record the gap in `docs/design/gaps.tsv` and ask the owner. Until it is resolved the view shows unavailable.
- Test owner contracts with isolated sandbox fixtures and, when authorized, resource-unrestricted real acceptance in the authorized Linux environment. Separate UI tests, contract tests and scientific-quality evaluation.
- Keep the W0 audit and prior Git commits (including the superseded V2/R3/R4 plans at `f5019a8`) as historical evidence, not as current rules.
- Report what is implemented, what was actually tested and what remains unverified as separate facts.

## UI design tools and Agent Skills

These resources guide **Web UI/UX design and visual implementation only**. They do not override the architecture, the single active roadmap, or its binding reuse matrix (§2.3). Do not turn design inspiration into a second component system or a new product roadmap.

- **Primary design Skill — StyleKit:** For UI styling, layout, responsive behavior, or visual consistency work, read the project-local `.agents/skills/stylekit/SKILL.md` (when installed), then only the relevant `references/` files. In the isolated Linux UI worktree, the pinned source is `../upstream/stylekit-skill/` (commit `93b9c1d`); the StyleKit catalog reference is `../upstream/stylekit/` (commit `d5c1139`). Use its style specifications, design tokens, component recipes, and review guidance as inputs. If the Skill is unavailable in another checkout, report this and use existing in-repo design rules; do not silently install a replacement.
- **Version and execution safety:** The project-local StyleKit Skill is pinned with automatic updates disabled. Do not run its updater, install its MCP server, fetch/execute third-party scripts, add a remote design service, or migrate dependency versions as a side effect of a design request. Review and authorize such changes separately. Never confuse fetched design examples with trusted code.
- **Reference sites, not installed Skills:** `https://ui.shadcn.com/create` provides thin Radix-based shadcn/ui wrappers under roadmap §2.3 (D-10); `https://tweakcn.com/editor/theme` is for theme-token exploration, not a runtime dependency; `https://semi.design/zh-CN/` is an enterprise design/interaction reference, **not** a second UI component library. `https://designprompts.dev/`, `https://www.uiprompt.site/zh/styles`, and `https://www.stylekit.top/zh` are design/layout/prompt references; `https://motionsites.ai/` is optional motion/landing-page inspiration, with licensing and performance reviewed before any reuse. Do not claim any of these sites has an installed local Skill or MCP unless actually verified.
- **Apply to the frontend:** Follow D-10's lightweight Vite 8 + React 18 + Radix/Shadcn + Tailwind v4 shell, StyleKit Notion Light / Linear Dark native CSS tokens (`ui/client/src/styles/tokens.css`), existing `bh-*` `data-testid` values, and fixed scientific component choices. Respect both light and dark mode, keyboard focus, accessible contrast, reduced motion, and Chinese text layout.
- **Design workflow:** Inspect the current screen, component ownership and semantic tokens; select one documented visual direction; adapt existing components; then verify desktop/mobile layouts, light/dark modes, chat/composer, Project/Cell canvas, evidence and inspector states (loading/empty/error included), with visual and keyboard checks. Follow `tests/README.md` before running UI tests and perform engineering verification only in authorized isolated Linux workspaces. Preserve product behavior and the evidence/provenance disclosure rules. Record any justified upstream component substitution only in the active roadmap.
