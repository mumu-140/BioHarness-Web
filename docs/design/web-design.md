# BioHarness Web 成品设计（可视化优先 + 轻 BFF）

> **Repository copy (2026-12-10).** Design input for the Web visualization rebuild, copied from the owner's design workspace and kept in Chinese. Private host names and sandbox paths are replaced by placeholders (`<sim-root>/`, "the authorized regression host"). Cross-references: gaps in [gaps.tsv](gaps.tsv), simulation record in [simulation.md](simulation.md) and [simulation/](simulation/), parameter inventories in [parameters/](parameters/). The governing English summary is [docs/architecture.md](../architecture.md) and the active roadmap [docs/plans/2026-12-10-web-visualization-rebuild.md](../plans/2026-12-10-web-visualization-rebuild.md).

版本：2026-12-10 草案。依据：四个仓库固定提交（Core `2a9f368`、Modules `93822d2`、Projects `4c214eb`、Web `f5019a8`）的源码与 AGENTS.md、`parameters/` 四份盘点、以及本目录 `simulation.md` 中**实际执行**的 TF 肽段基序研究全流程。缺口逐条见 `gaps.tsv`（以下用 G 编号引用），模拟记录用 step-id 引用（如 sim 04c）。

本文只是设计，不修改任何仓库。

---

## 0. 前提与裁定

| 编号 | 内容 | 来源 |
|---|---|---|
| R-1 | Web 以可视化为主，后端是**轻 BFF**：只调用各 owner 的公开接口，不持有科学状态、模块注册表、Provider 配置或第二账本 | 用户裁定 |
| R-2 | Core 是唯一科学权威（原话、Request、计划、证据、评审建议、交付）；Web 不做任何科学判断（不算覆盖率、不判依赖、不推断结论） | 用户裁定；Core AGENTS 不变式 1-7；Web AGENTS |
| R-3 | Projects 只组织 Project/Cell/T3/Request 归属，只被调用方调用 | 用户裁定；Projects AGENTS §2 |
| R-4 | Modules 提供能力；安装、配置、路由、密钥只走 owner 写路径。Settings **对管理员开放**，Modules 写入一律通过 `bh-mod` CLI（install、upgrade、configure、set-enabled、unbind、uninstall、model-route、secret-stdin），由 Web 现有 `local_manager.py` 以子进程方式调用 | 用户裁定（覆盖 modules-summary.md §2“Web 无可写项”的旧结论） |
| R-5 | 模型/Agent 循环放在哪里**尚未裁定**。本文把它当作可插拔的“Runner”盒子，只定义 Web 需要它暴露的接口（§4）。候选：Modules `shared/model-api` 的 `routes.chat_agent()`（Pydantic AI，`routes.py:218`）+ Core MCP + Hub 工具集，沙箱探针已跑通（sim 17a） | 用户裁定 |
| R-6 | 复用成熟组件：LibreChat v0.8.9 fork 与 `@librechat/client`、现有 `--bh-*` 主题、`@xyflow/react` 13.0.3 + `@dagrejs/dagre` 2.0.0（已是依赖，现用于 `BioHarnessPlanGraph.tsx`）。保留 UI 风格与 data-testid | 用户裁定；Web AGENTS 工程规则 |

模拟中确认、会直接影响设计的事实：

1. 一次真实流程要串起 **4 个 owner CLI**（`bh-project`、`bioharness-host`、`bh-mod`、`bh-hub`）和 1 个 HTTP 服务（Hub）。CLI 冷启动约 170–310 ms（sim 19），Projects 库调用约 1.6 ms。所以 BFF 对 Projects 用库（同一合同，见 Projects architecture §4），对 Core 用 Host CLI（Web AGENTS 禁止导入 Core 私有包），对 Modules 用 Hub HTTP（读）和 `bh-mod` 子进程（写）。
2. **Projects 模式下的请求没有 scope，现有 Web 的证据与历史视图所依赖的 project-governance 读不到它们**（sim 15b，G20）。这是阻塞“工作流/证据”页的头号缺口。
3. 被 Manager 托管的工作区，Core `config.toml` 由 Manager 生成；**直接改它会造成 drift 并锁死后续所有模块写操作**（sim 08b/08c）。Core 的 advisor 与 evidence_roots 必须经 Manager 的 `user-overrides.toml` + `apply` 写入（sim 08d、16l）。
4. Stop 语义已验证：`must_not_stop=true` 时每次 block，交付后放行，损坏请求时 `HOOK_FAILED` 且 exit 1（sim 10c/11c/10d）。

---

## 1. 产品信息架构（IA）

### 1.1 全局结构

```
┌ 左侧栏 bh-sidebar ──────────────┐┌ 顶栏 bh-chat-header ───────────────────────────────────┐
│ 工作区/Project 切换               ││ Project › Cell › Request 面包屑   视图分段 bh-primary-tabs │
│  bh-workspace-select              ││ [对话][工作流][证据][执行]   状态点  Runner 状态            │
│ 新建研究 bh-new-research-btn      │└────────────────────────────────────────────────────────┘
│ 研究树 bh-research-tree-section   │┌ 主区 ──────────────────────────────┐┌ 右侧面板（可折叠）┐
│  Project 列表 bh-project-list     ││ 路由内容                            ││ Cell 面板 / 步骤 / │
│  Cell 树 bh-research-tree         ││  /p/:pid            Project 画布    ││ 证据详情 / 调用详情 │
│   └ Request bh-tree-req-*         ││  /p/:pid/c/:cid     Cell 主页       │└───────────────────┘
│ 会话 bh-conversations-section     ││  /c/:conversationId 对话（LibreChat）│
│ 待处理 bh-open-requests-section   ││  /w/workflow?request= 工作流         │
│ 能力 bh-sidebar-capabilities-btn  ││  /w/evidence?request= 证据           │
│ 设置 bh-sidebar-models-btn(深链)  ││  /w/executions?…    执行             │
└──────────────────────────────────┘│  /w/capabilities    能力目录（只读） │
                                    └──────────────────────────────────────┘
```

层级：**Project → Cell → Request → 会话/运行**。会话（Runner 的 conversation）只是交互载体，绑定到 (Project, Cell)，可以产生或继续多个 Request（Projects architecture §4 归属规则：未选 Cell 归入口 Cell）。

### 1.2 页面与面板

| 页面/面板 | 路由 | 显示什么 | 读自（owner） | 写（owner 路径） | 主要组件 |
|---|---|---|---|---|---|
| 欢迎/空状态 | `/` | 最近 Project、扫描根、空状态卡 | Projects `discover`；Web 用户设置 | — | 现有 `bh-landing`、`bh-empty-projects-card` |
| Project 列表 | 侧栏 | 扫描根下的 Project（`store`=sqlite/legacy/symlink） | Projects `discover` | 新建 → Projects `init` | LibreChat 侧栏、`@librechat/client` `EmptyState` |
| **Project 画布** | `/p/:pid` | Cell DAG：parent 实线、ref 虚线；节点上显示 Intent 摘要、Request 数与状态点、最后交接时间（G40 缺） | Projects `cell list` + 推导边（G42） + Core `now`（每个 request） | 新建子 Cell、链接记录 | `@xyflow/react` + dagre（沿用 `BioHarnessPlanGraph.tsx`、`canvasViewport.ts` 的写法） |
| **Cell 面板** | `/p/:pid/c/:cid` 或画布右侧 | Intent（只读，G09）、workdir、最后交接全文、自有 T3、引用的 T3（含来源 Cell）、Request 列表、能力引用 | Projects `enter`、`read_record`（库，G39） | 写 T3、设为交接、能力引用替换、在此 Cell 开始新请求 | `Collapsible`、`Tabs`、`Badge`、`DataTable`、现有 `BioHarnessMessageBody` 渲染 Markdown |
| 对话 | `/c/:id` | LibreChat 对话 + Core 状态横幅 + Runner 事件 | Runner 事件流/账本（§4） | 发消息/继续/打断 → Runner | LibreChat Chat、现有 `BioHarnessChatBanners` 的展示部分 |
| 工作流 | `/w/workflow` | 主线（目标/需求）、计划 DAG、当前步骤、每步尝试与评审 | Core `now`；历史需 G20 | — | 现有 `BioHarnessWorkflowRoute`、`BioHarnessPlanGraph` |
| 证据 | `/w/evidence` | 每次提交的证据（id/sha/bytes/kind/source）、预览与完整性 | Core `now`/`submit` 回执；历史需 G20；文件预览 Web 现有校验 | — | 现有 `BioHarnessEvidenceRoute`、`EvidenceTable`、`PdfViewer`、`EvidenceCodeViewer` |
| 执行 | `/w/executions` | 模型请求、工具调用（含 Hub 身份 `_meta`）、退出状态 | Runner 账本 | — | 现有 `BioHarnessExecutionsRoute`、`DelegateBatch` |
| 能力目录 | `/w/capabilities` | 已绑定模块、工具、不可用原因、文档/资源 | Hub `tools/list`、`/management/v1/status` | — | 现有 Capabilities 的只读部分 |
| 设置 | 对话框（深链） | 见 §1.3 | 各 owner 只读视图 | 各 owner 写路径（仅管理员） | LibreChat Settings 框架 `components/Nav/Settings/*` |

### 1.3 Settings IA（按盘点分组）

标记：🔒 仅管理员可见/可写　👁 只读　㊙ 密钥（只显示“已配置/引用路径”，不回显值）　⚠ 无实际作用（不给控件，只在“技术说明”里注明）　✎ 可写（括号内为 owner 写路径）

盘点规模：Core 165 行、Modules 348 行、Projects 156 行、Web 190 行。真正需要表单的只有少数几组，其余是只读投影或只能改代码的常量。

**A. 通用（LibreChat 原生，用户级）**——外观、布局、通知、发送习惯、关于。保持现状（web-summary §1.3）。

**B. 研究项目（Projects + Web 用户设置）**

| 项 | 标记 | 写路径 / 说明 |
|---|---|---|
| Project 扫描根列表 | ✎（Web 用户设置） | Projects 不保存（projects-summary §2）；Web 存到自己的 UI 偏好；禁止默认扫 `/` 或 `$HOME`（discover 无深度上限） |
| 当前打开的 Project | ✎（Web 用户设置） | 同上 |
| Project 名称、入口 Cell | 👁 | 没有改名 API（G61） |
| Cell 名称/问题/目的/范围/workdir/父级 | 👁 | 创建后不可改（G09） |
| Cell 能力引用 | ✎（`bh-project cell capabilities`） | 整体替换；只是引用，不代表已安装（Projects AGENTS §3） |
| 存储、权限、SQLite、路径安全（54 个常量） | 👁 | 只能改代码，放进“技术说明”折叠区 |
| 诊断 | 👁（`bh-project check [--deep]`） | `--deep` 会读全部 T3，按钮手动触发；`gc` 不提供（有删除副作用） |

**C. 模型路由（Modules shared/model-api，42 行）**

| 项 | 标记 | 写路径 / 说明 |
|---|---|---|
| 路由列表 | 🔒👁 | **缺 list 接口**（G47）；在补齐前只能按已知名字逐个 `model-route-check` |
| 新建/替换路由：kind、protocol、base_url、model、output_mode、limits（timeout、request_timeout、first_event_timeout、max_tokens、max_retries、output_retries、retries） | 🔒✎（`bh-mod model-route`） | `base_url` 只在写入时提交，读视图不回显；默认 max_retries=10 且无上限等待，界面提示可能重复计费（modules-summary §4） |
| API key | 🔒㊙✎（`bh-mod secret-stdin` → 得到 `secret_ref`，再作为 `--api-key-file`） | 密钥从浏览器经 BFF 直接写入子进程 stdin，不落盘到 Web、不进日志（sim 16a） |
| headers / fallback / options | 🔒👁 | CLI 不能写（G48），只读显示键名 |
| 删除路由 | 🔒 | 缺接口（G48） |
| 个人路由（consumer 提交） | 👁 | 服务端 DEFERRED/DISABLED，显示“未启用”（G50） |
| Memory Curator 自带 API 配置（明文 key、max_retries=0） | 🔒👁⚠ | 不走 model-api，标“不一致，需 Modules 整改”；不提供编辑 |

**D. 模块（Modules Manager / Hub，Hub 97、Memory 49、Literature 48、Knowledge 35、Environment 30、Review 20、Tool access 18、Methods 7、Statistics 2）**

| 项 | 标记 | 写路径 / 说明 |
|---|---|---|
| 安装/已绑定模块、版本、revision、可调用状态、缺失外部依赖 | 👁 | `bh-mod status`（sim 07e）或 Hub `/management/v1/status`；“实时探测”按钮走 `/probe`（会列出不可用模块，sim 07m） |
| 启用/停用 | 🔒✎（`bh-mod set-enabled --expected-generation`） | 需要先停 Hub（G51），带 generation 乐观锁（sim 16h） |
| 解绑 / 卸载 | 🔒✎（`bh-mod unbind` / `uninstall`） | 二次确认；保留数据（Manager 语义） |
| 安装 / 升级 | 🔒✎（`bh-mod install` / `upgrade`） | 需要 wheel、lock、sha256、源码仓库；错误不透明（G27）。首版只开放“升级到已在 Manager 目录中准备好的发行” |
| 模块实例配置（Manifest `configuration` 字段：path/string/number/boolean/secret_ref/entrypoint_ref） | 🔒✎（`bh-mod configure`）；secret_ref 为 ㊙ | 表单从 `status.installations[].configuration` 渲染（Manifest 是唯一 schema）；读用 `show-config`（脱敏，sim 16e）；需先有带 `config_ref` 的 binding（G53） |
| 模块私有配置文件（knowledge.json、pubmed.json、web-hub.json、ToolUniverse、Legion OPTIONS、TogoSpace setting.json、EnvHub policy…） | 🔒👁 | 没有 CLI 写路径，只显示“由 owner 管理” |
| Hub 部署（token 文件、execution_roots、idle_seconds、connections、transport） | 🔒👁㊙ | 只读；token 只显示是否配置 |
| ⚠ 无作用项 | ⚠ | `BIOHARNESS_MEMORY_T1_OPTIMIZED`（Manifest 未声明，Hub 无法传入）；Literature `paperseek`/`papersearch`（声明了但代码不读）；`BIOHARNESS_TEAM_TSP_SANDBOX_VERIFIED` 写 `true` 无效（只认 `"1"`）；个人路由字段（无包声明）；Scientific Review `timeout_seconds`（已忽略） |

**E. 科学内核（Core，165 行）**

| 项 | 标记 | 写路径 / 说明 |
|---|---|---|
| advisor.factory | 🔒✎ | 托管工作区：写 Manager `user-overrides.toml` 后 `bh-mod apply`（G31，sim 08d）。只允许从已安装 reviewer 工厂中选择（`TRUSTED_FACTORY_PREFIXES`，等同进程内执行代码） |
| advisor.options | 🔒㊙ | 同上；值不回显 |
| evidence_roots | 🔒✎ | 同上（sim 16l）；必须是已存在的绝对目录（manager.py:126）；显示越权读取风险说明 |
| `[[resources]]` | 👁 | 托管工作区由 Manager 按绑定生成（sim 07h 后 config.toml），不手改 |
| 未托管工作区的 Core 配置 | 👁 | Core 没有写接口（G33），显示 `bioharness-host doctor` 结果 |
| doctor / `--ask-advisor` | 🔒（ask-advisor 会产生模型费用） | 只读诊断 |
| 进程边界类：`BIOHARNESS_WORKSPACE/STATE/CONFIG`、`--workspace/--config`、受管记录库 PostgreSQL、`ManagedDeployment.*` | 🔒👁㊙ | 部署项，不在 Web 改 |
| ⚠ 无作用项 | ⚠ | `hosts.presentation.*`（5 项）、`--full`、`advisor.timeout_seconds`、CLI 输出格式——Core 已不截断，Web 自己负责折叠显示（core-summary §4.2） |

**F. 运行（Runner，待 R-5 裁定）**

| 项 | 标记 | 说明 |
|---|---|---|
| 对话使用的模型路由名 | ✎（Runner 的配置接口） | 只选路由名；Provider 细节在 C 组 |
| 现有 35 个 SubagentLimits | ⚠/删除 | 23 个没有任何消费方、12 个只观测或告警（web-summary §1.4）。随 `model_config.py` 删除；Runner 若需要参数，由 Runner owner 声明 |
| slots.vision/speech/embedding、`temperature` | ⚠/删除 | 存储但不消费 / 有消费无控件 |

**G. 诊断（只读）**——`bh doctor`、`bioharness-host doctor`、`bh-hub --check`、`bh-project check`、Hub `/health`（unified_http 部署时）。现有 `bh-settings-diagnostics-panel` 保留。

**H. Web 服务自身（`BIOHARNESS_WEB_*` 36 个 env）**——🔒👁，只显示非密钥项；`ACCESS_TOKEN` 只显示 `token_length_ok`。

权限模型：普通浏览器会话只有一个访问令牌（`BIOHARNESS_WEB_ACCESS_TOKEN`），**本身不区分管理员**。现有 Web 已有一条独立的“本地操作员”通道：`/api/local-modules` 只接受回环地址、拒绝任何反向代理头，并要求请求头 `x-bioharness-local-operator` 与 `BIOHARNESS_WEB_LOCAL_MANAGER_OPERATOR_TOKEN_FILE` 中的独立凭据匹配（local_manager.py:361-380，settings.py:363-366）。本设计把所有 🔒 写操作都挂到这条通道上；是否需要远程管理员角色列入待裁定（§7 O-4）。

---

## 2. 研究旅程（逐步设计）

格式：(a) 屏幕与用户动作；(b) 复用组件；(c) 读：owner / 接口 / 轮询或推送；(d) 写：owner 路径；(e) 缺口状态。模拟证据在 `simulation.md`。

### 步骤 1 建项目（sim 01-init、01b、01c）

- (a) 侧栏“新建项目” `bh-new-project-btn` → 对话框：选目录（新目录或已有目录）、名称、研究问题、目的、范围（三项必须同时填，cli.py:86）。若目录下恰好有一个旧 Project，显示“提升为根”选项（`--force`）。
- (b) `OGDialogTemplate`、`Input`、`Field/FieldMessage`；目录选择沿用 `BioHarnessProjectDirectoryPicker.tsx` 的外观，但数据改走 Projects。
- (c) 无。
- (d) Projects：`bh-project --root <dir> init --name --question --purpose --scope --op-id <uuid5(会话,动作)>` → ProjectManifest。错误 `ProjectExists{project_id}` → 提示“打开它”；`NestedProject{outer_root}` → 提示“打开外层项目”；`ContainsProject{inner_roots}` → 提示 `--force` 或换目录。
- (e) FOUND（G01-G03）。意图来源（读本地文档、和用户讨论）属于调用方，若要让模型帮忙起草，走 Runner，Projects 只接收确定的 Intent。

### 步骤 2 打开 / 发现（sim 02a-02e）

- (a) 首页列出扫描根下的 Project；“添加扫描根”；手输路径 → 定位到所属 Project。
- (b) 侧栏现有 `bh-project-list`、`bh-project-item-*`（键从 governance scope_id 改为 project_id）、`EmptyState`。
- (c) Projects 库 `ProjectStore.discover(roots)`（多根，store.py:1014）；`locate(path)`；`open().project`。**轮询**：列表打开时 30 s 一次，或用户点刷新；无推送（G45）。
- (d) 扫描根写到 Web 用户设置（G05）。
- (e) FOUND；被复制的 Project 打开报 `InvalidProject`（G07，WORKAROUND：原样展示并说明“Project 不能复制，需在原位置打开或用 init --force 迁移”）。

### 步骤 3 进入入口 Cell、设定问题（sim 03a、03b）

- (a) 打开 Project 即进入画布，入口 Cell 高亮；右侧 Cell 面板显示 Intent、workdir、最后交接、记录、请求、能力引用。“设定问题”只能在 init 时完成；面板里的 Intent 是只读，旁边按钮是“以新问题开始请求”或“新建子 Cell”。
- (b) Cell 面板：`Collapsible`、`Badge`、`Tag`（能力引用）、`MultiSelect`（编辑能力引用）。
- (c) Projects `enter(cell_id)`（库），返回 project/cell/workdir/handoff_text/damaged_records/warnings；`damaged_records` 与 `warnings` 必须显示（不得隐藏损坏）。
- (d) 能力引用：`set_capability_refs(cell_id, [...], op_id)`。
- (e) **G09 MISSING**（Intent 不可修改，需 Projects 裁定）；G10 WORKAROUND（expected_delivery 只能用库写）；G11 FOUND。

### 步骤 4 开始 Core 请求（sim 04a-04c）

- (a) 在 Cell 面板点“在此 Cell 提问”（`bh-ask-in-scope-btn-*`，键改为 cell_id）或在对话中直接输入。用户原话原样进入。
- (b) LibreChat 输入框（现有 `BioHarnessComposer` 去掉模型/策略/子代理/上传以外的运行逻辑，只保留输入与附件引用，发送给 Runner）。
- (c) Runner 事件流推送 `core.state`（含 request_id、phase、must_not_stop、anchor）。
- (d) **由 Runner 执行**（它保管用户原话与会话）：等价于 `bh --workspace <root> begin --cell <cid> --question <原话>`（consumer_cli.py:82：先 `cell show` 校验，再 `bioharness-host call science_begin -`，再 `bh-project request link --op-id`）。Web 自己不调 science_begin，避免第二个科学入口。
- (e) FOUND（G12、G13）；**G14 MISSING**（link_op_id 不能由调用方派生）；Runner 本身 G57 MISSING。

### 步骤 5 关联请求到 Cell（sim 05a-05g、13d、18a-18d）

- (a) Cell 面板 Request 列表出现新请求；若 Runner 报 `LINK_PENDING`，面板显示黄色提示“Core 请求已建立，Cell 登记未确认”，按钮“核对并补登记”。
- (b) `Toast`、`RetryableError`、`Badge`。
- (c) `CellManifest.request_ids` + 每个 id 一次 `bioharness-host now <id>`（并发、缓存、哈希比对；G17/G21）。**永远显式传 request_id**：不带 id 的 `now` 会隐式选一个（sim 14g，G18）。
- (d) 对账：先 `bh-project operation <link_op_id>`；`ABSENT` → 用**同一** op_id 执行 `request link`；`COMMITTED` → 刷新。绝不重发 science_begin（consumer_cli.py:103 注释与 Web AGENTS）。冲突 `RequestOwned{owner_cell_id}` → 跳转到所属 Cell。
- (e) FOUND（G15、G16）；Request 列表 WORKAROUND（G17）。

### 步骤 6 计划（sim 06a）

- (a) “工作流”视图：上方主线卡（objective + R1..Rn，锁定标记），中间计划 DAG（步骤依赖 `depends_on`），右侧步骤详情（kind、serves、why、method、parameters、deliverable、check、needs 与 `use_resources`、`no_registered_module_for`）。计划评审 `plan_review` 显示为建议，不是门禁。
- (b) 现有 `BioHarnessWorkflowRoute`、`BioHarnessPlanGraph`（xyflow+dagre）、`bh-plan-mode-graph/list`、`bh-step-detail`。
- (c) Core `science_now(request_id)`（返回 plan、progress、step、mainline、anchor、call）；Runner 推 `core.state` 后失效刷新。
- (d) 无（计划由 Runner 里的模型提交 science_plan）。
- (e) 当前计划 FOUND（G19）；**plan_history 与交付后的进度 G20 MISSING**。

### 步骤 7 经 Hub 调用模块（sim 07a-07o、17a）

- (a) “执行”视图列出每次工具调用：工具名、模块/版本/安装 id（来自 `_meta.bioharness/hub`）、开始结束时间、isError、结果（折叠的原始 JSON）。“能力目录”页列出已绑定模块、工具与不可用原因（例如 Literature `UPSTREAM_UNAVAILABLE`）。
- (b) 现有 `BioHarnessExecutionsRoute`、`BioHarnessDomainRenderers`（只做展示）、`DataTable`、`HoverCard`。
- (c) 调用记录来自 Runner 账本（§4）；目录来自 Hub `tools/list` 的 `_meta`（`bioharness/tool-identities`、`bioharness/unavailable-details`）与 `/management/v1/status`；“实时探测”调用 `/probe`。轮询：目录 5 分钟或 `hub_generation` 变化时；调用列表由 Runner 推送。
- (d) 无。Web 不再直接执行模块（删除 `/modules/literature/run`、`/statistics/report-binding`、`/protein/run`、memory propose/report-use）。Statistics 只有 CLI，由 Runner 用 `/management/v1/cli-bindings` 给出的 argv 执行（G24）。
- (e) 目录与身份 FOUND（G22、G25）；**G23 MISSING**（tools/call 失败无结构化码）；沙箱夹具 **G26 MISSING**（Memory 0.1.x 无法从源码安装）。

### 步骤 8 收集证据（sim 07n、09b、09d）

- (a) “证据”视图按请求 → 提交 → 证据列出 id、kind、source、sha256、bytes；点开预览（文本/表格/PDF/图片/代码），顶部完整性条显示“与记录的 sha256 一致 / 已变化 / 不可读”。
- (b) 现有 `BioHarnessEvidenceRoute`、`EvidenceTable`、`PdfViewer`、`EvidenceCodeViewer`、`HistoricalEvidence`，testid `bh-evidence-*` 全部保留。
- (c) 证据清单：当前请求的提交回执（Runner 账本保存每次 science_submit 的原始响应）+ G20 的历史读取；文件预览：Web `evidence.py` 现有逻辑（读活文件、校验 sha、限定在 evidence_roots）。
- (d) 无。
- (e) 预览 WORKAROUND（G28，沿用）；越界错误 FOUND（G29）；历史快照依赖 **G20**。

### 步骤 9 提交与科学评审（sim 08a-08d、09a-09d）

- (a) 步骤详情中显示每次尝试（attempt）的状态、摘要、证据、评审结论（SUPPORTED / SUPPORTED_WITH_LIMITATIONS / CONCERNS / NOT_SUPPORTED / UNCLASSIFIED / 未评审）与 concerns、suggestions；顶部“未决关切”列表 `open_concerns`。全部是**建议**样式（灰/黄），不出现“阻塞/失败”语义。
- (b) `Badge`、`InfoHoverCard`、`Collapsible`；现有 `BioHarnessConclusionCard`。
- (c) Core `now` 的 `step.last_review`、`open_concerns`；提交回执的 `recorded.review`；历史需 G20。
- (d) 无。评审器配置在 Settings E 组。
- (e) FOUND（G30）；advisor 写路径 WORKAROUND（G31）；直接改 config.toml 会 drift（G32）。

### 步骤 10 交付（sim 10a-10d、11a-11c）

- (a) 交付卡片：答案、kind（FINAL/PARTIAL/QUESTION_FOR_USER/ABANDONED）、局限、未决关切、`review_summary`，以及 Core 给出的**中文披露行原文**（不得改写或截断）；`execution_verified:false`、`scientific_truth_verified:false` 明示“未经独立核验”。
- (b) 现有 `BioHarnessConclusionCard`、`bh-continue-core-btn`（改为“继续”→ Runner continue）。
- (c) Core `now`；Runner `core.state`、`run.ended`。
- (d) 无（交付由 Runner 的模型调用 science_deliver）。
- (e) FOUND（G34、G35）；Runner 的无进展判定 **G36 MISSING**。

### 步骤 11 写交接与 T3（sim 12a-12c）

- (a) Cell 面板“记录”页：编辑器写 Markdown，勾选“设为最后交接”；保存后列表出现新记录（只有 record_id 与 sha，时间与标题缺失，G40）。也可由 Runner 在会话结束时提议记录，用户确认后保存。
- (b) LibreChat 的 Markdown 编辑/渲染、`Checkbox`、`Toast`。
- (c) `enter` 的 `handoff_text`；其余记录用库 `read_record`（G39）。
- (d) Projects `record <cell> --file <tmp> [--handoff] --op-id <uuid5>`（BFF 写临时文件，严格 UTF-8）。成功后才刷新“最后交接”。
- (e) FOUND（G38）；读任意记录 WORKAROUND（G39）；**记录元数据 G40 MISSING**。

### 步骤 12 建子 Cell 并引用父记录（sim 13a-13h）

- (a) 画布上选中父 Cell → “新建子 Cell”（`bh-new-subproject-btn-*`，键改为 cell_id）→ 表单（名称、问题、目的、范围、可选 workdir：只能是 Project 内已存在、非符号链接的相对目录）→ 创建后弹出“引用父 Cell 的记录”多选。画布新增节点与 parent 实线；引用生成 ref 虚线。
- (b) `@xyflow/react` 自定义节点 `CellNode`、两种边：`parent`（实线，箭头 父→子）、`ref`（虚线 `strokeDasharray: '6 4'`，箭头从**来源 Cell 指向引用方**，tooltip 显示 record_id；存储方向是引用方→来源，store.py:185）；dagre 只按 parent 边布局（ref 边不参与排名，避免改变树形）。
- (c) `cell list` + 推导边（G42，BFF 计算后返回 `{nodes, edges}`）。
- (d) `cell create --parent --name --question --purpose --scope [--workdir] --op-id <uuid5>`（重放幂等，sim 13a2）；`link <child> --from-cell <src> --record <rid> --sha256 <hex> --op-id`。
- (e) FOUND（G41）；边 WORKAROUND（G42）；子 Cell 看不到父交接原文 WORKAROUND（G43）；错误文案 WORKAROUND（G44）。

### 步骤 13 新会话恢复（sim 14a-14g）

- (a) 侧栏“待处理”或 Cell 面板中点一个 Request → 打开新对话，顶部显示“从 Cell X 的 Request Y 继续”，上下文卡显示 Intent、最后交接全文、Core 当前状态与下一步 call。
- (b) 现有 `bh-open-requests-*`、`bh-return-active-run-btn`、`BioHarnessRequestHeader`。
- (c) 等价于 `bh resume --request <id>`（consumer_cli.py:118：`request owner` → `enter --cell` → `bioharness-host now <id>`），由 BFF 只读组合展示；真正继续由 Runner `start(request_id=…)` 执行。
- (d) 无。
- (e) FOUND（G46）；未登记请求报 `REQUEST_NOT_LINKED` 显示原样。

### 步骤 14 修改设置（sim 07f-07k、08d、16a-16n）

- 模型路由：🔒 表单 → BFF 先 `secret-stdin <id>`（密钥走 stdin）→ `model-route --kind --protocol --base-url --model --api-key-file <secret_ref> --limit k=v` → `model-route-check` 回显（无 base_url/key）。缺列表与删除（G47、G48）。
- 模块启停/配置：🔒（本地操作员通道）显示 `status.workspace.{generation, config_drift, binding_drift, pending_recovery}` 与 Hub `hub_current`；启停需“停 Hub → set-enabled --expected-generation → 启 Hub”（G51）；配置按 Manifest 字段渲染，`configure <ws> <deployment> <installation> <instance> <env_json>`（env_json 由 BFF 写成 0600 临时文件）。
- Core advisor / evidence_roots：🔒 托管工作区写 Manager `user-overrides.toml` 再 `apply`；在 G31 的 CLI 补齐前，这一项**只读**并显示操作说明，不让 BFF 直接写该文件（它属于 Manager 私有目录）。未托管工作区只读（G33）。
- Project 扫描根：Web 用户设置（G05）。
- 每次写后：重新读对应只读视图，比对 generation，失败原样显示 owner 的错误 JSON。

---

## 3. 轻 BFF 端点（每条都映射到 owner 调用）

约定：BFF 只做鉴权、参数校验、子进程/HTTP 调用、op_id 派生（uuid5，键 = 会话 id + 轮次 + 动作）、缓存与 SSE 失效通知。所有响应保留 owner 原始字段；owner 错误原样透传在 `error.owner` 里。Modules/Core 设置类写端点（标 operator）走现有本地操作员通道（§1.3 末）；Projects 的研究组织写操作（建项目、建 Cell、写 T3）属于普通研究动作，用普通会话。

### 3.1 Projects（库 `bioharness_projects.ProjectStore`，与 CLI 同一合同）

| BFF 端点 | owner 调用 | 备注 |
|---|---|---|
| `GET /api/projects?roots=` | `ProjectStore.discover(roots)` | roots 来自 Web 用户设置 |
| `GET /api/projects/locate?path=` | `ProjectStore.locate(path)` | |
| `POST /api/projects` | `ProjectStore.init(...)` 或 `bh-project init` | op_id；`--force` 需二次确认 |
| `GET /api/projects/{root}/manifest` | `open().project` | root 为服务器路径，BFF 限定在扫描根内 |
| `GET /api/projects/{root}/graph` | `list_cells()` + 推导边（G42） | 返回 `{nodes, edges:[{src,dst,kind,record_id?}]}`、`entry_cell_id` |
| `GET /api/projects/{root}/cells/{cid}` | `get_cell(cid)` | |
| `GET /api/projects/{root}/cells/{cid}/enter` | `enter(cid)` | |
| `POST /api/projects/{root}/cells` | `create_cell(...)` | op_id |
| `GET /api/projects/{root}/records/{cid}/{rid}?sha256=` | `read_record({cell_id,record_id,sha256})` | G39；`DamagedRecord` 原样报告 |
| `POST /api/projects/{root}/cells/{cid}/records` | `save_record(..., handoff=)` | op_id |
| `POST /api/projects/{root}/cells/{cid}/links` | `link_record(...)` | op_id |
| `PUT /api/projects/{root}/cells/{cid}/capabilities` | `set_capability_refs(cid, refs, op_id)` | |
| `POST /api/projects/{root}/cells/{cid}/requests` | `link_request(cid, rid, op_id)` | 只用于 LINK_PENDING 对账 |
| `GET /api/projects/{root}/requests/{rid}/owner` | `cell_for_request(rid)` | |
| `GET /api/projects/{root}/operations/{op_id}` | `find_op(op_id)` / `bh-project operation` | |
| `GET /api/projects/{root}/check?deep=` | `check(deep)` | 手动触发 |

### 3.2 Core（`bioharness-host` CLI；只读调用由 BFF 发起，科学写入只由 Runner 发起）

| BFF 端点 | owner 调用 | 备注 |
|---|---|---|
| `GET /api/requests/{rid}?root=` | `bioharness-host now --workspace <root> <rid>` | 必须带 rid（G18）；响应哈希做变化检测（G21） |
| `GET /api/requests/{rid}/history?root=` | **G20 MISSING** | 待 owner 裁定后接 project-governance `request` 视图或 Core `show` |
| `GET /api/requests/{rid}/evidence/{submission}/{eid}/preview?sha256=` | Web `evidence.py` 现有校验读取 | 只读 evidence_roots 内文件 |
| `GET /api/core/doctor?root=` | `bioharness-host doctor --workspace <root>` | `--ask-advisor` 仅 operator，确认费用 |
| `GET /api/core/rules` | `bioharness-host rules` | 展示科研操作规则 |

### 3.3 Modules（Hub HTTP 读；`bh-mod` 子进程写；沿用 `local_manager.py` 的子进程封装）

| BFF 端点 | owner 调用 | 备注 |
|---|---|---|
| `GET /api/modules/catalog` | Hub `POST /mcp` `tools/list`（mcp token） | 读 `_meta` 身份与不可用详情 |
| `GET /api/modules/status` | Hub `GET /management/v1/status`（management token） | 轮询 |
| `POST /api/modules/probe` | Hub `GET /management/v1/probe` | 手动 |
| `GET /api/modules/cli-bindings` | Hub `GET /management/v1/cli-bindings` | |
| `GET /api/modules/core-config` | Hub `GET /management/v1/core-config` | 只给 path/present/sha256 |
| `GET /api/settings/modules/{ws}/{inst}/{instance}/config` | `bh-mod show-config` | 脱敏 |
| `POST /api/settings/modules/{ws}/{inst}/{instance}/config` | `bh-mod configure ... <env_json 临时文件>` | operator；临时文件 0600、位于工作区外，用后删除 |
| `POST /api/settings/modules/{ws}/{inst}/{instance}/enabled` | `bh-mod set-enabled --expected-generation` | operator；G51 |
| `POST /api/settings/modules/{ws}/{inst}/{instance}/unbind` | `bh-mod unbind` | operator |
| `POST /api/settings/modules/{inst}/uninstall` | `bh-mod uninstall` | operator |
| `POST /api/settings/modules/{inst}/upgrade` | `bh-mod upgrade` | operator；首版只接受 Manager 已准备的发行参数 |
| `GET /api/settings/model-routes/{name}?kind=` | `bh-mod model-route-check` | 无 base_url/key |
| `GET /api/settings/model-routes` | **G47 MISSING** | |
| `PUT /api/settings/model-routes/{name}` | `bh-mod secret-stdin`（可选）→ `bh-mod model-route` | operator；密钥只经 stdin |
| `GET /api/settings/hub/check` | `bh-hub --check` | |
| `GET /api/settings/core-overrides` / `PUT` | **G31**：待 `bh-mod core-config` | 现阶段只读 |

### 3.4 Runner 代理（§4）

`POST /api/runner/runs`、`POST /api/runner/runs/{id}/continue`、`POST /api/runner/runs/{id}/interrupt`、`GET /api/runner/runs/{id}/events`（SSE 透传）、`GET /api/runner/conversations…`（账本只读）。BFF 只做鉴权与透传，不解释内容。

### 3.5 Web 自有

`/api/session`、`/api/health`、`/api/meta`（去掉 runtime/model/subagent 字段）、`/api/ui-preferences`（扫描根、当前 Project、布局）、`/api/workspaces/{ws}/stream`（只发“某 owner 数据已变化，请重新读取”的失效事件）。

---

## 4. Runner 合同（可插拔，位置待裁定）

Runner 是**无 UI** 的执行宿主：保管用户原话与会话、调用模型（经 model-api 路由）、执行 Core 五个 science_* 与 Hub 工具、调用 Core hook、写运行账本。Web 只通过下列接口与它交互。

### 4.1 Web 需要 Runner 暴露的接口

| 接口 | 输入 | 输出 / 语义 |
|---|---|---|
| `start` | `{project_root, cell_id, conversation_id?, request_id?, user_message(原文), attachments[{path 在 Project 内}], route?}` | `{run_id, conversation_id}`。无 request_id 时由 Runner 执行 begin+link（consumer_cli.py:82 的语义，link_op_id 由 Runner 派生，G14）；有 request_id 时先 `science_now(request_id)` |
| `continue` | `{run_id 或 conversation_id, user_message?}` | 新 run_id。用户原话必须经 Core `prompt` hook 传入（主线修订 `确认主线 A#` 只能来自这里，hooks.py:161） |
| `interrupt` | `{run_id}` | 立即结束当前回合，状态 `INTERRUPTED`；**请求保持 OPEN，不得视为交付**；正在执行的有副作用工具调用记为 `OUTCOME_UNKNOWN`，不自动重放 |
| `events`（SSE 或 WebSocket） | `run_id` 或 `conversation_id`，`Last-Event-ID` 续传 | 见 4.2；事件有单调 `seq` 与 `ts` |
| `ledger` 只读 | conversations、messages、runs、invocations、按 request_id 过滤 | 见 4.3；分页；与事件同一 id 体系 |
| `info` | — | 版本、可用路由名、当前工具目录摘要（来源：Hub tools/list 与 Core MCP） |

### 4.2 事件类型（最小集）

`run.started{run_id, conversation_id, cell_id, request_id?}` · `user.message{text}` · `model.request{route, model}` · `model.delta{text}` · `model.response{usage}` · `tool.call{call_id, tool, server(core|hub), args}` · `tool.result{call_id, is_error, meta(bioharness/hub…), result_ref}` · `core.state{request_id, phase, action, must_not_stop, anchor, plan_version?}`（每次 Core 调用后） · `link.pending{request_id, link_op_id, reconcile_argv}` · `hook.result{event, outcome: none|context|block|HOOK_FAILED, exit_code}` · `stop.blocked{reason 原文}` · `stop.no_progress{since_seq, evidence}` · `run.waiting_user{kind: QUESTION_FOR_USER|ask}` · `run.ended{reason: COMPLETED|DELIVERED|INTERRUPTED|NO_PROGRESS|HOOK_FAILED|ERROR, request_open: bool}` · `error{code, message, owner}`。

### 4.3 账本（只读）字段

conversation：`id, project_root, cell_id, created_at, title`；message：`id, conversation_id, role, text(用户原文不改写), ts`；run：`id, conversation_id, request_id?, started_at, ended_at, end_reason, route`；invocation：`id, run_id, tool, server, identity(_meta), args 原文, started_at, ended_at, is_error, result 原文或引用`；core_call：`invocation_id, request_id, response 原文`（这同时为证据视图提供“提交回执”，缓解 G20 中“当前会话内”的部分）。不得存模型私有推理。

### 4.4 Stop 语义（Core R5-H）

1. 模型回合自然结束时，Runner 调用 Core `hook stop`（会话已由 `post-tool` 绑定，tool_response 须含 request_id，G37）。
2. 输出 `{"decision":"block"}`（`must_not_stop=true`）→ Runner 判断**事实进展**：自上一次 block 以来，账本里是否出现至少一个成功的 Core 写调用（science_plan/submit/deliver 返回 `ok:true`）或成功的非 Core 工具调用。有 → 把 block 的 `reason` 作为上下文继续下一回合；无 → 发 `stop.no_progress`，结束本 run（`NO_PROGRESS`），请求保持 OPEN，界面请用户给出指示。**不设次数或时长上限**（Web AGENTS 禁止人为配额；Core 已删 MAX_STOP_BLOCKS）。
3. 输出为空（exit 0）→ 正常结束。
4. `HOOK_FAILED`（stdout `{"ok":false,"error":{"code":"HOOK_FAILED",…}}`，exit 1）→ 发 `hook.result` 与 `run.ended{HOOK_FAILED}`，原样展示 message（例如 `REQUEST_UNREADABLE … preserve its state file and restore it before retrying`），不重放、不认为已交付、不认为未发生副作用。
5. 打断：`interrupt` 后不调 stop hook 的“继续”分支，状态为 `INTERRUPTED`，请求 OPEN。

### 4.5 候选实现的已知事实（sim 17a）

`Agent(FunctionModel)` + `MCPToolset(bioharness-host mcp --workspace)` + `MCPToolset(bh-hub --transport stdio)` 可列出 13 个工具并完成真实往返。缺：账本持久化、事件序号与续传、hook 调用、打断、无进展判定、uuid5 op_id；需要依赖 `pydantic-ai-slim[mcp]==2.75.0`（fastmcp），model-api 未声明（G58）；`MCPServerStdio` 在 V2 已移除，应使用 `MCPToolset`。

---

## 5. 现有 Web：删除、保留、改造（f5019a8 行数）

### 5.1 后端 `backend/bioharness_web`（11,925 行）

| 文件 | 行数 | 处理 | 理由 / 去向 |
|---|---|---|---|
| runtime.py | 2061 | **删除** | 模型回合循环 → Runner |
| ledger.py | 816 | **删除**（Web 留一个约百行的 Runner 账本读取适配） | 账本归 Runner |
| model_config.py | 571 | **删除** | Provider/槽位/limits 与 model-api 重复；Settings C 组改走 `bh-mod model-route` |
| subagents.py | 394 | **删除** | Runner 内部事务 |
| provider.py | 311 | **删除** | model-api 已提供 |
| project_directories.py | 286 | **删除**，由 Projects 适配器替代 | 导入/新建目录归 Projects |
| local_manager.py | 411 | **保留并扩展** | 裁定 R-4：已是 `bh-mod` 子进程通道；补 configure、show-config、model-route(-check)、secret-stdin、upgrade；去掉自建的私有文件读取（`_read_private`）中与 owner 视图重复的部分 |
| api.py | 1281 | **改造**：删约 710 行（runtime router 212-482、运行与模块请求体 52-196、memory 写入与调用 647-777、模块执行 904-986、上传 988-1023、目录 469-513），新增 Projects/Requests/Runner 代理路由 | |
| domain_modules.py | 1332 | 删 `run_literature/statistics/protein`（638-1332，695 行）；目录快照与 inspect（1-637）改为读 Hub | Web 不再执行模块 |
| inputs.py | 542 | 删 165-542（378 行）；保留 `list_workspace_inputs` | 附件由 Runner 处理 |
| settings.py | 849 | 删约 280 行运行器配置；保留服务、鉴权、路径边界 | |
| core.py | 123 | 删 `CoreHost`（63-123）；保留 `core_config_args` | |
| stream.py | 98 | 删 `conversation_stream`（33-64）；保留 `version_stream` 做失效通知 | |
| capabilities.py | 680 | 删 `call_memory_tool`（154-196）；其余改读 Hub | |
| module_bindings.py | 515 | 删 `resolve_cli`（461-481）；其余只读投影保留 | |
| sources.py | 320 | **改造**：governance 视图仅用于历史 scoped 请求；新请求走 Core `now` 与 G20 的结果 | |
| evidence.py / cli.py / mcp_tools.py / app.py | 443/150/431/291 | 保留（app.py 去掉 model_store、runtime 接线；mcp_tools 只留 list/read） | |

合计删除约 **6,660 行**（整文件 4,439 行 + 部分约 2,220 行：api 710、domain_modules 695、inputs 378、settings 约 280、core 61、stream 32、capabilities 43、module_bindings 21；区间取自 web-summary §2.1，settings 为估计值）。新增预计：Projects 适配约 300 行、Runner 代理约 150 行、Settings 扩展约 250 行。

### 5.2 前端 `ui/client/src/host`（17,263 行）

| 文件 | 行数 | 处理 |
|---|---|---|
| BioHarnessModelsSettings.tsx | 704 | **删除**，换成“模型路由”面板（约 250 行），testid `bh-models-settings` 沿用给新面板；`bh-subagent-limits`、`bh-subagent-limit-*` 随功能删除 |
| BioHarnessScopePicker.tsx | 137 | **删除**（governance scope 已退役） |
| BioHarnessProjectDirectoryPicker.tsx | 172 | **改造**为 Projects discover/init |
| BioHarnessComposer.tsx | 645 | **改造**：保留输入、附件引用与发送；删除策略、子代理、模型直选与运行编排（约 400 行），`bh-quick-model-select` 改为路由名选择 |
| BioHarnessLocalManagerSettings.tsx | 357 | **保留并扩展**（启停、配置、generation、drift、Hub 当前代） |
| BioHarnessDomainModulesPanel.tsx | 971 | 删 4 个 mutation 与工作台（约 660 行），保留目录与最近调用（约 310 行） |
| BioHarnessCapabilitiesRoute.tsx | 1768 | 删 Memory propose/report-use 交互（约 760 行中的写操作部分）；recall/expand 若保留则改为只读检查器，经 Hub 调用并标注“检索 ≠ 被使用” |
| BioHarnessChatRoute.tsx / ChatBanners / RequestHeader / SidebarSection / workspace.tsx / bioharness.ts | 1101/378/361/759/689/2569 | **改造**：运行编排改为 Runner 事件；侧栏研究树从 governance scope 改为 Project/Cell；`bioharness.ts` 40 个 API 函数中约 24 个删除或改指向 |
| Workflow/Evidence/Executions/PlanGraph/ConclusionCard/DomainRenderers 等约 7,200 行 | — | **保留**，只换数据源 |
| 新增 | — | `ProjectCanvas.tsx`、`CellNode.tsx`、`CellPanel.tsx`、`ModelRoutesSettings.tsx`、`CoreSettings.tsx`（只读）、`ProjectsSettings.tsx`；预计合计约 1,200 行（业务映射与组合，不自建画布/布局） |

### 5.3 data-testid 规则

1. 保留现有 665 个 testid（清单在 `simulation/web-testids.txt`，其中 `bh-` 前缀 270 个），除非所在功能被删除；删除的 testid 在对应 PR 描述中逐个列出。
2. 改键不改名：`bh-project-item-{id}` 的 id 从 governance scope_id 改为 project_id；`bh-tree-scope-{id}` 改为 Cell 节点并用 cell_id；`bh-new-subproject-btn-{id}`→新建子 Cell；`bh-ask-in-scope-btn-{id}`→在 Cell 中提问；`bh-tree-req-{request_id}`、`bh-open-req-{request_id}` 不变。
3. 新增统一前缀：`bh-project-canvas`、`bh-cell-node-{cell_id}`、`bh-cell-edge-{parent|ref}-{src}-{dst}[-{record_id}]`、`bh-cell-panel`、`bh-cell-intent`、`bh-cell-handoff`、`bh-cell-records`、`bh-cell-requests`、`bh-cell-capabilities`、`bh-link-pending-banner`、`bh-stop-no-progress-banner`、`bh-settings-model-routes`、`bh-settings-core`、`bh-settings-projects`。

---

## 6. 分阶段 PR 计划

每个阶段都能在**沙箱**里测（不依赖 the authorized regression host）：用 `simulation.md` 的做法搭夹具——`/tmp` 下 clone 三个 owner 仓库、editable 安装、`bh-mod` 本地安装 literature 0.2.2 / memory 0.0.6 / statistics 0.1.1、HTTP Hub、假 advisor、FunctionModel。全部阶段完成后再上 the authorized regression host 跑回归。

| 阶段 | 范围 | 沙箱验收 | 依赖的缺口 |
|---|---|---|---|
| **W1** BFF 只读适配层 | Projects 库适配（discover/locate/open/graph/enter/read_record）、Core `now` 适配、Hub HTTP 只读适配（catalog/status/probe/cli-bindings/core-config）；扫描根用户设置；失效 SSE | pytest：对夹具工作区逐条断言 JSON 形状与 sim 输出一致；无写操作 | G04-G06、G42、G45（均可绕行） |
| **W2** Project 画布与 Cell 面板 | 侧栏研究树改为 Project/Cell；`/p/:pid` 画布（xyflow+dagre，parent 实线/ref 虚线）；Cell 面板只读部分（Intent、交接、记录、请求、能力） | Jest + 截图：两 Cell 夹具渲染 1 条实线 2 条虚线；testid 回归；损坏记录与 warnings 可见 | G09（只读文案）、G39、G40、G43 |
| **W3** Projects 写操作 | init（含 force 确认）、create cell、record/handoff、link、capabilities、LINK_PENDING 对账；uuid5 op_id | pytest：重放同 op_id 得同一结果；故障注入 `project.db` 只读复现 LINK_PENDING 并对账（sim 18a-18d） | G10、G44 |
| **W4** 请求视图换数据源 | 工作流/证据/结论卡改读 Core `now` + Runner 账本中的提交回执 + G20 结果；governance 仅用于旧 scoped 请求 | 夹具请求 `sci-…9d99f7` 的计划、3 次提交、评审、交付、披露全部可见；无 scope 请求不再 404 | **G20（阻塞历史部分）**、G17、G21、G28 |
| **W5** Settings 重建 | 模型路由（secret-stdin + model-route + check）、模块（status/configure/set-enabled/unbind/uninstall，generation 与 drift 展示）、Core 只读（doctor、托管说明）、Projects 设置；operator 门控；删除 SubagentLimits 面板 | 夹具上走完 sim 16a-16l；Hub 运行时启停给出明确提示；secret 不出现在任何响应与日志 | G27、G31、G33、G47、G48、G51、G55、G56 |
| **W6** 接入 Runner | 删 runtime/ledger/provider/subagents/model_config 等；对话页改读 Runner 事件；Composer 发 start/continue/interrupt；Stop/无进展/HOOK_FAILED 横幅 | 用 FunctionModel 假 Runner（扩展 sim 17a，补账本与 hook）：block→继续、无进展→结束且 OPEN、HOOK_FAILED→结束、interrupt→OPEN | **R-5 裁定、G57、G36、G58**、G14、G23 |
| **W7** 清理与文档 | 删除剩余死代码与死设置；更新 Web roadmap、architecture、tests/README；列出删除的 testid | 全量 Jest/pytest；然后 the authorized regression host 回归 | G62 |

W1-W3、W5 的大部分不依赖 Runner 裁定，可以先做；W4 的“历史”部分等 G20；W6 等 R-5。

---

## 7. 待裁定事项

| 编号 | 问题 | 选项（推荐在前） | 影响 |
|---|---|---|---|
| O-1 | Runner 放在哪里、由谁拥有（R-5） | (a) Modules 新增无 UI runner 包，基于 `routes.chat_agent` + Core MCP + Hub；(b) 留在 Web 后端但拆成独立进程；(c) 其他 | W6；Web 能删多少行 |
| O-2 | 请求完整历史的公开读取（G20） | (a) project-governance 增加只读 `request` 视图并允许无 scope 请求读证据快照；(b) Core Host 增加只读 `show`（非 MCP） | W4 |
| O-3 | Cell Intent 是否允许修订（G09） | (a) 保持不可变；(b) 只追加的修订历史 | W2 文案、W3 |
| O-4 | “管理员”身份来源 | (a) 沿用现有本地操作员通道（回环 + 独立凭据，只适合在服务器本机或 SSH 隧道操作）；(b) 为远程管理员设计角色与传输安全（Web AGENTS 要求先有鉴权设计） | W5 |
| O-5 | Core 托管配置的写入口（G31/G33） | (a) 所有 Web 工作区必须先 `bh-mod adopt`，由 Manager 提供 `core-config set`；(b) Core 自带写配置 CLI | W5 |
| O-6 | Hub 排空/重启由谁触发（G51） | (a) Hub management 提供 drain；(b) 运维手动；Web 只提示 | W5 |
| O-7 | Memory 交互是否保留在 Web（recall/expand 只读检查器） | (a) 保留只读；(b) 全部交给 Runner | W5/W6 |
| O-8 | 模型路由 headers/fallback/options、删除路由是否开放（G48） | 由 Modules 决定 | W5 |
| O-9 | 附件上传的归属：上传文件写入 Project 内哪个目录、由谁写 | (a) Runner 写入 Cell workdir 下 `inputs/`；(b) Web 保留上传端点 | W6 |
| O-10 | 沙箱夹具使用 Memory 0.0.6（因 0.1.x revision 不可达，G26） | 接受，或 Modules 先修 Manifest | 全部阶段的夹具 |

---

## 8. MISSING 缺口一览（详见 gaps.tsv）

G09 Cell Intent 不可修改（Projects）· G14 `bh begin` 不能传入 link_op_id（Modules integration）· **G20 请求完整历史无公开读取**（Core 或 project-governance）· G23 Hub tools/call 失败无结构化码（Modules Hub）· G26 Memory 0.1.x Manifest revision 不可达（Modules）· G27 `bh-mod install` 错误不透明（Modules Manager）· G33 未托管工作区 Core 配置无写接口（Core/裁定）· G36 Runner 无进展判定（Runner）· G40 T3 记录无时间/标题元数据（Projects）· G47 模型路由无列表（Modules Manager）· G48 路由删除及 headers/fallback/options 写入（Modules Manager）· G51 Hub 无排空接口（Modules）· G57 Runner 接口整体（Runner）· G58 候选 Runner 缺 MCP 依赖（Modules model-api / Runner 包）。
