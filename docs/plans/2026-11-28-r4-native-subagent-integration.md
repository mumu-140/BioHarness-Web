# R4.1 — Native Subagent 产品接入与可视化

**状态：S0 基线已集成；S1 默认强度真实 Web 子任务已通过，显式 low/high 仍待完整真实端点验收；S2 隔离工程验收完成，已合并 main；S3 工程与限定真实 Provider 读取验收通过；S4 Web 产品呈现及视口恢复、活动子任务 SSE 重连的隔离验收完成；S5 集中工程验收通过，新增真实 Provider/独立科研质量仍待验证；真实 Core owner-confirmed 版本与 S5 科研验收保持独立，2026-11-29。** 本文是 [唯一产品路线 §17.6](2026-11-25-research-workspace-v2.md) 的从属实施文档，只维护 R4.1 的设计、实施顺序与验收清单。R3 收尾后直接接入，不再另起架构、计划或前端。源码验收不等于产品验收、功能启用或生产部署。

## 1. 当前基线与直接接入条件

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
                 │ 高级设置 ▸  并发上限、预算、超时 │
                 │ 本次运行生效，运行期间不改快照    │
                 └─────────────────────────────┘
```

| 用户文案 / 值 | 真实执行语义 |
| --- | --- |
| 关 / off | 主模型不获得委派工具；Host 在实际 dispatch 同样拒绝。沿用原单 Agent 路径，不因为关闭而降低科学证据要求或改变现有运行策略。 |
| 开 / on（显式委派） | 用户通过 UI 明确要求本次使用委派，Host 允许并提示父 Agent 在有独立子任务的合适 Core 工作步骤提出实际委派。不是强制每一步分派，也不在 NEEDS_PLAN、WAIT_FOR_USER、REVISE_PLAN、DELIVER 等阶段盲目启动。若不适合或受预算/权限约束，没有实际调用就显示未派发；保留单 Agent 完成任务的能力。 |
| 自动 / auto | 用户允许父 Agent 根据当前 Core 指导及独立性/成本自行决定是否委派；简单问答、单线依赖分析优先直接执行。无额外分类模型、关键词硬触发、固定科研模板或第二科学 Planner。父 Agent 的实际 tool call 是派发依据。 |

服务端全局 `subagents_enabled` 保留为安装/运行授权开关；未启用时 UI 诚实显示不可用、原因与设置入口，API 拒绝 on/auto（不静默降级）。新旧客户端默认 off，直至真实产品验收并经使用者决定是否将 auto 设为偏好。当前 Run 配置从启动/继续时冻结；后续改动只影响下一 Run；改变模式不自动取消或重启运行中的子 Agent。Stop 沿现有父 Run 取消接口，显示取消已请求与实际终态，首版不增加独立后台任务、子 Agent 单独重启或聊天互发消息。

### 3.2 模型、思考强度与预算

- 子模型默认继承父 Run 的已固定模型、Provider 和适用推理设置；也可从现有 `ModelConfigStore.available_models()` 的授权选项明确选择 provider_id + model。不得让父/子模型自行选任意端点、传凭据或绕过允许使用的数据范围。跨 Provider 选择须由用户明确，遵守已有服务端配置/数据授权；先做同 Provider 与授权跨 Provider 的真实请求测试。
- 思考强度是模型推理参数，独立于 `standard/concise/thorough` 宿主运行策略、Core 任务类型和 Memory recall 深度。候选：继承、模型默认、低、中、高、极高（以及该模型实际支持的其他等级）。只列出已核验支持的值；无法调节/未知时明确显示“模型默认/不支持”，不模拟生效。主模型若已有 effort 也明确显示，不把子 effort 误改为全局主模型设置。
- 先检查 Pydantic AI Direct 与现有 OpenAI-compatible provider profile 的支持；按已验证 native 参数透传，记录 requested / effective / provider_reported（若有）及映射/不支持原因。不得把模型返回的私有 reasoning、ThinkingPart 或加密推理作为可视化内容。模型输出上限、reasoning tokens 与实际计费口径按真实 Provider，防止重复计数；未报告 usage 保守记未知。
- 沿用首版有界默认：depth=1、4 个并发、每 Run 8 个接受任务、子模型 4 轮/120 秒、共享估计 token 与请求预算（保留父 Agent 综合预算）。高级设置仅在现有服务授权范围内降低/调整受限值，先支持实际需要的少量配置。预算用 reserve–commit–release；输出上限兼容模型推理所需，不盲目沿用固定 cap，先核验真实请求和限制；未知实际费用不得称为硬计费上限。Off 路径保持旧行为不受子预算/输出 cap 影响。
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

## 5. S0–S5 唯一从属实施清单

- [x] **S0 基线交接与最小契约：** 以 `c4d10f2` 为第一父提交合并 `eee8599`；保留 R3.5 修复及验收资产、现有委派实现和两边完整历史。重叠处理仅合并 Runtime 导入及 SQLite 迁移：R3 模块账本迁移保留，父子 Operation 列/索引通过原事务入口添加。没有生产变更或新依赖。
  - 合并后在授权 Linux 的独立源码导出中，CPython 3.12.14、Pydantic AI 2.75.0、公共 Core/Governance CLI、脚本化 HTTP Provider：`pytest -q -ra` **280 passed in 265.58s**，无失败或跳过。另用 R3 源生成含运行中普通 Operation 与模块操作的 SQLite 夹具，验证 R4 打开后保留旧记录和新父子关系，重启恢复两者为 UNKNOWN。
  - 接入点：沿用 `NewConversation`/`NewRun`、`ModelConfigStore.available_models/resolve_model_override`、`Runtime.start_run`、`invocation_page` 和已有执行页订阅。现有服务开关默认关闭；基线没有请求级三态、子模型或 effort，不能对外启用为已验收的产品。已安装 Pydantic AI 2.75.0（上游 `ffbcf3e`）的 OpenAI Chat Direct 提供 `openai_reasoning_effort`，但 SDK 支持不证明兼容端点可调；在 S1 的实际请求验证前不对任何端点声明显式 effort 有效。基线没有可信 step_link，先留 Request 层。产品浏览器与 live/Eval 验收仍归 S1/S4/S5。
- [ ] **S1 三态与子模型配置闭环：** 复用既有同步 `delegate_subagents` 和 ModelClient。扩展服务端能力/配置、API、快照及双层 off/allowlist 检查；绑定同模型/授权独立模型及已验证的 effort，沿用已有服务级预算；Composer 实现三态与子模型/强度选择，Settings 复用 Provider 配置；创建/发送/恢复路径一致。验证 OFF 不暴露/不调用，ON 明确委派意图，AUTO 自主选择。保持不依赖第三方 CLI。高级预算、并发、超时的受限调整统一归 S2，不在 S1 重复实现。
  - **已实现的最小闭环：** 现有创建、发送与续接接口接收同一 `subagents` 配置；默认 OFF，服务禁用时明确拒绝 ON/AUTO。Composer 以当前上下文隔离下次运行选项，执行中只显示该 Run 的实际记录，旧客户端不改变单 Agent 请求及其输出上限。子模型复用已授权模型选择；在 Run 接受时固定模型、凭据对应的端点和选项，历史事件不跟现行配置改写。既有委派、工具白名单、账本、事件和 Core 五接口保持不变。
  - **强度能力边界（§8 更新）：** 首版仅接收 `inherit`/`default`；现在显式 low/high 仅限经审核的具体 endpoint/model，默认仍不开放。未经审核的强度返回 `SUBAGENT_EFFORT_UNVERIFIED`。本地 HTTP 合同证明参数传递、鉴权与配置快照隔离；真实网关验收尚未完成，不能宣称上游实际推理强度已生效。预算和超时继续使用原有服务配置。
  - **复用证据（§2.1）：** LibreChat `d4e85d2`（MIT 根许可，保留包元数据声明）`packages/chat/src/components/composer/bar/Chip.tsx::ComposerChip` 与 `packages/client/src/components/Popover.tsx` 的 Radix 组件直接用于 `BioHarnessComposer.tsx`；宿主沿用已有授权模型选择数据，适配 `BioHarnessChatRoute.tsx` / `bioharness.ts`，没有引入 donor backend。Pydantic AI `ffbcf3e`（MIT）`pydantic_ai_slim/pydantic_ai/direct.py::model_request_stream` 仍由 `provider.py` 直接调用；只将现有设置和客户端作为一对固定，未增加 SDK、依赖或私有推理记录。对应验证：`test_native_subagent.py`、`r4_subagents.spec.tsx` 及隔离 Chromium。
  - **隔离技术验证：** Python 全量 `284 passed in 284.12s`（含定向合同 13/13）；Node 24.22.3、npm 11.13.0 锁文件安装后 TypeScript/Vite 通过，宿主 Jest 9 套件 39/39。原 R3 Chromium 17/17、22/22、14/14、20/20 和独立审查 13/13；新增 Chromium 验证 390px 键盘／弹层操作、创建发送 ON 与指定子模型／默认思考强度、续接发送 AUTO。全部使用隔离 Web、公共 CLI 和脚本化服务；不是商业模型或科学质量验收。R3 外部缺口继续单独见 [R3 §5](2026-11-28-r3-product-integration.md#5-外部模块能力缺口清单与验收条件)。
- [x] **S2 并发、预算与恢复加固（隔离工程验收完成，已合并）：** 沿用同一事件循环原子 reserve/settle、WAL/父子 Operation、取消级联；核查跨 Provider usage、未知/超时、部分失败、总请求/子轮次上限、parent 合成预留、运行中的模型配置变更无影响。检查所有已启动本地任务终态、外部取消未知、重启不重放。完成结果保留，不自动重试缺失任务；人工确认后才针对缺失任务重试，不得把 hash 相同视为可自动复用的科学结果。无性能证据不加队列或数据库。见 §8 最终验收；后续产物访问与科研复用由 S3 接续。
- [x] **S3 科研上下文、证据与持久化结果（工程及限定 live 验收完成）：** Host 从已核实 Core 公共上下文绑定 request，只有实际 owner-confirmed 版本才加 step_link；事实（带来源与核查状态）、工作假设、未知分开；工具白名单按 server/tool/审核过的契约匹配，实际 dispatch 再拒绝 Core/递归/越权写入。当前结构化报告与 hash 在 Ledger；完善有界、脱敏、Host 管理的产物 manifest/哈希/引用和受权按需读取（优先复用既有结果/证据访问边界）。注明截断、来源真实性未验、失败和局限，记录 task/input/model/tool identity；不保存私有思维链。父 Agent 汇总、复核，再以原 `science_submit` 提交。
- [x] **S4 Web 产品呈现（隔离 Web 工程验收完成）：** 实现真实批次卡、Workflow 双轨画布/Request-level fallback、Executions 父子过滤/详情、隔离子失败与 SSE/重连；按第 4 节验收归属、版本、实际状态与小屏交互，保持现有 LibreChat 与 React Flow/Dagre。未执行不展示、无凭据泄露、历史快照不被当前设置改写。无需子 Agent 管理器新页面。
- [ ] **S5 集中工程与真实科研验收：** 先复用 R3.5 全影响链和已有 native tests，在获授权 Linux 隔离环境集中验证后端合同、TS/Jest、Vite、Chromium；再经授权小规模 real Provider 调用，报告实际模型与 effort 参数/usage，不用脚本冒充模型质量。最后由独立 Eval 做同模型同总 Token、分别同墙钟时间对照，评价证据覆盖、反证、错误率、资源与无意义委派。无授权 live/Eval 时清楚标为未验证；生产切换另行批准。

## 6. 验收矩阵与交付定义

| 范围 | 必要验证 |
| --- | --- |
| 模式与安全 | 旧客户端默认 OFF；服务禁用时 ON/AUTO 拒绝；OFF 下恶意/未知 tool call 也不执行；ON 对可拆分任务实际派发、对不合适任务不硬派；AUTO 简单/串行依赖负例与独立调研正例。不能以脚本化负例证明真实模型决策质量。 |
| 模型与 effort | inherit / 显式授权模型；父子不同模型、支持/不支持/unknown effort、实际 wire payload、真实模型身份、run 配置快照、未知/不支持设置诚实处理，用户更改设置不会改写正在运行或历史记录。 |
| 运行与恢复 | 1 个/多个 child HTTP 真实重叠、预算并发预留和父级余量、partial/失败、取消/timeout/重启 UNKNOWN、无孤儿和盲目重试、保留成功产物。 |
| 科研权威与证据 | Core 唯一主线、子 Agent 无 Core/递归权限；可信匹配版本才关联步骤；missing/version drift/跨 request 不画错误边；独立任务事实/假设区分、产物授权读取/完整性、不同来源/反证、不把候选结果当作验证。 |
| 产品交互 | 真实浏览器切换三态、模型/effort、发送与 Resume；实时批次卡/展开详情/流程画布/返回视口；child error 不混入父聊天；刷新重连与独立 Workflow 页面，未派发/partial/UNKNOWN/503 与中英文/深浅主题/键盘/窄屏；原 R3.5 走查不回归。 |
| 科研价值 | 独立复杂问题、简单问题、串行计算及部分失败；同总预算、同时间分别比较；实际效用而非 Agent 数量。生产运行和资源授权分开。 |

交付必须报告最终 source SHA、实际测试环境/Provider/各项真实结果、仍未解决的限制与回滚入口。S1–S4 可实现一个完整可用产品闭环，再做 S5 集中验收；不要把同阶段拆成重复的小计划。外部模块（Legion、AutoScientists、Kosmos、Pydantic AI 专业工作流及大规模 Research Swarm）仍只做既有规划；后续 dsh 风格的模块商店由 Web Capabilities 统一管理真实安装、启停与配置，不抢占 R4.1。


## 7. S1 独立审核漏洞修复与验收（2026-11-28）

此为既有 R4.1 从属计划的技术审查记录，不创建另一条计划、不变更 Core/Modules/Eval、生产发布或 R4.2 以后阶段。检查对象是独立工作树 `codex/web-r4-1-20261128`，基线 `0f61fbd`；此次修改仅修复 Web Runtime 的执行顺序、模块工具授权及现有 UI 续接草稿。

| 审核项 | 根因与最小修复 | 可复用的现有实现与验证 |
| --- | --- | --- |
| P0 委派后旧 `science_submit` 被同轮提前执行 | `_delegate()` 取得委派结果并刷新 Core 后，即使 Core 未变化也不得继续执行同一父模型响应中**尚未重新审议**的后续工具。返回现有 `settled=False`，保留当前 `Core science_now`，由父模型下一轮读取候选结果后重新决定；跳过提示准确覆盖“委派需重新决策”，而非虚报委派失败。 | 复用父循环已有 `settled` 顺序约束；新增真实 Core CLI + 脚本化 Provider 同轮 `delegate_subagents` / `science_submit` 合同用例，确认委派结束与首次 Core 提交之间存在新的父模型调用，原始问题文字不被改写，Core 只接受后续由父模型重新决策的授权提交。 |
| P1 子任务同一响应中拒绝工具后继续调用 | 子任务复用父循环的逐调用 `settled`：第一项拒绝、未知或失败后，同轮其他已预先提出的调用返回 host skipped，不实际分发；下一轮可带明确错误由子模型重新判断。对其他并行子任务不添加全局阻断。 | 扩展 `tests/contract/test_native_subagent.py` 的受控拒绝→已授权工具场景，检查授权工具**没有调用**、不越权提交 Core、结构化报告状态如实呈现。 |
| P1 只靠管理员指纹白名单不能证明工具只读 | 模块工具调用前必须同时满足 MCP 公共 `ToolAnnotations.readOnlyHint is True` 与已有管理员 `server/tool + name/description/schema` 指纹；把该只读标识纳入 `fingerprint`，执行前再次核对。缺注解与旧 hash 默认 fail-closed。**提示是服务端声明，仍须管理员依据模块公开合同人工核实；不宣称 MCP hint 是独立副作用证明。** | 直接使用已安装 MCP SDK 的 `ToolAnnotations` 与已有 `ToolSpec`、`subagent_tools`，不建第二权限框架；测试 MCP 工具“未注解即使管理员配置了匹配指纹”仍不入子 Agent 工具列表，主 Agent 原工具调用保持原样。模块拥有方可在自身公共工具合同中补充准确只读声明。 |
| P1 Subagent 选择重载及上下文串扰 | 只扩展现有 `ConversationContinuationDraft` 的非敏感 `subagents`（mode / provider / model / effort）字段，按已有 service/workspace/conversation/Request 作用域存入 sessionStorage；输入恢复做枚举和字段校验；新会话成功后迁移到其**新会话身份**的下一轮草稿，不触碰 Core 项目选择；服务侧仍拒绝无授权模型及已禁用模式。 | 复用 `workspace.tsx` 的已有 draft codec/adapter、`BioHarnessChatRoute` 的 contextKey、既有 LibreChat ComposerChip/Popover 与前期 R4.1 Chromium fixture；增加可重复执行的 `tests/browser/ui_r4_1_{run.sh,server.py,check.cjs}`，检查 390px、键盘、ON/子模型/effort 重载、AUTO 续接与第二工作区 OFF。 |
| P1 Provider reasoning effort 未核实 | 当前主运行时未向 Provider 发送显式 effort，`inherit`/`default` **现阶段均为该模型的 Provider 默认行为**；前端明确披露，两者没有经核实的差异。未开放 `low/medium/high` 等未验证值；实际 `effective/provider_reported` 继续为 null。 | 不修改现有 Pydantic AI Direct adapter 的请求映射、不猜测具体代理/模型支持，也不读取生产凭据。待 S1 真实端点小规模验证后再决定是否开放有效的独立强度。 |

**独立技术验收：** 完整 Python `pytest -q` **287/287 通过，0 failed / 0 skipped**；Linux 隔离 Node 24.22.3 复用既有 `npm run build`（依赖构建顺序）通过，TypeScript `tsc --noEmit` 通过，Jest **9 suites / 39 tests** 通过；R3.2、R3.3、R3.4、R3.5、R3 Audit 的 Chromium 回归 **17+22+14+20+13=86/86**，新增 R4.1 浏览器场景覆盖重载、续接、第二工作区隔离并通过。最后一次日志提示措辞修正后，三项直接相关的 Runtime/Core 合同测试额外复跑 **3/3 PASS**；扩大范围的重复合同运行触达测试时限，未当作通过记录。所有浏览器与模型请求均为隔离工作区及脚本化 Provider，不是收费 live LLM、生产上线或科研结论有效性验证；没有修改旧 R4 分支、`main` 或私有部署。

**S1 状态：继续保持未勾选。** 尚未完成真实 Provider 显式 effort 能力与 wire request 验证，不允许把两个等效选择称为有实际可调强度。以上修复不升级为跨模块科研审核门禁；S2 的预算计费硬上限、超时/重连执行回收、跨 Provider 使用量归属仍按原计划独立验收。

## 8. S1 审核收敛与已验证的 effort 接入（2026-11-29）

- 范围裁定：S1 收敛至三态、子模型、已验证的显式强度、授权边界及续接配置隔离。高级预算、并发和超时的用户设置归 S2，与计量、取消、恢复一并验收。保留现有服务级限额，不新增调度器、配置数据库或 Core 科研门禁。
- Provider 实证：使用现有授权 OpenAI-compatible 网关，Pydantic AI 2.75.0 的公开 Direct API 在明确版本的 DeepSeek Flash 路由上分别实际发出 low/high，均正常完成；网关请求记录分别为 low/high，解析到相同具体版本。上游响应没有独立报告实际生效值，不能根据 token 数量推断其内部推理程度。未声明可调强度的自动路由仍不授权显式 effort。原始脱敏验收记录留在私有操作目录；不在公开仓库保存基础设施标识或凭据。
- 实现：默认空的 `BIOHARNESS_WEB_SUBAGENT_EFFORTS` 为审核过的 endpoint|model 到允许强度的映射；本次只实现实测 low/high。API 解析授权模型后验证，Runtime 在固定子模型快照时复核；继承/默认保持兼容。仅使用现有 Pydantic AI `openai_reasoning_effort`；Composer 根据实际选中模型展示能力，失效的旧选择明确要求重选，草稿沿用原存储。Ledger 区分 requested、configured、effective 与 provider_reported；未确认的 effective 保留 null。未验证等级、端点或模型 fail closed，不把网关支持声明当成上游实际生效证明。
- 工具合同：指纹新增 destructiveHint 的显式布尔声明，矛盾声明拒绝；调用会话重新列出并比较已审核的 ToolSpec，变化或缺失则拒绝且不调用。既有指纹必须重新审核；不宣称 MCP 注解或重新列举足以保证工具实现没有副作用。
- 本轮定向测试：只读契约及真实 Core CLI 合同 5/5；完整 Subagent 后端/原生 Runtime 合同 18/18，含 default/low/high 的脚本化 HTTP wire 检查、父子配置隔离及未验证等级拒绝。扩展 Chromium fixture 覆盖 low/high 草稿、创建/继续及同工作区的合成 Request/Scope 路由隔离。本轮新增影响范围回归 49/49（API、Provider、模型配置、R3 输入与运行）；两组后端共 67/67，初始 5 项重复测试不另计。独立 Chromium 6/6、宿主 Jest 9 套件 40/40（含 R4 的 4 项）、Vite 与完整 TypeScript 类型检查均通过；浏览器 Request/Scope 用例是路由身份隔离测试，不代表真实科研 Request 验收。S1 继续开放：真实端点的 SDK 与网关证据已具备，但最终 Web live 路径及上游实际生效值、最终完整回归仍不得宣称已验收。S2 保留原边界与后续独立验收。

**最终工程验收与合并裁定（2026-11-29）：** 候选源码 `93d956b8f5cc9d9886d7abbed5994619a9d7edbc`，Linux 隔离副本逐文件核验 backend/tests/ui 与提交一致。CPython 3.12.14、Pydantic AI 2.75.0、MCP 2.3.0、公开 Core/Governance CLI：Python 全量 **292 passed in 321.54s**，0 failed / 0 skipped；R3.2/3.3/3.4/3.5/Audit Chromium 分别 17/17、22/22、14/14、20/20、13/13，R4.1 6/6，合计 92/92。首次部分 Chromium 启动因测试镜像模块路径不匹配失败，显式使用镜像中既有 Playwright 路径重跑后通过。沿用同一源码的 Vite/TypeScript 通过、宿主 Jest 9/9 suites、40/40。CodeBuddy 可用性探测超时，未计独立模型复核为通过。

**Live 门禁仍未满足：** 合成工作区、脚本化父 Agent、真实 Web API/Runtime/Adapter 子模型调用，已捕获 4/4 正确的 low/high wire 参数，均未收到成功的子报告。自动分组路由 low/high 各在 40 秒测试限额超时，网关记录 499/agent_canceled；另一个声明支持该参数的具体 Flash 路由 low/high 均返回 403/new_api_error。技术运行保留子失败和父级观察；脚本化父级交付不是科学质量证明。此前小请求的 SDK 与网关证据依然有效，但不替代成功的完整 Web live 子任务。停止本次 live 探测，不猜测上游实际 effort，不修改网关权限、模型或生产配置。原始脱敏记录、源 SHA、JUnit 与浏览器回归证据均在私有验收目录。

**工程主线整理：** 用户授权合并整理；完整确定性工程回归通过后允许快进整合源码（保留原开发历史），不发布、不部署、不开放未经验证的路由。服务级委派开关默认 OFF，显式强度审核映射默认空。S1 清单保持未勾选，唯一剩余 live 验收要求为稳定的授权路由上完成有界 Web 子任务并记录实际模型、参数、使用量及可知/未知的 Provider 报告；不重复实现已验收的配置/授权/Composer，也不把供应商故障改造成 Core 科研门禁。S2–S5 按原路线保留。

**补充 live 诊断及最小报告合同修复：** 用户指定另一条授权分组路由。默认 effort 下模型调用正常结束；前两次完整子任务报告未通过现有校验，其中第二次返回了完整 JSON、全部六个字段，未截断，唯一校验错误为 unresolved_questions 数量超出 schema 的 4 项上限。第三次仅在合成任务中明确原 schema 约束，即获得有效结构化候选报告，模型请求耗时 7.191 秒，整条隔离 Web/Runtime/Core 合同耗时 13.161 秒；脚本化父 Agent 收到结果并完成 Core 流程。这不等于真实科研质量验收，也不证明该分组路由支持显式 low/high。

修复直接从 `ChildReport.model_json_schema()` 生成提示词中的 JSON Schema，并引用 `MAX_CHILD_RESULT_CHARS`；不放宽任何字段、数组、字符长度约束，不加入新的解析器、重试循环或科研判断。新增测试检查提示词与实际 Schema 完全一致、边界值接受及越界拒绝，并通过原生 HTTP 合同检查发送给子模型的实际提示词。隔离源码影响范围回归 **19/19 passed in 57.77s**。修复后再次真实 API 验证的工具调用被安全检查拦截，未获得新 live 结果；此前带任务级约束的成功记录仍作为独立证据。暂不关闭 S1，待修复后标准任务的 live 复测通过再更新清单。未修改生产配置或启用委派。

**S2 第一批：可调整的运行预算与并发（2026-11-29）。** 按用户要求将并发、子任务总数、共享模型请求数、父子轮次、Token 预算、超时、输出及上下文上限、工具调用数和父级预留收敛到既有 Settings 模型配置。复用 ModelConfigStore 的原子保存、重置与旧客户端兼容路径；由不可变 Pydantic SubagentLimits 提供默认值、校验及浏览器数值范围。每个新 ON/AUTO Run 固定配置，OFF 不改变原单 Agent 路径。默认每批并发 8、每 Run 子任务 64、共享模型请求 200、单子任务 12 轮、Token 100 万、单子任务 300 秒；父级轮次默认继承策略，输出默认父 32768/子 8192 并受实际模型配置约束。允许保存更大的预算（例如 5000 万 Token、两小时超时），不再将旧固定常量作为工作流上限；父级预留可调（含 0）。一次同步批次的动态工具 Schema 与实际准入共同读取剩余容量，不增加调度器。

复用依据：已纳入项目的 LibreChat `d4e85d2`（MIT 根许可、包元数据 ISC）及宿主 `ui/packages/client/src/components/Input.tsx`、Button、现有 Settings 容器/React Query 直接用于数值表单；Pydantic AI `ffbcf3e`（MIT）`usage.py::UsageLimits` 的请求/Token 检查及未知计量语义作为参考，仍沿用现有 Direct adapter 和同一事件循环 reserve/settle；OpenAI Agents SDK `6afdd47`（MIT）`examples/agent_patterns/parallelization.py` 的 asyncio fan-out/fan-in 仅作参考，不引入 Runner。Grok Build `2bdd1d6`（Apache-2.0）Subagents 用户指南的独立上下文与可配置性作为行为参考。没有新增依赖、UI 框架、权限系统或科学状态数据库。按实际 Provider 配置 ID/请求模型归属已报告用量、未报告请求和估算预留；实际使用量可能超过预估，绝不承诺供应商账单硬上限。取消时保留已完成的子报告，未确认外部终止仍为未知。

本轮工程证据包括旧配置兼容、配置保存/重载、低预算拒绝、进行中 Run 的设置快照、五个子任务实际重叠执行、已有取消/重启合同及 Chromium 设置保存、刷新、非法值拒绝和重置。本批隔离验收：Python 影响范围 43/43（64.10 秒），含真实公共 Core CLI 与脚本化 HTTP Provider；Chromium 8/8，宿主 Jest 9 套件 40/40，TypeScript/Vite 通过。S2 保持未勾选，后续仍须完整回归与真实 Provider 用量/超时/恢复验收（不得以夹具代替真实账单或科研评价）；未合并或部署。

**S2 真实 Provider 与报告格式容错（2026-11-29）。** 使用已有授权 DeepSeek 网关路由，首次五个子模型请求全部成功且真实重叠（8 ms 内发出），三份报告符合 Schema，两份失败。Web 报告输入 4914（网关非缓存输入 2610、缓存读取 2304）、输出 7089，与独立网关记录一致；无未释放预留。另两项真实超时/主动取消测试均通过，网关记录 499，Core 未发生取消后的提交；上游实际停止与计费仍未知。父模型为脚本夹具，不构成科研质量评价。

按用户要求复用标准库 JSON parser、现有 Pydantic ChildReport 和 Pydantic AI 2.75.0 的输出校验/反馈范式（参考固定版本 ffbcf3e 的 _output.py、messages.py RetryFeedbackPart；实际反馈复用 Web 已有 host notice 历史，不新增 Agent Runner）。仅去除完整单一 JSON 围栏、BOM 和外部空白，按紧凑 JSON 检查原有报告长度，不丢弃字段或列表项。拒绝重复键、截断、含额外正文的混合响应、非 JSON 常量及 Schema 越界。参考 json-repair 的严格解析优先策略，但不采用推断式修复或 partial JSON；这些机制可能改写值或补全未返回内容。DeepSeek 官方 JSON mode（https://api-docs.deepseek.com/guides/json_mode/）只能约束 JSON 语法，仍可能返回空内容；未向混合 Provider 路由统一强加 response_format。校验失败向原模型返回安全字段名与错误代码，利用既有可配置 child turns、共享 token/requests 和 wall-clock 预算重试，纠错期不提供或执行工具。原始已脱敏响应保留在既有执行事件中，候选报告附带验证尝试记录；语义忠实性和科学真实性不由 JSON 校验保证。定向回归 38/38（66.01 秒），包含无损规范化、歧义拒绝、预算共享、失败保留和纠错工具隔离。

修复后真实验收：同一授权 DeepSeek 路由、五个初始并发请求在 8 ms 内发出，首轮 3/5 报告合格，两个 findings 数组越界经各一次原模型纠错均通过；最终 5/5 结构化报告，7/7 真实模型请求 HTTP 200，73.587 秒完成合成 Web/Core 链路。两个纠错请求无工具声明。Web 计量输入 9330（网关非缓存输入 4466、缓存读取 4864）、输出 9852，合计 19182；与独立网关记录一致，另有脚本化父模型 90 Tokens，未释放预留/残留运行操作均为 0。原始候选及验证尝试均保留；不宣称纠错后的科研内容已独立验证或所有 Provider 均兼容。该真实验收仅覆盖无工具历史的默认强度子任务。S2 仍需最终全量回归及恢复/重连边界审核；不启用生产、不改变 Core。

**S2 最终工程验收（2026-11-29）。** 在候选 `badaebf8aa39ff2e0c50de17ed27c42edc8ea692` 上修复终态与事件分离写入的崩溃窗口。复用现有 Ledger WAL 事务，将 Run、model、subagent、delegation 的结束状态与相应事件原子提交；恢复使用相同事务、从账本取父子关联，重复恢复不生成重复终态事件，不新增表或数据库。数据库故障注入验证终态与报告共同回滚、完成报告保留、未完成操作 UNKNOWN；实际 SSE generator/HTTP fixture/public Core CLI 合同验证断线期间子任务继续、按序号重放无遗漏或重复、取消后保留完成报告及未知用量、无残留 STARTED、无后续提交。额外独立合成故障状态测试重开 Web app，确认启动不调用模型、不重放 Core、主动续接先 science_now、新 Run 使用新设置、旧快照不改写；不是强制杀进程测试。

最终 Linux 隔离回归：Python 全量 **315 passed in 319.69s**（无失败或跳过，含新增原子事务和 SSE 合同）；独立重开 app 补充测试 1/1（10.78s）。R3.2/3.3/3.4/3.5/Audit Chromium 17/17、22/22、14/14、20/20、13/13，R4.1 8/8，合计 94/94。UI 源码相对 `8a5cac0` 未改变，复用该源码已通过的 Vite、TypeScript、Jest 9 suites / 40 tests 与构建；本轮未重新执行这些构建/组件测试。真实 DeepSeek 默认强度并发、计量、超时和取消沿用前述独立实测，原子持久化修复后未新增付费请求；不声称重新进行了全部 live 场景或验证了显式 low/high、所有模型兼容性、真实科研质量或上游取消计费。保留每子任务的有界记录；大型聚合事件仍遵循既有 Ledger 大小标记机制，S3 负责后续产物访问，不在 S2 新增存储架构。测试临时链接和已确认的孤立测试进程已清理，私有 JUnit、日志和证据保留。S2 工程候选验收通过，已快进合并至 main (`8cc795c`)；S1 显式强度 live 缺口仍开放，S3–S5 保留原边界。未启用生产、未修改 Core/Modules/Eval。

**S3 第一批：子任务候选报告的精确访问（2026-11-29）。**复用已存在的 Ledger / invocation_page / Web 会话认证与 R3 evidence-preview 的完整身份锚定原则，不创建新数据库、文件仓或科研权威。固定参考 Muse Code SDK e6ef4a6 的 clients/sdk-ts/src/fold/session-fold.ts 子会话与父项身份折叠机制（reference，沿用本项目 operation_id），不引入 Muse runtime。Runtime 在独立子 Operation 结束事件保存原有 candidate report 和 host 生成的 report_artifact manifest：service/workspace/request/conversation/run/operation/parent、task/context 哈希、请求模型与 Provider、规范 JSON 字节长度及报告 SHA-256。Schema 校验不等于科学验证，manifest 明示 unverified。纠错诊断过长时使用原 Ledger bounded 标记与计数，避免其挤占完整候选报告记录。Core 上下文明确来自 science_now，任务声明来自父模型；仅当实时公共 Core 响应提供正整数 plan_version 时记录 step_link，不推断缺失版本。MCP 子工具开始事件记录已审核契约指纹。现有 invocation_page 复用同一身份查询与读快照，新增只读 GET /api/workspaces/{workspace_id}/conversations/{conversation_id}/runs/{run_id}/subagents/{operation_id}/report，要求显式 request_id 与 sha256，复核请求绑定、父子关系、内容和当前脱敏；失败、旧版无 manifest、记录缺失或改变时不补造或替代报告。

隔离定向回归 **55/55 passed in 72.55s**，包括 13 个独立候选报告的聚合事件超限、逐条读取、匿名请求/错误 Request/Run/Conversation/hash 拒绝、模拟内容变化、历史无 manifest 和失败报告诚实不可用，以及脚本 HTTP Provider 与实际公共 Core CLI 的原生 Runtime 报告读取。未调用真实 Provider，未改 UI。此为 S3 技术持久化与读取第一批，不宣称 S3 全部通过：仍须核验 owner-confirmed 版本的正负路径、实际证据身份/引用与未知状态、父 Agent 在大批次的有界按需综合、完整报告语义与上下文/产物可读性；S4 才完善可视化。候选留隔离分支，S2 已合并，生产未切换。

**S3 第二批：父 Agent 有界按需综合与观测来源（2026-11-29）。** 直接复用第一批 Ledger.invocation_page、报告 manifest 验证、当前 ModelClient/Runtime tool dispatch 和已有有界结果机制；不引入依赖、数据仓或新的 Core 接口。父 Agent 在当前 Run 已实际委派后获得两个宿主只读工具 list_delegate_records / read_delegate_record，独立子 Agent、OFF 或未委派的 Run 均不获授权；MCP 同名工具不得覆盖宿主保留名。仅接受当前会话、Run 中实际账本父子关系，分页索引为 8 项，完整候选通过第一批既有读取与 SHA-256 校验；实际子工具返回完整且有 Host 记录哈希时可按 4000 字符页读取规范 JSON，明确 offset/next_offset。原本超限省略的记录不被补造；工具结果哈希核验的是脱敏后的技术记录，不是外部文件或文献真实性。模型声称的 evidence_refs 明示 unverified_model_claims，实际工具观测不自动绑定到报告主张，不等于检索结果被用于结论。子工具终态/输出沿用 S2 原子事件提交。宿主读结果的实际返回事件与源记录分离，记录选择器及结果哈希，不声称模型使用或科学验证。

小批次保留内联结果；较大聚合仅返回明确省略标记、批次身份和观测终态计数，按现有父上下文预算选择内联界限（最多 12000 字符），历史压缩仍保留批次入口。多个独立读取可在同一模型响应完成，后续非读取动作留给看到结果的新模型轮次；所有模型轮次及 Token 仍共用 S2 预算，不自动重执行、不创建新的科学审批。Core 上下文保存为同一批次的有界、脱敏观测及哈希，区分权威问题/步骤与未验证的父级假设、来源提示及未知。只有实时公共 science_now 同一 Request、WORK/DO_STEP、明确正整数 plan_version 才生成 step_link；缺失或无效版本保持 Request 层。明确版本变化需要基于最新 Core 响应重新考虑任务；未知版本不冒充已匹配或自行推断科学状态。正向明确版本与错版本/类型测试是合成合同，不能宣称当前 Core 真实端点已返回 owner-confirmed 版本。

隔离验收：新增九子任务真实 Web/public Core CLI/scripted HTTP 与 MCP 合同 1/1（14.33s），9 个子任务索引分 8+1 两页全部返回，按哈希读指定候选、按子任务身份列出实际工具返回、读返回内容，不重复调用原 MCP；同轮尚未看到读取结果的 science_submit 不执行，下一轮正常提交。新增三页长工具返回按原哈希还原、错误 Run/非委派操作/错误哈希/越界 offset/省略记录/存储改变拒绝和显式计划版本合同。最终影响范围 70/70 passed in 95.63s，无失败或跳过，覆盖 ledger、invocation、subagent、native runtime 和公共 CLI；未调用付费模型或修改 UI。S3 仍未关闭：main 并行整合 P5（a52ee8b），其共享 Hub、API、Ledger、Runtime 和测试与当前候选有重叠，需要保留两条历史，在隔离环境整合及复验，不使用本轮基于 3a23d4e 的结果替代整合后验收；实际科研证据质量及生产切换仍不在本轮裁定范围。

**S3/P5 精准整合（2026-11-29）。** 共同基线 28af10a，P5 main a52ee8b，S3 2c6063c。保留两条历史的三方 merge；Git 无文本冲突，五个重叠文件逐项检查。P5 共享 pinned MCP Hub、契约复核、实际工具安装绑定、会话关闭及 S2 原子终态保持不变。消除语义冲突：S3 账本读取用 host_read operation kind 而非 tool，故不虚增 P5 MCP 调用或 exact binding usage；实际子工具记录的已核验 hub_binding 沿原 Ledger 投影传到列表与读取结果。无新增依赖、存储或执行路由。除 S3 本身的变更外，精准修正限定 Runtime 与两组测试。现有 UI 对未知 operation kind 有字符串回退；所有 UI 源码及 P5 transport/bindings/settings/CLI/Capabilities 文件与 a52ee8b 字节一致。

隔离整合验收：Python 全量 331/331 passed in 346.51s，无失败/错误/跳过；额外联合合同 3/3 passed in 32.36s（与全量有重叠，不累加），覆盖 stdio、共享 HTTP MCP Hub、九子任务分页、五次 host_read 与一次真实 MCP 调用分类、单会话、不重复执行、不提前提交。合成 binding 记录测试证明读取保留身份且不增加绑定使用计数；不把合成 fixture 当成真实 Manager 或独立科研证据。本轮未重跑前端构建/浏览器或付费 Provider；P5 已有 UI 验收保留为历史证据，不能替代新的 S4 验收。S3 仍保留真实 owner-confirmed 计划版本、科研证据质量等未验证边界；S4–S5 与生产切换不在本次整合。两条历史与私有验收证据保留。

**S3 最终限定真实验收（2026-11-29）。** 主线 6add7d9（S3/P5 合并后 331/331 Python）隔离副本；两次实际 DeepSeek 默认强度子请求在 2 ms 内发出，首轮报告 2/2 合格，实际服务 deepseek-v4.1-flash-1017，Web/独立网关逐条 200 及 input 2130、output 2965（5095 Tokens）一致。确定性父模型通过现有宿主读取工具精确取回两份报告，再按既有公共 Core CLI 合成流程提交一次并 DELIVERED；两个 API 精确读取及错误哈希拒绝通过，重开 Web app 后仍能读取原报告 2/2，无重复模型请求，无残留 STARTED、无 MCP 调用计量混淆。真实 science_now 未提供 plan_version，Request-level fallback 与 unknown 正确；明确版本正路径仍仅有合成合同，不能宣称真实 owner-confirmed 步骤绑定。此为技术验收，不是实际父模型科研质量、显式 effort、外部证据真实性或 S5 Eval。S3 工程关闭，进入 S4，保持 S1 显式强度及 S5 科研与生产独立。私有 live JSONL、网关脱敏记录保留，不提交凭据或运行数据。

**S4 第一批：执行详情与候选报告（2026-11-29）。** 复用现有 dsh-context 风格 BioHarnessExecutionsRoute、LibreChat Button/Spinner、React Query 和原认证 hostFetch；扩展 i18n/operation kind 为 delegation/subagent/host_read，按已观测 parent_operation_id 和相同 Run 导航已加载关联记录，注明部分加载与非科学依赖。单个成功子任务使用 S3 既有只读报告 API，完整 service/workspace/request/conversation/run/operation/parent/hash 锚定和 cache key，校验返回 manifest 与报告字段，不以其他版本或模型内联文本代替不可读取记录。候选报告在技术 JSON 外展示摘要、发现、未核实来源、反证、局限、未知；无科学验证宣称。不引入新 UI 包、API 或数据库。本批 Linux 隔离 Node 24.22.3 完整 TypeScript 通过；Jest 4 suites / 16 tests 通过（含新锚定/缓存隔离、失败缺失拒绝、kind 分类），复用不变的 lock 和已建依赖只读挂载。未进行新 Vite/Chromium 验收。S4 尚未关闭：聊天实际委派批次卡、Workflow 双轨画布和版本感知归属、完整层级过滤及浏览器重连/小屏仍待实现/验收。候选分支保留，不改生产或 Core/Modules/Eval。

**S4 第二批：紧凑画布 Subagent 图标（2026-11-29）。** 按 owner 指示参考 [Codex app](https://openai.com/index/introducing-the-codex-app/) 的独立任务下钻及 [Muse Control Room](https://dev.meta.ai/docs/muse-code/workflows) 的状态、耗时、结果渐进展示；仅参考产品交互，不复制闭源实现。复用固定 xyflow 9635a064f9d44cc10c460e3a0c9ca20ad0852450 的 @xyflow/react 13.0.3 NodeToolbar/Panel 公开组件、现有 Dagre 布局、LibreChat 已采用 Radix Popover 与 Lucide 小图标。Workflow 与 Executions 共用原 owner-scoped invocation pagination/cache、SSE invalidation 与 Request 绑定；Host 记录的 batch/child 双重可信链接、同 Request/Run、当前 owner 版本匹配才在步骤上方显示；缺失、过期、断线或不匹配保持 Request 级。三图标加溢出仅为呈现，按已观测状态优先，点击简要任务/模型/最近活动/记录耗时，保留当前图视口的弹层；完整详情走原 Executions 的 Run/Operation 选择器与候选报告完整锚。无推测百分比、私有思维链或科学边；旧记录、未知、缺失按真实状态显示。没有新依赖、API 或后台执行系统。

初次 Chromium 发现快速切换 Radix 弹层的焦点恢复竞争，受控单一打开身份、无动画及稳定选中项修复；后续真实浏览器暴露 S4 第一批遗漏报告 GET allowlist，独立 API 200 和 manifest 一致，精准增加唯一路径，不开放写入或相邻路径。新增回归测试。最终隔离 Node 24.22.3 TypeScript 全量通过，Jest 3 suites/19 tests 通过（含版本与跨 Run 隔离、空记录、三图标溢出、弹层进度重排与精确只读 gate），Vite 8.3.5 构建通过；Chromium 新增 5/5 场景通过（实际 Web/public Core CLI/scripted HTTP 委派、刷新/溢出、准确详情及候选报告、合成 owner 版本的真实 NodeToolbar 点击/显隐、390px 小屏）。实际 Core 未提供 plan_version，正向步骤绑定仅合成浏览器合同，非真实 owner 版本实测；本批不宣称付费模型或科学质量验证。历史失败收据保留；未执行 S4 全量 UI 回归，聊天批次卡、完整层级筛选与集中验收仍开放，未切换生产或修改 Core/Modules/Eval。

**S4 第三批：聊天批次、层级与集中 UI 回归（2026-11-29）。** 复用 LibreChat 固定消息渲染宿主入口 MessagesHostContext.renderMessageBody 与现有 Button、原生 details 折叠交互，不采用 donor SubagentCall/EventSubagentActivityGroup 的私有子会话 panel、取消推断、后台线程状态或 donor endpoint。BioHarnessDelegateBatch/DelegateBatchEvents 只投影当前会话实际持久化事件，以 batch start 的序号锚定一张消息行，按同 Run/Operation 归属展示已记录 child 状态、已报告 model usage 小计、实际时间及完整身份匹配的未独立验证候选摘要，按需进入原 Executions；不以计划 task_count 冒充已派发数量、不从 batch terminal 推断 child terminal，不将子模型失败或名称混入父消息错误和主模型标签。Executions 复用原列表、分页、筛选及详情入口，按同 Run 的已观测 parent_operation_id 折叠；批次/状态/类型/文本组合过滤保留上级上下文且不计入命中数；父记录未加载、错误归属及循环保持明确未知。无新增依赖、后端 Runtime、Core/Modules/Eval 或存储修改。

同一测试源码隔离 Linux Node 24.22.3，TypeScript 通过，宿主 Jest 12 suites / 56 tests 通过，Vite 8.3.5 构建通过。Chromium 实际 Web + 公共 Core CLI + scripted provider 本轮 8/8（实时聊天批次、原画布、重载与溢出、精确报告、失败子任务回放与下钻、层级折叠/筛选、合成匹配版本 NodeToolbar、390px 列表），原 R3.2 17/17、R3.3 22/22、R3.4 14/14、R3.5 20/20、独立 R3 audit 13/13、原 R4 composer/settings 8/8，合计 102/102。每组退出码为 0，测试源码 diff 与新增文件 SHA-256 匹配。已确认并结束本轮 R3 audit 遗留的独立测试 Uvicorn，临时 .venv 链接解除，原 venv 保留；该历史脚本的清理问题仍存在。本次未重跑 Python 全量（Web backend 未改，保留 6add7d9 的 331/331 历史证据），未重新调用付费模型。S4 主要呈现及 UI 合同通过，但原计划的离开详情再返回精确恢复画布 viewport 尚未实现（当前 fitView），真实 Core owner-confirmed plan_version 正向路径仍无实际数据；S4 不标记全闭合。后续集中确认断线中活动子任务回连、最后确认时间等边界；S5 独立真实科学评估与发布保持开放。候选分支保留、未合并 main 或生产部署。

**S4 最终收尾：视口恢复与活动子任务重连（2026-11-29）。** 复用已采用的 React Flow defaultViewport/onMoveEnd，在当前浏览器标签页内用有界 32 项内存 UI preference 保存 x/y/zoom，键包含 service/workspace/request/conversation/plan_version（未知保持 null）和实际布局步骤/依赖关系；不同科研归属、版本与布局不复用视口，不写科研状态、数据库或浏览器持久存储。保留原画布及详情路由，不改变 Core DAG。Workflow、Executions 与聊天批次标明连接中断及最后确认的观测记录时间（查询成功时间或最后记录事件时间），复用原 SSE onopen/reset 的同归属 React Query invalidation，刷新会话状态、执行记录和既有视图；不增加重试执行机制。

隔离 Linux 全量 TypeScript、宿主 Jest 13 suites / 58 tests、Vite 构建通过；最终 Chromium 10/10（在第三批 8 项专项基础上加入真实 SSE 断开/重连、原画布视口精确恢复）。同一 UI 源码及新增文件 SHA-256 与构建/测试收据相符，浏览器脚本调整仅在 fixture：Chromium offline 未切断已建立 SSE，改为测试服务故障注入结束实际 SSE 响应、恢复前阻止新流响应头，再由原生 EventSource 自行重连；后台与独立 HTTP 读取不受影响。观测到同一 Run/Operation 的活动子任务在断流期间完成，4 个实际子任务、1 次委派、1 次 science_submit，无残留 STARTED、无重复执行，恢复后状态正确。使用真实 React Flow 控件及平移手势、原详情路由返回，视口 transform 精确匹配。初始 fitView 达最大缩放值导致首次测试无法点击放大按钮，夹具改选可用缩放方向后通过。旧失败收据保留。此前 102/102 集中 UI 回归属于第三批 10d9d51 的前一源码快照，本次未将其冒充最终提交全量复测；S5 集中工程验收再重跑全影响链。断线验证为实际 Web/Chromium/公开 Core CLI 与脚本化 Provider，非付费模型、整机故障或真实科研质量验证。真实 Core 缺 plan_version 的 Request 级 fallback 通过，匹配版步骤归属为合成合同正向测试，真实 owner-confirmed plan_version 仍待独立真实验收。S4 Web 工程关闭，进入 S5；不改变生产、Core、Modules、Eval 或依赖，不提前关闭 S1 显式 effort、S5 与发布。

**S5 第一阶段：最终源码集中工程验收（2026-11-29）。** 锁定候选 b8d41660f2e9b0362cd2bd1db39946b895482c7b，基准 main/origin/main 6add7d968cf4c6f8c06e03e0394811da040a8568；四个 S4 提交、26 文件，diff --check 与祖先关系通过，无 backend、pyproject 或依赖锁/上游包差异。fwq10ys 隔离 Linux Python 3.12.14、pytest 8.4.2、Pydantic AI 2.75.0、Node 24.22.3，复用已固定的依赖。重新执行全部 Python tests 331/331（369.35 s，0 skip/error/failure）、全量 TypeScript、宿主 Jest 13 suites/58 tests、Vite 8.3.5 构建均通过。Chromium R3.2 17/17、R3.3 22/22、R3.4 14/14、独立 R3 audit 13/13、原 R4.1 8/8、Subagent 专项 10/10；R3.5 首次和独立重试在 Evidence Home 键盘回跳超时，诊断运行通过键盘检查但重启后树异步加载/侧栏隐藏导致断言失败。保留所有失败收据；只修 R3.5 测试同步：目标 route 与选中标签就绪后发送实际键盘事件、回跳核对原 conversation path/workspace，重启后通过真实侧栏控制揭示折叠树，等待原 PPGR/motif-eval 节点与原会话可见，保留原数据断言。最终同一未改产品构建 R3.5 20/20，合计 104/104 Chromium 通过；没有将第一次失败覆盖为通过。最终候选与 b8d4166 的差异仅为本测试及文档，产品源完全一致。已根据本轮实际打开的 fixture 文件确认并结束遗留 R3 audit Uvicorn，移除本轮临时 .venv 链接，原 venv 保留。私有日志、JUnit、diff 与运行收据留在独立验收目录。可选 CodeBuddy 2.187.0 参数确认，但 no-tool hy4flash-free/high 探针超时 exit 124，未开展独立模型审核，不记 PASS。

S5 仍开放：核对既有 S3 实际 DeepSeek 网关两条 HTTP 200、served model deepseek-v4.1-flash-1017、input 2130（含缓存）+output 2965=5095 Tokens，对应 backend 源码完全一致；该历史证据不冒充 S5 新 live 调用。未找到已核实的独立测试凭据配置入口，未复制生产凭据或改网关授权，不新增付费请求；显式 low/high 全链路、实际 owner-confirmed Core plan_version 及真实模型科研质量保持未验证。Eval 的现行 data-only 规范明确禁止在仓库内新增 runner/scorer；只读核对其元数据及版本 8fe6af1，未加载 Gold、改变数据、启动对照实验或产生评分。真正比较须在锁定输入/输出的独立研究实验中按原作者评价工具进行同模型同总 Token、另做同墙钟时间两组对照，科学正确性与工程质量分别报告。S5 工程层通过不等于 S5 全闭合或发布批准；没有合并 main、切换生产或修改 Core/Modules/Eval。

**S5 第二阶段首轮：真实父模型公开数据 pilot（2026-11-29）。** 候选 b7ebce3，隔离 Web/public Core CLI/native Pydantic AI Direct；通过先前获授权的同主机常规 Provider 配置入口使用 DeepSeek，不复制凭据、不改生产配置。实际 served model 为 deepseek-v4.1-flash-1017，默认 effort。公开已知 R datasets::PlantGrowth（[R documentation](https://stat.ethz.ch/R-manual/R-devel/library/datasets/html/PlantGrowth.html)，[30-row data](https://github.com/vincentarelbundock/Rdatasets/blob/master/csv/datasets/PlantGrowth.csv)；输入 CSV SHA-256 dace88fb1b5455476bcb285bf4905e856d55591064f66c67bc0a81cec4e3d00a），两个处理相对同一对照的均值、绝对及百分比差异与 pooled masking。独立 Decimal 复算锁定 11 项数值；本题是小规模公开数据校验，不属于 Eval 正式盲测。相同问题、模型、4096 单次输出上限、测试请求与保守传输边界；非相同实际总 Token、非同墙钟时间实验。OFF 初次测试在 wire 前发现模型配置默认 slot 未继承测试设置的输出 cap，0 次请求；仅在隔离夹具使用现有 ModelClient.reconfigure 显式配置相同 cap 后重测，保留首次失败。ON 3 次实际 HTTP 200，全部为父模型，Core plan 与一次 submit 成功；第三次上游 stop=length，Web PROVIDER_INCOMPLETE，Run FAILED / Core WORK，62.246 s，0 活动 Run，无候选最终答案，不评分。OFF 重测 5 次实际 HTTP 200，全部父模型，Run FINISHED / Core DELIVERED，83.010 s，11/11 数值正确，明确区分描述性统计与未执行的推断/机制，未产生独立科研复核或可重跑计算脚本。网关用量（含 cache read）OFF 70595 输入 + 14288 输出 = 84883，Web 一致；ON 27518 输入 + 11251 输出 = 38769，Web 仅报告两个完整请求的 15408+7155=22563，第三次未确认用量保守保留 50510、unknown_requests=1、reserved=0；真实网关差额 16206，不将 reservation 视为真实消费。合计实际网关 123652 tokens，不重复计 reasoning。无实际子任务派发，无法证明 Subagent 科研收益，也不能以输出截断造成的差异判定 ON 科研能力较差。

正式 Eval 预检：现有 PaperQA 本地 checkout c692d0d 与 LitQA2 frozen 57e89f7 不符，后者在该本地 checkout 未检出；已发现的 BixBench3 仓库与 frozen v1.5 不同。未确认其他 source staging 或官方评价入口，未改写数据、下载大规模 capsule 或读隐藏 Gold。后续优先采用符合当前模型实际输出需求的可配置上限，在相同约束下验证简单负例与真正可独立分解的复杂任务，分开冻结同总预算与同墙钟实验；正式 Eval 必须先核实原始数据版本、授权和原生 evaluator。显式 effort、真实 owner-confirmed version 仍未验证。S5 工程通过，科学效果未通过验收，不开启生产或合并。所有本轮输入、独立 reference/score、Core 公开最终响应、脱敏网关收据与失败记录保存在独立私有验收目录。


### Owner-approved resource policy revision (2026-11-29)

Resource quotas are optional settings, never implicit scientific termination criteria.
The existing model configuration store owns nullable resource fields; blank means no
BioHarness quota. Legacy automatically seeded quotas are inactive until explicitly
configured. The same policy applies to OFF, ON and AUTO, and is snapshotted at run
admission. The advanced settings section is collapsed by default. Configured provider
and physical limits still apply; authentication, path/evidence custody, identity,
cancellation, and Core scientific decisions are unchanged. Bounded previews are not
scientific result limits; full recorded tool responses and candidate reports remain
in Ledger. Previously omitted historical bytes cannot be reconstructed.

Context compaction is the owner-approved automatic exception: default trigger
256000 estimated tokens, configurable or disabled. Reuse official
pydantic-ai-harness 0.75.0 SummarizingCompaction with pydantic-ai-slim 2.75.0
(MIT; upstream ffbcf3ec5fbf4cf2044ebb7366e3554c82e27a5f).
The verified PyPI wheel SHA-256 is
f8b0444375ee74d05660d3ce200face6b681c94a6356918a57daa8903c3ce6bd.
Its text-only summary call has no scientific tools; default retained-tail target
is half the configured trigger. Token counts may be estimated when provider
usage is unavailable; if a safe smaller context cannot be produced, retain the
original rather than inventing or discarding evidence. Derived checkpoints are
not scientific findings, never replace the original events, and child
checkpoints cannot replace the parent context.

Candidate isolated from 95d468c. Focused Python acceptance 48/48, subsequent
regression recheck 5/5, TypeScript and host Jest 58/58 passed. Earlier full
regression was started before the old fixed-quota assertions were revised and
does not constitute acceptance of this candidate. Full final-source regression,
browser advanced settings acceptance, real-provider long-context behavior,
external Core/Modules limits, and deployment remain open. S5 must be revalidated
after this policy change. No new real-provider request, Core/Modules/Eval
modification, main merge, or production deployment.

### V0.2 owner-approved context and delegation refinement (2026-11-29)

The preceding resource policy record is historical evidence. This section
supersedes conflicting resource/compaction/delegation decisions above and is
the sole active refinement checklist inside R4.1 before S5 acceptance. Owner
approved the 500K proposal and proactive delegation after independent Gemini
review. The review's proposed fixed 20K preview, 80% window and 30–40% retention
values are not approved hard resource limits; simulated cache/retention claims
are hypotheses, not validation.

- [ ] P0 — Re-establish the changed-source engineering baseline. Preserve prior
  receipts (6bf1dfe's earlier full run 323 passed/8 failed, started before
  subsequent test corrections); fix remaining actual failures, not merely lower
  assertions. Audit the pinned package's actual exports and direct-call behavior,
  context/usage reconstruction, optional limits and saved-settings compatibility.
- [ ] P1 — Default 500000-token trigger; explicit user values and disabled
  compaction remain unchanged. Proactive delegation in the existing host tool
  description/instruction seam, including single independently executable
  multi-step technical work, without forced agents or splitting dependent
  mutations. AUTO recommended when the operator enables the feature; OFF and
  service-disable remain valid. Verify mode selection, real parent/child
  behavior and actual granted tool set. Adapt to verified route/model windows
  at each model request (including mid-turn and model downshift), accounting for
  request overhead and provider output semantics, not model-name guesses or
  a blanket 80% heuristic. Unknown endpoint capacity remains unknown.
- [ ] P2 — Before large tool returns inflate model context, preserve their exact
  full recorded content or controlled immutable/version-verified file reference.
  Reuse the existing Ledger and report/evidence read paths; extend only proven
  gaps with exact owner/run/operation/hash checks and readable slicing.
  No duplicate scientific execution to recover history. No arbitrary data
  limits, implicit overwrite or copying huge datasets into SQLite by default.
  Existing reviewed read-only delegate tools remain read-only; separately
  verify any already-authorized execution adapters before exposing writes.
- [ ] P3 — Reuse official ClearToolResults/TieredCompaction/FallbackCompaction
  only if direct invocation preserves all necessary call/return identities,
  source-backed recovery handles and previous checkpoint on failure. Do not
  enable destructive default clearing, path-only deduplication or per-turn LLM
  relevance judges. Optimize the existing summarizer using anchored incremental
  scientific sections: research objectives; current constraints and superseded
  decisions; data and provenance; methods; exact quantitative findings;
  evidence/counterevidence/limitations; execution/artifacts; unresolved work.
  All numbers retain units, denominator/group/method/conditions and source.
  Use no fabricated sources, fixed report counts or scientific approval gate.
  Core current state/authorized tools and relevant Memory recall are current
  inputs after compaction, not authority reconstructed from summary. Preserve
  original user messages and raw observations, do not reassert superseded
  instructions. Automatic tail retention should respond to actual window and
  safe message boundaries, not a mandatory fixed fraction or message quota.
- [ ] P4 — Verify checkpoint span and tail replay, failure/recovery, multiple
  compactions, active child identity, cancellation, model switch and complete
  source recovery. Reuse the existing folded Settings and execution views,
  with actual context estimates versus provider-reported usage and compaction
  receipts. Never present raw observations or summaries as scientific proof.
- [ ] P5 — S5 final source regression, live tasks, then independent Eval.
  Separate 256K/500K, ordinary/scientific compaction, and passive/proactive
  delegation contrasts. Test simple tasks, serial isolated work, independent
  parallel work and shared mutable resources, repeated compaction, exact numeric
  and evidence recall, decision supersession and no duplicate execution.
  Record actual total usage/cache/time, completion and correctness, without
  artificial experiment-imposed quotas. Separate official benchmark version
  validation, live endpoint capability and scientific outcome from fixtures.
  Do not merge/deploy or modify Core, Modules or Eval in this refinement.

**Ownership:** This is a Web host change. Claude Code and Codex retain their own
native context compaction and subagent tooling when connected directly to BH.
CC uses applicable agent descriptions and instructions; Codex can follow
explicit user/AGENTS.md/skill requests. BH supplies the same five public Core
calls and configured Modules, not a second delegation service. A native child
must not mutate the parent's active Core request or exceed inherited scope.
Do not change external host global settings from this Web task.
Sources: [CC subagents](https://code.claude.com/docs/en/sub-agents),
[Codex subagents](https://developers.openai.com/codex/subagents),
[Pydantic compaction](https://pydantic.dev/docs/ai/harness/compaction/),
[Factory anchored summaries](https://factory.com/news/compressing-context),
[Lost in the Middle](https://aclanthology.org/2024.tacl-1.9/).

**P0 pinned API inspection:** existing verified 0.75.0 wheel with slim 2.75.0
exports SummarizingCompaction, TieredCompaction, FallbackCompaction,
ClampOversizedMessages, ClearToolResults, resolve_context_window,
estimate_context_tokens, ReportContextUsage, TranscriptHandleProvider,
pin and reinject_pinned. Export presence does not prove compatible standalone
composition or full record recovery; retain Direct and test each selected
primitive at its actual host seam.

**V0.2 P0/P1 first implementation slice (2026-11-29).** On the isolated candidate after 2d2ea1b, default compaction trigger is 500000;
explicit saved overrides/disabled settings are not overwritten. ON/AUTO parent
instructions and the existing delegate tool description encourage independent
or context-intensive work, including one serial multi-step child. Reviewed
read-only child permissions, Core WORK/DO_STEP admission and parent-only
mutations are unchanged. The Web composer uses advertised AUTO when the
operator enables delegation; explicit OFF wins. Existing direct API clients
omitting delegation options retain OFF (compatibility decision), and service
activation is unchanged. Browser exposed that the old draft store treated OFF
as an empty preference and deleted it. Fixed distinction between absent
preference and explicit OFF in the existing scoped draft store; retain initial
failed browser receipt. Added tests for single AUTO child, no ambient write
permission, unchanged Core submission, default long-message acceptance
without truncating original text, and explicit versus default context bounds.

Isolated Linux receipts: targeted Python 38/38, complete native delegate
contract 17/17 (overlap with targeted tests, do not sum as unique tests),
final TypeScript and host Jest 13 suites/59 tests, Vite and Chromium 8/8
passed. Browser verifies AUTO default, explicit OFF persistence, isolated
workspace/request/scope choices, model/effort options, 500K setting,
blank unlimited quotas, configuration update and reset. Browser build and
host regression match final source; no live provider call. Earlier full
regression remains historical failure evidence, not current full acceptance.
P0 and P1 remain open: rerun full backend/affected browser regression,
audit verified provider window handling including route downshift and
mid-turn input growth; verify actual model-driven proactive delegation,
large-result exact reads and authorized execution capabilities before broader
P2/P3. Retain current half-threshold compaction tail policy only as the
existing implementation pending P3, not the approved final policy.
No new dependency, Core/Modules/Eval changes, external CLI configuration,
main merge or deployment.

**V0.2 P1 window adaptation slice (2026-11-29).** The exact route/model
contract is operator-reviewed capacity metadata, not a resource quota:
`BIOHARNESS_WEB_MODEL_WINDOWS` uses the existing deployment settings pattern
for endpoint|model with source, separate input_tokens or shared_context_tokens,
and optional documented output_tokens. No guessed alias capacity or default
200K SDK fallback. Use the documented input limit and, for shared windows,
the configured/physical output requirement. If output semantics are unknown,
do not invent a reserve. The effective trigger is the smaller of 500K
(or explicit user setting) and the verified usable input; explicit disabled
compaction stays disabled. Direct request estimation now includes current
function schemas in addition to upstream usage-anchored estimation. Use the
upstream WrapperModel at the actual formatted summary request to avoid
sending an estimated oversize summarization input to a reviewed smaller
window. Preserve raw context and record failure; the main provider still
determines actual request acceptance (estimated size is not an exact tokenizer
or a new scientific stop). Receipt records configured/effective thresholds
and reviewed input capacity. Tests use official SummarizingCompaction and
FunctionModel, not a live model: window/config tests 10/10. Explicit route
metadata is not yet configured or verified for real gateway aliases; Web
editing/inspection of this metadata remains P4. The existing half-threshold
tail default is retained pending P3. Full regression and live acceptance
remain open.

**V0.2 P2 recorded-result reference slice (2026-11-29).** Reuse the existing canonical SHA-256, Ledger invocation query and exact
delegate tool-page reader. Ordinary and child MCP calls now persist their
terminal state and complete redacted observation atomically; a model-visible
reference is created only for an actually persisted record whose digest
matches the context result. When the estimated request exceeds the configured
trigger or reviewed input ceiling, replace the largest eligible recorded
tool returns with exact run/operation/hash selectors only if this reduces the
request estimate; stop once it fits. No fixed tool-result size quota, no new
database, no arbitrary path access or re-execution. Explicit disabled context
compaction also disables new reference substitution. Old recorded references
remain readable. The host read tool read_recorded_tool_return is offered only
with actual context references (including when delegation is OFF); existing
delegate-report reads remain unchanged. The parent can read records within
its same bound conversation, including earlier runs; the child can read only
its own tool records in its current run. Reads use exact selectors, current
redaction checks and caller-selected JSON page characters (default 4000 is
a read page, not an output cap). Host-owned reference notices survive an
upstream summary that omits them; parent references are restored after
reopening the Ledger, child references do not enter parent history.

The shared context total is itself a physical upper bound if output semantics
are unknown; no invented output reserve. A summary request refused by the
local formatted-input guard consumes no provider request or token accounting
reservation. Prior P1 records remain historical; no actual gateway alias
capacity is asserted. Updated deployment docs to remove obsolete finite
resource defaults.

Final-source affected backend regression 88/88 (no errors/skips), including
actual public Core CLI + stdio MCP + scripted HTTP parent/child tests with
200000-character raw returns, one actual tool invocation, exact paged reads,
parent-only Core submission, sibling/foreign conversation/hash/offset
refusals, current-model window handling, and a real Ledger reopen after
official summarizer compaction. Earlier focused receipts 8/8 and 9/9 retained;
do not sum overlapping tests. Tests establish host engineering behavior,
not scientific value or real model-driven delegation. Exact raw recorded
tool returns remain redacted observations; hashes prove identity, not
scientific validity. P2 is partial: current raw MCP returns are covered;
generalized context-view cleanup of typed historical messages, explicit
legacy character-bound interaction, oversized read-page handling, complete
post-checkpoint traffic replay and other adapter/file artifacts still
require P2/P3/P4 verification. Actual endpoint capacity metadata and Web
editing/inspection, full backend/browser regression and real S5 remain open.
No new dependency, UI, Core/Modules/Eval, external CC/Codex, main merge or
production changes.

**P2 bounded read-page follow-up (2026-11-29).** An exact recorded tool return remains complete in the existing Ledger; the read-only `read_recorded_tool_return` selector now accepts 1-16000 JSON characters per request (4000 default), with `next_offset` for lossless subsequent pages. Explicitly reject oversized page requests at both Pydantic schema and host read seams; do not cap or alter the original stored result. Existing direct Core/Module authority and child isolation are unchanged. In this isolated Linux branch, pre-fix current-source backend context/invocation/native suite 37/37 passed; post-fix exact-scope, multi-page reconstruction and parent/child integration 3/3 passed. Full-source/backend+browser and real Provider scientific acceptance remain separate and open; no production, main, Core, Modules or Eval modification.

**P3 source-backed first slice (2026-11-29).** The installed pinned `pydantic-ai-harness` 0.75.0 exposes `ClearToolResults`, `TieredCompaction` and `FallbackCompaction`, but those Agent capability lifecycles are not a demonstrated drop-in replacement for the current Direct API. The default clearing semantics may remove results and assume a tool can be run again; do not enable them without exact source recovery, budget and tool-call pairing proof. Retain the already integrated official `SummarizingCompaction` and extend its actual summarizer instructions only: stable scientific context sections, exact numerator/denominator/subgroup/unit/method/source and explicit conflicting or superseded decisions. A prompt instruction cannot guarantee scientific summary fidelity. Added deterministic tests for the actual upstream prompt and two consecutive compactions, with Ledger restart and lossless hash-addressed multi-page readback of original quantitative observations; isolated Linux context suite 8/8 passed. The legacy single-page resume test was corrected to reconstruct the same complete bytes across pages, without reducing its assertion. Full final-source regression, scientific-answer fidelity and actual provider capability remain pending.

**P2/P3 final-source engineering regression (2026-11-29).** The final tested Web runtime source is `398e3abc745673685fa55eadaf5f9d629908f6db` (two accepted commits after `29184c6`: `24a6899` P2 transport page guard and `398e3ab` repeated scientific source recovery). Authorized fwq10ys Linux, existing CPython 3.12.14 environment with the already staged pinned official `pydantic-ai-harness` 0.75.0: complete `tests/backend tests/contract` **338 passed, 0 failed, 0 skipped, 411.55 s**. The preceding `24a6899` run was **336 passed / 1 failed** because a legacy fixture requested 32056 characters in one page after the 16000-character transport limit; preserved as failure evidence, then corrected to reconstruct and compare the same full JSON across pages (not xfail or weaker data assertions). The final-source run is separate and passing.

Node 24.22.3, exact unchanged frontend lock SHA-256 `5c22f3015a84933bbbdc371740e0766be80711b1bcde8d4e30c41c26758872d5`: **TypeScript noEmit PASS** and host **Jest 13 suites / 59 tests PASS** with exit code 0. Verification ran in disposable no-network, no-privilege, read-only Docker, using the same unchanged built LibreChat package artifacts and workspace node_modules from the accepted `main` source as exact version-matched read-only mounts; no install or source mutation. Failed setup attempts were retained: missing package mounts initially produced unresolved internal types, partial package mounts yielded three donor Markdown type conflicts, and Jest suite results 59/59 initially exited nonzero only when JUnit tried to write under a read-only source tree; complete package mounts and `JEST_JUNIT_OUTPUT_FILE=/tmp/junit.xml` fixed both without changing types/tests. Control `main` with the same Node image also passed TypeScript. Vite/Chromium have NOT been rerun against this final candidate, and no paid real-provider long-context, actual Magpie alias window metadata, independent scientific quality, separate Eval or production deployment has been claimed. R4.1 V0.2 P4/P5 remains open; `main` stays `6add7d9`, Subagent service remains default OFF, and no Core/Modules/Eval, user global settings or private release was changed.

**P4/P5 bounded real-provider acceptance (2026-11-29).** With existing server-side API credentials in memory, the isolated authorized Linux candidate performed a live Direct API smoke request: exact expected response, explicit `stop`, provider usage 69 input / 20 output tokens. The gateway model catalog advertises 1,048,576 input/context tokens and 384,000 output tokens for the selected alias, but **this is unverified gateway metadata, not observed maximum usable input or output semantics**. No `MODEL_WINDOWS` contract was configured. Three additional read-only streamed wire probes (short text, function call, synthetic context) all supplied explicit finish reasons and completion markers.

**P4 compaction/recovery:** Two actual upstream model summaries succeeded on bounded synthetic quantitative context. Host estimated 13,839 → 2,169 and 15,495 → 2,419 context tokens; provider reported 14,086/381 and 15,936/1,220 input/output tokens respectively. Exact source selectors survived both summaries. Reopening the Ledger and concatenating six bounded tool-result pages reproduced the original synthetic structured record exactly. This validates real mid-size compaction and host provenance; it does not validate 500K/1M real requests or model narrative correctness for arbitrary scientific claims. Separately, a fixed-script parent with two real concurrent children returned two accepted structured reports; the parent read both, and after restart the reports were read again without rerunning the children. This verifies transport and recovery, not independent source validation.

**P5 frozen public quantitative pilot:** The same 30-row, three-group `PlantGrowth` task was independently scored by group, numerator/denominator, mean and contrast. In OFF mode the published Core answer was numerically correct on 11/11 frozen checks and Core reached `DELIVERED`, but the hosting run ended `INTERRUPTED` after 7 live model requests (92,945 reported input and 14,120 output tokens). Two ON runs under the original 4,096-token-per-response cap failed at the parent model seam with `PROVIDER_INCOMPLETE` and did not dispatch children. This contract is *not* waived: partial/length-terminated responses may not execute tool calls. A diagnostic ON run changing **only the isolated test's response cap to 8,192** produced two actual model-chosen delegation calls and two successfully validated structured child reports; Core reached `READY_TO_DELIVER` but the run was `INTERRUPTED` by conservative budget reservation (8 live model requests, 86,681 input + 26,834 output tokens). A single bounded continuation through the public Web API of that same synthetic request then made 2 additional model requests (17,168 input + 5,056 output), executed `science_deliver`, reached Core `DELIVERED`, and ended the new Web run `FINISHED`. The ON final numeric answer also passed 11/11 frozen checks. **Do not relabel the earlier interrupted ON run as finished.** This establishes real autonomous child dispatch plus explicit recovery-to-delivery, not a quality or efficiency win over OFF: different output caps and additional continuation preclude a controlled effectiveness comparison, and Core's independent scientific verification flags remained false.

**Remaining open P4/P5 acceptance and diagnostics:** The stream failure is associated with longer parent requests under the original 4,096 cap; 3/3 short SSE probes passing is not evidence that every long request terminates correctly. The BudgetPool conservatively reserves UTF-8 serialized request bytes + output capacity + 2,048 against a nominal token budget, whereas settled usage uses provider-reported tokens; a new request can therefore be refused before the nominal provider-token total is reached. Audit and calibrate this boundary without removing protections, and distinguish `Core DELIVERED` from a subsequent `Web INTERRUPTED` rather than treating either as full success. A fresh 390 px Chromium fixture checked R4.1 AUTO default, explicit ON child-model/effort submission and resumed AUTO selection in 2/2 checks; this is not the complete Vite/Chromium production release suite. Full gateway capacity, repeated independent scientific tasks, real provider low/high effort (if authorized), and independent BioHarness-Eval remain open. Private run data, credentials, gateway address, research IDs and exact internal aliases stay outside the public repository. No production, main, Core or Modules/Eval modifications; the branch remains a candidate for later reviewed integration.

**P5 test-design correction (2026-11-29; owner directive).** The owner explicitly prohibits **all human-imposed hard resource limits and truncation** in Web testing and live scientific acceptance. Optional thresholds may only create nonblocking observations/warnings; they must not cancel, truncate, reject calls, shorten model responses or affect verdicts. The controlling Web-only test rule is the **first line of `tests/README.md`**, linked from Web `AGENTS.md` and Web README (no change to Modules). The old isolated P5 experiment's 12-request, 200K estimated-token, eight-parent-turn, 4,096/8,192-response-token, 100/300-second and 400K cumulative-transport-byte guards were manually imposed instrumentation; its OFF/ON scientific arithmetic and recovery facts remain historical, but **those runs are NOT quota-free live acceptance and their early-stop/efficiency outcomes cannot establish a product/provider limit or ON-vs-OFF superiority**. Do not overwrite the original receipts. The new tracked `tests/live/p5_provider_comparison.py` uses the same complete frozen public 30-row PlantGrowth question, default `None` resource quotas, no forced model output cap, no application/request/transport/wall-clock cutoff, full Ledger observations and public Core state, with independently computed arithmetic and nonblocking optional soft warnings. Its fresh OFF/ON real-provider acceptance remains **UNRUN** until explicitly executed in an authorized isolated Linux workspace; source and offline tests are not a live-provider result. R4.1 runtime BudgetPool's byte-versus-token accounting, post-`science_deliver` Web terminal-state logic and OFF-mode run-start resource snapshot remain separate, unmodified follow-up engineering issues, not silently repaired in this P5 test-design slice. Production/main/Core/Modules/Eval remain unchanged.


**R4.1 step 2 runtime soft-threshold correction (2026-11-29).** The owner-mandated no-hard-resource-cutoff rule at the beginning of `tests/README.md` now governs resource settings even when an older v2 `subagent_limits` value is explicitly stored. Web model request, token, parent/child turn, child count/concurrency and candidate-report size thresholds are **observations only**. No configured threshold may reject a model/child, stop a run, shorten output or silently truncate scientific results. `BudgetPool` keeps exact provider-reported usage separate from the *provider-compatible Token estimate* for pending requests (never UTF-8 request bytes), records threshold crossings as `soft_thresholds_exceeded` with `action=record_only`, and never denies reservation. Delegation eligibility still requires the user's mode, current public Core step, and reviewed tool authorization; no hidden count-based removal of the delegate tool. The parent/child loops no longer use human-imposed turn, context-char, output, child-tool-count or timeout ceilings to stop work. Complete reports remain subject to schema/source verification, not resource-length quotas. A repeated exact model non-action under an unchanged Core blocking decision is distinguished as observed lack of progress, not resource exhaustion.

After a successful `science_deliver`, Web checks the same explicit request via public `science_now` exactly once; only verified `DELIVERED` allows immediate Web `FINISHED`, without a redundant provider turn or later same-turn actions. Refusal, uncertain state, wrong request identity and explicit cancellation keep their existing non-success handling. The `run.started` event now includes the actually effective limits and `resource_limits_origin` in OFF/ON/AUTO plus `resource_policy=soft_observation_only`; saving numeric thresholds therefore means a soft warning, never an implicit task budget.

**Historical test correction:** An old contract test previously relied on six forced parent turns and demanded old tool returns be omitted. That fixture is now a finite Core-authorized workflow that ends by scientific delivery and asserts retained complete prior observations. Previous finite-budget and test-command timeout results must not be counted as unlimited acceptance. No additional live provider request, production release, main merge, Core/Modules/Eval changes are part of this code slice. The separate request-capable `ModelSettings.max_tokens`, upload/CLI/resource-preview enforcement, and independent real-provider P5/Eval remain further acceptance and auditing scope; do not claim those paths were repaired here.

**Step 2 source-backed Linux acceptance (2026-11-29).** Final unmerged candidate source on authorized fwq10ys isolated Linux test worktree: `tests/backend` **267/267 PASS**, `tests/contract/test_runtime.py` **33/33 PASS**, `tests/contract/test_native_subagent.py` **20/20 PASS**, remaining three nonoverlapping contract files **22/22 PASS**, and top-level model-config/stream-resync/P5-policy tests **12/12 PASS**; disjoint total **354 passed, zero failed, zero skipped**. Final-targeted budget/soft-policy check 33/33 and refused-delivery test 1/1 passed but are overlapping evidence and not added to the total. Previous attempts are retained as negative evidence: a command-wrapper elapsed deadline stopped an invalid run, an obsolete six-turn/omitted-return fixture created unbounded synthetic activity when hard caps were removed, and two old contract assertions expected a removed hard batch gate or an outdated no-progress notice count. All were corrected by legitimate Core-completing fixtures and actual current contract semantics; none were skipped, xfailed or passed by truncating data. This validates isolated engineering logic only. **No fresh paid real model, browser release or BioHarness-Eval scientific run has been executed** for this step; do not claim released production behavior. Source is Web-only; main, production R2 and Core/Modules/Eval remain unmodified.


### Owner correction: no artificial Web hard limits, including model max_tokens (2026-11-29)

The **first line** of Web-only `tests/README.md` is the authoritative test/acceptance invariant: **no human-imposed hard resource limits or silent truncation**. All optional numeric resource settings are legacy, advisory/soft observations, never an enforcement, task stop, benchmark grade, output cap, or mutation to scientific data. This policy is NOT written into or implemented within the separate BioHarness Modules repository.

**Why `max_tokens` remained:** The previous repair removed child/parent output-limit wrappers but missed the older `ChatSlotPayload.max_tokens` → `ModelConfigStore.resolve_chat_settings()` → `ModelSettings.max_tokens` → Pydantic AI request-settings path; this could still insert real output length limits into provider wire requests. The Web Chat Slot/provider config has now dropped generated-token and human-timeout parameters (including the older provider timeout field). Historical saved values are filtered in memory without silently overwriting original source records; new attempts to set these parameters are rejected by the typed configuration contract. `ModelClient.turn` and the summarizer model call no longer inject `max_tokens`/`max_completion_tokens`/`max_output_tokens` or Web time limits. Native `ModelWindow.output_tokens` is only an externally sourced provider capability used for observation, not a Web request cap. The SDK's internal `SummarizingCompaction(max_tokens=...)` is a context-compaction trigger/target, **not** a provider generation-output parameter; exact original Ledger events and source references remain durable.

Beyond the missed model cap, this Web slice disarms non-physical resource gates: CLI timeout/output-byte killing and artificial concurrency, MCP list/call timeout and 128-page discovery gate, Web upload-byte and attachment/listing count rejection, and PDF retention byte cutoff. Uploads stream through temporary files with full SHA-256, no overwrite. Authenticated evidence download creates a full immutable SHA-256-verified temporary snapshot and streams bytes or HTTP Ranges without a Web-size refusal; selected text formats are downloadable under the same evidence identity. CSV/TSV table paging now parses the entire verified file with no column/cell/parse-bytes truncation, and preserves exact page offsets and row totals. UI captions identify numeric resource settings as observations, never hard caps. Core state, identity, authorization, path/credential controls, immutable source verification, user cancellation and actual provider/OS failures remain protected.

**Scope/known boundaries.** Web remains an application host, not the scientific authority. Preview/excerpt UI fields retain explicitly marked smaller *display* views; only an exact authorized full-file path/record counts as recovery, not a promise that a short model excerpt is exhaustive. Some input-file-only excerpts, unsupported binary formats, third-party SDK behavior and service-native transfer policies still require separate end-to-end recovery checks; do **not** claim universal proof for all possible tool or file types. Frontend `npm run typecheck` is currently blocked because fwq10ys Node v22.6.0 cannot execute the repository's .mts entrypoint and the isolated worktree has no installed TS compiler; this is **NOT PASS**. No new paid/live P5 scientific comparison, production deploy, main merge or Core/Modules/Eval change was performed in this source slice.


**Step 3 Linux engineering acceptance (2026-11-29).** Final isolated fwq10ys Linux test matrix on this candidate: `tests/backend` **266/266 PASS**, `tests/contract` **75/75 PASS**, `tests/test_model_config.py tests/test_stream_resync.py tests/test_p5_live_policy.py` **13/13 PASS**; disjoint total **354 passed, zero failed, zero skipped**. Additional overlapping targeted checks included provider API wire fields, legacy saved configuration rejection, upload full SHA-256, evidence snapshot/pagination and native Core unknown-result handling. Earlier synthetic tests that appended forever and depended on an artificial 120s timeout were repaired into finite source-mutation or lost-response fixtures, then rerun without human-imposed cutoffs. `npm run typecheck` is **BLOCKED, NOT PASS** (Node.js 22.6.0 cannot run the repository's .mts entrypoint; no TypeScript compiler installed in isolated ui/node_modules). No fresh paid real-provider P5 run; scientific Eval acceptance remains separate. This branch/commit is **NOT** a production release.
