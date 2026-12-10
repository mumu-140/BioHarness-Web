# BioHarness Research Workspace

BioHarness 的第一方科研工作台。以人性化可视化呈现研究项目（Project/Cell）、科学问题、方法、执行记录、证据与结果；后端是只调用各 owner 接口的轻 BFF。模型/Agent 循环由独立、无 UI 的 Runner 承担（归属待裁定 O-1），Web 不直接调用模型 API。现行方向见 [可视化重建路线](docs/plans/2026-12-10-web-visualization-rebuild.md)（2026-12-10 owner 裁定）。

**当前生产部署（2026-12-03）：** Web [`e6ffbb1`](https://github.com/mumu-140/BioHarness-Web/commit/e6ffbb1c973a9b379e197a43cafb025ec4662ccf) 与 Modules [`b1a9470`](https://github.com/mumu-140/BioHarness-Modules/commit/b1a9470199b16dbb8a50ee8b240710cec1e58156) 已合并并部署至私有生产主机。仍为原单套 Web Compose 容器（healthy）和原唯一 Modules Hub 27861；Web 首页、认证元数据 API 与三个 Manager/CLI Consumer 绑定已核验。Core、科研状态、模块数据与生产凭据未迁移。R3.3 `STATUS.md` 测试失败已定位为隔离 CI 缺少 Project Governance 公开 CLI，非 Web 文档读取缺陷；详见 [已归档的 V2 路线 §18.1](https://github.com/mumu-140/BioHarness-Web/blob/f5019a8/docs/plans/2026-11-25-research-workspace-v2.md)。该部署版本仍包含将被移除的原生模型运行时。完整浏览器交互、真实模型科研表现和独立 Eval 不包含在本次工程验收内。

**2026-12-10 隔离工程预览（非上述生产部署）：** 经过 #27–#30 顺序合并，Web `main` 已包含 W1 公开 owner 只读 BFF、W2 Project/Cell 关系视图及 W2.1 Chat-first 三栏界面。正式源码与合并记录已归入 `main`；隔离预览继续走既有私有回环监听和隧道，未增加公网入口或改变此前生产服务。当前仅挂载合成 Project，账号密码登录、Project 图、知识入口和只读工具目录框架可用；**独立 Runner 未接入，普通对话发送/历史、真实科研 Project、Hub 与实时设备资源均尚未完成接线**。G64、G42、O-1、O-4 仍是明确边界，合并源码不等于生产发布。见[唯一当前路线图](docs/plans/2026-12-10-web-visualization-rebuild.md)及[部署说明](docs/deployment.md)。

## 系统职责

| 项目 | 权威职责 |
|---|---|
| [BioHarness Core](https://github.com/mumu-140/BioHarness) | 唯一科研主线：原始问题、目标、Requirements、计划、下一步、审查、提交和交付 |
| [BioHarness-Modules](https://github.com/mumu-140/BioHarness-Modules) | Memory、Literature、Scientific Review、Statistics、领域计算；Manager（安装、绑定、配置、模型路由、密钥）与 Hub |
| BioHarness-Projects | 研究组织底座：Project、Cell、T3 记录与交接、Request 归属；Web 是其使用方之一 |
| Runner | 无 UI 的模型/Agent 循环、Core 调用与 hook、Hub 工具调用、子 Agent 委派与运行账本（归属待裁定 O-1） |
| **BioHarness-Web** | 人性化可视化与轻 BFF：只调用各 owner 公开接口，不持有科学状态、模块注册表、Provider 配置或第二账本 |
| [BioHarness-Eval](https://github.com/mumu-140/BioHarness-Eval) | 独立评价，不参与生产运行 |

Core 决定科学进程，Projects 组织研究，Modules 提供专业能力，Runner 执行循环；Web 只展示各 owner 的记录，Settings 写入一律走各 owner 自己的写路径。版本差异、分歧和审查意见作为提示；涉及实质性科学决策时询问使用者，不增加自动暂停门槛。

## 当前能力

以下为 `f5019a8` 已实现的能力。其中原生模型运行、Subagent 委派、Governance 科研树、Web 直接执行模块与项目目录导入属于遗留实现，按[重建路线](docs/plans/2026-12-10-web-visualization-rebuild.md) W4/W6 移除或替换。

- 独立对话、科研流程、证据页面及执行记录；支持多项目、多层科研树、历史请求、原生用户确认、后台运行。
- Python/FastAPI 后端直接调用配置的模型 API、Core 公开 CLI 和配置的 MCP 工具；服务端模型设置、实际模型归属、SSE 重连及未知结果恢复。
- React Flow/Dagre 科研计划、rc-tree 导航，Request 与 Scope 证据历史分离。
- 分页可追溯、身份核验的 AG Grid Community 表格、自托管 PDF.js、Monaco、图片及静态 HTML 预览；区分历史、未验证、截断和不可用内容。
- R3 已接入 Memory 检索与来源展开、Skills/Resources/Documents、Literature/Statistics/Protein Methods 等公开能力。Memory Curator 审核发布、DEEP 公开检索与 Scientific Review 原生模型 API 仍归 Modules，详见已归档的 [R3 外部模块缺口](https://github.com/mumu-140/BioHarness-Web/blob/f5019a8/docs/plans/2026-11-28-r3-product-integration.md)。
- R4.1 原生委派、真实批次/执行轨迹和画布恢复已完成源码集成及工程验收。当前私有服务已启用 Subagent，默认 AUTO，提供三种通用固定角色及任务级动态委派；调用仍需严格匹配已审核的子 Agent 工具白名单，科研收益尚待独立 Eval。按 2026-12-10 裁定，子 Agent 委派属于 Runner 的循环行为，Web 今后只展示 Runner 账本/事件中的委派批次与进度。源码合并和工程测试不等于真实科研质量验收。

## 仓库入口

| 位置 | 用途 |
|---|---|
| `backend/bioharness_web/` | 唯一 Web 后端 |
| `ui/` | 固定上游应用前端、必要 UI packages、BioHarness host 适配和依赖锁 |
| [`tests/README.md`](tests/README.md) | **测试最高规则：禁止人为资源硬限制与截断；软阈值仅监测告警** |
| `tests/` | 后端、公共契约和浏览器回归 |
| [AGENTS.md](AGENTS.md) | 开发、职责及安全规则 |
| [架构](docs/architecture.md) | 当前架构、接口与交互边界 |
| [唯一路线与 TODO](docs/plans/2026-12-10-web-visualization-rebuild.md) | 可视化重建 W1–W7、固定复用选择、跨仓缺口与待裁定事项 |
| [设计资料](docs/design/web-design.md) | 设计稿、缺口清单、沙箱模拟与参数盘点（中文原稿） |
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
