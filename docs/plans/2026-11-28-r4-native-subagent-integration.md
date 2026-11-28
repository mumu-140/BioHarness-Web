# R4.1 — Native Subagent 产品接入与可视化

**状态：计划，2026-11-28。** 本文是 [唯一产品路线 §17.6](2026-11-25-research-workspace-v2.md) 的从属实施文档，只维护 R4.1 的设计、实施顺序与验收清单。R3 收尾后直接接入，不再另起架构、计划或前端。本文不代表已完成 R4.1，也不授权切换生产部署。

## 1. 当前基线与直接接入条件

| 来源 | 已核实状态 |
| --- | --- |
| 活动 Web 分支 feat/v3-r3-product-integration | `b5b3ed4b17998735e94967ea62bc636d29020f0b`，本次只读检查时工作树干净；使用者报告正在修复 Bug，后续实际修复提交尚未核实。 |
| R3.5 记录 | `docs/plans/2026-11-28-r3-product-integration.md` 的 R3.5：260 Python tests、43 Jest tests、TypeScript/Vite 与 20/20 联合 Chromium 检查；另有既有浏览器回归。以上为该阶段历史记录，未在本轮重跑；外部付费 live LLM、生产切换与外部模块缺口仍未关闭。 |
| Native Subagent 分支 feat/native-subagent-20261128 | `7cb8f0d9ee6640e0d05965f1fac4d19b59d361bc`（R3.4 基线 `f8dcae5`）；功能提交 `b8c6f69`、修复 `f23a410`。初轮 40 passed/2 failed，修正不同 Core 主线响应形状的比较后，6/6 定向测试通过。脚本化本地 HTTP Provider + 公共 Core CLI，非真实模型科研验收。 |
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

## 3. 三态开关与配置设计

### 3.1 主入口：现有 Composer 工具栏

在现有“主模型 / 研究策略 / 添加资料”同一行添加一个紧凑 `Subagent · 关/开/自动` 按钮（可采用现有图标 Network/Bot 与 Radix Popover/ToggleGroup 或项目已有等价组件），点击展开设置；不增加独立聊天产品或固定大面板。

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

### 3.3 最小接口接入（拟议字段，不是当前 API）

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
2. **Workflow：** 现有 `BioHarnessPlanGraph` 与 `BioHarnessWorkflowRoute` 增加“显示执行轨迹”视图控制。科研计划 DAG 的节点、`depends_on`、当前步骤、状态仍完全由 Core 决定；新增可折叠的执行轨迹分组/泳道，展示真实 Main Run → delegation batch → child → model/tool operation → returned result。活跃时有轻量运行提示，用户主动展开，允许按批次/状态过滤与查看历史。用已存在的 React Flow/Dagre 和节点业务映射，不重做画布、拖拽编辑、规划器或布局算法。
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

- [ ] **S0 基线交接与最小契约（已有后端基础，接入待完成）：** 记录最终 R3 Bug-fix SHA；按第 1 节整合两个已有实现提交与历史修复；阅读现有 model_config/strategy、provider、ledger、Workflow/Executions、Core 公共响应与固定 React Flow 组件。确认 OFF/ON/AUTO、请求级快照、实际 Provider effort、现有权限与版本归属；明确不能调节 effort 或不可验证的模型。保留独立 CI，禁止新框架。
- [ ] **S1 三态与子模型配置闭环：** 复用既有同步 `delegate_subagents` 和 ModelClient。扩展服务端能力/配置、API、快照及双层 off/allowlist 检查；绑定同模型/授权独立模型、effort 及预算；Composer 实现三态与高级配置、Settings 复用 Provider 配置；创建/发送/恢复路径一致。验证 OFF 不暴露/不调用，ON 明确委派意图，AUTO 自主选择。保持不依赖第三方 CLI。
- [ ] **S2 并发、预算与恢复加固（已有首版）：** 沿用同一事件循环原子 reserve/settle、WAL/父子 Operation、取消级联；核查跨 Provider usage、未知/超时、部分失败、总请求/子轮次上限、parent 合成预留、运行中的模型配置变更无影响。检查所有已启动本地任务终态、外部取消未知、重启不重放。完成结果保留，人工确认后才针对缺失任务重试；不得把 hash 相同视为可自动复用的科学结果。无性能证据不加队列或数据库。
- [ ] **S3 科研上下文、证据与持久化结果：** Host 从已核实 Core 公共上下文绑定 request，只有实际 owner-confirmed 版本才加 step_link；事实（带来源与核查状态）、工作假设、未知分开；工具白名单按 server/tool/审核过的契约匹配，实际 dispatch 再拒绝 Core/递归/越权写入。当前结构化报告与 hash 在 Ledger；完善有界、脱敏、Host 管理的产物 manifest/哈希/引用和受权按需读取（优先复用既有结果/证据访问边界）。注明截断、来源真实性未验、失败和局限，记录 task/input/model/tool identity；不保存私有思维链。父 Agent 汇总、复核，再以原 `science_submit` 提交。
- [ ] **S4 Web 产品呈现：** 实现真实批次卡、Workflow 双轨画布/Request-level fallback、Executions 父子过滤/详情、隔离子失败与 SSE/重连；按第 4 节验收归属、版本、实际状态与小屏交互，保持现有 LibreChat 与 React Flow/Dagre。未执行不展示、无凭据泄露、历史快照不被当前设置改写。无需子 Agent 管理器新页面。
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
