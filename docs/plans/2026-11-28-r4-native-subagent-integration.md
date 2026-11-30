# R4.1 — Native Subagent 产品接入与可视化

**Current status (verified 2026-12-01):** R4.1 native Subagent engineering, private deployment and a real ON parent/child run have been observed. GitHub source baseline at audit start `4759d9c`; production `599b8f2`, Healthy, with OFF/ON/AUTO (AUTO default), three v1 reusable role presets, and 1 successful delegation with 2 successful child operations. The earlier `bb9a427` zero-child snapshot is historic. S0/S2/S3/S4 engineering closed; S1 explicit effort/provider routing and S5 matched OFF/ON/AUTO scientific utility, long-running recovery, trustworthy Core step-version binding, and independent Eval remain open. This is the sole R4.1 subordinate plan linked to V2.

**2026-11-30 工程收尾：** 原生 Subagent 代码、Web UI、直接模型调用与 Ledger/SSE 已归入 Web `main`；生产采用固定源码 `bb9a427`，配置已开启且经健康检查、认证、四个只读 Governance 工具指纹核对。当天生产 Ledger 的 7 个 Run、135 个 Operation、316 条 Event 均未出现 `delegation`/`subagent`，因此仅关闭“工程集成”阶段，不关闭 `5 的 S1/S5 真实模型、浏览器与独立科学评价。当前 Web 无遗留 Subagent 工作树；历史源码/CI/回滚保留。后续沿唯一 V2 路线的 R4 开展实际委派和科研效用验证，不另建 Subagent 重构项目。此前 Modules 的 Legion/AutoScientists/Kosmos/Research Swarm/Pydantic AI 可选工作流规划已通过独立的文档提交 `f2d5a0f` 归入 Modules `main`；仍为 PLANNED，与本次工程收尾无生产依赖。\n\n## 1. 当前基线与直接接入条件

| 来源 | 已核实状态 |
| --- | --- |
| 最终 R3 基线 | `main@c4d10f2`；R3 Web 修复 `625f3de`、`04af39a`、`33b65e5` 在其祖先链中。原工作树不改动。 |
| R3.5 记录 | `docs/plans/2026-11-28-r3-product-integration.md` 的 R3.5：260 Python tests、43 Jest tests、TypeScript/Vite 与 20/20 联合 Chromium 检查；另有既有浏览器回归。以上为该阶段历史记录，未在本轮重跑；外部付费 live LLM、生产切换与外部模块缺口仍未关闭。 |
| Native Subagent 分支 feat/native-subagent-20261128 | `eee8599`（含路线及复用索引，后端历史续自 `7cb8f0d`；R3.4 基线 `f8dcae5`）；功能提交 `b8c6f69`、修复 `f23a410`。初轮 40 passed/2 failed，修正不同 Core 主线响应形状的比较后，6/6 定向测试通过。脚本化本地 HTTP Provider + 公共 Core CLI，非真实模型科研验收。 |
| Core / Modules / Eval | Core 五接口、Module 归属和独立 Eval 不变。未来群体 Module 与商店暂缓。 |

**接入顺序：** R3.5 Bug 修复在原活动分支完成并确认最新 SHA → 在隔离分支以该精确 SHA 为基础，整合既有 Native Subagent 的两个功能提交、测试与本路线文档 → 保留全部 R3.5 修复与验收资产 → 直接进入下面 S0–S5。比较 `f8dcae5..b5b3ed4` 时只见路线文档及 R3.5 浏览器测试增量；后续修复仍需按实际 diff 处理，不能假定零冲突。合并方式由届时分支状态决定（优先保留已有代码与历史，精准解决规划冲突）；不得 reset、覆盖脏工作树或重做已实现功能。R3.5 外部 Module 未公开的能力不作为 R4.1 的新科学门禁。

当前代码已经有 `delegate_subagents` 同步 fan-out/fan-in、独立消息列表、共享预算池、工具契约白名单、父子 Operation 与取消/恢复基础。缺口是接入最新产品、面向用户的模式/模型/推理配置、可靠的步骤归属和有界结果证据、真实可视化及完整回归。先复用现有 Runtime；不引入 Pydantic AI 高层 Agent loop 或外部 CLI。

## 2. 参考实现与产品取舍

| 真实参考 | 已核实内容 | BH 复用/调整 |
| --- | --- | --- |
| [Muse Code Workflows](https://dev.meta.ai/docs/muse-code/workflows)、[官方介绍](https://dev.meta.ai/resources/blog/muse-code-new-plans-and-features) | auto / explicit / off，独立任务、阶段及自动选择；Control Room 展示子 Agent 进度、时间、用量、错误和结果。 | 三态委派策略、实时团队概览、按需查看结果；不复制其 CLI、持久团队、递归工作流或千级调度。 |
| [Muse Code 交互](https://dev.meta.ai/docs/muse-code/interactive)、[Changelog](https://dev.meta.ai/docs/muse-code/changelog) | 子 Agent 列表及历史，工作流监控，模型与 effort 配置、恢复时保留已记录选择。 | 使用真实模型和 effort 快照、活动/历史视图；不因刷新重新派发。 |
| [How We Designed Muse](https://introducing-muse.com/)、[Muse 安全设计](https://muse.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse) | 对话与任务进度并存，按目标组织操作，明确数据/权限边界。 | 轻量状态提示与可下钻执行记录；保留 BH 当前授权，不引入第二审批系统或远程电脑。 |
| [Grok Bot 官方设计](https://x.ai/news/designing-grok-bot) | 状态、预览、深入查看的分层交互；对话内嵌结构化事件；减少持续监督负担。 | 聊天显示一张委派批次卡片，详情跳转现有 Workflow/Executions；不把所有子 Agent 文本灌入主聊天。 |
| [Grok Multi-Agent](https://docs.x.ai/developers/model-capabilities/text/multi-agent) | 多路研究、Leader 汇总；官方 API 的内部子 Agent 状态不是默认可读的透明执行轨迹。 | 借鉴 leader/worker 与汇总，不接管 BH Runtime；BH 展示自身实际记录而非模拟 Grok 内部。 |
| [React Flow Sub Flows](https://reactflow.dev/learn/layouting/sub-flows)、[Dagre](https://github.com/dagrejs/dagre) | 分组节点、parentId、自动布局；部分 expand/collapse 示例属于 Pro 许可。 | 复用仓库现有固定版本 `@xyflow/react 13.0.3`、`@dagrejs/dagre 2.0.0` 与节点/边组件，使用已授权公开 API 及现有折叠/详情 UI；不复制 Pro 源码或新造布局引擎。 |
| [Pydantic AI Thinking](https://pydantic.dev/docs/ai/capabilities/thinking/)、[OpenAI model settings](https://pydantic.dev/docs/ai/api/models/openai/) | 统一 thinking 与 provider-specific effort 的映射依模型、API 类型而变；某些模型不支持关闭或调节。 | 先核实本仓实际锁定/安装版本和模型端点，验证真实 wire request；不假定最新文档等于已安装版本，不把未知参数盲传 OpenAI 兼容网关。 |

参考为公开产品文档/接口与交互原则，非复制闭源视觉源码或已获真实产品账号验收的声明。BH 视觉保持已固定的 LibreChat + dsh-context 设计系统。

### 2.1 固定源码、复用裁定与组件级拆解（2026-11-28）

参考源统一归档在现有 `BioHarness-ref/06research-workspace/`，以该目录 `_INDEX.tsv` 为源码身份索引；不把 donor 仓库 vendoring 进 Web，不创建第二份实施计划。以下为实际源码阅读与静态比对，不代表安装、构建、浏览器或 live provider 验收。根许可证已经核对；若提取源码，仍须检查具体文件、包及传递依赖许可，保留版权声明。

| 固定源码（完整 SHA 可在 ref 索引核查） | 许可 / 获取状态 | 采用方式 |
| --- | --- | --- |
| [LibreChat v0.8.9](https://github.com/LibreChat-AI/LibreChat/tree/d4e85d2205c78413ee27d631d7e3b7313556f21d) | MIT 根许可证 / ISC 包声明；已有固定归档与逐文件核验 | **直接复用已引入的 Web UI 包**，不重新拉取或另装前端 |
| [dsh-context](https://github.com/bowenliang123/dsh-context/tree/dafccf280bedba25bec4923d259411e143051613) | Apache-2.0；已有固定归档 | 延续现有视觉系统，借鉴 Agent 图谱、时间线、下钻；只适配呈现 |
| [xyflow](https://github.com/xyflow/xyflow/tree/9635a064f9d44cc10c460e3a0c9ca20ad0852450)、[Dagre](https://github.com/dagrejs/dagre/tree/9f8ee8b4ea7f0d2e4f8a3d34653f23eda05fad8d) | MIT；已有固定版本 @xyflow/react 13.0.3、@dagrejs/dagre 2.0.0 | 直接复用既有画布和布局 API；不引入新的图引擎 |
| [assistant-ui](https://github.com/assistant-ui/assistant-ui/tree/4797ce5da22845dfa0c0d2cbd115f8e6fe42d2a2) | MIT；已有 checkout | 仅补充嵌套子任务呈现参考；不是另一套 UI/runtime |
| [Muse Code SDK](https://github.com/meta-models/muse-code-sdk/tree/e6ef4a64473d9865d3dfb385688ec2caab09e5dc) | MIT；新增 shallow-full | 官方协议、事件归属与重放测试参考；无完整 Muse runtime/UI 源码 |
| [Grok Build](https://github.com/xai-org/grok-build/tree/2bdd1d6a6369de0e8c68132ea4539e9abd9e14a8) | Apache-2.0；新增 shallow-full | 官方 Rust TUI/Agent 源码；状态、恢复与 effort 测试参考，不是 Grok Bot 网页端 |
| [OpenAI Agents Python](https://github.com/openai/openai-agents-python/tree/6afdd47b4fab14d61e0e6f7c002e6ec9b36fcd71) | MIT；新增 shallow-full | Agents as tools / stream / usage 参考，不增加另一 SDK loop |
| [Pydantic AI v2.75.0](https://github.com/pydantic/pydantic-ai/tree/ffbcf3ec5fbf4cf2044ebb7366e3554c82e27a5f) | MIT；新增 shallow-sparse-partial（docs、pydantic_ai_slim）；匹配已有原生后端 CI 安装版本 | 直接复用现有 Direct API；核实 effort/usage 映射，不重写 SDK |
| Muse Code 完整产品、Grok Bot 网页端 | 未找到获许可的完整产品实现 | 官方公开设计参考，不复制闭源 UI；部分 Muse 官方交互页面复查需要登录，Grok Bot 设计页复查未取得全文，不能把宣传资料当作源码验证 |

四个新增 checkout 已核实 SHA、clean worktree、LICENSE 与 `git fsck --connectivity-only`。Pydantic 完整下载超时后，按固定 release 改用精简获取，成功；原有 Pydantic 参考 `a30f0264` 保留。没有运行 donor 安装脚本、构建、CLI 或模型调用。

#### 2.1.1 Web UI：优先直接复用 LibreChat 已采用组件

最重要发现：在当前 Web `ui/` 中，以下四个文件已存在且与固定 LibreChat 上游逐字节相同：`packages/chat/src/components/parts/SubagentCall.tsx`、`packages/chat/src/components/composer/bar/Thinking.tsx`、`Reasoning.tsx`、`Effort.tsx`（后三者同一 composer/bar 目录）。其公共导出已见 `packages/chat/src/components.ts`；无需新增聊天组件库或重新 vendoring。以下路径以 donor 根为相对位置；已引入源码对应 Web `ui/` 下同路径。

| 所需功能 | 真实上游文件 / 组件 | BH 实施定位与边界 |
| --- | --- | --- |
| 三态入口及轻量弹层 | `packages/chat/src/components/composer/bar/Chip.tsx`（ComposerChip）；已有 `Thinking.tsx` 的 Ariakit 弹层和 `Reasoning.tsx` 的 @librechat/client Popover | 在 `ui/client/src/host/BioHarnessComposer.tsx` 组合 ComposerChip 与现有 popover/可访问选择控件，复用已固定包；仅补 off/on/auto 业务枚举、文案及 API 绑定。先用已有控件，不增加 ToggleGroup 依赖或手写弹层、焦点管理。 |
| 子模型选择 | BH 已有 `BioHarnessComposer.tsx`、`BioHarnessModelsSettings.tsx` 与 ModelConfigStore 授权模型数据 | 复用现有模型选择器/数据类型，增加 inherit 与子模型字段；不复制 provider 配置页面、凭据存储。 |
| 思考强度 | `packages/chat/src/components/composer/bar/Thinking.tsx`（ThinkingControl）、`Effort.tsx`（ComposerEffort）、`Reasoning.tsx`（ReasoningControl）；`packages/data-provider/src/reasoning.ts` | 以服务端已验证能力映射成现有 SettingDefinition 和 onChange 适配；可枚举 effort 优先 ThinkingControl/ComposerEffort，数值/其它受支持类型才使用 ReasoningControl；继承与模型默认、未知/不支持应明确区分。不调用 donor endpoint。 |
| 实时子 Agent 卡片与展开 | `packages/chat/src/components/parts/SubagentCall.tsx`（SubagentCall、SubagentCallProps、SubagentCallContext）；`client/src/components/Chat/Messages/Content/Parts/SubagentCall.tsx` 是应用层适配示例 | 优先直接从 @librechat/chat/components 引入共享卡片，使用 BH Operation/Event 适配 task id、终态、摘要和真实用量；复用成熟折叠、键盘与展示。批次卡片以现有折叠/分组组合实现。不得用推测性百分比、顺序或文本冒充终态；对 donor progress 字段只做能保留真实语义的映射。 |
| 子任务读取/回放与详情 | `client/src/Providers/SubagentsHostContext.tsx`、`client/src/components/Chat/Messages/Content/SubagentProgress.tsx`、`packages/chat/src/core/stream/subagent.ts` | 借鉴 host seam 和身份关联，以 BH 自身已认证的 ledger/invocations/SSE 提供受限 host adapter；复用现有 Workflow/Executions 详情路由。禁止调用 LibreChat dataService、agent backend、subagent 控制/独立会话/审批/分叉接口。只开放 BH 支持的真实只读详情。若共享卡片依赖 donor 独立线程/状态或无法诚实映射，记录具体源码和失败条件，再从其已有低层 UI 做最小适配；不伪造 donor 状态或复制完整宿主。 |
| UI 回归 | `packages/chat/src/components/parts/__tests__/SubagentCall.spec.tsx`、`packages/chat/src/components/composer/bar/__tests__/Thinking.spec.tsx`、`Reasoning.spec.tsx` | 复用测试思想/适用 fixture（取消不误判、实时折叠/恢复、staged vs stored、键盘与弹层行为）；新增 BH host contract 测试，保留已接入 UI 原有回归。 |

#### 2.1.2 执行图、轨迹和详情：保留现有 React Flow/Dagre

- dsh-context：`src/client/components/agentGraph.tsx`（makeAgentGraph、选择处理与节点/父子关系呈现）、`agentInspector.tsx`（AgentInspector）、`pulseTimeline.tsx`（PulseTimeline）、`pulseEvents.tsx`（PulseEvents 与 PulseDelegationDetail），以及 `tests/client/components/agentGraph.spec.ts`。借鉴任务选择、节点层次、状态与用量呈现、详情下钻；其 fleet model、ViewKit、服务导航和自有布局实现不进入 BH runtime，不替换既有布局引擎。
- xyflow：`examples/react/src/examples/Subflow/index.tsx` 实际演示 parentId、Node/Edge、Controls、ReactFlowProvider；`packages/system/src/utils/subflows.ts` 提供上游分组处理。优先通过现有 `BioHarnessPlanGraph.tsx` / `BioHarnessWorkflowRoute.tsx` 的固定 React Flow+Dagre 构建执行分组和技术边；保持科学 DAG 不变，不直接复制示例中的拖拽、编辑、静态假节点。详情用现有 `BioHarnessExecutionsRoute.tsx`。没有 owner-confirmed 计划版本时仍留 Request 层。
- assistant-ui：`packages/ui/src/components/react/assistant-ui/elements/subagent-list.tsx`、`apps/docs/content/docs/tools/multi-agent.mdx`。前者是独立样式列表，但使用 completedCount 与数组顺序/百分比；不能直接把该状态模型映射 BH 并发完成顺序。后者的嵌套只读消息设计可参考；不引入其独立 transcript/runtime，不编造进度。优先既有 LibreChat 卡片，只有明确不可复用的业务显示缺口才借鉴小型呈现。

#### 2.1.3 原生 Runtime：源码机制与测试参考，不替换 BH 执行循环

| 上游源文件（均在固定 checkout 内） | 已拆解机制 | BH 处理 |
| --- | --- | --- |
| Muse Code SDK：`clients/sdk-ts/src/facade/session.ts`、`clients/sdk-ts/src/fold/session-fold.ts`、`clients/sdk-ts/test/facade-session-subagents.test.ts` | 子事件携带 durable subagent id、parent item/child session 身份；按 wire order 合并，订阅/退订与恢复测试，审批留父端 | 借鉴已记录父子 operation id、SSE 过滤和回放去重的验收；沿用 BH 当前 transport、ledger、会话和取消机制。不安装 SDK，不建立 Muse host，不导入其多级 session/控制协议。 |
| Grok Build：`crates/codegen/xai-grok-pager/docs/user-guide/16-subagents.md`、`src/scrollback/blocks/subagent.rs`、`src/app/acp_handler/subagent_lifecycle.rs`、`src/app/acp_handler/tests/subagent_attempt_lifecycle.rs`（后三者相对 pager 目录）；`crates/codegen/xai-grok-shell/src/agent/subagent/attempt_store/recovery.rs` 与相应 recovery_tests；`crates/codegen/xai-grok-pager-pty-harness/tests/pty_e2e/reasoning_efforts_menu_renders_and_remaps_on_wire.rs` | 明确启停、独立上下文与摘要、实际生命周期渲染、attempt 恢复、effort 菜单值与 wire 一致性 | 借鉴生命周期与负向恢复/模型参数测试；不复制 Rust TUI、spawn/resume scheduler、ACP、固定 personas、独立聊天与写入权限。BH 仍同步 fan-out/fan-in 且一层深度。 |
| OpenAI Agents：`examples/agent_patterns/agents_as_tools_streaming.py`、`src/agents/agent.py`、`usage.py`、`run_context.py`（后三者相对 src/agents） | Agents as tools 将子流式事件与 call id/agent 对应，主 Agent 持有综合控制权，usage/context 独立建模 | 验证父子事件归属、用量聚合、部分失败和结果回传；保留已实现 ModelClient/Runtime._model_op/共享预算池，不装 OpenAI Agents runner 或第二追踪后端。 |
| Pydantic AI v2.75.0：`pydantic_ai_slim/pydantic_ai/direct.py`、`settings.py`、`models/openai/_settings.py`、`models/openai/_reasoning.py`、`models/openai/_chat_model.py`、`usage.py`（后三组相对 pydantic_ai_slim/pydantic_ai）；`docs/direct.md`、`docs/capabilities/thinking.md` | ModelSettings.thinking；OpenAI profile 支持的 effort 与映射，openai_reasoning_effort 原生覆盖；Direct model_request/model_request_stream；UsageLimits 前置请求及响应后用量检查 | 复用已安装 Direct API，先检查实际版本/endpoint 与真实请求参数；不盲传通用 effort。Pydantic UsageLimits 不替代 BH 并发 reserve–commit–release；未知用量及取消不冒充绝对计费约束。只记录允许的参数、usage、可观测摘要，禁止保存私有 thinking。 |

#### 2.1.4 实施复用规范（R4.1 的固定选择）

1. **优先级：直接调用已采用包的公共组件/API → 薄 host adapter（类型、样式、数据映射）→ 有明确源码/许可与真实缺口的最小业务组件。** 不重写成熟组件、图布局、弹层、键盘交互、模型配置、provider client、运行账本或 SSE transport。无需新增前端库、Agent SDK 或运行框架；任何例外须在本节记录已验证不兼容点、候选版本/许可、影响范围及验收。
2. 每个实施 PR 对照本表记录 upstream SHA + source path/symbol + 实际复用方式（direct/adapt/reference）+ BH 文件 + 对应验证。直接复用无需复制文件；确需提取时保留版权与许可、仅取所需代码及依赖；不引入 donor 业务 backend、数据库、遥测、私有状态或未授权源码。参考仓只读，不随生产安装，不提交到 Web。
3. 验收不仅看 UI 形似：检查父子 identity、服务禁用和 OFF 的实际拒绝、真实 effort wire、取消/失败/未知终态、重连、非推测的步骤关系，以及同一账本/SSE 与原单 Agent 路径。真实模型质量另行验收。采用现有规范中要求的 R3/R2 全影响链回归、TS/Jest/Chromium；静态读取不算实现完成或测试 PASS。

## 3. 三态开关与配置设计

### 3.1 主入口：现有 Composer 工具栏

在现有“主模型 / 研究策略 / 添加资料”同一行添加一个紧凑 `Subagent · 关/开/自动` 按钮（按 §2.1.1 直接复用 ComposerChip、现有 Popover/Ariakit 与选择控件），点击展开设置；不增加独立聊天产品或固定大面板。

```text
┌─────────────────────────────────────────────────────────────┐
│ 输入科研问题……                                              │
│ [主模型 ▾] [研究策略 ▾] [Subagent · 自动 ▾] [资料]     [发送] │
└─────────────────────────────────────────────────────────────┘
                           ↓ 展开
                 ┌─────────────────────────────┐
                 │ 子 Agent        [关][开][自动] │
                 │ 子模型     [继承主模型      ▾] │
                 │ 思考强度   [继承/模型默认    ▾] │
                 │ 高级设置 ▸  用量观察、软告警   │
                 │ 本次运行生效，运行期间不改快照    │
                 └─────────────────────────────┘
```

| 用户文案 / 值 | 真实执行语义 |
| --- | --- |
| 关 / off | 主模型不获得委派工具；Host 在实际 dispatch 同样拒绝。沿用原单 Agent 路径，不因为关闭而降低科学证据要求或改变现有运行策略。 |
| 开 / on（显式委派） | 用户通过 UI 明确要求本次使用委派，Host 允许并提示父 Agent 在有独立子任务的合适 Core 工作步骤提出实际委派。不是强制每一步分派，也不在 NEEDS_PLAN、WAIT_FOR_USER、REVISE_PLAN、DELIVER 等阶段盲目启动。若不适合或受预算/权限约束，没有实际调用就显示未派发；保留单 Agent 完成任务的能力。 |
| 自动 / auto | 用户允许父 Agent 根据当前 Core 指导及独立性/成本自行决定是否委派；简单问答、单线依赖分析优先直接执行。无额外分类模型、关键词硬触发、固定科研模板或第二科学 Planner。父 Agent 的实际 tool call 是派发依据。 |

服务端全局 `subagents_enabled` 保留为安装/运行授权开关；未启用时 UI 诚实显示不可用、原因与设置入口，API 拒绝 on/auto（不静默降级）。新旧客户端默认 off，直至真实产品验收并经使用者决定是否将 auto 设为偏好。当前 Run 配置从启动/继续时冻结；后续改动只影响下一 Run；改变模式不自动取消或重启运行中的子 Agent。Stop 沿现有父 Run 取消接口，显示取消已请求与实际终态，首版不增加独立后台任务、子 Agent 单独重启或聊天互发消息。

### 3.2 模型、思考强度与软资源观测

- 子模型默认继承父 Run 的已固定模型、Provider 和适用推理设置；也可从现有 `ModelConfigStore.available_models()` 的授权选项明确选择 provider_id + model。不得让父/子模型自行选任意端点、传凭据或绕过允许使用的数据范围。跨 Provider 选择须由用户明确，遵守已有服务端配置/数据授权；先做同 Provider 与授权跨 Provider 的真实请求测试。
- 思考强度是模型推理参数，独立于 `standard/concise/thorough` 宿主运行策略、Core 任务类型和 Memory recall 深度。候选：继承、模型默认、低、中、高、极高（以及该模型实际支持的其他等级）。只列出已核验支持的值；无法调节/未知时明确显示“模型默认/不支持”，不模拟生效。主模型若已有 effort 也明确显示，不把子 effort 误改为全局主模型设置。
- 先检查 Pydantic AI Direct 与现有 OpenAI-compatible provider profile 的支持；按已验证 native 参数透传，记录 requested / effective / provider_reported（若有）及映射/不支持原因。不得把模型返回的私有 reasoning、ThinkingPart 或加密推理作为可视化内容。模型输出上限、reasoning tokens 与实际计费口径按真实 Provider，防止重复计数；未报告 usage 保守记未知。
- **现行规则覆盖历史首版数值：** 不执行人为并发、子任务数、轮次、时长、Token、输出和成本硬限制；可配置数值只作软告警。唯一子层深度属于科学授权/委派拓扑限制，不是资源预算。高级设置仅在现有服务授权范围内降低/调整受限值，先支持实际需要的少量配置。预算用 reserve–commit–release；输出上限兼容模型推理所需，不盲目沿用固定 cap，先核验真实请求和限制；未知实际费用不得称为硬计费上限。Off 路径保持旧行为不受子预算/输出 cap 影响。
- 配置管理归现有 Settings → Models/Capabilities，日常使用归 Composer；用户可保留会话/工作区范围的 UI 偏好，服务端记录每个 Run 实际快照。不要新增科学状态库或把 API key 暴露到浏览器。

### 3.3 最小接口接入

复用 `NewConversation` / `NewRun`，现有创建会话、发送消息与继续/Resume 路径统一接受可选 `subagents` 配置，严格校验且向后兼容：

```json
{
  "subagents": {
    "mode": "auto",
    "model_override": null,
    "reasoning_effort": "inherit"
  }
}
```

model_override 为 null 表示继承父 Run；指定时复用已有 ModelOverride/provider/model 字段。server meta/runtime 公开是否可用、模式、授权模型与已验证 effort 支持、默认/技术限制，不返回密钥或私有路径。配置由 API/Host 校验并在 start_run 前解析成不可变快照，传递给现有 `Runtime._conduct` / `_delegate` / `_model_op`；`run.started`、子操作与执行详情记录配置、实际 model、reasoning effort 的已知状态，历史不跟随当前设置变化。模型不得借 tool call 修改运行授权；未知 effort 不默默声称生效。仅需要时扩展现有 model_config schema，沿用原子存储及脱敏；不新建模型配置后端。

## 4. 可视化：现有科研流程画布 + Agent 执行轨迹

### 4.1 信息层级

参考 Muse 的 Control Room 与 Grok Bot 的逐级展示，保持现有设计与研究工作流。

1. **聊天：** 每批实际派发显示一个紧凑可展开的事件卡（例如“3 个子 Agent · 2 完成 / 1 执行中”），包含任务短标题与真实状态、耗时、已报告 token；点击展开摘要或跳转相同会话绑定的 Workflow / Executions。卡片来自账本事件，不从 assistant prose 识别。失败只进入相应子卡/执行详情，不能被当作父模型错误显示；不另建独立子会话列表。
2. **Workflow：** 现有 `BioHarnessPlanGraph` 与 `BioHarnessWorkflowRoute` 增加“显示执行轨迹”视图控制。科研计划 DAG 的节点、`depends_on`、当前步骤、状态仍完全由 Core 决定；按 2026-11-29 owner 决定，默认以紧凑子 Agent 状态图标呈现执行轨迹，不增加大型科研节点：确认版本的子任务挂在相应步骤工具栏，其他保持 Request-level；每组默认最多三个图标，余项 +N 展开（仅显示密度，不限制并发）。点击显示真实任务、最近模型/工具活动、记录状态、耗时和原 Executions 精确详情入口。保留轨迹开关、历史分页，科学依赖与技术执行归属分离。用已存在的 React Flow/Dagre 和节点业务映射，不重做画布、拖拽编辑、规划器或布局算法。
3. **Executions：** 复用已有列表、详情、筛选与分页，支持 delegation/subagent 两种 operation kind 和 parent_operation_id；父子折叠层级、单个失败和 partial/UNKNOWN 展开。点击 Agent 节点打开已有详情子页，展示任务、模型/effort、工具、时间、用量、结果/证据引用、错误、原始记录入口；返回恢复原画布视口。只展示已观测信息，未知不填假值。

### 4.2 画布示意（业务设计，不是实际截图）

```text
科研计划（Core，实线 = 科学步骤依赖）
 [R1 文献调研] ──→ [R2 方法评估 / 当前] ──→ [R3 正式分析]
                           ⋮  仅在 Host 可信步骤链接 + Owner 确认版本时显示
执行轨迹（Web，虚线 = 委派归属，不是科学依赖）
                 [Main Agent · Run]
                           │
                 [批次 1 · 3 个子任务]
                  /         |         \
      [方法 A · 完成] [方法 B · 执行中] [反证 · 失败]
         模型/effort     实际工具事件      错误/局限
                  \         |         /
                [汇总结果 · 部分完成]（仅实际批次返回后）
```

**关键：** 现有 Core 公共 `science_now` 并不总是提供 owner-confirmed `plan_version`；已有原生委派保存 request/step context 与 hash 不等于已确认计划版本。按照 AGENTS.md，缺少可信 step_link / matching plan_version 时，将 Agent 分组明确标为 **Request-level execution / 版本未知**，不连接到具体科研步骤；只因当前步骤、模型参数、时间接近或 hash 一致均不得推断归属。若有真实匹配才在该步骤显示计数/关联虚线；历史版本分开。Core scientific status 与技术 Operation state 不混用。结果卡存在不等于证据已提交或科学结果通过。

### 4.3 数据源与实时行为

沿用既有 SQLite Run/Operation/Event、`invocation_page`/invocations API、SSE 与 React Query，按 service/workspace/request/conversation/run 显式归属隔离。当前 Workflow 页主要通过版本流读取计划，需独立订阅已验证绑定会话的执行观测（复用现有 `useBioHarnessConversationEvents` / `fetchInvocations` 等实际接口，先核对命名），不能依赖聊天页面挂载。父子链接来自账本，不能由事件文本或 Graph 推断；首次/重连用持久事件与分页回放，增量实时更新。现有 `subagent.delta` 为临时流，不承诺重放丢失的文本；`operation.started/finished` 与实际可持久化报告提供可恢复终态。必要时增加最小兼容 metadata，不新建 SSE 通道/事件总线/第二执行账本。

运行状态采用原有 STARTED/SUCCEEDED/FAILED/CANCELLED/UNKNOWN 等观测状态，批次 summary 单独统计成功/失败/未知而非用批次 SUCCEEDED 掩盖失败；未派发不生成假节点，未报告用量显示“未报告”。无日志的 queued/百分比/思考内容一律不编造。浏览器切换/折叠/刷新不会停止任务或重复派发；503 保留带时间的最近确认快照；部分分页/不可读来源显式提示。主会话 history 只包含父 Agent 消息和紧凑批次结果，不混入 child model text、delta、失败、工具消息（现有 `eventsToMessages` 对 kind=model 的失败分支须特别修正）。中英文、深浅主题、键盘操作与 1440/1024/390/320px 响应布局保持 R3.5。

## 5. S0–S5 唯一从属实施清单（当前验收视图）

- [x] **S0 — Core/R3/P5 基线集成**：使用既有公开 Core 五接口和唯一 Web 运行时；R3 接入、原生模型与 Module Hub 源码历史已纳入统一候选；主线提交关系在 Git 可验证。
- [ ] **S1 — OFF/ON/AUTO、子模型、effort 的完整真实路由验收**：三态、子模型、服务授权及 run 快照的工程合同已覆盖；默认努力等级的限定真实子任务有历史证据；显式 low/high 对现行真实路由的完整报告验收仍未关闭。服务不可用与明确 OFF 不得静默委派。
- [x] **S2 — 非阻断资源观测与父子恢复（工程）**：计量和软告警不能阻止调用、截断输出或取消任务。父子 Operation、Ledger、取消的真实结果与 UNKNOWN 恢复维持安全权限和准确身份；旧硬预算验收口径已废止。
- [x] **S3 — 候选报告和工具结果的来源读取（工程 + 限定真实调用）**：使用现有 Ledger、已授权精确读取及 Core request 归属；仅已核实的 owner-confirmed plan version 才连接真实步骤；历史 source/response 保留，不通过截断冒充全量。
- [x] **S4 — UI 委派呈现（工程实现）**：聊天批次、Executions、Workflow Request-level fallback、SSE 重连及视口恢复已实现。`5ab4e1e` 的 Node24/Vite、TypeScript、Jest 60/60 与 Chromium Composer 8、Canvas 10 项隔离检查通过；之后主线产品增量尚需相应验证。
- [ ] **S5 — 最终产品与科学效益验收**：`bb9a427` 的 360/360 属历史工程证据；`5ab4e1e` 后续通过 57/57 定向后端、60/60 Jest、Node24/Vite/TypeScript 与 Chromium 两组 8+10 测试。生产 `599b8f2` 已有真实 ON 父/双子 Agent 运行。仍待同条件 OFF/ON/AUTO 质量与资源对照、独立数值与来源评估、长程恢复、可信 Core plan-version 正向绑定与独立 Eval。

最新源头：`f9fa23857bb710b989ee46f5f8b79e39b287c355`。原 R4.1 大量逐批提交、失败及修复明细保留在该提交的 Git 历史正文，**不再作为活动 TODO**。
R4 的其余 Artifacts/Comparison、真实远程执行恢复和 Desktop 目标由 [唯一 V2 产品路线 §17.3](2026-11-25-research-workspace-v2.md#173-phased-v3-roadmap-r1r4-and-continuous-real-project-acceptance) 统筹，不在本文另建路线。

### 5.1 真实生产 API 负例与下一轮精准验收（2026-11-30）

**工程证据（不等于 Subagent 通过）：** 一次用户明确选择 ON、使用现有生产 Direct API 的真实科研审查请求自然结束为 `FINISHED`，Core 六步骤和最终交付完成。持久执行账本中 11 次 Core、14 次模型、8 次父级工具 Operation，**没有 `delegation` 和 `subagent` Operation**。14 次模型请求均上报用量，总计 718,621 input tokens 和 71,674 output tokens（非费用账单）。这证明当前 Main Agent + Core + Memory/Governance 的真实链路，但 ON 未成功触发父子执行，不能将六个模型自行完成的科研步骤当成六个 Worker。未进行 OFF/AUTO 的独立对照、未验证真正的子报告/来源准确性、未证明独立科学收益；S1/S5 继续未完成。

**候选技术根因，不下定论：** 用户明确 ON，但初始 NEEDS_PLAN 阶段模型声明“当前无 `delegate_subagents` 工具”。代码按设计仅在 Core `WORK/DO_STEP` 提供该工具。之后模型串行工作。优先核查 WORK 实际送达模型的 tool schema、模型所见阶段变化及其不派发的决策原因；先复现一个含真正可并行只读任务的定向真实请求，并以至少一条真实 `delegation` + `subagent` Operation、模型实际工具调用、结果哈希和父级复核作为正向 PASS。勿靠提示词内角色名或模型自述判定成功；勿对任意 ON 任务强行派发无用子任务。保留原 OFF 权威和 AUTO 自主判断。避免未经根因排查再运行同等高消耗任务。

**历史阶段的产品需求设计（后续 `5.2 已实现）：** 用户希望“固定常用 Agent + 自动生成临时专项 Agent”并存。普通执行器仍只有现有 Web Runtime；固定角色是经过人工审核的 `可复用任务/能力配置`（如证据源核查、方法检查、反证审阅），动态角色是父模型针对本次任务生成的具体简报。未来最小接口可在已授权委派上下文中携带 `role_origin=preset|dynamic`、固定角色 `profile_id/profile_version`（动态不伪造固定身份）、实际 task/parent/child Operation、model/effort/allowlist 的冻结快照；呈现时只按实际子 Operation 出现实例。**角色标签永不授权工具、修改 Core 计划、复刻 Scientific Review、建立第二 Registry/Memory/Planner。** 固定专业方法复用 Modules 现有公开能力；配置与 UI 复用 Web ModelConfigStore、Capabilities、Executions/Workflow，不增加独立 Agent 产品。先完成实际委派与对照后再实现角色选择交互。

### 5.2 真实 ON 委派正例与最小角色配置（2026-11-30）

**真实 Provider + Core + Web API 正例：** 上一条 ON 科研请求在生产 Web 意外重启时标记 `INTERRUPTED`（当时 Module Hub 多工作区配置冲突，已由独立维护提交修复），随后使用同一 Conversation 和已记录 Core request_id 通过现有恢复 API 续接，**没有重放 `science_begin`**。续接的 Core 科研计划只有一个独立审查步骤 `dual_independent_audit`。该 run 最终自然 `FINISHED`：`delegate_subagents` 父 Operation 1/1 `SUCCEEDED`；`subagent` 子 Operation 2/2 `SUCCEEDED`；父级记录读取 3 次 `SUCCEEDED`；`science_submit` 和 `science_deliver` 各 1 次 `SUCCEEDED`。12 次模型 Operation 全部成功，Provider 上报输入 288,632 Tokens、输出 42,487 Tokens。凭据及用户原始科研数据不进入本公开仓库；带身份、回执、报告 hash 的完整私有验收保存在用户现有科研试跑目录。**通过项为真实父子调度/报告回收/Core 交付链路；不是独立科学准确性、相同资源 OFF/AUTO 对照或所有 Provider/effort 组合的验收。** 保持 S1/S5 未完成项。

**固定/动态角色最小实现（已合入主线，生产 API 已公开三种 v1 角色）：** Web 复用唯一原生 Subagent 执行器，提供通用的 evidence-auditor、method-checker、critical-reviewer 三种纯职责简报（ID + 版本 1）；父 Agent 仍可为当前任务生成无固定 ID 的 dynamic 临时子 Agent。可选角色由现有 Web 委派参数传入，固定 ID 严格按宿主白名单核验；子 Operation 记录宿主生成的 `origin=preset|dynamic` 与可信角色版本，Executions 在实际存在子 Operation 时展示身份，Composer 复用已有 LibreChat Popover 做多选。**角色不添加工具权限，不拥有科学方法、Core 计划、Memory 或独立 Runtime/Registry。** 无选中固定角色时既有 ON/AUTO 仍可动态委派，OFF 不可设置角色。

**收尾工程验收（2026-11-30，授权 Linux 隔离工作树）：** 原生 Subagent 相关 Python 回归 **57/57 PASS**；按 `ui/package-lock.json` 安装锁定依赖（忽略安装脚本），使用 Node 24.22.3 完成 Web 全量构建、Host Jest **13 suites / 60 tests PASS**。Chromium 合成数据测试中，委派设置/续接/跨工作区隔离 **8 项 PASS**，Workflow Canvas 真实执行归属、断线续接、报告身份读取等 **10 项 PASS**。首次浏览器验收发现未选择固定角色时恢复旧配置会添加 `preferred_role_ids: []`，违反旧 wire 预期；仅修正 Web 前端的空列表序列化并增加取消选择的回归后，上述浏览器用例全部通过。**TypeScript（完整构建后串行 `tsc --noEmit`）零错误 PASS。** 初次并行类型检查因与依赖包重建交叠而看到尚未生成的 donor 类型导出，不作为源码错误或通过证据。前述真实 ON 父子正例仍发生于新角色源码发布之前，不证明角色已在生产可用；生产环境未切换，正式发布另需所有者授权。独立科学 Eval、OFF/ON/AUTO 同条件效益对照仍未完成；不建立第二套 Agent Runtime。

### 5.3 2026-12-01 真实 S1 wire 与 S5 公共 PlantGrowth 同题先导对照

**S1（部分已验证，未关闭）：** 使用当前已授权的 Direct Provider 接口向同一模型发出 default、low、high 三次真实请求。模型 API 均完成且 HTTP wire 分别观察到无 `reasoning_effort` 字段、`low`、`high`；没有任何人为 `max_tokens`/输出截止。Provider 的 `provider_reported_effort` 三次均未返回有效值，因此只证实请求参数已传递、服务端没有拒绝，并**不能**证实网关/模型真正执行不同推理强度。目前生产 `/api/meta` 只声明 `inherit/default`，只有 1 个已授权模型与 1 个 Provider，没有可做的显式跨模型对照。不得擅自把 low/high 加入生产可选支持列表。S1 仍需具可审核实际支持说明及真实回传的模型/endpoint，才能关闭。

**S5（首轮先导，未关闭）：** 复用现有 `tests/live/p5_provider_comparison.py`，仅扩充 `auto` 入口与不施加人工资源硬限制的对应契约测试。公开完整 PlantGrowth 30 行输入 SHA-256 为 `bfbe0f55768ee942fcc42654d12332d89bdc71e9a0cb14ac49e8a9f1eeb02363`。同一输入、同一模型和端点，三次隔离真实 Web Runtime + 公共 Core 自然完成，无人为请求、输出 Token 或墙钟截止：

| 模式 | Web/Core 终态 | 成功子 Agent | 模型请求 | 输入 Token | 输出 Token | 总 Token | 耗时秒 | 原有固定表格格式评分 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| OFF | FINISHED / DELIVERED | 0 | 4 | 45,444 | 13,640 | 59,084 | 78.702 | 6/11 |
| ON | FINISHED / DELIVERED | 1 | 7 | 83,375 | 18,659 | 102,034 | 105.448 | 11/11 |
| AUTO | FINISHED / DELIVERED | 1 | 7 | 98,861 | 35,138 | 133,999 | 192.800 | 6/11 |

**科学质量判读：** 三份完整 Core 交付均报告正确的 ctrl、trt1、trt2 均值（5.032/4.661/5.526）、两项独立差值（−0.371/+0.494）、控制组分母百分比（−7.37%/+9.82%）、合并均值 5.0935 及其方向抵消含义；没有据此推断显著性或真实处理机制。旧评分器固定在一张表中找对照列，因此 OFF 和 AUTO 的分离表格答案触发**5 项格式假阴性**，不能把 6/11 与 11/11 用于科研准确性排名。ON 观察总 Token 为 OFF 的约 1.727 倍、耗时约 1.340 倍；AUTO 分别约 2.268 和 2.450 倍，属于本次单一样本的描述性观测，不是因果解释或总体性能结论。真实子 Agent 执行不等于科学增益。

**证据边界：** 完整原问题、原回答、各模式 Ledger/events、Provider wire 元数据、SHA、严格原评分和格式缺陷说明均保存在授权 Linux 的**独立私有验收工作区**；不提交真实模型请求内容或私有机器配置到 Web 公共仓库。OFF 在新 AUTO CLI 变更尚未提交到 Git 时启动，随后 ON/AUTO 的 Git 标识前进；审查两个提交的 diff 确认无 Web Runtime 源码改动，仅有 CLI 三态支持、测试说明与对应策略测试。仍需对复杂真实 motif 研究、重复试验、完整科学来源核验、独立 Eval、可信 Core 步骤版本正向关联及长程恢复继续评估，S5 不勾完成。

## 6. 验收矩阵与交付定义

| 范围 | 必要验证 |
| --- | --- |
| 模式与安全 | 旧客户端默认 OFF；服务禁用时 ON/AUTO 拒绝；OFF 下恶意/未知 tool call 也不执行；ON 对可拆分任务实际派发、对不合适任务不硬派；AUTO 简单/串行依赖负例与独立调研正例。不能以脚本化负例证明真实模型决策质量。 |
| 模型与 effort | inherit / 显式授权模型；父子不同模型、支持/不支持/unknown effort、实际 wire payload、真实模型身份、run 配置快照、未知/不支持设置诚实处理，用户更改设置不会改写正在运行或历史记录。 |
| 运行与恢复 | 1 个/多个 child HTTP 真实重叠、并发与用量仅作观测、partial/失败、取消/timeout/重启 UNKNOWN、无孤儿和盲目重试、保留成功产物。 |
| 科研权威与证据 | Core 唯一主线、子 Agent 无 Core/递归权限；可信匹配版本才关联步骤；missing/version drift/跨 request 不画错误边；独立任务事实/假设区分、产物授权读取/完整性、不同来源/反证、不把候选结果当作验证。 |
| 产品交互 | 真实浏览器切换三态、模型/effort、发送与 Resume；实时批次卡/展开详情/流程画布/返回视口；child error 不混入父聊天；刷新重连与独立 Workflow 页面，未派发/partial/UNKNOWN/503 与中英文/深浅主题/键盘/窄屏；原 R3.5 走查不回归。 |
| 科研价值 | 独立复杂问题、简单问题、串行计算及部分失败；记录真实用量与耗时而不人为截断的对照；实际效用而非 Agent 数量。生产运行和资源授权分开。 |

交付必须报告最终 source SHA、实际测试环境/Provider/各项真实结果、仍未解决的限制与回滚入口。S1–S4 可实现一个完整可用产品闭环，再做 S5 集中验收；不要把同阶段拆成重复的小计划。外部模块（Legion、AutoScientists、Kosmos、Pydantic AI 专业工作流及大规模 Research Swarm）仍只做既有规划；后续 dsh 风格的模块商店由 Web Capabilities 统一管理真实安装、启停与配置，不抢占 R4.1。

## 7. 历史证据与不再生效的决策

2026-11-28 至 2026-11-29 的 S1–S5、P2–P5 逐次审批、实际 Provider 请求、浏览器回归与工程失败/修复记录，保持于清理前的 Git 提交：

```bash
git show f9fa23857bb710b989ee46f5f8b79e39b287c355:docs/plans/2026-11-28-r4-native-subagent-integration.md
```

这些历史记录包含早期 4 MiB/请求次数/预算/超时、旧 `max_tokens` 和 256K 上下文阈值等**已被后续用户指令废止的约束**；不能从历史实施段落恢复为现行规则。

**现行规则：** 首要测试与工程约束见 [Web tests/README.md](../../tests/README.md) 首行。任何人为 Token/请求/轮次/时长/输出/子任务数/字节阈值只能观测，绝不限制执行或改变结论。上游真实物理容量、Core 科学状态、已授权工具和用户取消不因此失效。默认 500K Token 的上下文压缩触发值是可关闭的派生上下文管理，不是模型生成上限；所有原始科学证据和完整 Ledger 记录必须可恢复。真实网关可用输入容量未知时不得臆测。

**Git 历史是历史证据，不是当前发布证明。** 本文件不重复保留数十次累积测试日志；具体日期、原模型和失败详情按旧 SHA 查阅。

## 8. 历史修复与验收快照（2026-11-29；以 `5 最新状态为准）

| 优先级 | 所属 | 本轮独立 Web 修复候选与剩余要求（2026-11-29） |
|---|---|---|
| P0 已修复源码 | `domain_modules.py`、`api.py` | 删除旧 4 MiB 文献/统计 JSON 拒绝、文献结果保存和下载清单裁剪、100 文件发现提前结束及固定分页终止；新增完整文件身份核对和超过旧阈值的端到端模块适配测试。完整工作区文件枚举和用户请求参数不再受 Web 数字配额阻断；原文件授权及符号链接防护保持不变 |
| P1 已修复源码 | `domain_modules.py` | Statistics 上游成功退出但无明确科学验证状态时标记 `UNVERIFIED`，不伪造 `PASS`；Ledger `SUCCEEDED` 仅说明技术调用完成。模块原生验证算法仍由 Modules 拥有 |
| P1 已修复源码 | `model_config.py` / UI | 只允许真实已实现的 OpenAI-compatible Chat Completions 配置进入运行；原生 Anthropic/Gemini 未实现，旧配置保留可检查但作为不可运行；不伪装模型发现，也不引入第二套 Provider 框架 |
| P2 已修复并部署 | `runtime.py` / UI | 只公开标准科研运行这一有效方案，前端隐藏唯一选项而非展示三个同义下拉；`concise/thorough` 仅作为旧 API 请求兼容入口保留，历史 Ledger 不改写；恢复任务只保留真正可用的 Core 续接操作，不再宣称“深度预算” |
| 验收待继续 | Web 产品 | 本轮最新候选 Linux 后端 271/271、公共契约 75/75、顶层 14/14 通过（互不重叠合计 360/360），独立 Node.js 24.22.3 的前端 TypeScript --noEmit 通过、宿主 Jest 13 suites / 59 tests 通过、全套 npm/Vite 构建通过；**真实浏览器 Chromium、真实 Provider 长程父子执行、实际 Core owner-confirmed step version 与独立科研 Eval 尚未执行本轮最终验收**。历史阶段测试不冒充这些开放项目的证明 |
| 已部署、独立科学验收未完 | Web 生产 | 私有服务从 R2 `6de1b15` 经 `4da431e` 切换至 `bb9a427`，沿用既有私有端口、身份认证、Core/Modules 挂载与原 Ledger，保留此前发布包与可精确回滚的配置。正式 HTTP 登录、版本化静态资源及唯一标准策略的 API 验收通过；原有科学执行记录未迁移或删除。Chromium 完整端到端、真实长程模型科研价值及独立 Eval 仍开放。未推送 GitHub |

**分工：** 以上清单是 Web 自身适配/产品和验收工作；Core、Modules、Eval 各自拥有科学权威、专业能力、独立验证，不在本文件建立跨仓库任务执行指令。
