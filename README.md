# BioHarness Research Workspace

BioHarness 的第一方科研工作台。组织研究项目、推进科学问题、查看方法、执行记录、证据与结果。Web 后端直接调用模型 API，不依赖外部 Agent 产品。

**当前状态（2026-11-30，私有已部署 Web 源码 bb9a427）：R3 Web-owned 与 R4.1 S0–S5 工程实现已有独立验证；当前来源的 Linux 后端/契约/顶层测试 360/360 通过，宿主 Jest 59/59、TypeScript 与独立 Node 24 全 Vite 构建通过。正式 Web 由 R2 6de1b15 经 4da431e 升级至 bb9a427，保留旧版以便回滚，保持既有 Ledger、工作区和身份认证。已清除无作用的旧 concise/thorough 下拉选项；Web 只展示标准科研运行，旧 API 标识仍可接收但不会恢复人为资源硬限制。真实 Chromium 端到端、模型 ON/OFF 科研效用、Core owner-confirmed 版本绑定及独立 Eval 仍未完成最新部署验收。科学权威属于 Core，方法和知识属于 Modules。

**Subagent 运行状态（2026-11-30）：** 当前私有部署已通过受控配置开启原生 Subagent，支持 OFF / ON / AUTO（默认 AUTO）；仅授权四个已审核的 Project Governance 只读查询工具给子 Agent，未授权不具只读合同的 Memory 工具。服务状态、认证、模型继承和工具指纹已核验；真实模型委派的科学效用、显式推理强度以及独立 Eval 尚未验收。此改动不改变已部署的 Web 源码或 Core/Modules。

## 系统职责

| 项目 | 权威职责 |
|---|---|
| [BioHarness Core](https://github.com/mumu-140/BioHarness) | 唯一科研主线：原始问题、目标、Requirements、计划、下一步、审查、提交和交付 |
| [BioHarness-Modules](https://github.com/mumu-140/BioHarness-Modules) | Project Governance、Memory、Literature、Scientific Review、Statistics、领域计算 |
| **BioHarness-Web** | 原生模型与工具执行宿主、会话、技术恢复、科研交互和证据投影 |
| [BioHarness-Eval](https://github.com/mumu-140/BioHarness-Eval) | 独立评价，不参与生产运行 |

Core 决定科学进程，Modules 提供专业能力，Web 的技术账本只记录会话、运行、操作和观测事件。版本差异、分歧和审查意见作为提示；涉及实质性科学决策时询问使用者，不增加自动暂停门槛。

## 当前能力

- 独立对话、科研流程、证据页面及执行记录；支持多项目、多层科研树、历史请求、原生用户确认、后台运行。
- Python/FastAPI 后端直接调用配置的模型 API、Core 公开 CLI 和配置的 MCP 工具；服务端模型设置、实际模型归属、SSE 重连及未知结果恢复。
- React Flow/Dagre 科研计划、rc-tree 导航，Request 与 Scope 证据历史分离。
- 分页可追溯、身份核验的 AG Grid Community 表格、自托管 PDF.js、Monaco、图片及静态 HTML 预览；区分历史、未验证、截断和不可用内容。
- R3 已接入 Memory 检索与来源展开、Skills/Resources/Documents、Literature/Statistics/Protein Methods 等公开能力。Memory Curator 审核发布、DEEP 公开检索与 Scientific Review 原生模型 API 仍归 Modules，详见 [R3 外部模块缺口](docs/plans/2026-11-28-r3-product-integration.md#5-外部模块能力缺口清单与验收条件)。
- R4.1 原生委派、真实批次/执行轨迹和画布恢复已完成源码集成及工程验收；是否实际可用仍取决于服务级授权和已核实的工具能力，当前私有部署的子 Agent 开关关闭。R4 其余多路线成果比较、真实远程计算恢复及 Desktop 仍按唯一 V2 路线推进。源码合并和工程测试不等于真实科研质量验收。

## 仓库入口

| 位置 | 用途 |
|---|---|
| `backend/bioharness_web/` | 唯一 Web 后端 |
| `ui/` | 固定上游应用前端、必要 UI packages、BioHarness host 适配和依赖锁 |
| [`tests/README.md`](tests/README.md) | **测试最高规则：禁止人为资源硬限制与截断；软阈值仅监测告警** |
| `tests/` | 后端、公共契约和浏览器回归 |
| [AGENTS.md](AGENTS.md) | 开发、职责及安全规则 |
| [架构](docs/architecture.md) | 当前架构、接口与交互边界 |
| [唯一路线与 TODO](docs/plans/2026-11-25-research-workspace-v2.md) | R3/R4、固定复用选择、验收与历史索引 |
| [部署说明](docs/deployment.md) | 配置、部署、回退及运行约束 |
| [ui/README.md](ui/README.md) | 上游来源、修改边界、构建入口 |
| [W0 审核](docs/audits/w0-integration-review.md)、[历史资料](docs/history/README.md) | 既有证据，不是并行计划 |

## 验证与运行

在获授权 Linux 的仓库外隔离副本中验证；预装公开 Core/Governance CLI。前端使用 Node 24.22.3、npm 11.13.0 及现有锁文件。

```bash
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -e '.[dev]'
env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY -u all_proxy -u ALL_PROXY .venv/bin/python -m pytest
(cd ui && npm ci --ignore-scripts && npm run build)
(cd ui/client && npx tsc --noEmit -p tsconfig.json && npx jest --watchAll=false)
# 已授权的 Node / Playwright Chromium 镜像，以实际镜像名替换 IMAGE：
tests/browser/ui_run.sh IMAGE
tests/browser/ui_step3_run.sh IMAGE
tests/browser/ui_step4_run.sh IMAGE
tests/browser/ui_step5_run.sh IMAGE
```

后端提供 `ui/client/dist`，按部署说明配置后用 `python -m bioharness_web` 启动。私有工作区、凭据、运行账本、测试原始产物和发布目录独立管理，不提交到仓库。
