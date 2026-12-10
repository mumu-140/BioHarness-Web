# BioHarness-Web 设置面与职责盘点（main f5019a8，只读）

来源：本地克隆 `<web-repo>`（未修改）。明细表：`parameters/web.tsv`（190 行：env 39、config_key 9、api_setting 65、ui_setting 43、constant_hardcoded 34）。生成脚本：`parameters/build_web_tsv.py`。
行号均指 f5019a8。owner_of_truth 一列写的是应当拥有它的一方。其中 Modules / Projects 的归属依据此前的裁定和提议：provider 配置交给 Modules shared/model-api（W5），项目目录交给 Projects（12-09 裁定），运行循环拟迁到 Modules 无 UI runner（**用户尚未裁定**）。

---

## 1. 现有设置面

### 1.1 配置来源（后端）
- **环境变量**：前缀统一为 `BIOHARNESS_WEB_*`，共 36 个，全部在 `Settings.from_env`（settings.py:546-638）中解析。另有 3 个变量绕过 Settings：`BIOHARNESS_WEB_STATIC_DIR`（app.py:136）、`BIOHARNESS_MODULES_ROOT`（domain_modules.py:64）、`BIOHARNESS_ADVISOR_BINDINGS`（cli.py:128，只透传给 core_cli）。
- **仅代码字段**：有 5 个 Settings 字段没有对应的 env，只能在代码或测试里构造：`tool_timeout_seconds`、`core_read_timeout_seconds`、`module_tool_timeout_seconds`、`max_model_turns_per_run`、`model_context_chars`。
- **持久化文件**：`<LEDGER 目录>/model_config.json`（0600，model_config.py:137-247）。内容为 providers（API key 明文）、slots（chat/vision/speech/embedding）以及 subagent_limits（35 项）。这是 Web 唯一会写入的配置存储。
- **请求级策略**：`active_resource_limits` ContextVar。app.py:221 在每个请求上注入已保存的 limits，runtime.py:626 把它继承给 run。

### 1.2 API 端点（与设置相关）
| 端点 | 用途 | 性质 |
|---|---|---|
| `GET/PUT /api/settings/models`、`POST …/fetch-models`、`POST …/reset` | provider、槽位、subagent_limits | 写配置（model_config.py:528-571） |
| `GET /api/meta` | 服务、工作区、轮询间隔、runtime.enabled/model/available_models/strategies/subagents(modes, efforts, role_presets) | 只读（api.py:515-568） |
| `POST /api/workspaces/{ws}/conversations`、`…/{cid}/runs` | 按次传入 model_override、strategy、subagents{mode, model_override, reasoning_effort, preferred_role_ids}、attachments、scope | 运行参数（api.py:266-438） |
| `GET/POST /api/local-modules*` | bh-mod 目标；enable/disable/unbind/uninstall | 模块生命周期写操作（local_manager.py:359-411） |
| `GET/POST /api/workspace-directories/*` | 导入或新建项目目录 | 写目录（api.py:489-513） |
| `GET /api/workspaces/{ws}/capabilities|diagnostics|memory/status|modules/manager|domain-modules` | 能力、诊断、记忆状态、Manager 投影 | 只读 |
| `POST …/memory/recall|expand|report-use|propose` | Memory 工具调用（后两项为写） | 调用 Modules |
| `POST …/modules/literature/run`、`…/statistics/report-binding`、`…/protein/run` | Web 直接执行模块 CLI | 执行 |
| `POST …/inputs` | 上传研究输入 | 写研究目录 |

### 1.3 UI 设置面（LibreChat Settings 对话框）
- **注册表**：`ui/client/src/components/Nav/Settings/registry.tsx`，其中 `bioHarnessEntries` 在 908-950 行；tab 元数据在 `types.ts:126-157`。
- **BioHarness 新增的 5 个 tab**：
  - 模型 `bh-models-settings`：服务商、chat 槽位，以及“高级 · 运行资源与上下文” `bh-subagent-limits`（35 个 `bh-subagent-limit-{key}`）。
  - 技能 `bh-settings-skills-panel`。
  - 记忆 `bh-settings-memory-panel`。
  - 模块 `bh-settings-modules-panel`、`bh-local-manager`。
  - 诊断 `bh-settings-diagnostics-panel`。
- **深链**：`settingsRequestedTabAtom`（workspace.tsx:14，Dialog.tsx:34），入口为 `bh-sidebar-models-btn` / `bh-header-models-btn`。
- **Composer 中的按次设置**：`bh-quick-model-select`、`bh-strategy-select`、`bh-subagents-trigger`（模式、子模型、effort、`bh-role-{id}`）。
- **保留的 LibreChat 原生项**：General（外观、布局、通知）、Chat（发送、消息、会话、prompts）、About。被隐藏的有 Speech、Data、Account 三个 tab，以及 13 个设置 id（types.ts:120、registry.tsx:952-976）。

### 1.4 关键发现（死设置与重复）
- **35 个 SubagentLimits 字段中，只有 12 个有消费者，而且全部是软观测，不会截断或取消**：
  - `context_compaction_tokens`（默认 500000）和 `context_compaction_keep_tokens`：唯一真正改变行为的两项，用于触发和控制上下文压缩。
  - 只发告警或 notice：`max_children`、`max_requests`、`token_budget`、`max_child_turns`、`max_parent_turns`、`parent_context_chars`。
  - 作为超时或字节上限传给只读调用：`tool_timeout_seconds`、`module_tool_timeout_seconds`、`cli_output_bytes`。
  - 只在列表里回显：`max_upload_bytes`（上传端点 api.py:1016 并不传入它）。
  - 其余 23 个字段（全部 report_*、table_*、*_output_tokens、reserve、cli_concurrency、max_message_chars、max_attachments、max_listed_files、core_* 超时、timeout_seconds、max_concurrency、child_context_chars、max_child_tool_calls_per_turn）在 UI 上可编辑，但后端没有任何代码读取。
- **slots.vision / speech / embedding**：会被存储，但没有 UI 控件，后端也不消费。`slots.chat.temperature` 后端会消费，但 UI 没有控件。
- **10 个已定义但未被引用的常量**：HASH_LIMIT_BYTES、TABLE_*（3 个）、DEFAULT_MAX_UPLOAD_BYTES、MAX_LISTED_FILES、MAX_ATTACHMENTS_PER_MESSAGE、MAX_EVENT_CHARS、MAX_RESULT_CHARS、MAX_CHILD_RESULT_CHARS。
- **与其他 owner 重复**：
  - 模型 provider、窗口、effort 元数据：Web 自带 provider.py 和 model_config.json，与 Modules shared/model-api 重复。
  - MCP、Hub 路由，模块 CLI 路径，`BIOHARNESS_MODULES_ROOT`：越界读取 Modules 安装布局，与 Modules 重复。
  - WORKSPACES、IMPORT_ROOTS、项目目录导入与新建：与 Projects 重复。
  - scope 选择：Governance scope 已裁定退役。

---

## 2. 运行时/循环 vs 纯可视化（目标：Web 只做可视化）

### 2.1 后端 `backend/bioharness_web`（共 11,925 行）
**整体移出（约 4,850 行）**：
| 文件 | 行数 | 职责 | 去向 |
|---|---|---|---|
| runtime.py | 2061 | 模型回合循环、Core 工具与 hook 调用、MCP 工具分发、压缩、子代理委派、取消、SSE 发布 | 运行器（拟 Modules 无 UI runner） |
| ledger.py | 816 | conversations/runs/operations/events/invocations/connections 账本 | 运行器拥有；Web 只留读取适配 |
| model_config.py | 571 | provider/槽位/limits 存储与 API | Modules model-api |
| local_manager.py | 411 | bh-mod 生命周期写操作 | Modules（bh-mod / Manager） |
| subagents.py | 394 | 子代理预算池、角色预设、子代理指令 | 运行器 |
| provider.py | 311 | OpenAI-compatible 模型客户端、压缩 | Modules model-api |
| project_directories.py | 286 | 导入、新建目录，restore_connections | Projects（Web 只调用其 API） |

**部分移出（约 2,200 行）**：
- api.py 1281 行，可移出约 710 行：
  - runtime router（212-482）；
  - 运行与模块请求体（52-196）；
  - memory 写入与调用端点（647-777）；
  - 模块执行端点（904-986）；
  - 上传（988-1023）；
  - 目录端点（469-513）。
- domain_modules.py 1332 行：`run_literature/statistics/protein`（638-1332，695 行）移出；目录快照与 inspect（1-637）保留。
- inputs.py 542 行：上传、附件校验与读给模型、save_module_artifact（165-542，378 行）移出；`list_workspace_inputs` 保留。
- settings.py 849 行：约 280 行是运行器配置，可移出，包括 SubagentLimits、ModelWindow、ModelSettings、subagent/effort/window/tools 校验、import_roots、local manager。
- 其他小块：
  - core.py 123 行：`CoreHost`（63-123）移出，`core_config_args` 保留；
  - stream.py 98 行：`conversation_stream`（33-64）移出，`version_stream` 保留；
  - capabilities.py 680 行：`call_memory_tool`（154-196）移出；
  - module_bindings.py 515 行：`resolve_cli`（461-481）移出。

**保留（可视化 / 投影，约 4,850 行）**：
- 整文件保留：sources.py 320（Core/Governance 视图读取与缓存）、evidence.py 443（证据预览、内容、表格）、module_bindings.py（Manager 只读投影）、cli.py 150（只读 CLI 调用）、mcp_tools.py 431（list_tools / read_json_object 只读；call_tool 的运行分发调用方会随之消失）、`__main__` / `__init__`。
- 去掉运行接线后保留：app.py 291（会话 cookie、CSP、SPA；需去掉 model_store、runtime 接线）、capabilities.py 的技能、文档、诊断、记忆状态部分。

> 注意：Web 当前的“执行记录 / 委派批次 / 结论卡”视图读的是 Web 自己的 ledger。runtime 迁出后，这些视图需要改读运行器账本（或 Projects/Core 的投影接口）。这是迁移中唯一需要新接口的可视化依赖。

### 2.2 前端 `ui/client/src/host`（共 17,845 行）
- **整体移出，约 2,015 行**：
  - BioHarnessComposer.tsx 645（发送、运行、模型、策略、子代理、上传）；
  - BioHarnessModelsSettings.tsx 704；
  - BioHarnessLocalManagerSettings.tsx 357；
  - BioHarnessScopePicker.tsx 137；
  - BioHarnessProjectDirectoryPicker.tsx 172（也可改为调用 Projects API）。
- **部分移出**：
  - BioHarnessDomainModulesPanel.tsx 971 行：4 个 useMutation（119-290）加 4 个工作台（401-894），约 660 行移出；模块目录、最近调用、不可运行区保留，约 310 行。
  - BioHarnessCapabilitiesRoute.tsx 1768 行：记忆 recall/expand/report-use/propose 的交互（mutations 258-420，表单与结果、提案 726-1322），约 760 行移出；技能、文档、资源、记忆状态保留，约 1,000 行。
- **混合文件，需细拆（未逐行计量，合计 5,857 行）**：
  - BioHarnessChatRoute.tsx 1101：run 编排加 SSE，含 11 处 startRun/cancelRun/createConversation 等调用；转录展示保留；
  - BioHarnessChatBanners.tsx 378：HITL、继续、续跑、挂接按钮属运行侧；活动面板保留；
  - BioHarnessRequestHeader.tsx 361；
  - BioHarnessSidebarSection.tsx 759：主要是导航，含新建研究入口；
  - workspace.tsx 689：草稿与续接放在 sessionStorage；
  - bioharness.ts 2569：40 个导出 API 函数里，约 24 个是运行、配置或写操作（createConversation、startRun、cancelRun、attachConversationRequest、uploadWorkspaceInput、saveModelConfig 等，recallMemory…proposeMemory，run*Module，performLocalManagerAction，connectProjectDirectory…）。
- **保留，约 7,234 行**：
  - WorkflowRoute 778、PlanGraph 271、canvasViewport 28；
  - EvidenceRoute 830、EvidenceTable 197、EvidenceCodeViewer 94、PdfViewer 136、HistoricalEvidence 84；
  - ExecutionsRoute 664、DelegateBatch 312、DelegateIcons 170、delegateBatchEvents 154、delegateCanvas 80、executionHierarchy 70；
  - events 400、scientificViews 116、ConclusionCard 187、DomainRenderers 882、MessageBody 19、Select 37；
  - ModuleManagerSettings 253、CapabilitiesSettings 322（只读）；
  - theme.css 582、i18n 122、routes 86、gate 281、session 67、install 12。

---

## 3. 可复用的 LibreChat UI 与样式系统
- **设置框架**（`components/Nav/Settings/*`，2,867 行）：
  - `Dialog.tsx`：Headless UI Dialog 加 `@radix-ui/react-tabs`，支持移动端单栏和深链。
  - `Sidebar.tsx`、`Content.tsx`、`Section.tsx`：按 section 分组，空行自动隐藏。
  - `search.ts`：设置项搜索。
  - `registry.tsx`：声明式 `SettingEntry`，含 `show(ctx)`、keywords。
  - `controls.tsx`：`toggleControl()` 封装 `SettingsTabs/ToggleSwitch.tsx`（recoil atom）。
  - 新增可视化设置只需往 registry 和 types 里加条目。
- **组件库 `@librechat/client`**（`ui/packages/client/src/components`，约 70 个导出），可直接用于表单和面板：
  - 输入：Input、InputNumber、SecretInput、Switch、Checkbox、Radio、Slider；
  - 选择：Dropdown、ControlCombobox、InputCombobox、MultiSelect、ChoiceCards；
  - 布局：Tabs、AnimatedTabs、Collapsible、Table、DataTable、Pagination、Resizable；
  - 对话框：OGDialogTemplate、OriginalDialog、AlertDialog；
  - 浮层：Popover、HoverCard、InfoHoverCard、Tooltip；
  - 状态与标签：Badge、Tag、Chip、EmptyState、Skeleton、Shimmer、Progress、SegmentedMeter、Toast、RetryableError；
  - 表单辅助：Field、FieldMessage、Label。
  - host 代码目前主要只用了 Button、Spinner、Input、Popover、SecretInput、Skeleton。
- **原始依赖（client/package.json）**：Radix 全家（dialog、tabs、select、switch、slider、accordion、popover 等）、@ariakit/react、@headlessui/react、@tanstack/react-query v4、jotai、recoil、tailwind v4 加 tailwind-merge、tailwindcss-animate、mermaid（d3 作为传递依赖在 node_modules 中）。
- **样式**：
  - `packages/client/src/theme/`：tokens.css、theme.css、parts.css、highContrast.css、semantic tokens；
  - BioHarness 覆盖层 `host/theme.css`（582 行，Apple 风格 `--bh-*` token，只改浅色模式，暗色沿用 donor）。
- **图依赖：已经有了**。`@xyflow/react` **13.0.3** 和 `@dagrejs/dagre` **2.0.0** 是精确锁定的依赖，由 Web 提交 fd4c329（step4，2026-11-28）加入，目前只在 `host/BioHarnessPlanGraph.tsx`（只读计划 DAG）和 `host/canvasViewport.ts` 中使用。
  - 没有 elkjs。若要按此前建议改用 React Flow + ELK 布局，需要新增 `elkjs`；也可以继续用 dagre。
  - 没有 cytoscape、recharts、echarts。
