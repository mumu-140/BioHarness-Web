# BioHarness-Modules 可调参数盘点（main @ 93822d2）

数据来源：本地克隆 `<modules-repo>`（只读，未修改，`git status` 干净）。范围包括 `shared/model-api`、`integration/`（含 `process-advisor`）和 `packages/` 下所有已实现的包，并核对了每个包最新版本的 Manifest。

- 明细表：`parameters/modules.tsv`，348 行，14 列，tab 分隔，首行为表头。
- 生成方式：`rows/*.txt` 是人工整理的原始行，`build_tsv.py` 负责合并、校验枚举值、规范化组件名，并在 notes 前加标签。另外用一个脚本逐行检查 `consumed_at` 指向的文件是否存在、行号是否在范围内、该行 ±3 行内是否出现参数名；不一致的行已经修正。
- notes 中的标签含义：
  - `[CAP]` / `[LIMIT]`：数量或大小上限 / 时间限制。
  - `[SHOULD_BE_CONFIGURABLE]`：目前写死，建议改为可配置。
  - `[ISSUE]`：实现与声明不一致、死常量或文档过期。
- 列取值说明：
  - `apply`：`hot` 指运行中重新读取即生效；`restart` 指需要重启进程，或 Hub 在会话边界重连；`per_call` 指每次调用 / 每次 CLI 执行时读取。
  - `scope`：在任务给定的枚举之外，另加了 `per_run`（一次科学运行的参数，仅 genome-web-tf 用到）。

**未盘点（PLANNED / RETIRED，无实现代码）**：`autoscientists`（PLANNED）、`kosmos`（PLANNED）、`pydantic-ai`（PLANNED）、`research-swarm`（PLANNED，只有组织规划；执行后端是独立的 `bh-mod-swarm-legion`，已盘点）、`scientific-review-external`（只有参考和候选设计）、`research-workspace`（RETIRED_RESERVATION）。

**已盘点但不可运行或未部署**：
- `sequence`：SOURCE_ARCHIVED，`declare()` 直接抛 NOT_IMPLEMENTED，无可调项。
- `genome-web-tf`：NOT_RUNNABLE 参考实现。
- `dapseq`：SOURCE_HANDOFF_ONLY。
- `paperqa2`：默认禁用，未注册。
- `bh-mod-bioharness-environment-hub` 0.1.1 和 Team 0.1.2：PR #134 中的候选版本，尚未用于生产。

---

## 1. 计数

### 1.1 按组件 × kind

| 组件 | 合计 | config_key | env | cli_flag | manifest_config | constant_hardcoded | call_input |
|---|---|---|---|---|---|---|---|
| shared:model-api | 33 | 24 | 2 | 0 | 0 | 6 | 1 |
| integration:bh-mod（Manager） | 33 | 4 | 2 | 22 | 1 | 4 | 0 |
| integration:contracts（Deployment/Binding/Manifest 契约） | 28 | 24 | 2 | 1 | 1 | 0 | 0 |
| integration:process-advisor | 7 | 2 | 3 | 0 | 0 | 2 | 0 |
| integration:bh-hub | 13 | 0 | 0 | 6 | 0 | 4 | 3 |
| integration:bh（0.4.1 消费 CLI） | 6 | 0 | 0 | 5 | 0 | 1 | 0 |
| integration:unified_http | 15 | 0 | 11 | 0 | 0 | 4 | 0 |
| memory（含 curator/init/source-registration/evaluation） | 49 | 4 | 2 | 14 | 9 | 11 | 9 |
| literature（含 CLI） | 31 | 10 | 1 | 3 | 3 | 7 | 7 |
| knowledge（含 CLI） | 22 | 10 | 0 | 1 | 2 | 3 | 6 |
| document-parser | 13 | 0 | 3 | 6 | 0 | 4 | 0 |
| web-hub（含 firecrawl） | 13 | 3 | 0 | 0 | 3 | 5 | 2 |
| workspace-hub | 11 | 0 | 0 | 0 | 4 | 4 | 3 |
| bh-mod-bioharness-tooluniverse | 10 | 4 | 0 | 0 | 1 | 3 | 2 |
| bh-mod-swarm-legion（含 installer） | 14 | 6 | 0 | 1 | 4 | 2 | 1 |
| bh-mod-bioharness-team-togospace（含 runtime） | 12 | 3 | 1 | 0 | 5 | 1 | 2 |
| bh-mod-bioharness-environment-hub | 9 | 3 | 1 | 0 | 3 | 0 | 2 |
| project-governance | 7 | 0 | 0 | 5 | 1 | 1 | 0 |
| scientific-review | 8 | 2 | 1 | 0 | 3 | 2 | 0 |
| statistics | 2 | 0 | 0 | 1 | 0 | 1 | 0 |
| protein-methods | 3 | 1 | 0 | 1 | 0 | 1 | 0 |
| paperqa2 | 5 | 2 | 0 | 0 | 0 | 2 | 1 |
| genome-web-tf | 2 | 1 | 0 | 0 | 0 | 0 | 1 |
| dapseq | 1 | 1 | 0 | 0 | 0 | 0 | 0 |
| sequence | 1 | 0 | 0 | 0 | 0 | 1 | 0 |
| **合计** | **348** | **104** | **29** | **66** | **40** | **69** | **40** |

### 1.2 按 scope（以及 kind × scope）

| scope | 行数 | 说明 |
|---|---|---|
| deployment_admin | 272 | Manager owner 或部署管理员：所有私有配置文件、env、安装/绑定 CLI 和硬编码常量 |
| per_call | 49 | MCP 工具入参、单次 CLI 参数 |
| user | 10 | 只有 `bh` CLI（5 行）、literature 的独立 CLI（4 行）、bh 的 owner 可执行名映射（1 行） |
| workspace | 7 | Core config 文档键、`BIOHARNESS_STATE/CONFIG` 守卫、governance 的 workspace 注入、Memory 的 Core 资源片段 |
| consumer | 5 | 个人路由提交链路（payload、submit CLI、body 上限、默认重试、override 组） |
| hub | 4 | 只读视图：`bh-mod status`、`show-config`、`model-route-check`、`bh-hub --check` |
| per_run | 1 | genome-web-tf 的科学运行参数 |

各 kind 的 scope 分布：
- config_key：deployment_admin 100，workspace 3，per_call 1
- env：deployment_admin 26，workspace 2，user 1
- cli_flag：deployment_admin 42，per_call 10，user 8，hub 4，consumer 1，workspace 1
- manifest_config：deployment_admin 38，consumer 1，workspace 1
- constant_hardcoded：deployment_admin 66，consumer 2，user 1
- call_input：per_call 38，consumer 1，per_run 1

### 1.3 其他统计

- **apply**：restart 226，per_call 121，hot 1。唯一在运行中重新读取的是 ToolUniverse 配置里的 `resource_projection`：每次调用重读，其余键一旦变化就报错，要求重启。Environment Hub 的 policy 只在启动时加载一次，属于 restart。
  - 已派发的 Hub 调用保留原有上下文。
  - binding 世代或 Deployment 的变更要等 Hub 在会话边界排空并重连后才生效。
  - 继承的默认 Deployment 被改动后，Hub 报 “default deployment changed; restart Hub”。
- **secret=yes 共 22 行**，几乎都是“密钥文件引用”（`*_KEY_FILE`、`*_token_file`、`api_key_file/env`）。真正以**明文写在配置里**的有三处：
  - Memory Curator `memory-curator.toml` 中的 `[api].api_key`
  - TogoSpace `setting.json` 中的 `auth.token`
  - Environment Hub 的 `proxy_env_file`（可能带代理凭据）
- **建议的 Web Settings 分组**：Hub 97、Memory 49、Literature 48、Model routes 42、Knowledge 35、Environment 30、Review 20、Tool access 18、Scientific methods 7、Statistics 2。

### 1.4 上限（CAP / LIMIT）要点

**已有的硬上限：**
- literature：`max_results` ≤30，`iterations` ≤5，PubMed `max_results` ≤10，MCP 响应 ≤35000 B，内联候选 15 条
- knowledge：`max_results` ≤10，`excerpt_chars` 50..1200，`max_chars` ≤8000，存量模式目录 ≤5000，`max_candidate_ids` 默认 64
- workspace-hub：`max_entries` ≤5000，`software` ≤20，遥测 90 s 视为过期
- firecrawl：`waitFor` ≤5000 ms
- project-governance：context `limit` ≤50，routes `limit` ≤100，快照 512 KiB
- document-parser：预览 ≤200000 字符，PDF 50 MiB，深度解析超时 120..900 s
- Memory：索引快照 128 MiB
- paperqa2：文档 ≤2，PDF 20 MiB，`max_sources` ≤3
- Hub：token ≤4096 字符，consumer 配置 body ≤131072 B，`idle_seconds` 取值 (0, 86400]，默认 300
- unified_http：`max_sessions` = 64

**默认不设上限（值为 0 或 None）：**
- 模型路由：`timeout`、`request_timeout`、`first_event_timeout`、`max_tokens`
- `BH_MCP_BOOTSTRAP_SECONDS`、`BH_MCP_MAX_SSE_EVENT_BYTES`、`BH_UNIFIED_MAX_JSON_BYTES`、`BH_ADVISOR_MAX_*`
- Memory：各类 `_MAX_*` 常量以及 recall 的 `limit`、curator 的 `--max-*`
- Legion：全部 `limits`、`workers`、`container` 选项

**重试：**
- 模型 API 默认 10 次。Legion 的 `api_retries` 不得低于 10。
- ToolUniverse 执行和 TogoSpace 的 GET 请求是**无界重试**，而且写死在代码里。

### 1.5 建议改为可配置的硬编码项（共 34 行带 `[SHOULD_BE_CONFIGURABLE]`）

**最该先改的几项：**
- ToolUniverse 执行的无界线性退避重试（`execution.py:40`），以及 TogoSpace GET 的无界指数退避（`backend.py:142`）：应提供最大次数和最大等待时间。
- Memory Curator 自带一份 API 配置（明文 key、`max_retries=0`），Memory embedding 和 Literature PubMed encoder 都不走 shared model-api 路由。应改为引用 `model-routes.toml` 中的路由名，这样密钥和重试策略可以统一管理和展示。
- Literature PubMed 强制要求 `encoder_url == http://127.0.0.1:18985/v1/embeddings`，`encoder_model` 也写死；Qdrant 端点 `127.0.0.1:16333` 写死。
- 各类超时常量：Web Hub（60 s）、Firecrawl（90 s）、PubMed（120/35/125 s）、workspace-hub（5/180 s、命令 16 s）、深度 PDF 解析（360 s），以及 Knowledge 的 pdftohtml（90 s）。
- workspace-hub 的 Prometheus 标签和挂载点（`job="linux-nodes"`、`/`、`/home`、`/data`）写死为站点特有的值。
- unified_http 中 JWKS relay 必须为 `<regression-host>`，`max_sessions=64`；Legion 一键安装默认值 `--node <docs-host>`、`--port 27861`：这些都是主机特有的写死值。

### 1.6 发现的不一致（`[ISSUE]`，共 11 行）

1. **Memory**：`BIOHARNESS_MEMORY_T1_OPTIMIZED` 被代码读取，但 Manifest 没有声明。Hub 会拒绝未声明的 env，所以通过 Hub 永远无法设置这个开关。
2. **Literature**：Manifest 声明了 `paperseek`、`papersearch` 两个配置字段，但代码不从 env 读取它们（实际来自 runtime.json）。
3. **Team**：`BIOHARNESS_TEAM_TSP_SANDBOX_VERIFIED` 在 Manifest 中是 boolean，Manager 接受 true/false/0/1，但模块只认字面值 `"1"`。通过 `configure` 写入 `"true"` 不会生效。
4. **个人路由**：需要 Manifest 声明 `BIOHARNESS_MODEL_ROUTES` 和 `BIOHARNESS_MODEL_ROUTE`，但**当前没有任何包声明这两个字段**，所以该功能在全部模块上都处于休眠状态。生产环境中 5 个工作区也都没有配置 `consumer_config_token_file`。
5. **Memory 死常量**：`_CANDIDATE_POOL`、`_THEME_POOL`、`MAX_QUERY_CHARS`、`_MAX_QUERY_TERMS`、`_MAX_REFS`、`_MAX_PATHWAY_MEMBERS`、`_MAX_MEMBER_CHANGES`、`MAX_INPUT_FILES`、`MAX_INDEX_MESSAGES` 都已定义但没有被引用。`agent_recall` 的上限常量在仓库内找不到调用方。
6. **Memory 文档过期**：source_registration 的 `--evidence` 帮助文字还写着 “up to 8”，但实际上限常量为 0（不限）。
7. **Memory Curator**：明文 api_key；`max_retries=0` 与模型 API 默认的 10 次不一致。

---

## 2. 配置权限模型（Manager/owner 与 consumer）

结论：**按目前的 Modules 实现，Web 作为 consumer 没有一个可以直接写的设置项。** 这与用户此前定下的规则一致：Web 只消费 Modules，不承担安装和配置权限。

### 2.1 Owner / Manager 独占（admin-only，占 272 行）

以下内容只能由 Manager owner 修改：
- **安装与生命周期**：`bh-mod install/upgrade/import/import-remote/install-stack/uninstall/inspect`
- **Consumer 身份与绑定世代**：`adopt-consumer/adopt/apply/rollback/recover/set-enabled/unbind`，以及 `workspace-binding.toml` 的全部字段（含 `enabled`、`tool_allowlists`、`config_ref`、`transport`）
- **模块实例配置**：`bh-mod configure` 写入 `deployment.json` 的 `instances.<ref>.env`、`inherit`、`override_groups`；`connections`；四类 token 文件；`execution_roots`；`idle_seconds`
- **模型路由**：`bh-mod model-route` 是 `model-routes.toml` 的唯一写入者（不能写 `headers`、`fallback`、`options`，这三项只能手工编辑 TOML），以及 `activate-model-route`
- **密钥**：`bh-mod secret-stdin`；所有 `*_KEY_FILE` 和 token 文件
- **Advisor 绑定**：`BIOHARNESS_ADVISOR_BINDINGS` 文件（reviewer 路由、`routes_file`、`trace_dir`）
- **各模块私有配置文件**：`knowledge.json`、`pubmed.json`、literature runtime、`web-hub.json`、`firecrawl.json`、ToolUniverse 配置、Legion OPTIONS、TogoSpace `setting.json`、EnvHub policy/builder/launch、Memory curator TOML
- **进程级 env**：Hub、unified_http、process-advisor 进程的环境变量，以及所有硬编码常量

所有这些写入都受相同的机制保护：owner-private 文件（0600 文件 / 0700 目录）、`O_NOFOLLOW` 读取、必须位于工作区之外、`_nonsecret` 扫描、Hub lease（写入前 Hub 必须已排空）、generation 乐观锁。Web 不应持有 Manager root、Deployment 文件或任何 token 文件的写权限。

### 2.2 Consumer 可以通过有文档的路径提交（目前只有一条，且处于禁用状态）

**路径**：`POST /consumer/v1/model-route`。客户端用 `bh-mod submit-model-route <http://127.0.0.1:port/consumer/v1/model-route> <token_file> <payload>` 通过 SSH 本地回环隧道提交。

**payload 字段**：

```
{installation_id, instance_id,
 mode: "personal" | "default",
 route: {kind, protocol, base_url, model?, max_retries?},
 api_key}
```

**校验规则**：
- `base_url` 必须是 HTTPS 外部主机名：不接受 IP 字面量，不接受 localhost、`.local`、`.internal`、`.test`、`.invalid`、`.localhost`，长度 ≤2048。
- `max_retries` 默认 10。
- `api_key` 为 1..65536 字节。
- 请求体 ≤131072 B。

**处理流程**：
1. 服务端只**暂存**，返回 202 `{"status":"staged"}`。
2. owner 需要在 Hub 排空后执行 `activate-model-route` 激活。
3. 激活时只替换授权的 override 组，其余设置保留。
4. 若用 `mode:"default"` 恢复默认，只是切换路由，不会吊销上游 key，也不会删除历史 key/TOML。

**启用前提（三项目前都不满足）**：
1. Deployment 中配置了 `consumer_config_token_file`。生产 5 个工作区都没有配置，README 标注为 DEFERRED / DISABLED / NOT TESTED。
2. 目标模块的 Manifest 声明了 `BIOHARNESS_MODEL_ROUTES` 和 `BIOHARNESS_MODEL_ROUTE`。当前没有任何模块声明。
3. 默认实例把这两个字段列为同一个 `override_groups`。

**Web 侧建议**：先不实现“个人 API”表单，最多展示为“未启用（服务端未开放）”。如果将来启用，Web 应调用上述端点，而不是自己写文件。

### 2.3 Consumer 只读（Web 可以展示）

- **模型路由摘要**：`bh-mod model-route-check` 返回 `{route, protocol, model, limits(只给键名), fallback}`，不含 `base_url` 和密钥。
- **模块配置视图**：`bh-mod show-config` 返回 `fields[{name, kind, required, configured, redacted, value, source}]`。`secret_ref`、`*_KEY_FILE` 和继承项一律脱敏。
- **Manager 状态**：`bh-mod status`，以及 Hub 的 `/management/v1/status|probe|cli-bindings|core-config`（只读，需要独立的 management token）。
- **Hub 自检**：`bh-hub --check`。
- **Manifest 的 configuration 声明**：通过 `python -m bioharness_integration schema/validate`、`status.installations[].configuration` 获取。这是 Web 渲染“某模块有哪些设置”时唯一可信的 schema。

### 2.4 每次调用的参数（不属于设置）

- 40 行 `call_input`（例如 `literature_search.max_results`、`memory_recall.limit`、`knowledge_search.retrieval_mode`）由 Agent 每次调用时选择，范围由工具的 JSON Schema 限定。
- `_meta["bioharness/execution"] = {node_id, canonical_path}` 由宿主按会话提供。
- Web 作为可视化层只需要展示这些值，不需要提供“默认值设置”。

### 2.5 用户级

只有 `bh --workspace`、`bh begin/resume/doctor`，以及 literature 的独立 CLI。没有任何需要用户持久化的模块偏好。

---

## 3. 仅做可视化的 Web 应读取的公开接口

### 3.1 Modules Hub HTTP

**传输与鉴权**：
- 绑定 `127.0.0.1:<port>`，默认端口 18781，生产实例是 27861。
- 远端访问走 SSH 隧道。Host 和 Origin 必须是 `127.0.0.1:<port>` 或 `localhost:<port>`，不允许 query string，websocket 一律拒绝。
- 每条路径用独立的 Bearer token，不同路径的 token 不得复用。

| 路径 | 凭据 | 用途 / 返回 |
|---|---|---|
| `POST /mcp`（Streamable HTTP） | `mcp_token_file` | MCP tools/list 和 tools/call，详见下文 |
| `GET /management/v1/status` | `management_token_file` | 见下文 |
| `GET /management/v1/probe` | 同上 | 与 status 相同，另外实时列出 `observed_tools` |
| `GET /management/v1/cli-bindings` | 同上 | `{schema_version, identity…, entries[{installation_id, module, instance_id, revision, tree, authority_node, version, uid, contribution, entrypoint, actions, release_root, argv, sha256[]}]}`，只包含同节点的本地 CLI |
| `GET /management/v1/core-config` | 同上 | `{schema_version:1, workspace_id, generation, path, present, sha256}` |
| `POST /consumer/v1/model-route` | `consumer_config_token_file` | 见 §2.2（目前禁用） |
| `POST /advisor/v1` | `advisor_token_file` | 供 Core 调用 Reviewer，Web 不应使用 |

**`POST /mcp` 的细节**：
- tools/list 结果的 `_meta` 包含：
  - `bioharness/hub`：`{identity_schema_version, workspace_id, generation, consumer_id?, profile_role?}`
  - `bioharness/tool-identities`：每个工具的 release、installation、instance 身份
  - `bioharness/unavailable` 和 `bioharness/unavailable-details`：`[{module, installation_id, instance_id, code, reason}]`
  - `bioharness/requires-execution-context`
  - `bioharness/execution` 或 `bioharness/execution_error`
- tools/call 的结果会保留上游的 `structuredContent`，`_meta` 中带 `bioharness/hub` 和 `bioharness/execution`。

**`GET /management/v1/status` 返回**：

```
{schema_version, identity_schema_version, workspace_id,
 workspace{generation, rollback_available, pending_recovery, config_drift,
           binding_drift, user_changes_pending},
 hub_generation, hub_current, observed_tools, unavailable_modules,
 requires_execution_context, consumer_profile?,
 bindings[{installation_id, module, instance_id, authority_node, transport,
           enabled, tools, contributions}],
 installations[{id, module, version, revision, tree, node, declared,
                installation_status, installed, retired}]}
```

### 3.2 unified_http（Core 与 Modules Hub 的传输层聚合）

- `/mcp`：入站 Bearer 或 Cloudflare Access JWT。
- `GET /health`：`{ok, state: ok|degraded|unavailable, upstreams, tool_count, core_tools}`。
- 上游地址：`BH_UNIFIED_CORE_URL` 默认 `:18888/mcp/`，`BH_UNIFIED_HUB_URL` 默认 `:27861/mcp`。监听地址默认 `29841`，由允许的 Host 列表推断。

### 3.3 CLI 的 JSON 输出（stdout 一行 JSON）

- **`bh doctor`**：`{ok, executables{bh-project, bioharness-host, bh-mod, bh-hub}, hub_runtime:"NOT_CHECKED", agent_execution:"NOT_RUN", note}`。全部可执行文件存在时退出码为 0，否则为 1。
- **`bh begin --cell --question`**：`{ok, project_root, cell_id, request_id, link_op_id, core, cell}`。
- **`bh resume --request`**：`{ok, project_root, cell_id, request_id, context, core}`。
- **出错时**：stderr 输出 `{ok:false, error{code, message, …}}`。code 取值有 COMMAND_UNAVAILABLE、OWNER_FAILED、OWNER_INVALID_RESPONSE、LINK_PENDING（附 `request_id`、`link_op_id`、`reconcile.argv`，**不要重发 science_begin**）、REQUEST_NOT_LINKED 等。
- **透传子命令**：`bh project|core|modules|hub …` 原样透传 owner CLI 的 stdout、stderr 和退出码，不做 JSON 包装。
- **`bh-hub --check`**：`{schema_version:1, status: ready|partial, workspace_id, generation, unavailable[]}`。使用 `--deployment-set` 时返回 `{…, workspaces:N, unavailable:[{workspace_id, modules}]}`。
- **`bh-mod status|show-config|model-route-check`**：只读 JSON，字段见 §2.3。由 owner 执行，Web 只应读取其结果或 Hub management 视图，不应自己持有 Manager root 去运行。

---

## 4. 2026-12-04 以来影响 Web 的变更

区间内共 109 个提交，HEAD 为 93822d2。说明：pyproject 版本是 Integration 0.4.1，但生产冻结在 Integration 0.4.0 + Model API 0.3.0。

| 日期 / 提交 | 变更 | 对 Web 的影响 |
|---|---|---|
| 12-10 `8cbb523`（#146）、`0f04c39`、`79edbbc` | 新增 `bh` 统一消费 CLI（Integration 0.4.1），提供 `doctor`、`begin`、`resume` 和透传子命令 | 新增一套稳定的 JSON 契约（§3.3）。Web 若要做“开始/恢复 Request”的可视化，应读取这些输出，不要复制其逻辑。`LINK_PENDING` 需要单独展示 |
| 12-06 `642a443`、`37c9cbb`；12-09 合并 `fc21d69`（#133）、`d330864` | Consumer 配置继承（`Instance.inherit`、`override_groups`）、个人路由暂存端点 `/consumer/v1/model-route`、`consumer_config_token_file`，以及 MCP / Advisor / config / management 凭据隔离 | `show-config` 新增 `source`（default/override/missing）字段。默认 Deployment 被改动后，Hub 要求在会话边界重启。个人 Endpoint 在 12-09 的 `09d2b14` 中被正式冻结为 DEFERRED/DISABLED，Web 不应上线相关表单 |
| 12-09 `54f48f8`、`a79db17`、`ef12cca`、`7c0ad51`；12-07 `b8dc670` | Model API 0.3.0：新增 `kind=provider` 和 `options`；chat、embedding、provider 统一默认重试 10 次（`limits.max_retries`），且不限最大等待；`bh-mod model-route --kind`、`model-route-check --kind` | Web 的 “Model routes” 只读面板应按 `chat/embedding/provider/http` 四类路由和 §1 列出的 limits 键来渲染。默认会重试（可能重复计费），这一点应在界面上提示 |
| 12-09 `69037c0`、`7c0ad51`（Scientific Review 0.9.1） | Reviewer 改为进程内运行，绑定 owner 路由。Manifest 配置项是 `route`、`routes_file`、`trace_dir`；`timeout_seconds` 被忽略并移除；CodeArts 的 `command/workdir` 退役 | “Review” 设置只需显示所用路由名，以及是否开启了 trace。不再存在 reviewer 超时设置 |
| 12-09 `ccea4ac`（ToolUniverse P2） | Hub 向本地 MCP 调用转发服务端已核验的 `bioharness/hub` 身份和 `bioharness/execution`，不转发调用方自报的身份 | 调用结果的 `_meta` 中多了身份字段，Web 可以用来展示调用来源 |
| 12-08~12-09 ToolUniverse 0.1.0 → 0.2.0（`bb8d80f`…`40c02f2`），已在生产启用 | 新增 4 个工具 `tooluniverse_find/describe/execute/read_skill`，支持 `kind=resource/all` 和 `view_sha256` 分页 | Web 工具目录应从 Hub `tools/list` 动态读取，不能写死工具列表。`enabled_tools` 只能由 owner 修改 |
| 12-08 Memory 0.1.0 / 0.1.1（`f9aa37c`、`f52cf06`、`6c59fe9`） | 稳定 ID 为 `memory`；Curator 复用提示词，生产 10/10 个 Consumer 已重新绑定 | 资源 ID `research-memory` 和工具名不变，Web 无需改动。注意 `memory_review_refs` 现在已在 allowlist 中 |
| 12-05 Legion 0.3.0（`0d45b98`、`d701cb6`、`5cf9dd8`、`1b65349`） | 新增 `BIOHARNESS_LEGION_OPTIONS`（limits/workers/container/api_retries≥10/preflight），run root 可配置；预检不再设固定期限 | 这是 owner 设置，Web 只能只读展示 |
| 12-05~12-10 Team togospace 0.1.0/0.1.1/0.1.2，Environment Hub 0.1.0/0.1.1（E5/E6，PR #134 于 12-10 合并为 `93822d2`，`7027cb7` 固定候选源） | 新增 8 个 `team_*` 工具和 8 个 `env_*` 工具（其中 `env_prepare/unregister` 仅限 operator），以及 TSP 沙箱开关 | 这两组还是**候选或私有发行，未用于生产**。若 Web 会话里出现这些工具，应按 `unavailable-details` 和 consumer_profile 展示 |
| 12-07 `eba34a2`、`c193b04`、`7fd7cb7`、`39a22e3` | 安装、归档、传输层去掉了固定的墙钟超时 | Web 不能再假设安装或调用会在固定时间内结束，进度和取消要靠 Hub、Manager 的状态来判断 |
| 12-04 `d7dd3c3`（#131） | 中英双语开发手册 | 只是文档 |

**Web 当前需要做的事（建议）**：
1. 不实现任何安装或配置写操作；个人 API 表单暂不上线。
2. Settings 页从 Hub management、`model-route-check`、`show-config` 和 Manifest configuration 做只读投影，分组按本表的 `settings_group`。
3. 工具目录、不可用原因和身份信息全部从 MCP `_meta` 读取。
4. 显示上限时以工具的 JSON Schema 为准，不要在 Web 里复制一套上限。
