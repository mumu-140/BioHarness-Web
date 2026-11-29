# BioHarness-Web 历史记录索引（不作为现行规范）

旧版只读 **Observatory V1** 已退出当前 Web 产品路线。为避免把旧 UI、旧 API 和有界运行策略误读为现行设计，已将其设计稿、实施计划及 V1.0–V1.7 验证正文从当前工作树清退。

历史原文完整保留在不可改写的 Git 提交：`f9fa23857bb710b989ee46f5f8b79e39b287c355`。例如：

```bash
git show f9fa23857bb710b989ee46f5f8b79e39b287c355:docs/history/2026-09-19-observatory-design.md
git show f9fa23857bb710b989ee46f5f8b79e39b287c355:docs/history/2026-09-19-observatory-implementation-plan.md
git show f9fa23857bb710b989ee46f5f8b79e39b287c355:docs/history/validation/2026-09-19-observatory-v1.7-structured-evidence-viewers.md
```

这批记录仍是历史证据，但不提供当前 V2/R4 科学质量、架构或发布验收的证明；旧完整路径可用 `git ls-tree -r --name-only f9fa23857bb710b989ee46f5f8b79e39b287c355 docs/history/` 查询。不应据此重新引入 Observatory 服务、旧预算硬限制或第二套规划。

现行入口：[README](../../README.md) · [职责规则](../../AGENTS.md) · [架构](../architecture.md) · [唯一产品路线](../plans/2026-11-25-research-workspace-v2.md) · [W0 历史审计](../audits/w0-integration-review.md)。R3 与 R4.1 的现行状态在 V2 路线集中维护。
