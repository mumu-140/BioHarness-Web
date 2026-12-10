# BioHarness Web 成品设计 —— 真实工作流模拟记录（SIMULATION）

> **Repository copy (2026-12-10).** Sandbox simulation record behind [web-design.md](web-design.md), kept in Chinese. Every per-step output is one record in [simulation/transcript.jsonl](simulation/transcript.jsonl); what the fixture is, its limits (Memory 0.0.6 is a temporary test fixture only and not acceptance evidence for a formal release; the model and the reviewer were fake) and how to rerun it are in [simulation/README.md](simulation/README.md). Sandbox paths are replaced by `<sim-root>/`; private host names by role names. All data are synthetic; no real model, no Web runtime and no private host were used.

日期：2026-12-10（UTC+8）。本文件记录为写 `web-design.md` 而在沙箱里**实际执行**的命令和真实输出（JSON 只保留结构，长字段截断）。所有原始输出（命令、退出码、stdout、stderr 及原文件 sha256）合并在 `simulation/transcript.jsonl`，每个 step 一条记录。本文括号中的 step-id（如 07a、13h）以及其他文档中的 “transcript.jsonl step NNx” 都指该文件中 `step` 等于或以 `NNx-`/`NNx.` 开头的记录。逐条可读日志用 `python simulation/scripts/transcript.py render` 生成。

## 0. 环境与边界

| 项 | 值 |
|---|---|
| 主机 | Linux aarch64 沙箱，Python 3.12.16，uv |
| 源码 | 从只读仓库 `git clone` 到 `<sim-root>/src/`：Core `2a9f368`、Modules `93822d2`、Projects `4c214eb`。**原仓库未做任何修改，没有 push。** Web `f5019a8` 只读阅读，未运行 |
| venv | `<sim-root>/venv`：editable 安装 `bioharness 0.2.1`（Core）、`bioharness-projects 0.1.0`、`bioharness-module-integration 0.4.1[hub]`（`bh`/`bh-mod`/`bh-hub`）、`bioharness-model-api 0.3.0`、literature 0.2.2、statistics 0.1.1、memory-legacy 0.1.1[mcp]、scientific-review 0.9.1、project-governance（后补）、scipy（模拟 Agent 自己的计算工具）、`pydantic-ai-slim[mcp]==2.75.0`（Runner 探针用） |
| Manager 根 | `<sim-root>/mgr`（`bh-mod --root <sim-root>/mgr --node sim1`）。三个模块按 Manager 真实路径安装：从 Manifest 固定 revision `git archive` → `uv build` → 带哈希的 lock → `bh-mod install` |
| 研究工作区 | `$W=<sim-root>/ws/tf-peptide-motif`；数据 `data/peptide_binding.tsv`（60 条**合成**肽段，固定随机种子 7，含/不含 LxxLL 样基序各 30 条） |
| 模型 | **没有真实模型。** 计划、提交和交付文本由我按 Core 返回的 `call` 手写（相当于“假模型”）；Runner 探针用 pydantic-ai `FunctionModel` 脚本化回复 |
| 评审 | 先在无 advisor 下运行（Core 记为“未评审”），之后装了**仅模拟用的假 advisor** `bioharness_plugins.sim_fake_advisor:build`（写在 sim venv 的 site-packages，不在任何仓库里），返回固定的 CONCERNS / SUPPORTED_WITH_LIMITATIONS。真实 `scientific-review` 0.9.1 需要可用的模型路由，未运行 |
| 未覆盖 | the authorized regression host / the isolated acceptance host 上的真实模块数据与 PubMed；真实模型；Web 前后端运行；unified_http；TogoSpace/EnvHub/Legion |

研究情景：TF 肽段基序研究。入口 Cell 的问题是“转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？”，随后建子 Cell“混杂校正”。

## 1. 按旅程步骤的执行摘要

| 旅程步骤 | 实际命令 / 接口（step-id） | 结果 |
|---|---|---|
| 1 建项目 | `bh-project --root $W init --name --question --purpose --scope`（01-init）；重复 init（01b）；在子目录 init（01c） | 成功；`ProjectExists`、`NestedProject` 类型化错误 |
| 2 打开/发现 | `bh-project --root <sim-root>/ws discover`（02a）；库 `ProjectStore.discover([...])`（02e，多根，含不存在根的 `scan_errors`）；`locate`（02b）；`project`（02c）；`cell list`（02d） | 成功 |
| 3 进入入口 Cell、设置问题 | `enter`（03a）；`cell capabilities --ref ...`（03b） | 成功；**问题只能在 init 时设定，之后没有修改接口**（G09） |
| 4 开始 Core 请求 | `bioharness-host doctor`（04a）；`bh doctor`（04b）；`bh --workspace $W begin --cell <entry> --question <原话>`（04c） | 返回 `request_id=sci-20261210-9d99f7`，已登记到入口 Cell；`initial_scientific_guidance.state=UNREVIEWED`（当时无 advisor） |
| 5 关联请求 | `request owner`（05a）；同 Cell 重复 `request link`（05b，幂等）；`operation <link_op_id>`（05d）；错误 Cell 的 `bh begin`（05e，Core 未被调用）；`bioharness-host now <id>`（05f）；不带 id 的 `now`（05g、14g，**会隐式选一个请求**） | 成功 |
| 6 计划 | `bioharness-host call science_plan @plan.json`（06a） | `plan_version=1`，主线锁定，`phase=WORK action=DO_STEP` |
| 7 经 Hub 调模块 | 安装 literature/memory/statistics（07a-07c）、`adopt`（07d）、`status`（07e）、`apply` bindings（07h）、`configure`（07f/07g/07k）、`bioharness-memory-init`（07j）、`bh-hub --check`（07i）；stdio MCP 客户端调 `memory_status`/`memory_recall`/`literature_*`（07l）；HTTP Hub + management 四个只读端点（07m）；statistics `report_binding render/verify`（07n/07o） | Memory 可用（空库，召回 0 条）；**Literature 在沙箱 UPSTREAM_UNAVAILABLE**；Statistics CLI PASS |
| 8 收集证据 | Agent 侧 `analysis/motif_test.py`（scipy）→ `results.json`；越界证据提交（09b） | Welch 均值差 0.701（95% CI 0.414–0.987，p=8.3e-6），MWU p=1.9e-5，d=1.26（合成数据）；越界被 `EVIDENCE_OUTSIDE_ROOTS` 拒绝 |
| 9 提交与评审 | 先手工改 config.toml 接假 advisor（08a/08b → **config_drift**，08c apply 被拒）→ 回滚并改用 Manager `user-overrides.toml` + `apply`（08d）；`science_submit` ×3（09a PARTIAL、09c DONE、09d DONE） | 每次提交都带 `review`；`open_concerns` 持续可见 |
| 10 交付 / Stop | hook `session-start`/`post-tool`/`stop`（10a-10c）；损坏请求副本上的 `stop`（10d HOOK_FAILED，exit 1）；`science_deliver kind=FINAL`（11a）；交付后 `now`（11b）与 `stop`（11c 放行） | `must_not_stop=true` 时 stop 返回 `{"decision":"block"}`；交付后无输出 |
| 11 交接与 T3 | `record --file notes.md`（12a）、`record --file handoff.md --handoff`（12b）、`enter`（12c） | `last_handoff` 更新，`handoff_text` 为全文 |
| 12 子 Cell | `cell create --parent --workdir --op-id <uuid5>`（13a）与重放（13a2，返回同一 Cell）；`link --from-cell --record --sha256` ×2（13b/13c）；把父请求登记到子 Cell（13d `RequestOwned`）；`cell list`（13f）；库 `cell_graph()`（13g，只有 parent 边）；从 manifest 推导边（13h，仅设计研究） | 成功；parent 边可由公开的 `parent_cell_id` 读出，ref 边没有公开接口（G42 MISSING，Web 不自行推导） |
| 13 新会话恢复 | `bh resume --request`（14a）；`enter --cell <child>`（14b，**handoff_text=null**）；未登记请求（14c `REQUEST_NOT_LINKED`）；库 `read_record`（14d）；`check --deep`（14e）；在子 Cell 再 `bh begin`（14f） | 成功 |
| 13' LINK_PENDING | 让 `project.db` 只读后 `bh begin`（18a）→ `operation` ABSENT（18b）→ 恢复权限、同一 op_id 重登（18c）→ COMMITTED（18d）→ `check`（18e） | 对账路径走通 |
| 14 改设置 | `secret-stdin`（16a）、`model-route`（16b/16b2）、`model-route-check`（16c）、`show-config`（16e）、Hub 运行中 `set-enabled`（16f 被拒）→ 停 Hub 后 `set-enabled` false/旧 generation/true（16g/16h/16i）、`bh-hub --check`（16j）、`evidence_roots`+advisor 写入 user-overrides 并 `apply`（16k 失败、16l 成功、16l2 重复 apply）、未托管工作区 `bioharness-host init` ×2（16m/16n） | 详见下文 |
| Runner 探针 | `runner_spike.py`：pydantic-ai `Agent(FunctionModel)` + `MCPToolset(bioharness-host mcp)` + `MCPToolset(bh-hub stdio)`（17a） | 13 个工具（5 Core + 8 Memory），`science_now`、`memory_status` 两次真实工具往返 |
| 延迟 | 19-latency | CLI 冷启动：`cell list` ≈310 ms、`enter` ≈307 ms、`bioharness-host now` ≈173 ms、`bh-mod status` ≈274 ms；库 `list_cells` ≈1.6 ms |

## 2. 失败与绕行（真实发生的）

1. **`bh-mod install` 第一次失败，只报 `module management failed: RuntimeError`**（07a 第 1 次）。直接调 `Manager.install` 才看到 `releases.py:193 uv failed (exit 1)`；再手工跑同一条 `uv pip install --offline` 才看到原因：wheelhouse 是按 x86_64 下载的，主机是 aarch64。按 aarch64 重新 `pip download` 后成功。→ G27。
2. **Memory 0.1.1 / 0.1.0 Manifest 固定的源码 revision（`46bebe55…`、`58c482f9…`）在仓库历史中不存在**，`git cat-file` 失败，因此无法走 Manager 的源码校验安装。沙箱改装 Memory **0.0.6**（revision `0314e2dc…` 存在），工具少一个 `memory_review_refs`。0.0.6 只是临时测试夹具，**不能**作为任何正式发布的验收证据。→ G26、O-10。
3. `bh-mod configure` 在没有 binding 时报 `expected one binding with a config reference`（07f/07g 第 1 次）；先 `apply` 带 `config_ref` 的 binding 后成功。→ G53。
4. `bh-hub --check` 报 Memory `MODULE_RUNTIME_MISSING`（07i 第 1、2 次）：需要先 `bioharness-memory-init`。init 又先后因 `--db must end in .sqlite3`、`LEDGER_PARENT_NOT_PRIVATE`（目录需 0700）被拒（07j 第 1、2 次）；改配置（07k）并 `chmod 700` 后 `--check` 为 `ready`。
5. Literature 0.2.2 需要真实 PubMed 配置（the isolated acceptance host 的 encoder/Qdrant）和外部 `paperseek`/`paper-search`；沙箱里 Hub `tools/list` 把它放进 `bioharness/unavailable-details`（`UPSTREAM_UNAVAILABLE`），调用返回纯文本错误 “Upstream connection failed; call outcome may be unknown; do not automatically retry”。→ G23、G60。
6. **直接编辑被 Manager 托管的 `config.toml` 加 `[advisor]`**（08a）后，`bh-mod status` 显示 `config_drift: true`、`bindings: null`（08b），`apply` 被拒 “generated configuration or binding drift; reconcile manually”（08c）。恢复原文件，把 advisor 写进 Manager 的 `user-overrides.toml` 再 `apply`（08d），drift 消失。→ G31、G32。
7. `user-overrides.toml` 中把 `evidence_roots` 写在 `[advisor]` 表之后（TOML 语义上成了 advisor 的子键），`apply` 报 `invalid Core advisor table`（16k）；改为顶层键后成功（16l）。
8. hook `post-tool` 第一次只给了 `tool_input` 没给含 `request_id` 的 `tool_response`，会话未绑定，`stop` 无输出（10b/10c 第 1 次）；补上原始响应后 `stop` 正确 block。→ G37。
9. HTTP Hub 运行时执行 `set-enabled` 被拒 “workspace Hub is running; drain and stop it at a session boundary”（16f）；停掉 Hub 进程后成功。→ G51。
10. 用 `cp -a` 复制工作区做 LINK_PENDING 演练时，副本上 `bh begin` 报 `InvalidProject: Project root binding differs from the actual canonical root`（18a 第 1 次）——Project 不能被整体复制。改为在原工作区临时把 `project.db` 设为只读；恢复后 SQLite 留下只读的 `project.db-shm`，第一次重登仍报 readonly（18c 第 1 次），`chmod 644 project.db-shm` 后成功（这是故障注入本身造成的）。→ G07。
11. project-governance 的 `evidence` 对无 scope 的请求报 `Unknown scoped request in this workspace`（15b）；Projects 模式下新请求按规定不带 scope，所以**交付后的提交历史与证据快照没有公开读取路径**。→ G20。
12. pydantic-ai 2.75.0 的 MCP 需要 `fastmcp`（`pydantic-ai-slim[mcp]`），model-api 0.3.0 没有声明；`MCPServerStdio` 已在 V2 移除，需用 `MCPToolset`；`FunctionModel` 不配 `stream_function` 不能用 `run_stream_events`，探针改用 `agent.iter`。→ G58。

## 3. 未经 `r` 包装的调用（手工记录）

**stdio MCP 客户端经 Hub 调模块**（`simulation/scripts/mcpcall.py`，输出见 transcript.jsonl step `07l-hub.list`、`07l-hub.0`–`07l-hub.3`）：

```sh
echo '[{"tool":"memory_status"},{"tool":"memory_recall","args":{"query":"LxxLL 基序 共激活因子 结合"}},
       {"tool":"literature_pubmed_status"},{"tool":"literature_search","args":{"query":"LxxLL motif coactivator binding nuclear receptor","max_results":5}}]' \
 | python scripts/mcpcall.py "$SIMDIR/07l-hub" -- bh-hub --root <sim-root>/mgr --node sim1 --workspace $W --deployment <sim-root>/ops/deployment.json --transport stdio
```

```json
// tools/list._meta（缩写）
{"bioharness/hub": {"identity_schema_version":1,"workspace_id":"ws-dd854f78…","generation":1},
 "bioharness/tool-identities": {"memory_recall": {"module":"memory","version":"0.0.6","installation_id":"memory-006","instance_id":"memory","authority_node":"sim1","revision":"0314e2dc…","tree":"681789…"}, "…": "8 个工具"},
 "bioharness/unavailable": ["literature"],
 "bioharness/unavailable-details": [{"module":"literature","installation_id":"literature-022","instance_id":"literature","code":"UPSTREAM_UNAVAILABLE","reason":"the module provider did not return its tool list"}]}
// tools/call memory_recall
{"_meta":{"bioharness/hub":{…同上身份…}}, "content":[{"type":"text","text":"{\"scope_ref\":\"user:sim\",\"backend\":\"FTS5\",\"view\":\"CONTEXT\",\"context_truncated\":false,\"record_type\":\"UNTRUSTED_RESEARCH_CONTEXT\",\"included_refs\":[],…}"}]}
// tools/call literature_search
{"content":[{"type":"text","text":"Upstream connection failed; call outcome may be unknown; do not automatically retry"}],"isError":true}
```

**HTTP Hub 与 management 端点**（07m）：

```sh
bh-hub --root <sim-root>/mgr --node sim1 --workspace $W --deployment <sim-root>/ops/deployment.json --transport http --port 18781 &
curl -H "Authorization: Bearer $(cat mgmt.token)" http://127.0.0.1:18781/management/v1/{status,probe,cli-bindings,core-config}
curl -H "Authorization: Bearer $(cat mcp.token)"  http://127.0.0.1:18781/management/v1/status   # → 401
```

```json
// status（不做实时探测）
{"schema_version":1,"workspace_id":"ws-dd854f78…","workspace":{"generation":1,"rollback_available":true,"pending_recovery":false,"config_drift":false,"binding_drift":false,"user_changes_pending":false},
 "hub_generation":1,"hub_current":true,"observed_tools":null,"unavailable_modules":[],"requires_execution_context":[],
 "bindings":[{"installation_id":"literature-022","module":"literature","instance_id":"literature","authority_node":"sim1","transport":"local","enabled":true,"tools":["literature_fetch","…"],"contributions":["mcp","cli","resources"]},"…"],
 "installations":[{"id":"literature-022","module":"literature","version":"0.2.2","revision":"ad327879…","node":"sim1","declared":true,"installation_status":"observed","installed":true,"retired":false},"…"]}
// probe：observed_tools=[8 个 memory_*]，unavailable_modules=[{"module":"literature","code":"UPSTREAM_UNAVAILABLE",…}]
// cli-bindings：entries[{module:"statistics",contribution:"statistics-report-binding",entrypoint:"bioharness-statistics-report-binding",actions:["render","verify"],argv:[".../venv/bin/python",".../tools/report_binding.py"],sha256:[…]},{module:"literature",…}]
// core-config：{"schema_version":1,"workspace_id":"ws-dd854f78…","generation":1,"path":"$W/.bioharness/config.toml","present":true,"sha256":"837bcc53…"}
```

`set-enabled` 与 `apply` 之后（16d）：`{"hub_generation":1,"hub_current":false,"workspace":{"generation":2,…}}`。

**Projects 库调用**：`ProjectStore.discover([...])`（02e）、`cell_graph()`（13g）、`read_record(ref)`（14d）、`list_cells` 计时（19-latency）。设计研究时从 `cell list` 推导的边（13h；复刻 Projects 未导出的 `derived_edges` 语义，仅作缺口证据，Web 不这样做）：

```json
{"nodes":["a9cf13c4","b3744ebf"],"edges":[{"src":"a9cf13c4","dst":"b3744ebf","kind":"parent"},
 {"src":"b3744ebf","dst":"a9cf13c4","kind":"ref","record_id":"8a7374ca"},{"src":"b3744ebf","dst":"a9cf13c4","kind":"ref","record_id":"f3cbce9c"}]}
```

**Runner 探针**（17a，`simulation/scripts/runner_spike.py`，事件见 transcript.jsonl step `17a-runner-spike-events`）：

```text
UserPromptNode → ModelRequestNode(UserPromptPart "继续这个 Cell 的科研请求")
→ CallToolsNode(ToolCallPart science_now {"request_id":"sci-20261210-d12b46"})
→ ModelRequestNode(ToolReturnPart science_now {"ok":true,"phase":"NEEDS_PLAN","action":"SUBMIT_PLAN","must_not_stop":true,…})
→ CallToolsNode(ToolCallPart memory_status {}) → ModelRequestNode(ToolReturnPart memory_status {"scope_ref":"user:sim",…})
→ CallToolsNode(TextPart "FAKE model saw 13 tools: [memory_* ×8, science_* ×5]") → End
usage: RunUsage(input_tokens=4349, output_tokens=37, requests=3, tool_calls=2)
```

探针证明“pydantic-ai + Core MCP + Hub MCP”可以组成无 UI 的执行回路；它**没有**账本、事件持久化、hook 调用、打断与续跑，这些正是 Runner 合同要补的部分（DESIGN §4）。

## 4. 逐条命令与输出

原先此处是由逐步输出文件自动生成的约 2,400 行缩写日志。它与原始输出重复，已删除；全部原始输出现在只保存在 [simulation/transcript.jsonl](simulation/transcript.jsonl)（每个 step 一条记录，含原文件 sha256；`python simulation/scripts/transcript.py check` 校验）。需要阅读时用 `python simulation/scripts/transcript.py render` 在本地重新生成同样格式的日志。

注意：step `13h-derived-edges` 是设计研究时从 `cell list` 的 record_refs 手工推导 ref 边，属于复刻 Projects 未导出的边语义，**不是** Web 可用的绕行（见 gaps.tsv G42）。
