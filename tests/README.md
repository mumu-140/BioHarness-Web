> **强制最高规则｜BioHarness-Web 禁止任何人为资源硬限制、自动截断与预算驱动的中止。** 本规则从 Web 模型配置、父/子模型 API 请求、Core/Module/CLI 工具执行、输入与附件、上下文与结果记录、测试脚本到真实模型验收全部生效（OFF/ON/AUTO 一致），不得设置或执行人为的请求次数、Token/成本、生成输出长度、模型轮次、子任务数量/并发、等待时间、字符/字节或上传体量等截止条件。**禁止由 Web 向模型请求注入 `max_tokens`、`max_completion_tokens`、`max_output_tokens` 等人工输出上限；禁止因阈值触发取消、拒绝、丢弃、截断或修改科学输入/输出，也不得据此判定 PASS/FAIL。** 确需监控时，数值只能是完全不影响执行、数据与判定的软阈值（只告警、不执行限制）。完整数据必须保留并可按可信身份与来源追溯；预览分页须明确标记且可恢复全量，不能替代完整验证。仅承认供应商/物理能力的真实边界、合法授权与安全隔离、Core 的科学完成状态及用户显式取消。本规范属于 **BioHarness-Web 的 tests/README.md**，不得写入 Modules。

# BioHarness-Web 测试与验收规范

本文件仅约束 **BioHarness-Web** 的测试与验收入口，不修改 Core/Modules/Eval 的职责。它是测试执行规范，不是另一份产品路线图；唯一产品路线为 `docs/plans/2026-12-10-web-visualization-rebuild.md`；已取代的 V2 与 R4.1 计划及其验收证据保留在 Git 提交 `f5019a8`。

## 1. 无人为配额，无静默截断

- **默认无限额。** 不在测试脚本、fixture、模型适配器、API 测试参数、环境变量、CI 命令或运行监视器中添加人工的 `max_requests`、`token_budget`、`max_parent_turns`、`max_child_turns`、`max_children`、`max_concurrency`、`parent_output_tokens`、`child_output_tokens`、`max_tokens`、`timeout_seconds`、`max_bytes`、`time.sleep` 截止判断、`timeout`/自动 kill 等资源切断机制。模型响应由服务商真实能力决定，不用测试层人为缩小。
- **软阈值只能用于观测。** 可记录模型实际用量、请求次数、耗时、字节数、缓存命中、产物体量，并按可选的软阈值显示告警；不得因此抛异常、取消、截断、降低输出上限、改变模型、跳过剩余步骤或把测试标为失败。
- **不得截断科学信息。** 不使用隐形的 `[:N]`、`max_chars`、前 N 行、固定报告条数、前 N 个结果、JSON 片段替代完整证据。只有有原始全量记录和可核验分页恢复机制时，UI/模型可以显示明确标记的分页/预览；分页不能代替全量验收。完整原始来源/结果应有已验证的读取路径。
- **保留真实边界。** 供应商自身的上下文/输出窗口、API 错误与网络故障不是 Web 测试可人为抹去的限制；访问控制、工作区隔离、凭据保密、数据完整性、操作授权和用户显式取消必须保留。真实物理/供应商限制或操作者中断需按来源如实记录，不得伪装成科研失败或成功。
- **不得靠预算替代终止判定。** 实际停止由 Core 公共科学状态、用户显式取消或真实不可恢复的技术错误决定；任何测试工具的软警告都不参与停止或判分。中间状态和自然结束状态必须分别记录。

## 2. 真实模型对照的执行规则

1. 在获授权 Linux 隔离工作区运行，冻结输入与 SHA-256；OFF、ON、AUTO 使用同一问题、数据、模型与可比的设置。不访问生产、私有科研数据或 Core 私有状态。
2. 使用配置好的 API 密钥（仅内存读取，禁止打印/复制）；Direct Pydantic AI 的测试入口不得擅自指定输出 Token 或请求超时，不得注入 `SubagentLimits` 配额，不得构造累计传输字节/Token 的抛异常护栏。
3. 等待真实 Web run 自然结束，监控和告警不中断任务。不因基准耗时更长或请求较多而判负；需要停止时由操作者显式终止并将试验列为 **人工中止 / 未完成**，不计作性能对比。
4. 分别验收科学结果与执行完整性：`Core.phase`、`Web.run_state`、模型真实 `finish_reason`、工具调用、独立数值与来源核查、Ledger 重连及是否重复执行。Core `DELIVERED` 但 Web `INTERRUPTED` 必须明确列出，不得合并为成功。
5. 只有成对、同条件、自然完成的结果才能用于质量、成本、速度或委派效益比较；不完整请求、网关缺失容量信息、软阈值提醒与待续接任务均标为未验证/不可比较，不靠放宽安全与来源验证标准刷 PASS。
6. 旧测试中出现人为硬上限的结果只作为**有边界的历史诊断**保留，不能引用为“无限额默认策略已通过真实验收”。修正测试时保留原始记录和版本，不原地覆盖。

### R3.3 Project Governance 文档集成测试的实际依赖

`tests/backend/test_r3_memory_and_capabilities.py::test_r33_skills_resources_documents_four_states_and_diagnostics` 使用真实 Core Host 和 Modules Project Governance **公开 CLI**，并非 Web 内置的 Markdown 读取实现。隔离 Linux CI 中应将已审核版本的 `bioharness-host` 和 `bioharness-governance` 放入 `PATH`，在验收记录中固定它们的来源仓库、版本与 revision；用 `command -v bioharness-governance` 先检查启动入口。此测试的 `STATUS.md` 通过 Governance `context --documents-json` 加载；缺失 CLI 会返回 `TOOL_UNAVAILABLE`，不能误报为 Web 文档扫描错误。

隔离 CI 环境准备示例（`MODULES` 为已审核 SHA 的 Modules 源码副本，`RUN` 为本轮隔离目录）：

```bash
uv build --wheel --out-dir "$RUN/wheels" "$MODULES/packages/bioharness-module-project-governance"
uv pip install --python "$RUN/web-venv/bin/python" --no-deps "$RUN"/wheels/bioharness_module_project_governance-0.1.3-*.whl
export PATH="$RUN/web-venv/bin:$PATH"
command -v bioharness-governance
```

不得为使此测试通过而在 Web 中实现 Governance 文档读取副本、绕过公开接口、删除 `documents.loaded` 的真实断言或把缺少受测依赖悄悄当作 PASS。只有具备真实 Governance CLI 的完整后端回归才能被声明为本集成路径已通过；无 CLI 的回归需明确标为**环境缺依赖、未通过完整验收**。

### Core 进程内科学审查（Scientific Review 0.9.0）的测试环境

Web 不安装、不配置审查器。验证审查状态展示或端到端审查链路时，把 `bioharness-module-scientific-review` 0.9.0 与 `bioharness-model-api` 0.2.0（按 Modules `shared/model-api/uv.lock` 带哈希安装，`pydantic-ai-slim==2.75.0`）装进 **Core（`bioharness-host`）所在环境**，再由 Manager 用 `bh-mod model-route` 写 owner 路由、以 `transport = "in-process"` 绑定审查器。模型端只能用隔离的 fake/真实授权网关；路由的 `max_retries`/`output_retries` 等由路由文件决定，测试脚本不得另加超时、重试或输出上限。未评审（UNREVIEWED）及其原因是正常的非阻断结果，交付必须照常完成，不能据此判 FAIL。

## 3. 可复现入口与验收

- 项目内 P5 真实模型入口：`tests/live/p5_provider_comparison.py`。`tests/live/fixtures/plantgrowth_question.txt` 是公开 PlantGrowth 的冻结 30 行输入，不是为了限制资源而抽样；文件 SHA-256 为 `bfbe0f55768ee942fcc42654d12332d89bdc71e9a0cb14ac49e8a9f1eeb02363`。同一隔离运行目录中原样放入 `question.txt`，分别选择 `off`、`on`、`auto`；每次运行创建自己的新目录和完整记录。
- 运行前核查默认 `Settings/SubagentLimits` 资源字段为 `None`（500K 自动压缩作为上下文管理策略，不是任务终止配额），并核查响应输出上限为 `None`。真实服务商模型容量未知时不得猜测。
- 开发回归和独立科学 Eval 是不同验收层次。科学正确性只能由独立检查支持；测试脚本无配额不等于已经证明运行正确。
- 发现其他测试中遗留的硬超时、截断和隐式配额，应在相关修复范围内清理或明确标为未修复的规范违例；不能据此降低上述强制规则。

### Linux 独立真实模型验收（需要实际授权、已配置的 API）

```bash
# 在 获授权的 Linux 服务器 等获授权 Linux 上；目录必须在 Web Git 仓库之外。
# 先指定已获授权、容量可监测且持久保存证据的 Linux 隔离测试父目录。
: "${BH_WEB_TEST_RUNS_ROOT:?Set authorized Linux isolated test-run parent directory}"
RUN_ROOT=$(mktemp -d "$BH_WEB_TEST_RUNS_ROOT/bh-web-p5-unlimited.XXXXXX")
install -m 600 tests/live/fixtures/plantgrowth_question.txt "$RUN_ROOT/question.txt"
# 运行时没有人为请求次数、Token、输出长度、墙钟或字节停止阈值。
python -B tests/live/p5_provider_comparison.py "$RUN_ROOT" off
python -B tests/live/p5_provider_comparison.py "$RUN_ROOT" on
python -B tests/live/p5_provider_comparison.py "$RUN_ROOT" auto
```

结果分别写入 `$RUN_ROOT/off/`、`$RUN_ROOT/on/` 与 `$RUN_ROOT/auto/`，不能覆盖原试验。脚本使用服务器端已有模型凭据；不能从 Mac/Windows 运行。只在具备监看和显式停止条件的获授权测试窗口启动实际模型调用。可选 `--warn-requests`、`--warn-tokens`、`--warn-seconds` 是**纯软告警**，不会修改请求、取消任务或触发自动退出。

离线规范回归：`python -B -m pytest -q -p no:cacheprovider tests/test_p5_live_policy.py`。若已有测试含人工截止/截断，应在该测试对应修复中处理；**禁止**将其输出作为无限额正式验收。
