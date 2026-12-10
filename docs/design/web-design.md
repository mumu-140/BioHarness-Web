# BioHarness Web 成品设计（可视化优先 + 轻 BFF）

> **Reference material, not a plan (repository copy, 2026-12-10; trimmed 2026-12-10 per owner instruction).** Design input for the Web visualization rebuild, kept in Chinese. It keeps only reference detail that the governing documents point to: the screen-level IA and Settings inventory (§1), the journey walk-through with its evidence (§2) and the f5019a8 line-count inventory (§5). Decisions, phases, gap status, open rulings and test-identity rules live only in the active roadmap [docs/plans/2026-12-10-web-visualization-rebuild.md](../plans/2026-12-10-web-visualization-rebuild.md); BFF endpoints and the Runner contract live only in [docs/architecture.md](../architecture.md). Where this file and those two differ, they win. Gaps: [gaps.tsv](gaps.tsv). Evidence: [simulation.md](simulation.md) and [simulation/transcript.jsonl](simulation/transcript.jsonl) (fixture limits and rerun: [simulation/README.md](simulation/README.md)). Parameter inventories: [parameters/](parameters/). Private host names and sandbox paths are replaced by placeholders (`<sim-root>/`, "the authorized regression host").

版本：2026-12-10 草案。依据：四个仓库固定提交（Core `2a9f368`、Modules `93822d2`、Projects `4c214eb`、Web `f5019a8`）的源码与 AGENTS.md、`parameters/` 四份盘点、以及本目录 `simulation.md` 中**实际执行**的 TF 肽段基序研究全流程。缺口逐条见 `gaps.tsv`（以下用 G 编号引用），模拟证据用 “transcript.jsonl step NNx” 引用（如 transcript.jsonl step 04c，指 `simulation/transcript.jsonl` 中该 step 的记录）。

本文只是设计，不修改任何仓库。

---

## 0. 前提与裁定

前提与裁定只在 roadmap §2 维护（D-1…D-8 与长期规则，包括：Settings 的执行权属于各 owner，Modules 的安装/升级/配置/启停/解绑/卸载/模型路由由 Modules Manager `bh-mod` 执行，Web 不建第二套管理机制；公开接口缺口交给 owner，未解决前视图显示不可用，Web 不补位）。原草案的 R-1…R-6 已被其取代，不再在此重复。

模拟中确认、会直接影响设计的事实：

1. 一次真实流程要串起 **4 个 owner CLI**（`bh-project`、`bioharness-host`、`bh-mod`、`bh-hub`）和 1 个 HTTP 服务（Hub）。CLI 冷启动约 170–310 ms（transcript.jsonl step 19），Projects 库调用约 1.6 ms。所以 BFF 对 Projects 用库（同一合同，见 Projects architecture §4），对 Core 用 Host CLI（Web AGENTS 禁止导入 Core 私有包），对 Modules 用 Hub HTTP（读）和 `bh-mod` 子进程（写）。
2. **Projects 模式下的请求没有 scope，现有 Web 的证据与历史视图所依赖的 project-governance 读不到它们**（transcript.jsonl step 15b，G20）。这是阻塞“工作流/证据”页的头号缺口。
3. 被 Manager 托管的工作区，Core `config.toml` 由 Manager 生成；**直接改它会造成 drift 并锁死后续所有模块写操作**（transcript.jsonl step 08b/08c）。Core 的 advisor 与 evidence_roots 必须由 Manager 经其 `user-overrides.toml` + `apply` 写入（transcript.jsonl step 08d、16l）；该写入尚无 Manager 公开 CLI（G31 MISSING），Web 不代写。
4. Stop 语义已验证：`must_not_stop=true` 时每次 block，交付后放行，损坏请求时 `HOOK_FAILED` 且 exit 1（transcript.jsonl step 10c/11c/10d）。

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
| **Project 画布** | `/p/:pid` | Cell DAG：parent 实线、ref 虚线；节点上显示 Intent 摘要、Request 数与状态点、最后交接时间（G40 缺） | Projects `list_cells`（节点与公开字段 `parent_cell_id` 给出的 parent 边；ref 边待 G42，显示不可用） + Core `now`（每个 request） | 新建子 Cell、链接记录 | `@xyflow/react` + dagre（沿用 `BioHarnessPlanGraph.tsx`、`canvasViewport.ts` 的写法） |
| **Cell 面板** | `/p/:pid/c/:cid` 或画布右侧 | Intent（只读，G09）、workdir、最后交接全文、自有 T3、引用的 T3（含来源 Cell）、Request 列表、能力引用 | Projects `enter`、`read_record`（库，G39） | 写 T3、设为交接、能力引用替换、在此 Cell 开始新请求 | `Collapsible`、`Tabs`、`Badge`、`DataTable`、现有 `BioHarnessMessageBody` 渲染 Markdown |
| 对话 | `/c/:id` | LibreChat 对话 + Core 状态横幅 + Runner 事件 | Runner 事件流/账本（architecture §8） | 发消息/继续/打断 → Runner | LibreChat Chat、现有 `BioHarnessChatBanners` 的展示部分 |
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
| API key | 🔒㊙✎（`bh-mod secret-stdin` → 得到 `secret_ref`，再作为 `--api-key-file`） | 密钥从浏览器经 BFF 直接写入子进程 stdin，不落盘到 Web、不进日志（transcript.jsonl step 16a） |
| headers / fallback / options | 🔒👁 | CLI 不能写（G48），只读显示键名 |
| 删除路由 | 🔒 | 缺接口（G48） |
| 个人路由（consumer 提交） | 👁 | 服务端 DEFERRED/DISABLED，显示“未启用”（G50） |
| Memory Curator 自带 API 配置（明文 key、max_retries=0） | 🔒👁⚠ | 不走 model-api，标“不一致，需 Modules 整改”；不提供编辑 |

**D. 模块（Modules Manager / Hub，Hub 97、Memory 49、Literature 48、Knowledge 35、Environment 30、Review 20、Tool access 18、Methods 7、Statistics 2）**

| 项 | 标记 | 写路径 / 说明 |
|---|---|---|
| 安装/已绑定模块、版本、revision、可调用状态、缺失外部依赖 | 👁 | `bh-mod status`（transcript.jsonl step 07e）或 Hub `/management/v1/status`；“实时探测”按钮走 `/probe`（会列出不可用模块，transcript.jsonl step 07m） |
| 启用/停用 | 🔒✎（`bh-mod set-enabled --expected-generation`） | 需要先停 Hub（G51）；`--expected-generation` 原样取自刚读到的 Manager status，拒绝时原样显示（transcript.jsonl step 16h） |
| 解绑 / 卸载 | 🔒✎（`bh-mod unbind` / `uninstall`） | 二次确认；保留数据（Manager 语义） |
| 安装 / 升级 | 🔒✎（`bh-mod install` / `upgrade`） | Web 只把管理员给出的参数交给 `bh-mod`；发行物的获取、构建与校验都由 Manager 负责；错误不透明（G27） |
| 模块实例配置（Manifest `configuration` 字段：path/string/number/boolean/secret_ref/entrypoint_ref） | 🔒✎（`bh-mod configure`）；secret_ref 为 ㊙ | 表单从 `status.installations[].configuration` 渲染（Manifest 是唯一 schema，Web 不再校验，由 Manager 判定）；读用 `show-config`（脱敏，transcript.jsonl step 16e）；需先有带 `config_ref` 的 binding，Manager 的错误原样显示（G53）；env_json 只能以文件传入（G63） |
| 模块私有配置文件（knowledge.json、pubmed.json、web-hub.json、ToolUniverse、Legion OPTIONS、TogoSpace setting.json、EnvHub policy…） | 🔒👁 | 没有 CLI 写路径，只显示“由 owner 管理” |
| Hub 部署（token 文件、execution_roots、idle_seconds、connections、transport） | 🔒👁㊙ | 只读；token 只显示是否配置 |
| ⚠ 无作用项 | ⚠ | `BIOHARNESS_MEMORY_T1_OPTIMIZED`（Manifest 未声明，Hub 无法传入）；Literature `paperseek`/`papersearch`（声明了但代码不读）；`BIOHARNESS_TEAM_TSP_SANDBOX_VERIFIED` 写 `true` 无效（只认 `"1"`）；个人路由字段（无包声明）；Scientific Review `timeout_seconds`（已忽略） |

**E. 科学内核（Core，165 行）**

| 项 | 标记 | 写路径 / 说明 |
|---|---|---|
| advisor.factory | 🔒👁 | 托管工作区的写入属于 Manager（`user-overrides.toml` + `bh-mod apply`，transcript.jsonl step 08d）；Manager 尚无公开 CLI（G31 MISSING），在此之前只读并显示操作说明，Web 不写该文件。只允许从已安装 reviewer 工厂中选择（`TRUSTED_FACTORY_PREFIXES`，等同进程内执行代码） |
| advisor.options | 🔒㊙ | 同上；值不回显 |
| evidence_roots | 🔒👁 | 同上（transcript.jsonl step 16l）；必须是已存在的绝对目录，由 Manager 校验（manager.py:126）；显示越权读取风险说明 |
| `[[resources]]` | 👁 | 托管工作区由 Manager 按绑定生成（transcript.jsonl step 07h 后 config.toml），不手改 |
| 未托管工作区的 Core 配置 | 👁 | Core 没有写接口（G33），显示 `bioharness-host doctor` 结果 |
| doctor / `--ask-advisor` | 🔒（ask-advisor 会产生模型费用） | 只读诊断 |
| 进程边界类：`BIOHARNESS_WORKSPACE/STATE/CONFIG`、`--workspace/--config`、受管记录库 PostgreSQL、`ManagedDeployment.*` | 🔒👁㊙ | 部署项，不在 Web 改 |
| ⚠ 无作用项 | ⚠ | `hosts.presentation.*`（5 项）、`--full`、`advisor.timeout_seconds`、CLI 输出格式——Core 已不截断，Web 自己负责折叠显示（core-summary §4.2） |

**F. 运行（Runner，待 O-1 裁定）**

| 项 | 标记 | 说明 |
|---|---|---|
| 对话使用的模型路由名 | ✎（Runner 的配置接口） | 只选路由名；Provider 细节在 C 组 |
| 现有 35 个 SubagentLimits | ⚠/删除 | 23 个没有任何消费方、12 个只观测或告警（web-summary §1.4）。随 `model_config.py` 删除；Runner 若需要参数，由 Runner owner 声明 |
| slots.vision/speech/embedding、`temperature` | ⚠/删除 | 存储但不消费 / 有消费无控件 |

**G. 诊断（只读）**——`bh doctor`、`bioharness-host doctor`、`bh-hub --check`、`bh-project check`、Hub `/health`（unified_http 部署时）。现有 `bh-settings-diagnostics-panel` 保留。

**H. Web 服务自身（`BIOHARNESS_WEB_*` 36 个 env）**——🔒👁，只显示非密钥项；`ACCESS_TOKEN` 只显示 `token_length_ok`。

权限模型：普通浏览器会话只有一个访问令牌（`BIOHARNESS_WEB_ACCESS_TOKEN`），**本身不区分管理员**。现有 Web 已有一条独立的“本地操作员”通道：`/api/local-modules` 只接受回环地址、拒绝任何反向代理头，并要求请求头 `x-bioharness-local-operator` 与 `BIOHARNESS_WEB_LOCAL_MANAGER_OPERATOR_TOKEN_FILE` 中的独立凭据匹配（local_manager.py:361-380，settings.py:363-366）。本设计把所有 🔒 写操作都挂到这条通道上；是否需要远程管理员角色列入待裁定（roadmap §5 O-4）。

执行权：Settings 对管理员开放，但安装、升级、配置、启停、解绑、卸载与模型路由的执行权属于 Modules Manager（`bh-mod`）；Projects 与 Core 设置同样只走各自 owner 的写路径。Web 只调用 owner 的公开 CLI/接口，密钥经 stdin 传入，原样显示 owner 返回的结果、generation 与 drift；退出不明时显示“未知”，然后重读 Manager status。Web 不设操作队列或回执库、不重试、不加锁、不做 generation 记账、不写配置文件、不重新校验 Manifest 或配置、不保存模块状态（roadmap §2.1 D-7）。

---

## 2. 研究旅程（逐步设计）

格式：(a) 屏幕与用户动作；(b) 复用组件；(c) 读：owner / 接口 / 轮询或推送；(d) 写：owner 路径；(e) 缺口状态。模拟证据在 `simulation.md`。

### 步骤 1 建项目（transcript.jsonl step 01-init、01b、01c）

- (a) 侧栏“新建项目” `bh-new-project-btn` → 对话框：选目录（新目录或已有目录）、名称、研究问题、目的、范围（三项必须同时填，cli.py:86）。若目录下恰好有一个旧 Project，显示“提升为根”选项（`--force`）。
- (b) `OGDialogTemplate`、`Input`、`Field/FieldMessage`；目录选择沿用 `BioHarnessProjectDirectoryPicker.tsx` 的外观，但数据改走 Projects。
- (c) 无。
- (d) Projects：`bh-project --root <dir> init --name --question --purpose --scope --op-id <uuid5(会话,动作)>` → ProjectManifest。错误 `ProjectExists{project_id}` → 提示“打开它”；`NestedProject{outer_root}` → 提示“打开外层项目”；`ContainsProject{inner_roots}` → 提示 `--force` 或换目录。
- (e) FOUND（G01-G03）。意图来源（读本地文档、和用户讨论）属于调用方，若要让模型帮忙起草，走 Runner，Projects 只接收确定的 Intent。

### 步骤 2 打开 / 发现（transcript.jsonl step 02a-02e）

- (a) 首页列出扫描根下的 Project；“添加扫描根”；手输路径 → 定位到所属 Project。
- (b) 侧栏现有 `bh-project-list`、`bh-project-item-*`（键从 governance scope_id 改为 project_id）、`EmptyState`。
- (c) Projects 库 `ProjectStore.discover(roots)`（多根，store.py:1014）；`locate(path)`；`open().project`。**轮询**：列表打开时 30 s 一次，或用户点刷新；无推送（G45）。
- (d) 扫描根写到 Web 用户设置（G05）。
- (e) FOUND；被复制的 Project 打开报 `InvalidProject`（G07，WORKAROUND：原样展示 owner 错误，不附 Web 自拟的解释；专用错误码属 Projects 的可选改进）。

### 步骤 3 进入入口 Cell、设定问题（transcript.jsonl step 03a、03b）

- (a) 打开 Project 即进入画布，入口 Cell 高亮；右侧 Cell 面板显示 Intent、workdir、最后交接、记录、请求、能力引用。“设定问题”只能在 init 时完成；面板里的 Intent 是只读，旁边按钮是“以新问题开始请求”或“新建子 Cell”。
- (b) Cell 面板：`Collapsible`、`Badge`、`Tag`（能力引用）、`MultiSelect`（编辑能力引用）。
- (c) Projects `enter(cell_id)`（库），返回 project/cell/workdir/handoff_text/damaged_records/warnings；`damaged_records` 与 `warnings` 必须显示（不得隐藏损坏）。
- (d) 能力引用：`set_capability_refs(cell_id, [...], op_id)`。
- (e) **G09 MISSING**（Intent 不可修改，需 Projects 裁定）；G10 WORKAROUND（expected_delivery 只能用库写）；G11 FOUND。

### 步骤 4 开始 Core 请求（transcript.jsonl step 04a-04c）

- (a) 在 Cell 面板点“在此 Cell 提问”（`bh-ask-in-scope-btn-*`，键改为 cell_id）或在对话中直接输入。用户原话原样进入。
- (b) LibreChat 输入框（现有 `BioHarnessComposer` 去掉模型/策略/子代理/上传以外的运行逻辑，只保留输入与附件引用，发送给 Runner）。
- (c) Runner 事件流推送 `core.state`（含 request_id、phase、must_not_stop、anchor）。
- (d) **由 Runner 执行**（它保管用户原话与会话）：等价于 `bh --workspace <root> begin --cell <cid> --question <原话>`（consumer_cli.py:82：先 `cell show` 校验，再 `bioharness-host call science_begin -`，再 `bh-project request link --op-id`）。Web 自己不调 science_begin，避免第二个科学入口。
- (e) FOUND（G12、G13）；**G14 MISSING**（link_op_id 不能由调用方派生）；Runner 本身 G57 MISSING。

### 步骤 5 关联请求到 Cell（transcript.jsonl step 05a-05g、13d、18a-18d）

- (a) Cell 面板 Request 列表出现新请求；若 Runner 报 `LINK_PENDING`，面板显示黄色提示“Core 请求已建立，Cell 登记未确认”，按钮“核对并补登记”。
- (b) `Toast`、`RetryableError`、`Badge`。
- (c) `CellManifest.request_ids` + 每个 id 一次 `bioharness-host now <id>`（并发、缓存、哈希比对；G17/G21）。**永远显式传 request_id**：不带 id 的 `now` 会隐式选一个（transcript.jsonl step 14g，G18）。
- (d) 对账：先 `bh-project operation <link_op_id>`；`ABSENT` → 用**同一** op_id 执行 `request link`；`COMMITTED` → 刷新。绝不重发 science_begin（consumer_cli.py:103 注释与 Web AGENTS）。冲突 `RequestOwned{owner_cell_id}` → 跳转到所属 Cell。
- (e) FOUND（G15、G16）；Request 列表 WORKAROUND（G17）。

### 步骤 6 计划（transcript.jsonl step 06a）

- (a) “工作流”视图：上方主线卡（objective + R1..Rn，锁定标记），中间计划 DAG（步骤依赖 `depends_on`），右侧步骤详情（kind、serves、why、method、parameters、deliverable、check、needs 与 `use_resources`、`no_registered_module_for`）。计划评审 `plan_review` 显示为建议，不是门禁。
- (b) 现有 `BioHarnessWorkflowRoute`、`BioHarnessPlanGraph`（xyflow+dagre）、`bh-plan-mode-graph/list`、`bh-step-detail`。
- (c) Core `science_now(request_id)`（返回 plan、progress、step、mainline、anchor、call）；Runner 推 `core.state` 后失效刷新。
- (d) 无（计划由 Runner 里的模型提交 science_plan）。
- (e) 当前计划 FOUND（G19）；**plan_history 与交付后的进度 G20 MISSING**。

### 步骤 7 经 Hub 调用模块（transcript.jsonl step 07a-07o、17a）

- (a) “执行”视图列出每次工具调用：工具名、模块/版本/安装 id（来自 `_meta.bioharness/hub`）、开始结束时间、isError、结果（折叠的原始 JSON）。“能力目录”页列出已绑定模块、工具与不可用原因（例如 Literature `UPSTREAM_UNAVAILABLE`）。
- (b) 现有 `BioHarnessExecutionsRoute`、`BioHarnessDomainRenderers`（只做展示）、`DataTable`、`HoverCard`。
- (c) 调用记录来自 Runner 账本（architecture §8）；目录来自 Hub `tools/list` 的 `_meta`（`bioharness/tool-identities`、`bioharness/unavailable-details`）与 `/management/v1/status`；“实时探测”调用 `/probe`。轮询：目录 5 分钟或 `hub_generation` 变化时；调用列表由 Runner 推送。
- (d) 无。Web 不再直接执行模块（删除 `/modules/literature/run`、`/statistics/report-binding`、`/protein/run`、memory propose/report-use）。Statistics 只有 CLI，由 Runner 用 `/management/v1/cli-bindings` 给出的 argv 执行（G24）。
- (e) 目录与身份 FOUND（G22、G25）；**G23 MISSING**（tools/call 失败无结构化码）；沙箱夹具 **G26 MISSING**（Memory 0.1.x 无法从源码安装）。

### 步骤 8 收集证据（transcript.jsonl step 07n、09b、09d）

- (a) “证据”视图按请求 → 提交 → 证据列出 id、kind、source、sha256、bytes；点开预览（文本/表格/PDF/图片/代码），顶部完整性条显示“与记录的 sha256 一致 / 已变化 / 不可读”。
- (b) 现有 `BioHarnessEvidenceRoute`、`EvidenceTable`、`PdfViewer`、`EvidenceCodeViewer`、`HistoricalEvidence`，testid `bh-evidence-*` 全部保留。
- (c) 证据清单：当前请求的提交回执（Runner 账本保存每次 science_submit 的原始响应）+ G20 的历史读取；文件预览：Web `evidence.py` 现有逻辑（读活文件、校验 sha、限定在 evidence_roots）。
- (d) 无。
- (e) 预览 WORKAROUND（G28，沿用）；越界错误 FOUND（G29）；历史快照依赖 **G20**。

### 步骤 9 提交与科学评审（transcript.jsonl step 08a-08d、09a-09d）

- (a) 步骤详情中显示每次尝试（attempt）的状态、摘要、证据、评审结论（SUPPORTED / SUPPORTED_WITH_LIMITATIONS / CONCERNS / NOT_SUPPORTED / UNCLASSIFIED / 未评审）与 concerns、suggestions；顶部“未决关切”列表 `open_concerns`。全部是**建议**样式（灰/黄），不出现“阻塞/失败”语义。
- (b) `Badge`、`InfoHoverCard`、`Collapsible`；现有 `BioHarnessConclusionCard`。
- (c) Core `now` 的 `step.last_review`、`open_concerns`；提交回执的 `recorded.review`；历史需 G20。
- (d) 无。评审器配置在 Settings E 组。
- (e) FOUND（G30）；advisor 写路径 **G31 MISSING**（待 Manager 公开 CLI，期间只读）；直接改 config.toml 会 drift（G32）。

### 步骤 10 交付（transcript.jsonl step 10a-10d、11a-11c）

- (a) 交付卡片：答案、kind（FINAL/PARTIAL/QUESTION_FOR_USER/ABANDONED）、局限、未决关切、`review_summary`，以及 Core 给出的**中文披露行原文**（不得改写或截断）；`execution_verified:false`、`scientific_truth_verified:false` 明示“未经独立核验”。
- (b) 现有 `BioHarnessConclusionCard`、`bh-continue-core-btn`（改为“继续”→ Runner continue）。
- (c) Core `now`；Runner `core.state`、`run.ended`。
- (d) 无（交付由 Runner 的模型调用 science_deliver）。
- (e) FOUND（G34、G35）；Runner 的无进展判定 **G36 MISSING**。

### 步骤 11 写交接与 T3（transcript.jsonl step 12a-12c）

- (a) Cell 面板“记录”页：编辑器写 Markdown，勾选“设为最后交接”；保存后列表出现新记录（只有 record_id 与 sha，时间与标题缺失，G40）。也可由 Runner 在会话结束时提议记录，用户确认后保存。
- (b) LibreChat 的 Markdown 编辑/渲染、`Checkbox`、`Toast`。
- (c) `enter` 的 `handoff_text`；其余记录用库 `read_record`（G39）。
- (d) Projects 公开库 `save_record(cell_id, text, handoff=, op_id=<uuid5>)`（与 CLI `record --file … [--handoff] --op-id` 同一合同，严格 UTF-8）。成功后才刷新“最后交接”。
- (e) FOUND（G38）；读任意记录 WORKAROUND（G39）；**记录元数据 G40 MISSING**。

### 步骤 12 建子 Cell 并引用父记录（transcript.jsonl step 13a-13h）

- (a) 画布上选中父 Cell → “新建子 Cell”（`bh-new-subproject-btn-*`，键改为 cell_id）→ 表单（名称、问题、目的、范围、可选 workdir：只能是 Project 内已存在、非符号链接的相对目录）→ 创建后弹出“引用父 Cell 的记录”多选。画布新增节点与 parent 实线；引用生成 ref 虚线。
- (b) `@xyflow/react` 自定义节点 `CellNode`、两种边：`parent`（实线，箭头 父→子）、`ref`（待 G42 公开后启用；虚线 `strokeDasharray: '6 4'`，箭头从**来源 Cell 指向引用方**，tooltip 显示 record_id；存储方向是引用方→来源，store.py:185）；dagre 只按 parent 边布局（ref 边不参与排名，避免改变树形）。
- (c) `list_cells`：节点与公开字段 `parent_cell_id` 给出的 parent 边。ref 边没有公开接口（**G42 MISSING**，owner Projects）：在 Projects 公开之前画布不画 ref 虚线、显示“引用边不可用（G42）”；Web 不从 `record_refs` 自行推导（那等于复刻 Projects 未导出的 `derived_edges` 语义）。
- (d) `cell create --parent --name --question --purpose --scope [--workdir] --op-id <uuid5>`（重放幂等，transcript.jsonl step 13a2）；`link <child> --from-cell <src> --record <rid> --sha256 <hex> --op-id`。
- (e) FOUND（G41）；ref 边 **G42 MISSING**（parent 边可用）；子 Cell 看不到父交接原文 WORKAROUND（G43）；错误文案 WORKAROUND（G44）。

### 步骤 13 新会话恢复（transcript.jsonl step 14a-14g）

- (a) 侧栏“待处理”或 Cell 面板中点一个 Request → 打开新对话，顶部显示“从 Cell X 的 Request Y 继续”，上下文卡显示 Intent、最后交接全文、Core 当前状态与下一步 call。
- (b) 现有 `bh-open-requests-*`、`bh-return-active-run-btn`、`BioHarnessRequestHeader`。
- (c) 等价于 `bh resume --request <id>`（consumer_cli.py:118：`request owner` → `enter --cell` → `bioharness-host now <id>`），由 BFF 只读组合展示；真正继续由 Runner `start(request_id=…)` 执行。
- (d) 无。
- (e) FOUND（G46）；未登记请求报 `REQUEST_NOT_LINKED` 显示原样。

### 步骤 14 修改设置（transcript.jsonl step 07f-07k、08d、16a-16n）

- 模型路由：🔒 表单 → BFF 先 `secret-stdin <id>`（密钥走 stdin）→ `model-route --kind --protocol --base-url --model --api-key-file <secret_ref> --limit k=v` → `model-route-check` 回显（无 base_url/key）。缺列表与删除（G47、G48）。
- 模块安装/升级/启停/配置/解绑/卸载：🔒（本地操作员通道）一次管理员动作 = 一次 `bh-mod` 调用；显示 Manager 返回的 `status.workspace.{generation, config_drift, binding_drift, pending_recovery}` 与 Hub `hub_current`（原样）；启停需管理员先停 Hub（G51），Web 不启停 Hub；配置按 Manifest 字段渲染后调用 `configure <ws> <deployment> <installation> <instance> <env_json>`（env_json 只能是文件，BFF 为单次调用写 0600 临时文件并在调用后删除，G63）。
- Core advisor / evidence_roots：🔒 写入属于 Manager（托管工作区 `user-overrides.toml` + `apply`）；Manager 公开 CLI 补齐前（G31 MISSING）这一项**只读**并显示操作说明，Web 不写、不读该 Manager 私有文件。未托管工作区只读（G33）。
- Projects 设置：只走 `bh-project`/公开库写路径（如能力引用）。
- Project 扫描根：Web 用户设置（G05）。
- 每次调用后：原样显示 owner 的结果或错误 JSON；退出不明显示“未知”并重读 Manager status。Web 不排队、不重试、不加锁、不记 generation、不重新校验。

---

## 3. 轻 BFF 端点（已移至 architecture）

端点表只在 [docs/architecture.md §4](../architecture.md#4-integration-through-the-bff) 维护，此处不再重复。

---

## 4. Runner 合同（已移至 architecture）

Runner 接口、事件、账本字段、Stop 语义与候选实现事实只在 [docs/architecture.md §8](../architecture.md#8-runner-boundary) 维护，此处不再重复。

---

## 5. 现有 Web：删除、保留、改造（f5019a8 行数；估计，非验收事实）

### 5.1 后端 `backend/bioharness_web`（11,925 行）

| 文件 | 行数 | 处理 | 理由 / 去向 |
|---|---|---|---|
| runtime.py | 2061 | **删除** | 模型回合循环 → Runner |
| ledger.py | 816 | **删除**（Web 留一个约百行的 Runner 账本读取适配） | 账本归 Runner |
| model_config.py | 571 | **删除** | Provider/槽位/limits 与 model-api 重复；Settings C 组改走 `bh-mod model-route` |
| subagents.py | 394 | **删除** | Runner 内部事务 |
| provider.py | 311 | **删除** | model-api 已提供 |
| project_directories.py | 286 | **删除**，由 Projects 适配器替代 | 导入/新建目录归 Projects |
| local_manager.py | 411 | **保留为 `bh-mod` 调用通道并瘦身** | 补 install、upgrade、configure、show-config、model-route(-check)、secret-stdin；删除 Web 侧的进程锁、发行/绑定/generation 预检、私有文件读取（`_read_private`）与 show-config 字段过滤，Manager 结果原样返回（roadmap §2.1 D-7） |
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
| BioHarnessLocalManagerSettings.tsx | 357 | **保留并扩展**（安装、升级、启停、配置、解绑、卸载的调用入口；原样显示 Manager 的结果、generation、drift 与 Hub 当前代；前端不做预检、记账或重试） |
| BioHarnessDomainModulesPanel.tsx | 971 | 删 4 个 mutation 与工作台（约 660 行），保留目录与最近调用（约 310 行） |
| BioHarnessCapabilitiesRoute.tsx | 1768 | 删 Memory propose/report-use 交互（约 760 行中的写操作部分）；recall/expand 若保留则改为只读检查器，经 Hub 调用并标注“检索 ≠ 被使用” |
| BioHarnessChatRoute.tsx / ChatBanners / RequestHeader / SidebarSection / workspace.tsx / bioharness.ts | 1101/378/361/759/689/2569 | **改造**：运行编排改为 Runner 事件；侧栏研究树从 governance scope 改为 Project/Cell；`bioharness.ts` 40 个 API 函数中约 24 个删除或改指向 |
| Workflow/Evidence/Executions/PlanGraph/ConclusionCard/DomainRenderers 等约 7,200 行 | — | **保留**，只换数据源 |
| 新增 | — | `ProjectCanvas.tsx`、`CellNode.tsx`、`CellPanel.tsx`、`ModelRoutesSettings.tsx`、`CoreSettings.tsx`（只读）、`ProjectsSettings.tsx`；预计合计约 1,200 行（业务映射与组合，不自建画布/布局） |

### 5.3 data-testid 规则

只在 roadmap §6 维护。

---

## 6–8. 分阶段计划、待裁定事项、MISSING 缺口（已移出）

原草案的分阶段 PR 计划、待裁定事项与 MISSING 缺口一览已被取代，不再保留在本文件：阶段 W1–W7 只见 roadmap §3，待裁定事项只见 roadmap §5，缺口状态只见 [gaps.tsv](gaps.tsv) 与 roadmap §4（当前 FOUND 36、WORKAROUND 10、MISSING 17，共 63 项）。
