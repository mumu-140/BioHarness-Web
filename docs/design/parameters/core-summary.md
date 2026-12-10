# BioHarness Core 可调参数盘点（main @ 2a9f368）

数据来源：本地克隆 `<core-repo>`（只读，未修改），完整阅读 `src/bioharness/`、`src/bioharness_host/`、`docs/`、`README.md`、`AGENTS.md`、`alembic.ini`、`pyproject.toml`。
明细表：`parameters/core.tsv`（165 行，14 列，tab 分隔）；生成脚本 `build_core_tsv.py` 会按正则在源码中定位每一行的 `consumed_at`，定位不到就报错退出，因此行号已逐条核对。

---

## 1. 按 kind / scope 计数

| kind | 行数 | 其中 scope 分布 |
|---|---|---|
| call_input（五个工具入参、hook stdin 字段、受管库构造参数） | 71 | per_call 53 · deployment_admin 16 · per_run 2 |
| constant_hardcoded（模块常量、隐式上限、已移除的上限） | 46 | deployment_admin 44 · workspace 1 · user 1 |
| cli_flag（`bioharness-host`、`bioharness`、`bioharness-db`） | 25 | per_run 15 · deployment_admin 5 · per_call 3 · user 2 |
| config_key（`config.toml` 与 `alembic.ini`） | 18 | workspace 7 · deployment_admin 6 · user 5 |
| env | 5 | deployment_admin 5 |
| **合计** | **165** | deployment_admin 76 · per_call 56 · per_run 17 · workspace 8 · user 8 |

- 按组件：Host 层（settings/cli/hooks/mcp）57 行；五个 science 工具的入参 44 行；内核常量 20 行；受管记录库（PostgreSQL，不在 Agent 主路径上）44 行。
- apply：restart 85 行（env、配置文件、常量；配置文件中 `mcp` 服务进程需要重启，CLI 和 hook 每次调用都会重新读取），per_call 80 行。
- secret=yes 共 4 项：`advisor.options`、`BIOHARNESS_DATABASE_URL`、`Settings.database_url`、`InvocationSpec.env`。
- **user 级的 8 行全部是遗留空操作**（`hosts.presentation.*` 五项、`--full` 两项、CLI 输出格式）。Core 目前没有任何有实际作用、适合普通 Web 用户自己修改的设置。
- 建议改为可配置的硬编码项（notes 里标了 CANDIDATE）：`ANCHOR_EVERY`、MCP 工具名前缀 `mcp__bioharness__`、MCP 线程池并发（复核并发上限）、session receipts 日志的保留/轮转、证据大小上限（目前没有）、披露行语言（写死为中文）、PostgreSQL 连接池 `pool_timeout`/大小、受管交接票据 TTL `_ISSUED_FOR`（10 分钟）。

### 明确的上限 / 无上限（详见 notes 中的 LIMIT）
- **已有上限**：plan 步骤 id ≤40 字符；scope 标识 ≤120 字符；文件名直接用 id 的上限是 120 字符，超出就改用哈希名；受管库字段（scope_ref/actor ≤128、resource_id ≤256、concept_key ≤96 等）；Postgres engine LRU 缓存 8 个；交接票据 10 分钟。
- **没有上限（Web 侧需要自己兜底）**：question、plan、answer 的长度和步骤数；证据文件大小、条数和文本长度（整个文件都会快照，全文发给 advisor）；advisor 等待时长（Core 不设超时）；scientific rework 次数；`stop` 阻断次数（`MAX_STOP_BLOCKS=2` 已删除）；`hook-errors.log` 与 `*.receipts.jsonl` 不会轮转；CLI 的 `@file`/stdin 参数大小。
- **在 227da40..1c6f663 中被移除的上限**：presentation 截断默认值 45000/20000/10000/8500/3200；`hosts.codearts.mcp_tool_timeout_ms`；evidence excerpts 预算；受管 CLI 的 instruction 8192 B 与 proposal 1 MiB；handoff 文本 2048/256、ref 512、16 个 refs。

---

## 2. 配置加载方式、优先级与文件位置

入口是 `bioharness_host/settings.py: load_settings()`。原则是零配置也能运行：配置有问题时一律回退到默认值并记一条 warning，不会阻断主线。

1. **workspace**：`--workspace` > `BIOHARNESS_WORKSPACE` > hook payload 的 `cwd`（仅 hook 使用）> `os.getcwd()`。1c6f663 删掉了 `CLAUDE_PROJECT_DIR` 回退。
2. **state 目录**：`BIOHARNESS_STATE` > `<workspace>/.bioharness`。没有对应的 CLI flag。
3. **配置文件**：`--config` > `BIOHARNESS_CONFIG` > `<state>/config.toml`。注意 `--config` 的 help 写的是 `<workspace>/.bioharness/config.toml`，设置了 `BIOHARNESS_STATE` 时两者并不相同。
4. 处理规则：
   - 文件不存在：显式指定时给 warning，否则静默使用默认值。
   - **信任检查**：文件属主必须是当前 euid，且 group/other 不可写，否则整个配置都被忽略。原因是配置里可以指定要 import 的代码。
   - TOML 解析失败：整份配置忽略。
   - 字段级校验失败：只忽略该字段，并给 warning。
5. 认识的顶层键只有 `evidence_roots`、`[advisor]`（`factory`、`options`；`timeout_seconds` 是遗留字段，doctor 显示为 INFO）、`[hosts]`（只认 `presentation`，而且已经是空操作）、`[[resources]]`。其他键都给 warning。
6. `bioharness-host init` 会以 O_EXCL、权限 0600 写出模板，已存在时不覆盖。`doctor` 汇总所有 warning，并能用 `--ask-advisor` 做一次真实调用。
7. 生效时机：`mcp` 服务启动时只读一次配置，所以需要重启；CLI 和 hook 每次调用都重新读。这里有两处不一致：hook 解析 settings 时会用 payload 的 `cwd`，但 `hook-errors.log` 的路径计算不用 `cwd` 回退，两者可能指向不同目录。
8. **state 目录结构**：`requests/<id>.json`（每个请求一份 JSON，加锁后原子替换并 fsync）、`evidence/<sha256>`（内容寻址快照）、`sessions/<sid>.json`（可变的绑定状态）、`sessions/<sid>.receipts.jsonl`（追加写，0600）、`scope.lock`、`hook-errors.log`、`config.toml`。state 目录和配置文件永远不能作为证据提交。
9. **受管记录库**（与 Host 相互独立）：
   - `bioharness.settings.Settings`（database_url、run_root、artifact_root、protected_roots）这个模型在 Core 里没有加载器，由部署方的组装代码传入。
   - 迁移工具只读 `BIOHARNESS_DATABASE_URL`，而且只接受本地专用 PostgreSQL：`postgresql+psycopg`，库名不能是 postgres/template*，地址必须是 localhost/127.0.0.1/::1 或 Unix socket。
   - 只要设置了 `PGHOSTADDR` 或 `PGSERVICE` 就拒绝连接。
   - `alembic.ini` 只包含 `script_location`。

---

## 3. 不得暴露给 Web 用户的参数

**机密类（只能放在服务端，界面上必须打码，不能回显）**
- `advisor.options`：Core 不解析其内容，模块可以在里面放模型、端点、API key。
- `BIOHARNESS_DATABASE_URL` 和 `Settings.database_url`：可能包含密码。
- `InvocationSpec.env`：受管工作流进程的环境变量。
- `[[resources]]` 的额外字段会原样交给 Agent，所以禁止在里面放凭据；Web 表单应做校验或提示。

**只能由部署管理员设置（Web 普通用户既不能看也不能改）**
- `advisor.factory` 与 `TRUSTED_FACTORY_PREFIXES`：等同于在 Core 进程内执行任意代码。最多可以让管理员从预装工厂列表里选择。
- `evidence_roots`：决定 Core 能读取并上送 advisor 哪些主机路径，属于越权读取风险，应限定为管理员或 workspace 所有者，并在服务端白名单内。
- `BIOHARNESS_WORKSPACE`、`BIOHARNESS_STATE`、`BIOHARNESS_CONFIG`、`--workspace`、`--config`：决定进程的文件边界。
- `PGHOSTADDR`/`PGSERVICE`、`bioharness-db`、`alembic.ini`、engine 池参数。
- `ManagedDeployment.*`（principal、scope、allowed_resources、capability、binding、validation_profile）、`artifact_roots`、`CoreAgentHandoffService` 的 actor/scope/TTL。
- 配置文件的信任规则（属主与 0600）：Web 写配置时必须由服务账户写入，权限 0600。
- `doctor --ask-advisor`：会产生真实的模型费用。

**不应暴露（遗留空操作，暴露只会让用户误以为能控制截断）**
- `hosts.presentation.*`、`--full`、`advisor.timeout_seconds`。

**可以考虑向 workspace 所有者开放**：`[[resources]]`（id、kind、title、how_to_use），以及将来变成配置项的 `ANCHOR_EVERY`。

---

## 4. 影响 Web 消费方的变更

### 4.1 `1c6f663..2a9f368`（daa36e3、0d2be63、76684a4、753b986、2a9f368 及两个 merge）

1. **`stop` hook 语义**（76684a4）：
   - 删除了 `MAX_STOP_BLOCKS=2` 和 `stop_blocks` 计数，现在只看 `now.must_not_stop`。为 true 时每次都返回 `{"decision":"block","reason":...}`，不再在第 3 次放行。
   - reason 文案改为“continue if execution can proceed…”，并说明 consumer 自己负责回合生命周期，只有真的需要用户时才用 `QUESTION_FOR_USER`。
   - Web 必须自己实现续跑次数上限和超时，回合被打断时保持请求 OPEN，不能把它当作已交付。
   - `bind`/`post-tool` 不再写 `stop_blocks`。
2. **HOOK_FAILED**（76684a4 引入，2a9f368 细化）：
   - 以前 hook 出错时静默，退出码 0，stdout 为空。现在 stdout 输出 `{"ok":false,"error":{"code":"HOOK_FAILED","message":...}}`，退出码 1。
   - 成功但无动作时仍是退出码 0、无输出。Web 要区分这三种情况，也不能假设失败的事件没有副作用，更不能自动重放。
   - message 只区分两类：`(REQUEST_UNREADABLE): request '<id>' is not valid JSON / not a JSON object / has an unsupported schema; preserve its state file and restore it before retrying`，以及 `(SESSION_UNREADABLE): preserve and restore the session state before retrying.`。其余异常一律是通用的 "BioHarness hook failed"。
   - `hook-errors.log` 的行格式为 `ts event ExcType [CODE[: msg]]`。
   - 文档把它称为“existing envelope”，但在 Core 的 git 历史里它首次出现在 76684a4。
3. **不可读请求不再被吞掉**：
   - `kernel.bound()` 遇到 `REQUEST_UNREADABLE` 会直接抛出。之前返回 None，看起来像“未绑定”。
   - `post-tool` 绑定时遇到不可读请求也会抛出，并转成 HOOK_FAILED。未知 id 或属于其他 workspace 的 id 仍然是 no-op。
   - 因此 `session-start`、`prompt`、`stop`、`batch` 绑定到坏记录时会失败，而不是静默。
4. **`science_begin` 的恢复行为**（753b986、2a9f368）：会话绑定到不可读请求时，显式调用 begin 仍会新建请求。返回的 `instruction` 会加上前缀 `"Previous request: <原因，含原 request_id>. Its record is preserved, not delivered or repaired by this new request. After restoring it, use science_now with its original request_id to recover it.\n"`。入参结构不变。
5. **`REQUEST_UNREADABLE` 文案变化**：不再暴露文件路径和 schema 值，改为 "preserve its state file and restore it before retrying"。如果 Web 按 message 文本做匹配，需要更新。
6. **科学指引文本**（daa36e3、0d2be63）：
   - `guidance.PLANNING_COVERAGE`/`PLANNING`/`STEP`/`DELIVERY` 加强了问题保真、失败归因和双向交付核对。
   - `RESEARCH_RULES.md` 从 v8 升到 v9。
   - ANALYZE 示例中 inputs 步骤的 `needs` 增加了 `knowledge`。
   - 这些都会影响 `science_begin.research_rules`、`now.guidance` 和 `plan_examples` 的返回内容，但不改变结构。
7. **五个工具的公开调用结构在此区间内没有变化**（TOOLS schema 完全一致）。

### 4.2 `227da40..2a9f368`（在 4.1 之外，还包括 1c6f663 这一次大重构）

1. **不再截断**：
   - 删除了 `bounded()` 的预览和截断逻辑（`…[PREVIEW:` 标记、`shortened` 字段）。工具返回、错误、hook 上下文、anchor、mainline/step/scope 卡片一律返回全文。
   - `hosts.presentation.*` 的默认值从 45000/20000/10000/8500/3200 变为 None，并且设置后也没有作用，只给 warning。
   - `--full` 变为空操作；`evidence.excerpts` 的 budget 被忽略，advisor 能拿到证据全文。
   - **Web 需要自己负责展示时的折叠和长度控制**，而且不能截断 `instruction` 和 `call`。
2. **hook 契约通用化**：
   - 删除了 `install claude|codearts|codex|auto`、`pre-tool`/`turn-end` 事件、`--agent-host` 参数，以及 `codex.py`/`codearts.py`/插件 JS。
   - 现在的事件是 session-start、prompt、post-tool、batch、stop。
   - payload 里只要出现 `agent_host` 键（值是什么都一样），整个事件就被忽略。
   - 删除了 `pre-tool` 自动补 `request_id` 和自动替换 `question` 的功能，所以 **Web 必须在每次调用中显式传 `request_id`**，或者先用 post-tool 绑定 session。
   - 输入字段：`session_id`、`prompt`（真实的用户原话）、`tool_name`/`tool_input`/`tool_response`、`force`、`cwd`。
   - 输出：`hookSpecificOutput{hookEventName, additionalContext}`；stop 返回 `{decision:"block", reason}`。
   - `brief()` 现在输出完整的 mainline 卡片、step 卡片、scope 卡片、完整状态 JSON 和 `_DISCIPLINE`。
3. **session 存储**：
   - 注入回执从 `sessions/<sid>.json` 的 `injections` 数组，移到了追加写的 `sessions/<sid>.receipts.jsonl`（0600，带 fsync）。旧的 `session()` 视图会把两者合并后返回。
   - 末尾残缺的行会导致 `SESSION_UNREADABLE`。
   - 写操作会同步父目录。
4. **配置**：删除了 `[hosts.codearts]`；`hosts` 下出现其他键时给 warning；workspace 不再读 `CLAUDE_PROJECT_DIR`；MCP 版本号取 `bioharness.__version__`，从 0.1.0/"0.2.0" 变为 0.2.1。
5. **受管库**：
   - engine 缓存改为 OrderedDict LRU(8)，淘汰时显式 dispose，并设 `pool_timeout=None`，即拿不到连接时无限等待。
   - 删除了 CLI 的 instruction 8192 B 和 proposal 1 MiB 上限，以及 handoff 的长度和数量上限；handoff 文本允许包含 `\n\r\t`。
   - `managed_action` 的异常链遍历从固定 5 层改为环检测。
6. **五个工具的公开调用结构**（227da40 与 2a9f368 相比，只有 `science_now` 的 description 删去了“text too large … pointer”这一句）：
   - `science_now {request_id?}`：read_only，不调用 advisor。返回 phase/action/must_not_stop/instruction/call/step/plan/question/mainline/initial_scientific_guidance/anchor 等。
   - `science_begin {question*, original_task_text?, scope?{id*, create?, parent_id?, related_request_ids?}}`：返回 how_core_works、research_rules、intake 阶段的 initial guidance、resumed?、ignored_scope_fields?。
   - `science_plan {plan*{question_type*, objective*, requirements[], significance?, knowledge_gap?, expected_findings[], limits[], steps*[{id, kind, objective*, serves[], why, needs[], method, parameters{}, deliverable, check, depends_on[]}]}, response_to_concerns?, mainline_amendment?{objective?, requirements?, reason}, request_id?}`：返回 plan_version、plan_review、mainline 相关说明和 ignored_fields?。
   - `science_submit {summary*, step_id?, status=DONE|PARTIAL|SKIPPED|FAILED, evidence[{path}|{text,source}], method_used?, parameters_used?{}, deviations?, request_id?}`：返回 recorded{step_id, status, attempt, evidence[id, kind, source, sha256, bytes], review, parameter_changes?}。
   - `science_deliver {answer, kind=FINAL|PARTIAL|QUESTION_FOR_USER|ABANDONED, limitations[], question_for_user?, request_id?}`：返回 delivered、kind、delivery_review、review_summary、disclosure（中文）、open_concerns?、unresolved_steps?、kind_normalized_from?、requirements_not_named?。
   - 所有工具：未知参数会出现在 `ignored_arguments` 里；`anchor` 总是最后一个键；错误统一为 `{ok:false, error:{code, message, problems[], example?, ...}}`。
   - 主线修订只能通过用户原话 `确认主线 A#` 或 `confirm mainline A#` 确认（经 `prompt` 事件传入），没有对应的工具。
