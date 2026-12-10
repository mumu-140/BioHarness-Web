# BioHarness-Web 历史记录索引（不作为现行规范）

旧版只读 **Observatory V1** 已退出当前 Web 产品路线。为避免把旧 UI、旧 API 和有界运行策略误读为现行设计，已将其设计稿、实施计划及 V1.0–V1.7 验证正文从当前工作树清退。

历史原文完整保留在不可改写的 Git 提交：`f9fa23857bb710b989ee46f5f8b79e39b287c355`。例如：

```bash
git show f9fa23857bb710b989ee46f5f8b79e39b287c355:docs/history/2026-09-19-observatory-design.md
git show f9fa23857bb710b989ee46f5f8b79e39b287c355:docs/history/2026-09-19-observatory-implementation-plan.md
git show f9fa23857bb710b989ee46f5f8b79e39b287c355:docs/history/validation/2026-09-19-observatory-v1.7-structured-evidence-viewers.md
```

这批记录仍是历史证据，但不提供当前科学质量、架构或发布验收的证明；旧完整路径可用 `git ls-tree -r --name-only f9fa23857bb710b989ee46f5f8b79e39b287c355 docs/history/` 查询。不应据此重新引入 Observatory 服务、旧预算硬限制或第二套规划。

## 2026-12-10：V2 / R3 / R4.1 计划退出工作树

以下三份计划于 2026-12-10 被 [可视化重建路线](../plans/2026-12-10-web-visualization-rebuild.md) 取代（owner 裁定：Web 改为人性化可视化 + 轻 BFF，模型/Agent 循环移交独立 Runner，Projects 取代 Governance 作为组织底座）。原文完整保留在提交 `f5019a8`：

| 已移除文件 | 原用途 |
|---|---|
| `docs/plans/2026-11-25-research-workspace-v2.md` | V2 产品计划与 R1–R4 唯一路线索引（含 §17.4–17.5 固定复用选择、§18.1 T8-A Hub 身份合同） |
| `docs/plans/2026-11-28-r3-product-integration.md` | R3 科研能力接入详细清单与外部模块缺口 |
| `docs/plans/2026-11-28-r4-native-subagent-integration.md` | R4.1 原生 Subagent 接入与 S0–S5 验收清单 |

```bash
git show f5019a8:docs/plans/2026-11-25-research-workspace-v2.md
git show f5019a8:docs/plans/2026-11-28-r3-product-integration.md
git show f5019a8:docs/plans/2026-11-28-r4-native-subagent-integration.md
```

仍有效的约束（复用选型矩阵、禁止手写复杂 UI、证据传输边界、T8-A Hub 身份合同）已以精简形式并入新路线 §2；其余部署快照、测试计数与验收回执只是历史证据，不是现行规则。

现行入口：[README](../../README.md) · [职责规则](../../AGENTS.md) · [架构](../architecture.md) · [唯一产品路线](../plans/2026-12-10-web-visualization-rebuild.md) · [设计资料](../design/web-design.md) · [W0 历史审计](../audits/w0-integration-review.md)。
