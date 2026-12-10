# Deployment Principles

**Direction (owner ruling, 2026-12-10):** Web is a human-friendly visualization plus a thin BFF over owner interfaces; the model/agent loop moves to a separate UI-less Runner (owner pending O-1). See [the active roadmap](plans/2026-12-10-web-visualization-rebuild.md) and [architecture](architecture.md). The deployed release below still contains the native runtime. Configuration and sections marked **Legacy (W6)** belong to that runtime, to Web-executed domain modules or to the Governance-based views, and are removed by the rebuild phases; **Kept** marks configuration the BFF continues to use.

**Current verified single-release deployment (2026-12-01):** The only active private Web release is c62a52e4dfcf243095f4120ac793309127f3ea3a (Web 0.3.0). It runs as one healthy Docker Compose service at the existing private loopback endpoint, with exactly one active Modules Hub on port 27861. Manager has ten module types, one nonretired installed version each; Governance 0.1.3 and Workspace Hub 0.2.3 replaced the former versions without changing the other eight. No former Web, Governance or Workspace Hub binary release is retained as a rollback deployment; the retired installation records remain only as Manager audit metadata. The existing Web Ledger, provider credentials, scope/request records and mounts were preserved. Verified on the actual service: authenticated metadata, three workspace research-tree reads, Governance owner historical UTF-8 SHA-256, static index HTML and JavaScript SHA-256, singleton process and health checks. The first SPA smoke exposed a stale static directory setting; it was repinned to the only deployed release and verified after recreating the same container. This is an engineering deployment, not real-model scientific Eval, cross-device PPGR access, or a full browser workflow acceptance.

## 1. Deployment shape

BioHarness-Web is a remote-service-first application. A Linux backend is the default; browsers and later Desktop clients connect to its authenticated application API and SSE:

- browser: UI only; no provider credentials or direct access to scientific workspaces;
- Web backend: thin BFF over owner interfaces (Projects library, Core Host CLI reads, Modules Hub HTTP reads, `bh-mod` admin writes on the local-operator channel) and visual projections;
- Runner (separate component, O-1): model calls, Core `science_*` calls and hooks, Hub tool calls and the run ledger;
- Core workspace: authoritative request and scientific progress records;
- Modules and data/HPC: domain-specific capability and scientific data stores.

The backend runs where it can call the owner commands and libraries and read the configured evidence roots. Outbound model-provider connectivity is a Runner requirement; only the legacy native runtime needs it from Web until W6.

## 2. Workspace access

- Bind each Web workspace to an explicit service identity and canonical research workspace. Treat requests and evidence references as workspace-scoped, resolve them on the server, and never interpret a client-local path as a remote path. Different worktrees/machines do not implicitly share Core state.
- Use Core's public Host interface for scientific request state.
- Use Projects (the `bioharness_projects` library or `bh-project`) for Project/Cell organization. Project Governance's public CLI/MCP serves only historical scoped requests (Legacy, replaced in W4).
- Do not mount or expose a broad home directory.
- Configure narrow evidence roots and module work directories.
- Keep large scientific datasets in existing storage/HPC locations.
- Do not allow browser-supplied arbitrary paths to reach the backend filesystem.

A remote compute adapter may use an explicitly configured host/CLI/MCP tool. Web must not become an independent scheduler or copy large datasets between machines by default.

## 3. Credentials

- Model API keys, MCP credentials, SSH keys and other secrets stay on the backend.
- Supply secrets through the deployment environment or an approved secret manager.
- Never commit secrets or include them in model prompts, browser responses or operational traces.
- Redact sensitive command arguments and environment variables before recording tool events.

## 4. Network exposure

Initial deployment is limited to a trusted private network.

Preferred access patterns:

1. loopback-bound service accessed through an SSH tunnel; or
2. authenticated HTTPS reverse proxy on an approved private domain.

Do not expose the application publicly until authentication, TLS, session isolation, workspace isolation and audit behavior have been reviewed.

SSE connections must support reconnect, snapshot resync and stale/disconnected state without changing Core task state. Long model/tool operations are not tied to browser connection lifetime. Reconcile executor job identity and observed outcome after service restart; do not assume cancellation or silently rerun a job.

## 5. Process and filesystem isolation

- Run the backend as a non-root service account.
- Use the narrowest required workspace and tool mounts.
- Mount source datasets read-only unless a documented workflow requires a separate writable output directory.
- Keep generated outputs in explicit project output locations.
- Do not grant arbitrary shell execution to model-generated text.
- Set an explicit process umask of `022` (or `002` when Web and the researchers' SSH accounts deliberately share one group). Ordinary chat uploads, scratch folders and explicitly created project directories/templates are created with the platform default request modes (`0o666` files, `0o777` directories) so that the normal parent ACL and umask apply, as for any file the researcher creates; the umask is therefore the only thing preventing world-writable files. Never run the service with umask `000`. In a container, set it in the entrypoint or service unit (`UMask=0022` for systemd), not only in an interactive shell.
- `BIOHARNESS_WEB_TOOL_ENV` cannot pass `BIOHARNESS_STATE`, `BIOHARNESS_WORKSPACE`, `BIOHARNESS_CONFIG` or any `BIOHARNESS_WEB_*` variable: Core receives its workspace on every call, and one service-wide store would merge every project's Core records. Startup fails with a message naming the refused variable.
- A persisted directory connection that conflicts with the current node identity, its own locator or another workspace is listed as unavailable with a diagnostic (`location_detail` in `/api/meta`) instead of stopping the service. It is never redirected to another folder; reconnecting the folder is an explicit new selection.
- Web stop/restart must not itself rewrite Core or Module scientific records. Verify what happens to in-flight local/remote operations and recover or report unknown outcomes explicitly.

## 6. Desktop

The first Desktop topology is a thin Tauri client connected to the same remote service, with authenticated API/SSE and explicit workspace identity. Packaging is deferred to R4; local sidecar or hybrid operation is optional only if a real need is demonstrated.

## 7. Deployment acceptance

Release approval and remaining acceptance belong to the [sole roadmap](plans/2026-12-10-web-visualization-rebuild.md). Verify the exact candidate build, installed public CLIs, access isolation, evidence roots, private-network access, restart and rollback behavior. Inspect active runs before switching and retain the prior verified release. Source acceptance is not production cutover or scientific-quality validation.

This public source repository must not contain private scientific data, private infrastructure details, credentials or non-public receipts. Keep actual environment configuration and raw audit material in authorized private research/CI locations.

## 8. Service configuration (read side and optional native runtime)

This section documents the configuration of the release at `f5019a8`. The native runtime half is **Legacy (W6)**; the BFF configuration of the rebuild is defined phase by phase in the roadmap.

The service needs Python 3.12+, the built frontend and the public `bioharness-host` and `bioharness-governance` commands installed for the same user (Governance only for historical scoped requests; Legacy, W4). With the native runtime disabled, it reads the configured workspaces and writes no scientific records. With the native runtime enabled, scientific mutations occur only through Core's public commands and explicitly configured Module tools, as described below. Core state must be in the canonical place, `<workspace>/.bioharness`; a workspace where that directory or one of its `requests`, `evidence`, `sessions` subdirectories is missing is reported as having no Core state and Core is not called for it, because the Core CLI would create them. A workspace may not be `/` or the service user's home directory.

| Variable | Meaning |
|---|---|
| `BIOHARNESS_WEB_WORKSPACES` | JSON object mapping existing research workspace ids to actual directories; object entries may set `history_only: true` for historical read/resume without new Core requests. May be empty when SCRATCH_ROOT is configured. |
| `BIOHARNESS_WEB_LOCAL_NODE_ID` | **Legacy (W6)**, removed with `project_directories.py`; Projects replaces directory import. Optional exact local Nexus `node_...` identity, required only when importing a verified locator below. Not a Manager profile name, credential, or additional access grant. |
| `BIOHARNESS_WEB_IMPORT_ROOTS` | **Legacy (W6)**, removed with `project_directories.py`. Optional JSON map of short root IDs to operator-approved canonical **local** directories. Enables authenticated one-level folder selection and minimal new-folder initialization only with the existing native model/ledger and LOCAL_NODE_ID. No arbitrary path API, remote discovery credential or recursive home-directory browse. |
| `BIOHARNESS_WEB_ACCESS_TOKEN` | Private internal API bearer credential and session-signing key. Required (16+ characters). When a Web account is configured, the browser login form never requests this token. |
| `BIOHARNESS_WEB_LOGIN_USERNAME` | Optional local Web account username; configured together with LOGIN_PASSWORD_HASH. Not an OS user or scientific operator role. |
| `BIOHARNESS_WEB_LOGIN_PASSWORD_HASH` | Salted scrypt verifier (`scrypt$16384$8$1$<salt-hex>$<digest-hex>`). Generate offline with `bioharness_web.auth_password.hash_password`. With both account fields set, the old browser token login is disabled; successful login issues a signed 12-hour HttpOnly SameSite=Strict cookie. Existing deployments lacking both variables remain in legacy token mode. |
| `BIOHARNESS_WEB_HOST`, `BIOHARNESS_WEB_PORT` | **Kept.** Default `127.0.0.1:8080`. Keep loopback and reach it through an SSH tunnel or an authenticated HTTPS reverse proxy. |
| `BIOHARNESS_WEB_STATIC_DIR` | **Kept.** Directory of the built adopted frontend (`ui/client/dist`). |
| `BIOHARNESS_WEB_CORE_CLI`, `BIOHARNESS_WEB_GOVERNANCE_CLI` | Core CLI **kept**; Governance CLI **Legacy** (historical scoped requests only, W4). Commands to run; default to the names on PATH. |
| `BIOHARNESS_WEB_POLL_INTERVAL_SECONDS` | Default 5, minimum 1. |
| `BIOHARNESS_WEB_SERVICE_ID`, `BIOHARNESS_WEB_EVIDENCE_PREVIEW_MAX_BYTES` | Optional. |
| `BIOHARNESS_WEB_LITERATURE_CLI`, `_PAPERSEEK_CLI`, `_PAPERSEARCH_CLI`, `_STATISTICS_CLI`, `_PROTEIN_CLI` | **Legacy (W6)**: Web stops executing modules. Optional commands of the legacy (non-Manager) domain-module adapters; default to `bioharness-literature`, `paperseek`, `paper-search`, `bioharness-statistics-report-binding`, `bioharness-protein-methods` on PATH. A workspace with a configured Module Hub uses the Manager's verified CLI bindings instead. |
| `BIOHARNESS_WEB_MAX_UPLOAD_BYTES` | **Legacy**, pending O-9 (upload ownership). Optional soft observation for research-input uploads (positive integer); unset means no threshold. Uploads are enabled only for a workspace whose object form sets `upload_root` (an existing directory inside its `evidence_roots`, not under `.bioharness`). |
| `BIOHARNESS_MODULES_ROOT` | **Legacy (W6)**: the catalogue reads the Hub. Optional legacy module release root read by the module workbench for installed-release metadata; default `~/.local/share/bioharness-modules`. It is not the Manager root. |

**Interactive approved-root selection (Web R4 P2 increment).** Keep the operator-confirmed locator and local node contract below. An operator may additionally enable the existing sidebar's **Connect a project folder** control by configuring, for example:

```sh
BIOHARNESS_WEB_LOCAL_NODE_ID=node_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
BIOHARNESS_WEB_IMPORT_ROOTS='{"lab-projects":"/approved/research-projects"}'
```

This is an example, **not a production configuration or grant**. The parent must be an existing, approved local directory mounted narrowly under the Web service's normal OS identity; the actual Nexus node identity must be verified by the operator. Web does not acquire or receive a Nexus operator key. Remote identification/listing remains Workspace Hub/NexusDock's responsibility and an unmounted remote directory cannot be treated as a local project. Do not approve an entire user home, shared database, Core private state or scratch parent merely to make the picker convenient. No root configured means the picker and mutation endpoints are absent.

The authenticated GET `/api/workspace-directories/roots` and GET `/api/workspace-directories/candidates?root_id=...` return only approved root IDs and visible **immediate** child names, not private absolute server paths, file bodies or arbitrary recursion. POST `/api/workspace-directories/import` or `/create` accepts only `{"root_id":"lab-projects","directory_name":"one-folder"}`; there is no arbitrary source/destination path argument. All operations recheck canonical root/child identity and OS permissions. Import never edits a prior project; missing README/PROJECT_BRIEF/AGENTS are suggestions only. Create explicitly uses an empty non-existing child and exclusive file creation to add only minimal README, PROJECT_BRIEF and AGENTS with **unknown scientific details visibly blank**, no Git/Docker/pipeline/Scope/Request or background execution. Collisions are rejected without overwrite; an interrupted partial initialization is preserved for user inspection, never auto-deleted.

Connections persist as **Web technical location associations in the existing native ledger**, not as a new scientific project registry. Web reuses its current stable node/path-derived `loc-` ID, existing conversation-to-request ID, canonical Core public call and existing shared Modules profile. The approved root must remain configured for access on restart; removing it disables the import routes and makes past connections unavailable but preserves their technical history. Moving/replacing the directory also marks the original identity unavailable; a same-looking replacement is not automatically rebased. The browser must refresh meta before switching to a newly connected ID. File-system inode changes due to remount/replacement are conservative unavailability, **not permission to relink history**. Recovery/migration needs a separately verified operator action. The first release is same-host only; it does not imply Web installation, real project approval, production cutover or scientific validation.

**Operator-mediated same-host project import.** The existing trusted `BIOHARNESS_WEB_WORKSPACES` mapping is still the explicit approved-directory list. An operator first uses Workspace Hub 0.2.3 `workspace_identify` on the authorized node and copies its returned `locator` object into an entry, instead of a path. For example (illustrative node and directory):

```json
{"PPGR":{"locator":{"node_id":"node_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","canonical_path":"/approved/projects/PPGR"}}}
```

The local node must match the explicitly configured `BIOHARNESS_WEB_LOCAL_NODE_ID`; a remote directory is never resolved on this host. The same canonical node/path yields an opaque stable `loc-...` Web route ID (base32 SHA-256 of the pair) and the configured key is its display name. This reuses the existing ledger conversation/workspace/request association, not another project registry. Changing a display name preserves the route; changing the location does not silently redirect history. Keep the old locator entry if historical navigation is required. Existing path-only IDs and `history_only` entries remain unchanged; do not import a second identity for a previously configured directory. Existing default shared Modules Hub can serve this actual directory if it is already inside the Hub's independently authorized execution roots; explicit Module bindings still refer to their actual Web workspace ID. Do not copy Nexus operator credentials into Web.

An imported location stays listed when unavailable; every new Core/owner read and run admission rechecks the exact canonical directory and refuses a missing or redirected path rather than creating it or using another directory. The browser sees a display label and availability, not the private absolute path or Nexus credential. No write-access, mount or remote executor is inferred from directory availability. This is the first same-host import/binding increment; dynamic browser import/create, remote discovery display, mount/dispatch and promotion remain later in the existing R4 lifecycle route. Production deployment changes require separate approval.


The native runtime is off unless all of the following are set; the read side is unaffected.

| Variable | Meaning |
|---|---|
| `BIOHARNESS_WEB_MODEL_BASE_URL`, `BIOHARNESS_WEB_MODEL_API_KEY`, `BIOHARNESS_WEB_MODEL_NAME` | **Legacy (W6)**: model routes belong to Modules model-api and the Runner. An OpenAI-compatible chat-completions endpoint called directly by the backend. The model needs tool calling and streaming; usable input capacity is route-specific, not a fixed character requirement. |
| `BIOHARNESS_WEB_MODEL_WINDOWS` | **Legacy (W6).** Optional reviewed JSON mapping of exact endpoint (without trailing slash) + `\|` + model to physical capacity metadata. Example **fixture only**: `{"https://gateway.example/v1\|alias":{"shared_context_tokens":128000,"output_tokens":32000,"source":"reviewed route documentation"}}`. Use `input_tokens` for a verified independent input limit, `shared_context_tokens` only where input/output share a window, and `output_tokens` for the verified physical output maximum. Omit unknown values. Default empty means unknown; this affects automatic compaction timing, not total task tokens or output configuration. |
| `BIOHARNESS_WEB_LEDGER` | **Legacy (W6)**: the run ledger belongs to the Runner. Absolute path of the technical SQLite ledger, in a directory only the service user can read. It holds conversation text and observed tool traffic; keep it out of the repository and out of the workspace. |
| `BIOHARNESS_WEB_MCP_SERVERS` | **Legacy (W6)**: tool dispatch belongs to the Runner. Independent stdio MCP routes; remain available alongside a Hub unless explicitly superseded. JSON object `{"name": ["command", "arg", ...]}` of stdio MCP servers whose tools the model may call; `{workspace}` in an argument is replaced by the workspace directory. |
| `BIOHARNESS_WEB_LOCAL_MANAGER_FILE` | **Kept** and extended in W5 (admin writes through `bh-mod`). Optional owner-private JSON allowlist for a separate loopback single-operator Web service. Disabled by default. See T6 below. |
| `BIOHARNESS_WEB_MODULE_HUBS` | **Kept** for Hub reads. Optional operator-owned workspace id to fixed loopback HTTP Hub and owner-private external token-file map. Existing explicit workspace override; independent external MCP routes remain available. |
| `BIOHARNESS_WEB_SCRATCH_ROOT` | **Legacy (W6)**: ordinary chat runs in the Runner. Existing independent ordinary directory; enables ordinary chat as the default UI route. Core rules and authorized tools are available before allocation. A folder is allocated on first file use or scientific intake through the existing Core mainline. Keep Web and SSH access under the same authorized user/group; normal parent ACL and umask apply. |
| `BIOHARNESS_WEB_DEFAULT_MODULE_HUB` | **Kept** for Hub reads. Optional JSON object with `url`, `token_file`, `manager_workspace_id`, `management_token_file`, `node_id`. One existing shared profile for authorized execution directories, not a project registration operation. Requires the matching Modules Hub execution-context implementation and its operator-configured roots. |
| `BIOHARNESS_WEB_MANAGED_STDIO_SERVERS` | **Legacy (W6).** Comma-separated names of existing managed stdio routes explicitly superseded by a Hub. These alone are hidden when a Hub is selected. No silent fallback. |
| `BIOHARNESS_WEB_CORE_CALL_TIMEOUT_SECONDS` | **Legacy (W6)**: concerns runtime mutating calls. Optional soft observation only; default unset. It never stops a Core call. A mutating call waits for the advisor's terminal status (Core has no review deadline; any limit lives in the owner model route). |
| `BIOHARNESS_WEB_SUBAGENTS_ENABLED` | **Legacy (W6)**: delegation belongs to the Runner. Optional, `0` (default) or `1`: the service-level native Subagent switch. A run still chooses OFF/ON/AUTO; an API request without a `subagents` object runs with OFF. |
| `BIOHARNESS_WEB_SUBAGENT_EFFORTS` | **Legacy (W6).** Optional reviewed JSON `{"<endpoint>|<model>": ["low", "high"]}` of verified explicit reasoning efforts; empty offers inherit/default only. |
| `BIOHARNESS_WEB_SUBAGENT_TOKEN_BUDGET`, `BIOHARNESS_WEB_SUBAGENT_TIMEOUT_SECONDS` | **Legacy (W6).** Optional soft observations only (see Native Subagent below); they never stop work. |
| `BIOHARNESS_WEB_TOOL_ENV` | Optional. Comma-separated names of environment variables that Core and the MCP servers receive (for example a proxy the in-process review route needs). Nothing else of the service environment reaches them. Use `api_key_file` in the review model route rather than `api_key_env`, so no provider key has to be passed here. |

### Scientific Review in the Core environment (0.9.0, in-process)

Web calls the public `bioharness-host` (BIOHARNESS_WEB_CORE_CLI). Since Modules Scientific Review 0.9.0 the reviewer runs inside that Core process; there is no reviewer worker, Hub `/advisor/v1` hop or CodeArts CLI. The operator therefore prepares **Core's own Python environment**, not Web's:

1. Install Core (`bioharness` 0.2.1 or later main) with its `mcp` extra.
2. Install `bioharness-model-api` 0.2.0 with its locked dependencies (from `shared/model-api/uv.lock`: `uv export --frozen --no-dev --all-extras --no-emit-project`, then `pip install --require-hashes`), then `bioharness-module-scientific-review` 0.9.0 without dependencies. `pydantic-ai-slim` is pinned to 2.75.0, the same version as Web.
3. With the Module Manager: write the owner route with `bh-mod model-route review ...` (default file `~/software/BioHarness-Installed/config/model-routes.toml`, override `BIOHARNESS_MODEL_ROUTES`; 0700 directory, 0600 file, outside any workspace), check it with `bh-mod model-route-check`, and bind the reviewer with an advisor binding of `transport = "in-process"`. Manager renders `[advisor] factory = "bioharness_modules.scientific_review:build_advisor"` with only the route name, routes file, optional trace directory and reviewer identity.
4. Retries and limits are route settings chosen by the owner (`[routes.review.limits]`: e.g. `max_retries`, `output_retries`), not Web settings. Web sends no review timeout, retry count or output cap.

**Which Core config is used (legacy, `f5019a8`; Web-side verification removed in W5 under roadmap D-7/D-8).** A research directory's own `.bioharness/config.toml` stays authoritative. When it has none and its Hub entry carries a Manager credential, Web reads the Consumer's `GET /management/v1/core-config` reference, verifies workspace identity, canonical path, owner, 0600-style mode and SHA-256, and passes `--config=<path>` to every Core call, hook, MCP listing, `science_now` read and `doctor`. This is how the bound modules' `[[resources]]` and the in-process `[advisor]` reach Core for scratch chats and imported directories under a Consumer Profile. If the reference cannot be verified, Core runs with its defaults (review recorded as 未评审), which never stops research.

**Review outcomes in the UI.** Core records each stage (intake, plan, step, delivery) as REVIEWED with a verdict, or UNREVIEWED with a classified reason such as `advisor failed: ReviewServiceUnavailable`, `ReviewRateLimited`, `ReviewOutputInvalid` or `ReviewConfigError`. The Workflow view shows each step's state from Core's progress, the Executions view shows the review recorded in each observed Core call output, and the Conclusion shows Core's disclosure line. Delivery proceeds either way.

**Legacy worker path.** `BIOHARNESS_ADVISOR_BINDINGS` is still passed to the trusted Core executable alone, for an operator who keeps a 0.6.7/0.7.x reviewer worker behind the Hub `/advisor/v1` bridge. The in-process 0.9.0 reviewer does not use it; it can be dropped once no deployment uses the worker path.

### Shared Modules Hub (P5 candidate; not yet a production deployment)

Use the Manager/Hub installed outside both source repositories under the host's fixed installation root. Each configured Web workspace must be reconciled by the operator with its actual Manager binding and an independently bound stateful HTTP Hub. The Web process does not install packages, open the Manager catalog, launch Memory directly, or change workspace bindings. For example (placeholder values, no real credentials):

~~~json
{"pilot":{"url":"http://127.0.0.1:18781/mcp","token_file":"/run/secrets/pilot-hub-token"}}
~~~

For the verified Manager view and exact workspace identity, use the same entry with both manager_workspace_id (the actual bh-mod status workspace_id, not the browser alias) and management_token_file. The separate owner-private status token must differ from the MCP and Advisor credentials. For example:

~~~json
{"pilot":{"url":"http://127.0.0.1:18781/mcp","token_file":"/run/secrets/pilot-hub-token","manager_workspace_id":"workspace-id-from-manager","management_token_file":"/run/secrets/pilot-management-token"}}
~~~

The Modules Hub candidate supports this read-only view on its existing listener (GET /management/v1/status and /management/v1/probe). Explicit probe shares the same Hub worker pool; no duplicate directory scan or second Memory process. Web validates the Manager workspace identity, pins the Hub generation from native MCP list metadata, and retains exact successful invocation identity in the technical ledger; it does not reconstruct identity from tool names or emit it as scientific proof. If the view is unavailable, show unknown rather than substituting old local installs. The original two-field configuration remains a legacy transport-only compatibility path, not full verified Manager integration.

Binding changes currently remain host operator actions. Read actual generation from Manager, confirm all external Agent, Web and independent Core consumers have drained, stop the selected Hub, then use the existing bh-mod set-enabled or generation-guarded rollback (see Modules integration README). Web never passes a browser/model path to Manager, edits TOML or runs arbitrary management commands. Restart/reconnect at the deliberate session boundary. No live mutation endpoint is exposed because Web does not own the other consumers.

**Legacy (W4/W6):** managed Governance views use the existing read-only MCP tools (full bounded owner JSON rather than the model excerpt). The same private management credential reads GET /management/v1/cli-bindings for fixed local public CLI contributions. Web verifies workspace/generation, unique action binding, exact same absolute release paths, UID and executable/script SHA-256; it uses existing domain CLI argument builders and runner, never a generic remote execution endpoint. Only the selected CLI-only release roots and interpreter are mounted read-only; do not mount the whole installation root or follow current. Raw launch prefixes and paths remain backend-only. If the route or mount cannot be verified, do not silently fall back to legacy CLI. For Literature, independently configured upstream provider availability is still required.

Mount a dedicated client-only credential directory with owner equal to the container runtime UID, mode 0700 and 0600 files, read-only at its actual absolute path. Include only the selected Hub/management/Advisor client references and tokens. The existing BIOHARNESS_ADVISOR_BINDINGS environment reference is passed to the trusted Core CLI alone, not general module subprocesses. The P1 bridge checks the parent directory as well as the file; individually mounted files under an automatically created root-owned parent are not sufficient. Keep the host Reviewer worker and its configuration off the container. For the legacy worker path only, use the thin pinned bridge distribution in the Core environment, not a Reviewer package injection; the 0.9.0 reviewer is instead installed into the Core environment as described in "Scientific Review in the Core environment" above, and the container then needs read access to the owner model-routes file and its key file at their actual paths (both owner-private, outside workspaces). Verify the actual interpreter is not group/other-writable. A byte-identical hardened interpreter copy under the isolated CI root passed container verification; do not silently change permissions of a shared production interpreter.

Set this JSON as BIOHARNESS_WEB_MODULE_HUBS. The explicitly mounted token file must be owned by the Web process UID, readable only by its owner, regular, and outside all configured workspace/evidence roots. The endpoint must be the literal loopback /mcp URL, not browser-selected. Explicit overrides retain distinct service identities and credentials; a default shared profile uses one identity. The operator must check the endpoint/token pair against the actual Manager binding and verify canonical local paths and authorized execution roots. Do not mount the full module root, home directory, container socket or an additional Memory ledger. In a host-network container, mount only the required private client token file read-only and preserve the UID/path mapping. Credentials are loaded at service startup; rotate/restart at a deliberate session boundary. Current production container and legacy paths are unchanged.

**Legacy (W6):** the stateful MCP SDK session is pinned for each native run and shared by its parent/delegates. A restarted/replaced Hub at the same endpoint does not become the old session. Tool contracts are checked before calls; delegate read-only annotations and reviewed fingerprints remain mandatory. New runs rediscover the selected binding. Interactive capability reads are independent fresh sessions; HTTP discovery proves neither physical installation nor scientific use. No implicit fallback from an unavailable managed Hub to old stdio workers. Existing explicit non-MCP CLI adapters and Core's public Host CLI/Advisor remain unchanged in this candidate; their binding/status and container reconciliation are still pending. This is an engineering transport candidate, not a permission to cut over production.

**Legacy (W6):** with the runtime on, the service keeps the technical ledger and server-side model settings outside scientific records. Saved provider settings are stored in `model_config.json` alongside the ledger (mode 0600); keep both in the private writable state directory. The service changes the workspace only through Core's public commands, exactly as an Agent host does. A configured MCP tool writes whatever that module writes: configure only modules whose behaviour in the workspace you accept. Stopping the service interrupts runs in progress; their requests stay recoverable in Core.

A new workspace needs Core state before its read views work: run `bioharness-host init` in it (writes only the optional `config.toml`) and then `bioharness-host doctor`, or start the first question from Web, which creates `.bioharness/{requests,evidence,sessions}` through Core. Without a model the service still serves the read side; tests and local trials use the scripted OpenAI-compatible stand-in `tests/support/fake_openai.py` as `BIOHARNESS_WEB_MODEL_BASE_URL`. Unset proxy variables (`http_proxy`, `HTTPS_PROXY`, `ALL_PROXY`, ...) or set `NO_PROXY=127.0.0.1,localhost` when the model endpoint or Module Hub is on loopback.

Start it with `python -m bioharness_web`. Configured directories are replaced by `$WORKSPACE` and `$EVIDENCE_ROOT_n` in responses. A recorded evidence file outside them is shown by file name only (`$OUTSIDE_CONFIGURED_ROOTS/name`) and cannot be previewed. Free text written by a model or a tool (summaries, instructions) and the content of a previewed evidence file are shown as recorded and are not scanned for paths. Core state of any workspace is never previewed, even when it lies under a configured evidence root. The single shared token is adequate for one trusted operator on a private network, not for multiple users: it does not expire, sign-in attempts are not rate limited, and the session cookie is marked Secure only when the service itself sees HTTPS (run it behind the proxy with forwarded-scheme support, or keep it on loopback). The Core and Governance commands are started with a reduced environment and never receive the token.

**Recorded historical text (Governance 0.1.3 and later, opt-in) — Legacy (W4), scoped requests only; unscoped history waits for G20.** The evidence view now has a
separate, authenticated GET \`/api/workspaces/{id}/evidence-history\` with the *same exact*
\`request_id\`, 1-based \`submission_index\`, \`evidence_id\` and \`sha256\` query anchor as
the existing preview. The user must request it explicitly in the Evidence detail panel;
Web calls the already-installed public Project Governance \`governance_evidence\`
\`include_content=true\` (or public CLI \`--include-content\`) using the verified actual
workspace. Governance itself reads the existing Core snapshot; Web never opens Core
private state, copies an old response into its Ledger or replays Core work. The result
can be \`AVAILABLE\`, \`NOT_SNAPSHOTTED\`, \`UNAVAILABLE\`, \`MISMATCH\`,
\`UNSUPPORTED_FORMAT\` or \`TOO_LARGE\`. Web independently checks that any returned
UTF-8 bytes hash to the exact recorded SHA; any invalid owner response fails closed.
The displayed saved text is *not* the live/current-file preview; a changed current
file must not replace the saved version, and any snapshot content identity is not
independent scientific verification. The route is no-store and does not accept
an arbitrary filesystem path. An older Governance installation that does not
support the explicit option remains unavailable, never a silent live-file fallback.
The operator must separately install/enable the tested Governance release before
claiming live historical-content availability; this source change is not production
activation.
 The V1 container files were removed with the PostgreSQL service. The private managed deployment below uses a pinned base image and read-only installed-release mounts; it is not a published portable application image.

The authorized private deployment described below supersedes this document's former planning-only/no-deployment status; it does not authorize public exposure or imply scientific acceptance.

### Native Subagent (optional, experimental) — Legacy (W6)

> **Legacy.** Subagent delegation is loop behaviour and belongs to the Runner (ruling 2026-12-10). Web only displays delegate batches and progress from the Runner's ledger/events. This section describes the release at `f5019a8` and is removed in W6, including `BIOHARNESS_WEB_SUBAGENT_TOOLS`.

Historical 2026-11-30 note: the then-private Web service ran source bb9a427, which is no longer deployed. The current verified source is c62a52e4dfcf243095f4120ac793309127f3ea3a. On 2026-11-30, the service-level Subagent switch was enabled by the operator in private deployment configuration (the immutable Web source is still bb9a427), with an exact-contract allowlist of four read-only Project Governance tools: governance_tree, governance_context, governance_routes and governance_evidence. The authenticated API now reports OFF/ON/AUTO and defaults to AUTO; the unverified Memory tools are not delegated. Model selection currently offers one configured parent/child route, with inherit/default effort only; explicit low/high and real scientific use remain unverified. OFF continues to override delegation; a live model request was not started during this configuration switch. Historical Settings fields for request/token/time/output/children/concurrency are advisory telemetry and soft warnings only in the deployed Web source; they never reject requests, terminate research or limit scientific output. Web must not send artificial provider max_tokens, max_completion_tokens or max_output_tokens. Unknown gateway capacity must not be guessed. Automatic context compaction defaults to an adjustable 500000-token trigger and may be disabled; it creates recoverable derived model context, not a replacement for the complete Ledger/source records. Provider-native errors, source identity, Core authority and user cancellation are distinct from resource thresholds. Any future source deployment must be explicitly revalidated.

Large tool returns keep their complete redacted recorded content in the existing technical Ledger. When the pending context estimate exceeds the compaction trigger, the Web host may replace an observed tool return in model context with its exact run/operation/SHA-256 reference, not delete the original. The host read tool read_recorded_tool_return uses owner-checked selectors and pageable JSON excerpts (default page size 4000 characters, selectable per read; no cap on the underlying record). A child can only read its own records in its current run. The parent can read owned records across runs of the same conversation. This does not independently validate source data or authorize new execution. Original scientific files stay at their configured data locations.

\`BIOHARNESS_WEB_SUBAGENT_TOOLS\` is a trusted JSON object mapping configured \`server/tool\` identifiers to the SHA-256 of the reviewed tool name, description, canonical input schema and explicit read-only/destructive annotations (see \`subagents.fingerprint\`). Older hashes must be reviewed and regenerated. Delegates reject contradictory declarations and recheck the reviewed contract in the actual MCP calling session. Review the actual installed tool and its version/behavior before allowlisting; matching contracts alone do not prove read-only behavior. No Core mutation, recursive delegation, unconfigured tool or arbitrary write access is granted. Do not set these values from untrusted model input. Keep model/provider credentials server-side. Child reports are candidate observations in the existing execution ledger, not independent scientific evidence; the parent reviews sources and submits through Core. This flag is separate from future optional external research modules.

## 9. Managed private deployment and operations

Web remains an independent component: its installed wheel, isolated Python environment and built frontend live in an immutable release directory outside Git worktrees. The deployment pins the existing Core and Governance public CLI releases separately. It neither installs Web into Core's environment nor imports Core private implementation.

The private Compose service runs as the owning non-root user, with a read-only root filesystem and release/runtime mounts, only the explicitly configured scientific workspaces and Web ledger writable, no Docker socket and no broad home mount. Its application listens on host loopback; access is through an authorized SSH tunnel. The model endpoint is called server-side. No provider key is sent to the browser or Core/Module subprocess environment.

- `settings.env`: explicit service/workspace ids, pinned CLI paths, model route/name, frontend and ledger locations.
- `secrets.env`: the existing service access token mechanism and provider key, readable only by the owner (mode 0600), never committed or copied into logs/chat.
- `compose.yaml`: pinned base image, installed runtime/release mounts, health check, bounded container logs and restart policy.
- Release manifest: exact Web/Core/Governance identities, runtime/build versions and frontend hashes. Keep the wheel and the prior release needed for rollback.

These are operator-owned deployment files, not a second project configuration/permission system. No authentication feature or scientific gate is added. The configured workspaces remain explicit browser choices; selection is never guessed.

Run operations against the **Web** descriptor, not a legacy Core HTTP or V1 PostgreSQL descriptor:

```bash
docker compose -f "/private/deployment/compose.yaml" up -d --no-build --pull never
docker compose -f "/private/deployment/compose.yaml" ps
docker compose -f "/private/deployment/compose.yaml" restart web
docker compose -f "/private/deployment/compose.yaml" stop web
```

Stop/restart affects Web only. Before changing a release, inspect active runs; interruption is not scientific cancellation and unknown operations must be reconciled, not replayed. To roll back, stop Web and select a previously verified Web release in the descriptor/settings, then start it and re-read Core. If no compatible verified release is available, stop Web while leaving the installed Core, Modules and their records unchanged. Do not automatically restore a Core-state backup over newer scientific work.

Deployment smoke checks use public reads and do not create synthetic questions in formal scientific workspaces. The separate isolated test workspace remains the place for mutating synthetic acceptance. Historical delivered **unscoped** requests have no public enumeration API: an empty open/tree list does not mean those records were deleted; open them by an explicitly supplied request_id.

Historical private deployment and restart smoke checks are preserved in the prior roadmap and private receipts. The adopted frontend has passed source/isolated acceptance, not a replacement-deployment smoke check.

The retained current Core/Governance/runtime contract, scripted provider, fixture MCP and browser regression tests are not obsolete scripts. One-off CI drivers and source snapshots may be archived after retaining source identities, logs, screenshots, result JSON, ledgers and evidence. Rebuildable test environments/caches may then be removed after ownership and active-process/mount checks. Never use global Docker prune or remove shared images merely to tidy this deployment.


### T6 local Manager UI (isolated candidate, not the production Docker service)

The standard remote/shared Web deployment remains a consumer, not a privileged Manager. Only an explicitly trusted local single operator may opt in using an existing owner-private JSON file **and a separate operator-token file (0600, at least 32 bytes, different from the Web access token)** outside source and research roots. The optional manager startup/configuration failure degrades only its own API (503), never the scientific Web. The Web process must run as the Manager owner and bind loopback; do not expose this service through a shared/public reverse proxy. Same-UID roots do not provide isolation from each other. No extra Manager service, registry, credentials database or scientific tool is installed. For example, in a **separate authorized test owner** (placeholder paths):

```json
{
  "targets": [
    {
      "id": "shared", "scope": "public", "writable": false,
      "root": "/owner-private/shared-manager",
      "node": "local-owner",
      "cli": "/owner-private/manager-venv/bin/bh-mod",
      "consumers": [{"id": "web", "role": "consumer"}]
    },
    {
      "id": "personal", "scope": "personal", "writable": true,
      "root": "/owner-private/personal-manager",
      "node": "local-owner",
      "cli": "/owner-private/manager-venv/bin/bh-mod",
      "consumers": [{"id": "codex", "role": "consumer", "deployment": "/owner-private/config/codex-hub.json"}]
    }
  ]
}
```

Set `BIOHARNESS_WEB_LOCAL_MANAGER_FILE` to the private JSON path and `BIOHARNESS_WEB_LOCAL_MANAGER_OPERATOR_TOKEN_FILE` to the independent private token file. Treat this token as a privileged local credential; never commit, log or place it in a URL, model context or browser storage. The operator enters it into the existing Settings panel for each browser session; it is sent only to the loopback service in a nonpersistent header, and the panel can be locked. A regular Web login only grants ordinary application access, **not** management access. Proxy-origin and non-loopback requests are refused. These restrictions are for the single-operator local service; do not expose its HTTP endpoint on a shared reverse proxy or assume this is multi-user RBAC. With missing/invalid local Manager files the local management API reports unavailable while the research Web continues normally.

Use the actual installed Manager executable (not a PATH lookup or symlink), existing root and existing technical profiles. Root/profile directories must be owner-private; the actual executable must be owner-controlled and verified. Config values, file paths and credentials never appear in the browser; configuration inspection reports declared fields and whether they are stored. The operator uses the existing `bh-mod` CLI directly for `install-stack`, `upgrade`, `configure`, `apply`, `secret-stdin` and credential rotation. At `f5019a8` these operations are not dispatched by Web; only current-generation `set-enabled` / `unbind` and version-checked logical `uninstall` are exposed as short synchronous actions in the operator UI. The 2026-12-10 rulings open Settings to the admin through `bh-mod` on this same channel, with execution authority staying in the Manager (roadmap D-4, D-7): rebuild phase W5 invokes `install`, `upgrade`, `configure`, `show-config`, `set-enabled`, `unbind`, `uninstall`, `model-route`/`model-route-check` and `secret-stdin` (secret via stdin only) once per admin action and shows the Manager's result, generation and drift verbatim. It keeps the operator credential and the UNKNOWN-outcome and re-read rules below, and removes the Web-side generation guard, process lock, release/binding pre-checks and private-file reads described here for `f5019a8`. The confirmation checkbox is operator intent, not a Hub drain verification. Drain/stop relevant consumers through existing authorized procedures; never auto-restart Hub, replay a mutation or infer tool liveness from stored bindings. Manager locks, checks and logical retirement remain authoritative. A successful Manager operation requires independent live Hub discovery to confirm callable tools.

For short Web CLI mutations, an abnormal CLI exit is **MANAGER_OUTCOME_UNKNOWN**, never a proof of zero side effects or a safe retry. Refresh status and use the existing owner CLI before retrying. Locking the management panel clears its private query and mutation caches, and invalid operator secrets are not retained as valid sessions. At `f5019a8` owner-private credential/config files are opened with O_NOFOLLOW + fstat (Web's own operator files stay so; reads of Manager-private files are removed in W5); operator token rotation requires a service restart.
