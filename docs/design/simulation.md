# BioHarness Web 成品设计 —— 真实工作流模拟记录（SIMULATION）

> **Repository copy (2026-12-10).** Sandbox simulation record behind [web-design.md](web-design.md), kept in Chinese. Raw per-step outputs are in [simulation/](simulation/). Sandbox paths are replaced by `<sim-root>/`; private host names by role names. All data are synthetic; no real model, no Web runtime and no private host were used.

日期：2026-12-10（UTC+8）。本文件记录为写 `web-design.md` 而在沙箱里**实际执行**的命令和真实输出（JSON 只保留结构，长字段截断）。所有原始输出在 `simulation/<step-id>.{out,err,rc}`，命令清单在 `simulation/commands.log`，本节末尾的逐条记录由 `simulation/gen_log.py` 从这些文件生成。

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
| 12 子 Cell | `cell create --parent --workdir --op-id <uuid5>`（13a）与重放（13a2，返回同一 Cell）；`link --from-cell --record --sha256` ×2（13b/13c）；把父请求登记到子 Cell（13d `RequestOwned`）；`cell list`（13f）；库 `cell_graph()`（13g，只有 parent 边）；从 manifest 推导边（13h） | 成功；边需自行推导 |
| 13 新会话恢复 | `bh resume --request`（14a）；`enter --cell <child>`（14b，**handoff_text=null**）；未登记请求（14c `REQUEST_NOT_LINKED`）；库 `read_record`（14d）；`check --deep`（14e）；在子 Cell 再 `bh begin`（14f） | 成功 |
| 13' LINK_PENDING | 让 `project.db` 只读后 `bh begin`（18a）→ `operation` ABSENT（18b）→ 恢复权限、同一 op_id 重登（18c）→ COMMITTED（18d）→ `check`（18e） | 对账路径走通 |
| 14 改设置 | `secret-stdin`（16a）、`model-route`（16b/16b2）、`model-route-check`（16c）、`show-config`（16e）、Hub 运行中 `set-enabled`（16f 被拒）→ 停 Hub 后 `set-enabled` false/旧 generation/true（16g/16h/16i）、`bh-hub --check`（16j）、`evidence_roots`+advisor 写入 user-overrides 并 `apply`（16k 失败、16l 成功、16l2 重复 apply）、未托管工作区 `bioharness-host init` ×2（16m/16n） | 详见下文 |
| Runner 探针 | `runner_spike.py`：pydantic-ai `Agent(FunctionModel)` + `MCPToolset(bioharness-host mcp)` + `MCPToolset(bh-hub stdio)`（17a） | 13 个工具（5 Core + 8 Memory），`science_now`、`memory_status` 两次真实工具往返 |
| 延迟 | 19-latency | CLI 冷启动：`cell list` ≈310 ms、`enter` ≈307 ms、`bioharness-host now` ≈173 ms、`bh-mod status` ≈274 ms；库 `list_cells` ≈1.6 ms |

## 2. 失败与绕行（真实发生的）

1. **`bh-mod install` 第一次失败，只报 `module management failed: RuntimeError`**（07a 第 1 次）。直接调 `Manager.install` 才看到 `releases.py:193 uv failed (exit 1)`；再手工跑同一条 `uv pip install --offline` 才看到原因：wheelhouse 是按 x86_64 下载的，主机是 aarch64。按 aarch64 重新 `pip download` 后成功。→ G27。
2. **Memory 0.1.1 / 0.1.0 Manifest 固定的源码 revision（`46bebe55…`、`58c482f9…`）在仓库历史中不存在**，`git cat-file` 失败，因此无法走 Manager 的源码校验安装。沙箱改装 Memory **0.0.6**（revision `0314e2dc…` 存在），工具少一个 `memory_review_refs`。→ G26。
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

**stdio MCP 客户端经 Hub 调模块**（`<sim-root>/mcpcall.py`，输出 `simulation/07l-hub.*.json`）：

```sh
echo '[{"tool":"memory_status"},{"tool":"memory_recall","args":{"query":"LxxLL 基序 共激活因子 结合"}},
       {"tool":"literature_pubmed_status"},{"tool":"literature_search","args":{"query":"LxxLL motif coactivator binding nuclear receptor","max_results":5}}]' \
 | python mcpcall.py sim/07l-hub -- bh-hub --root <sim-root>/mgr --node sim1 --workspace $W --deployment <sim-root>/ops/deployment.json --transport stdio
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

**Projects 库调用**：`ProjectStore.discover([...])`（02e）、`cell_graph()`（13g）、`read_record(ref)`（14d）、`list_cells` 计时（19-latency）。从 `cell list` 推导的边（13h）：

```json
{"nodes":["a9cf13c4","b3744ebf"],"edges":[{"src":"a9cf13c4","dst":"b3744ebf","kind":"parent"},
 {"src":"b3744ebf","dst":"a9cf13c4","kind":"ref","record_id":"8a7374ca"},{"src":"b3744ebf","dst":"a9cf13c4","kind":"ref","record_id":"f3cbce9c"}]}
```

**Runner 探针**（17a，`<sim-root>/runner_spike.py`，事件见 `simulation/17a-runner-spike-events.json`）：

```text
UserPromptNode → ModelRequestNode(UserPromptPart "继续这个 Cell 的科研请求")
→ CallToolsNode(ToolCallPart science_now {"request_id":"sci-20261210-d12b46"})
→ ModelRequestNode(ToolReturnPart science_now {"ok":true,"phase":"NEEDS_PLAN","action":"SUBMIT_PLAN","must_not_stop":true,…})
→ CallToolsNode(ToolCallPart memory_status {}) → ModelRequestNode(ToolReturnPart memory_status {"scope_ref":"user:sim",…})
→ CallToolsNode(TextPart "FAKE model saw 13 tools: [memory_* ×8, science_* ×5]") → End
usage: RunUsage(input_tokens=4349, output_tokens=37, requests=3, tool_calls=2)
```

探针证明“pydantic-ai + Core MCP + Hub MCP”可以组成无 UI 的执行回路；它**没有**账本、事件持久化、hook 调用、打断与续跑，这些正是 Runner 合同要补的部分（DESIGN §4）。

## 4. 逐条命令与输出（自动生成）

#### `01-init`
```sh
$ bh-project --root $W init --name TF 肽段基序研究 --question 转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？ --purpose 判断该基序是否值得作为后续突变实验的优先候选 --scope 人源 TF 激活域肽段库（60 条，本地 TSV），不含体内实验
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "schema_version": 1,
 "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
 "name": "TF 肽段基序研究",
 "workspace_root": "<sim-root>/ws/tf-peptide-motif",
 "entry_cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a"
}
```

#### `01b-init-again`
```sh
$ bh-project --root $W init --name x --question q --purpose p --scope s
```
退出码：`1`
stderr：
```
{
 "error": "ProjectExists",
 "root": "<sim-root>/ws/tf-peptide-motif",
 "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
 "message": "<sim-root>/ws/tf-peptide-motif already is Project b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1; op…"
}
```

#### `01c-init-nested`
```sh
$ bh-project --root $W/data init --name x --question q --purpose p --scope s
```
退出码：`1`
stderr：
```
{
 "error": "NestedProject",
 "root": "<sim-root>/ws/tf-peptide-motif/data",
 "outer_root": "<sim-root>/ws/tf-peptide-motif",
 "message": "<sim-root>/ws/tf-peptide-motif/data is inside Project <sim-root>/ws/tf-peptide-motif; refu…"
}
```

#### `02a-discover`
```sh
$ bh-project --root <sim-root>/ws discover
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "projects": [
  {
   "root": "<sim-root>/ws/other",
   "store": "sqlite"
  },
  "…(共 2 项)"
 ],
 "scan_errors": {}
}
```

#### `02b-locate`
```sh
$ bh-project --root $W/data locate
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "root": "<sim-root>/ws/tf-peptide-motif"
}
```

#### `02c-project`
```sh
$ bh-project --root $W/data project
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "schema_version": 1,
 "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
 "name": "TF 肽段基序研究",
 "workspace_root": "<sim-root>/ws/tf-peptide-motif",
 "entry_cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a"
}
```

#### `02d-cell-list`
```sh
$ bh-project --root $W cell list
```
退出码：`0`
stdout（结构缩写）：
```json
[
 {
  "schema_version": 1,
  "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
  "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
  "name": "TF 肽段基序研究",
  "intent": {
   "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？",
   "purpose": "判断该基序是否值得作为后续突变实验的优先候选",
   "scope": "人源 TF 激活域肽段库（60 条，本地 TSV），不含体内实验",
   "expected_delivery": null
  },
  "parent_cell_id": null,
  "workdir": null,
  "capability_refs": [],
  "request_ids": [],
  "session_refs": [],
  "record_refs": [],
  "last_handoff": null
 }
]
```

#### `03a-enter`
```sh
$ bh-project --root $W enter
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "project": {
  "schema_version": 1,
  "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
  "name": "TF 肽段基序研究",
  "workspace_root": "<sim-root>/ws/tf-peptide-motif",
  "entry_cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a"
 },
 "cell": {
  "schema_version": 1,
  "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
  "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
  "name": "TF 肽段基序研究",
  "intent": {
   "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？",
   "purpose": "判断该基序是否值得作为后续突变实验的优先候选",
   "scope": "人源 TF 激活域肽段库（60 条，本地 TSV），不含体内实验",
   "expected_delivery": null
  },
  "parent_cell_id": null,
  "workdir": null,
  "capability_refs": [],
  "request_ids": [],
  "session_refs": [],
  "record_refs": [],
  "last_handoff": null
 },
 "workdir": "<sim-root>/ws/tf-peptide-motif",
 "handoff_text": null,
 "damaged_records": [],
 "warnings": []
}
```

#### `03b-cell-capabilities`
```sh
$ bh-project --root $W cell capabilities a9cf13c4-72e3-44ba-ae89-c9222d88572a --ref module:literature --ref module:statistics --ref module:memory
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "schema_version": 1,
 "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
 "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
 "name": "TF 肽段基序研究",
 "intent": {
  "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？",
  "purpose": "判断该基序是否值得作为后续突变实验的优先候选",
  "scope": "人源 TF 激活域肽段库（60 条，本地 TSV），不含体内实验",
  "expected_delivery": null
 },
 "parent_cell_id": null,
 "workdir": null,
 "capability_refs": [
  "module:literature",
  "…(共 3 项)"
 ],
 "request_ids": [],
 "session_refs": [],
 "record_refs": [],
 "last_handoff": null
}
```

#### `04a-core-doctor`
```sh
$ bioharness-host doctor --workspace $W
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "checks": [
  {
   "check": "workspace",
   "status": "OK",
   "detail": "<sim-root>/ws/tf-peptide-motif"
  },
  "…(共 7 项)"
 ]
}
```

#### `04b-bh-doctor`
```sh
$ bh doctor
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "executables": {
  "bh-project": "<sim-root>/venv/bin/bh-project",
  "bioharness-host": "<sim-root>/venv/bin/bioharness-host",
  "bh-mod": "<sim-root>/venv/bin/bh-mod",
  "bh-hub": "<sim-root>/venv/bin/bh-hub"
 },
 "hub_runtime": "NOT_CHECKED",
 "agent_execution": "NOT_RUN",
 "note": "Executable discovery is not module authorization, Hub health or scientific verification."
}
```

#### `04c-bh-begin`
```sh
$ bh --workspace $W begin --cell a9cf13c4-72e3-44ba-ae89-c9222d88572a --question 转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？请用本地 60 条肽段数据评估。
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "project_root": "<sim-root>/ws/tf-peptide-motif",
 "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
 "request_id": "sci-20261210-9d99f7",
 "link_op_id": "6cc9209f-98f7-4967-b248-1530ee4a4636",
 "core": {
  "ok": true,
  "how_core_works": [
   "Core decides what is done now. You do it with your own tools and report back with evidence…",
   "…(共 5 项)"
  ],
  "request_id": "sci-20261210-9d99f7",
  "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？请用本地 60 条肽段数据评估。",
  "phase": "NEEDS_PLAN",
  "action": "SUBMIT_PLAN",
  "must_not_stop": true,
  "instruction": "Read initial_scientific_guidance before proposing a plan. Treat provisional scientific fra…",
  "question_types": {
   "EXPLAIN": "The user wants to understand something. Often one KNOWLEDGE step: recall memory, survey so…",
   "EVALUATE": "The user wants a research idea judged and turned into a plan. Establish prior work, availa…",
   "ANALYZE": "The user wants an analysis run. Confirm inputs and design, choose an established method th…"
  },
  "guidance": [
   "State the objective that serves the original question; keep the original wording as author…",
   "…(共 10 项)"
  ],
  "available_resources": [],
  "plan_fields": {
   "question_type": "EXPLAIN (understand a topic) | EVALUATE (judge a research idea and plan it) | ANALYZE (run…",
   "objective": "required. The scientific purpose that serves the original question. With requirements it f…",
   "requirements": "list of the original question's explicit requests (R1, R2, ... in order), quoted where pos…",
   "significance": "optional. Why the answer matters",
   "knowledge_gap": "optional. What is currently unknown",
   "expected_findings": "optional list: the distinguishable possible outcomes, including no effect or unknown",
   "limits": "optional list of strings: what this work cannot conclude, and the boundary of what it can",
   "steps": "required, at least one item",
   "steps[].id": "required, short unique name such as 'survey' or 's1'",
   "steps[].kind": "KNOWLEDGE (find out / reason) | ANALYSIS (compute on data) | EXPLORE (a new idea; optional…",
   "steps[].objective": "required. What this step must establish",
   "steps[].serves": "list of requirement ids this step serves, such as [\"R1\"]; EXPLORE: the R it may affect",
   "steps[].why": "why the step serves those requirements (for EXPLORE: how it could change the answer)",
   "steps[].needs": "optional list from: memory, knowledge, data, workflow, compute, service",
   "steps[].method": "ANALYSIS: the workflow or method to use",
   "steps[].parameters": "ANALYSIS: object of result-affecting parameters",
… (截断，原始共 92 行)
```

#### `05a-request-owner`
```sh
$ bh-project --root $W request owner sci-20261210-9d99f7
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "schema_version": 1,
 "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
 "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
 "name": "TF 肽段基序研究",
 "intent": {
  "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？",
  "purpose": "判断该基序是否值得作为后续突变实验的优先候选",
  "scope": "人源 TF 激活域肽段库（60 条，本地 TSV），不含体内实验",
  "expected_delivery": null
 },
 "parent_cell_id": null,
 "workdir": null,
 "capability_refs": [
  "module:literature",
  "…(共 3 项)"
 ],
 "request_ids": [
  "sci-20261210-9d99f7"
 ],
 "session_refs": [],
 "record_refs": [],
 "last_handoff": null
}
```

#### `05b-request-link-again`
```sh
$ bh-project --root $W request link a9cf13c4-72e3-44ba-ae89-c9222d88572a sci-20261210-9d99f7
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "schema_version": 1,
 "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
 "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
 "name": "TF 肽段基序研究",
 "intent": {
  "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？",
  "purpose": "判断该基序是否值得作为后续突变实验的优先候选",
  "scope": "人源 TF 激活域肽段库（60 条，本地 TSV），不含体内实验",
  "expected_delivery": null
 },
 "parent_cell_id": null,
 "workdir": null,
 "capability_refs": [
  "module:literature",
  "…(共 3 项)"
 ],
 "request_ids": [
  "sci-20261210-9d99f7"
 ],
 "session_refs": [],
 "record_refs": [],
 "last_handoff": null
}
```

#### `05c-request-owner-unknown`
```sh
$ bh-project --root $W request owner sci-nope
```
退出码：`0`
stdout（结构缩写）：
```json
null
```

#### `05d-operation`
```sh
$ bh-project --root $W operation 6cc9209f-98f7-4967-b248-1530ee4a4636
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "status": "COMMITTED",
 "op_id": "6cc9209f-98f7-4967-b248-1530ee4a4636",
 "result": {
  "capability_refs": [
   "module:literature",
   "…(共 3 项)"
  ],
  "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
  "intent": {
   "expected_delivery": null,
   "purpose": "判断该基序是否值得作为后续突变实验的优先候选",
   "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？",
   "scope": "人源 TF 激活域肽段库（60 条，本地 TSV），不含体内实验"
  },
  "last_handoff": null,
  "name": "TF 肽段基序研究",
  "parent_cell_id": null,
  "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
  "record_refs": [],
  "request_ids": [
   "sci-20261210-9d99f7"
  ],
  "schema_version": 1,
  "session_refs": [],
  "workdir": null
 }
}
```

#### `05e-begin-badcell`
```sh
$ bh --workspace $W begin --cell 00000000-0000-4000-8000-000000000000 --question x
```
退出码：`1`
stderr：
```
{
 "ok": false,
 "error": {
  "code": "OWNER_FAILED",
  "message": "bh-project failed (exit 1)",
  "owner": "bh-project",
  "stderr": "{\"error\": \"CellNotFound\", \"message\": \"Cell does not exist\"}\n",
  "stdout": ""
 }
}
```

#### `05f-core-now`
```sh
$ bioharness-host now --workspace $W sci-20261210-9d99f7
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "request_id": "sci-20261210-9d99f7",
 "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？请用本地 60 条肽段数据评估。",
 "phase": "NEEDS_PLAN",
 "action": "SUBMIT_PLAN",
 "must_not_stop": true,
 "instruction": "Read initial_scientific_guidance before proposing a plan. Treat provisional scientific fra…",
 "question_types": {
  "EXPLAIN": "The user wants to understand something. Often one KNOWLEDGE step: recall memory, survey so…",
  "EVALUATE": "The user wants a research idea judged and turned into a plan. Establish prior work, availa…",
  "ANALYZE": "The user wants an analysis run. Confirm inputs and design, choose an established method th…"
 },
 "guidance": [
  "State the objective that serves the original question; keep the original wording as author…",
  "…(共 10 项)"
 ],
 "available_resources": [],
 "plan_fields": {
  "question_type": "EXPLAIN (understand a topic) | EVALUATE (judge a research idea and plan it) | ANALYZE (run…",
  "objective": "required. The scientific purpose that serves the original question. With requirements it f…",
  "requirements": "list of the original question's explicit requests (R1, R2, ... in order), quoted where pos…",
  "significance": "optional. Why the answer matters",
  "knowledge_gap": "optional. What is currently unknown",
  "expected_findings": "optional list: the distinguishable possible outcomes, including no effect or unknown",
  "limits": "optional list of strings: what this work cannot conclude, and the boundary of what it can",
  "steps": "required, at least one item",
  "steps[].id": "required, short unique name such as 'survey' or 's1'",
  "steps[].kind": "KNOWLEDGE (find out / reason) | ANALYSIS (compute on data) | EXPLORE (a new idea; optional…",
  "steps[].objective": "required. What this step must establish",
  "steps[].serves": "list of requirement ids this step serves, such as [\"R1\"]; EXPLORE: the R it may affect",
  "steps[].why": "why the step serves those requirements (for EXPLORE: how it could change the answer)",
  "steps[].needs": "optional list from: memory, knowledge, data, workflow, compute, service",
  "steps[].method": "ANALYSIS: the workflow or method to use",
  "steps[].parameters": "ANALYSIS: object of result-affecting parameters",
  "steps[].deliverable": "optional. What comes back as evidence",
  "steps[].check": "optional. How to tell the deliverable is valid, and the evidence criterion for its conclus…",
  "steps[].depends_on": "optional list of step ids that should be done first"
 },
 "plan_examples": {
  "EXPLAIN": {
   "question_type": "EXPLAIN",
   "objective": "<what the user wants to understand, in one sentence>",
   "requirements": [
    "<R1: an explicit request of the original question, quoted where possible>"
… (截断，原始共 91 行)
```

#### `05g-core-now-noid`
```sh
$ bioharness-host now --workspace $W
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "request_id": "sci-20261210-9d99f7",
 "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？请用本地 60 条肽段数据评估。",
 "phase": "NEEDS_PLAN",
 "action": "SUBMIT_PLAN",
 "must_not_stop": true,
 "instruction": "Read initial_scientific_guidance before proposing a plan. Treat provisional scientific fra…",
 "question_types": {
  "EXPLAIN": "The user wants to understand something. Often one KNOWLEDGE step: recall memory, survey so…",
  "EVALUATE": "The user wants a research idea judged and turned into a plan. Establish prior work, availa…",
  "ANALYZE": "The user wants an analysis run. Confirm inputs and design, choose an established method th…"
 },
 "guidance": [
  "State the objective that serves the original question; keep the original wording as author…",
  "…(共 10 项)"
 ],
 "available_resources": [],
 "plan_fields": {
  "question_type": "EXPLAIN (understand a topic) | EVALUATE (judge a research idea and plan it) | ANALYZE (run…",
  "objective": "required. The scientific purpose that serves the original question. With requirements it f…",
  "requirements": "list of the original question's explicit requests (R1, R2, ... in order), quoted where pos…",
  "significance": "optional. Why the answer matters",
  "knowledge_gap": "optional. What is currently unknown",
  "expected_findings": "optional list: the distinguishable possible outcomes, including no effect or unknown",
  "limits": "optional list of strings: what this work cannot conclude, and the boundary of what it can",
  "steps": "required, at least one item",
  "steps[].id": "required, short unique name such as 'survey' or 's1'",
  "steps[].kind": "KNOWLEDGE (find out / reason) | ANALYSIS (compute on data) | EXPLORE (a new idea; optional…",
  "steps[].objective": "required. What this step must establish",
  "steps[].serves": "list of requirement ids this step serves, such as [\"R1\"]; EXPLORE: the R it may affect",
  "steps[].why": "why the step serves those requirements (for EXPLORE: how it could change the answer)",
  "steps[].needs": "optional list from: memory, knowledge, data, workflow, compute, service",
  "steps[].method": "ANALYSIS: the workflow or method to use",
  "steps[].parameters": "ANALYSIS: object of result-affecting parameters",
  "steps[].deliverable": "optional. What comes back as evidence",
  "steps[].check": "optional. How to tell the deliverable is valid, and the evidence criterion for its conclus…",
  "steps[].depends_on": "optional list of step ids that should be done first"
 },
 "plan_examples": {
  "EXPLAIN": {
   "question_type": "EXPLAIN",
   "objective": "<what the user wants to understand, in one sentence>",
   "requirements": [
    "<R1: an explicit request of the original question, quoted where possible>"
… (截断，原始共 91 行)
```

#### `06a-science-plan`
```sh
$ bioharness-host call science_plan @<sim-root>/payloads/plan.json --workspace $W
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "request_id": "sci-20261210-9d99f7",
 "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？请用本地 60 条肽段数据评估。",
 "question_type": "ANALYZE",
 "progress": {
  "done": 0,
  "total": 2,
  "steps": [
   "{…5 keys}",
   "…(共 2 项)"
  ]
 },
 "phase": "WORK",
 "action": "DO_STEP",
 "must_not_stop": true,
 "step": {
  "id": "prior",
  "kind": "KNOWLEDGE",
  "objective": "回顾 LxxLL 基序与核受体共激活因子结合的已知证据与常用检验方法",
  "serves": [
   "R1"
  ],
  "why": "确定先验与合适的统计方法",
  "deliverable": "文献与记忆摘要（含来源）",
  "attempt": 1,
  "use_resources": [],
  "no_registered_module_for": [
   "memory",
   "…(共 2 项)"
  ],
  "then": "No module is registered for these needs: use your own tools and state what you used in met…",
  "guidance": [
   "Check memory for earlier work on this question before searching anew.",
   "…(共 6 项)"
  ]
 },
 "call": {
  "tool": "science_submit",
  "arguments": {
   "request_id": "sci-20261210-9d99f7",
   "step_id": "prior",
   "status": "DONE",
   "summary": "<what you found or produced, with the key facts or numbers>",
   "evidence": [
    "{…1 keys}",
… (截断，原始共 62 行)
```

#### `07a-install-literature`（第 1/2 次）
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 install --source-repo src/BioHarness-Modules --wheel rel/wh/bioharness_module_literature-0.2.2-py3-none-any.whl --wheel-sha256 58c518f60a158541095102c33eb04aa731bd3c30b548ed7b9dc3732015930d6a --lock rel/lit.lock --lock-sha256 f58fa0e7c7fe13df0307d30b5e4a47cbed9f0062ccfd3de7eb81fe641ae52def --python <sim-root>/venv/bin/python3.12 src/BioHarness-Modules/packages/bioharness-module-literature/manifests/0.2.2.json literature-022
```
_本次输出已被后续同名重试覆盖；失败原因见上文“失败与绕行”。_

#### `07a-install-literature`（第 2/2 次）
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 install --source-repo src/BioHarness-Modules --wheel rel/wh/bioharness_module_literature-0.2.2-py3-none-any.whl --wheel-sha256 58c518f60a158541095102c33eb04aa731bd3c30b548ed7b9dc3732015930d6a --lock rel/lit.lock --lock-sha256 f58fa0e7c7fe13df0307d30b5e4a47cbed9f0062ccfd3de7eb81fe641ae52def --python /usr/local/bin/python3.12 src/BioHarness-Modules/packages/bioharness-module-literature/manifests/0.2.2.json literature-022
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "artifact_sha256": "58c518f60a158541095102c33eb04aa731bd3c30b548ed7b9dc3732015930d6a",
 "entrypoints": {
  "bioharness-literature": {
   "args": [],
   "executable": "<sim-root>/mgr/releases/literature-022/venv/bin/bioharness-literature",
   "interpreter": null
  },
  "bioharness-literature-mcp": {
   "args": [],
   "executable": "<sim-root>/mgr/releases/literature-022/venv/bin/bioharness-literature-mcp",
   "interpreter": null
  },
  "bioharness-literature-pubmed": {
   "args": [],
   "executable": "<sim-root>/mgr/releases/literature-022/venv/bin/bioharness-literature-pubmed",
   "interpreter": null
  }
 },
 "environment_root": "<sim-root>/mgr/releases/literature-022/venv",
 "environment_sha256": "05d4934a8b3d257dcefe37c03dc0b5d362a9c8d4009bbcb80f45ca23b91735c8",
 "installation_id": "literature-022",
 "module_id": "literature",
 "node": "sim1",
 "release_root": "<sim-root>/mgr/releases/literature-022",
 "revision": "ad327879ad6d728f06224d1ea7141ca2c65c827b",
 "tree": "db7c9b21a4b5b56a0ef7c60a965b9ac13590f31e",
 "uid": 1000,
 "version": "0.2.2"
}
```

#### `07b-install-memory`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 install --source-repo src/BioHarness-Modules --wheel rel/wh/bioharness_memory_legacy-0.0.6-py3-none-any.whl --wheel-sha256 d05a833fe09571e3315f33c6007c28fa0ade930e05fd7c4ced134300a2dd7a1a --lock rel/mem.lock --lock-sha256 4b35a720d2d936a6ec239245fd4c938e47cab073a3d40331ea3039eb017f82a7 --python /usr/local/bin/python3.12 src/BioHarness-Modules/packages/bioharness-module-memory/manifests/0.0.6.json memory-006
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "artifact_sha256": "d05a833fe09571e3315f33c6007c28fa0ade930e05fd7c4ced134300a2dd7a1a",
 "entrypoints": {
  "bioharness-memory-mcp": {
   "args": [
    "-m",
    "…(共 2 项)"
   ],
   "executable": "<sim-root>/mgr/releases/memory-006/venv/bin/python",
   "interpreter": null
  }
 },
 "environment_root": "<sim-root>/mgr/releases/memory-006/venv",
 "environment_sha256": "f34fe4b5afb48329f2e976930e367a4279c455ea17bce4fc5e087c6bd0bade0d",
 "installation_id": "memory-006",
 "module_id": "memory",
 "node": "sim1",
 "release_root": "<sim-root>/mgr/releases/memory-006",
 "revision": "0314e2dcedea4b272a84003cccd177df0e2f3a2c",
 "tree": "681789688df15830524ded7ee865e8c5074e02e9",
 "uid": 1000,
 "version": "0.0.6"
}
```

#### `07c-install-statistics`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 install --source-repo src/BioHarness-Modules --wheel rel/wh/bioharness_module_statistics-0.1.1-py3-none-any.whl --wheel-sha256 dd3fc4dbd778fac234cb8d886a3d5fd0e8af5cbf4393c8d7875a7f32cdf4e090 --lock rel/stat.lock --lock-sha256 3610e49ac429a928fab527a3871f5aee2caa0725dc8df0a5e212c2f4c867d9b0 --python /usr/local/bin/python3.12 src/BioHarness-Modules/packages/bioharness-module-statistics/manifests/0.1.1.json statistics-011
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "artifact_sha256": "dd3fc4dbd778fac234cb8d886a3d5fd0e8af5cbf4393c8d7875a7f32cdf4e090",
 "entrypoints": {
  "bioharness-statistics-report-binding": {
   "args": [
    "<sim-root>/mgr/releases/statistics-011/tools/report_binding.py"
   ],
   "executable": "<sim-root>/mgr/releases/statistics-011/venv/bin/python",
   "interpreter": null
  }
 },
 "environment_root": "<sim-root>/mgr/releases/statistics-011/venv",
 "environment_sha256": "9bdbba185413de9c07758497b7dd7ad6a3068e22846158acfbfa7c9b69f5aee7",
 "installation_id": "statistics-011",
 "module_id": "statistics",
 "node": "sim1",
 "release_root": "<sim-root>/mgr/releases/statistics-011",
 "revision": "95721bd65f544f877c4f26ad2810d296e5b9acef",
 "tree": "1ba579f0b8d040a56a18ed901d02eedd7fe60199",
 "uid": 1000,
 "version": "0.1.1"
}
```

#### `07d-adopt`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 adopt $W
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "bindings": "<sim-root>/mgr/workspaces/ws-dd854f7837b92be00fc9703e/workspace-binding.toml",
 "user_config": "<sim-root>/mgr/workspaces/ws-dd854f7837b92be00fc9703e/user-overrides.toml",
 "workspace_id": "ws-dd854f7837b92be00fc9703e"
}
```

#### `07e-status`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 status --workspace $W
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "bindings": [],
 "installations": [
  {
   "callable": "unknown",
   "configuration": [
    "{…3 keys}",
    "…(共 4 项)"
   ],
   "declared": true,
   "enabled": false,
   "entrypoints": [
    "bioharness-literature",
    "…(共 3 项)"
   ],
   "id": "literature-022",
   "installation_status": "observed",
   "installed": true,
   "managed_locally": true,
   "missing_external": [
    "paperseek",
    "…(共 2 项)"
   ],
   "missing_modules": [],
   "module": "literature",
   "node": "sim1",
   "program_retained": true,
   "retired": false,
   "revision": "ad327879ad6d728f06224d1ea7141ca2c65c827b",
   "tree": "db7c9b21a4b5b56a0ef7c60a965b9ac13590f31e",
   "used": "unknown",
   "version": "0.2.2",
   "wheel_verified_at_install": true
  },
  "…(共 3 项)"
 ],
 "module_conflicts": {},
 "unregistered_releases": [],
 "workspace": {
  "binding_drift": false,
  "config_drift": false,
  "generation": 0,
  "pending_recovery": false,
  "rollback_available": false,
  "user_changes_pending": false
… (截断，原始共 48 行)
```

#### `07f-configure-memory`（第 1/2 次）
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 configure $W <sim-root>/ops/deployment.json memory-006 memory <sim-root>/ops/mem-env.json
```
_本次输出已被后续同名重试覆盖；失败原因见上文“失败与绕行”。_

#### `07g-configure-literature`（第 1/2 次）
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 configure $W <sim-root>/ops/deployment.json literature-022 literature <sim-root>/ops/lit-env.json
```
_本次输出已被后续同名重试覆盖；失败原因见上文“失败与绕行”。_

#### `07h-apply`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 apply $W <sim-root>/ops/bindings.toml
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "generation": 1,
 "refresh_required": true,
 "workspace_id": "ws-dd854f7837b92be00fc9703e"
}
```

#### `07f-configure-memory`（第 2/2 次）
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 configure $W <sim-root>/ops/deployment.json memory-006 memory <sim-root>/ops/mem-env.json
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "configuration_target": "local-mcp",
 "configured": true,
 "installation_id": "memory-006",
 "instance_id": "memory",
 "refresh_required": true
}
```

#### `07g-configure-literature`（第 2/2 次）
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 configure $W <sim-root>/ops/deployment.json literature-022 literature <sim-root>/ops/lit-env.json
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "configuration_target": "local-mcp",
 "configured": true,
 "installation_id": "literature-022",
 "instance_id": "literature",
 "refresh_required": true
}
```

#### `07i-hub-check`（第 1/4 次）
```sh
$ bh-hub --root <sim-root>/mgr --node sim1 --workspace $W --deployment <sim-root>/ops/deployment.json --check
```
_本次输出已被后续同名重试覆盖；失败原因见上文“失败与绕行”。_

#### `07j-memory-init`（第 1/3 次）
```sh
$ <sim-root>/mgr/releases/memory-006/venv/bin/bioharness-memory-init --db <sim-root>/ops/mem/memory.sqlite --source-root <sim-root>/ops/mem/src --manifest <sim-root>/ops/mem/manifest.json --inbox <sim-root>/ops/mem/inbox --scope-ref user:sim
```
_本次输出已被后续同名重试覆盖；失败原因见上文“失败与绕行”。_

#### `07i-hub-check`（第 2/4 次）
```sh
$ bh-hub --root <sim-root>/mgr --node sim1 --workspace $W --deployment <sim-root>/ops/deployment.json --check
```
_本次输出已被后续同名重试覆盖；失败原因见上文“失败与绕行”。_

#### `07k-reconfigure-memory`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 configure $W <sim-root>/ops/deployment.json memory-006 memory <sim-root>/ops/mem-env.json
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "configuration_target": "local-mcp",
 "configured": true,
 "installation_id": "memory-006",
 "instance_id": "memory",
 "refresh_required": true
}
```

#### `07j-memory-init`（第 2/3 次）
```sh
$ <sim-root>/mgr/releases/memory-006/venv/bin/bioharness-memory-init --db <sim-root>/ops/mem/memory.sqlite3 --source-root <sim-root>/ops/mem/src --manifest <sim-root>/ops/mem/manifest.json --inbox <sim-root>/ops/mem/inbox --scope-ref user:sim
```
_本次输出已被后续同名重试覆盖；失败原因见上文“失败与绕行”。_

#### `07i-hub-check`（第 3/4 次）
```sh
$ bh-hub --root <sim-root>/mgr --node sim1 --workspace $W --deployment <sim-root>/ops/deployment.json --check
```
_本次输出已被后续同名重试覆盖；失败原因见上文“失败与绕行”。_

#### `07j-memory-init`（第 3/3 次）
```sh
$ <sim-root>/mgr/releases/memory-006/venv/bin/bioharness-memory-init --db <sim-root>/ops/mem/memory.sqlite3 --source-root <sim-root>/ops/mem/src --manifest <sim-root>/ops/mem/manifest.json --inbox <sim-root>/ops/mem/inbox --scope-ref user:sim
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "status": "CREATED",
 "scope_ref": "user:sim",
 "registered_source_count": 0,
 "active_memory_count": 0,
 "created": [
  "<sim-root>/ops/mem/src",
  "…(共 4 项)"
 ],
 "environment": {
  "BIOHARNESS_MEMORY_DB": "<sim-root>/ops/mem/memory.sqlite3",
  "BIOHARNESS_MEMORY_SOURCE_ROOT": "<sim-root>/ops/mem/src",
  "BIOHARNESS_MEMORY_MANIFEST": "<sim-root>/ops/mem/manifest.json",
  "BIOHARNESS_MEMORY_INBOX": "<sim-root>/ops/mem/inbox"
 },
 "retrieval": "FTS5 (set BIOHARNESS_MEMORY_EMBEDDING_URL/_MODEL/_KEY_FILE to add embeddings)"
}
```

#### `07i-hub-check`（第 4/4 次）
```sh
$ bh-hub --root <sim-root>/mgr --node sim1 --workspace $W --deployment <sim-root>/ops/deployment.json --check
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "schema_version": 1,
 "status": "ready",
 "workspace_id": "ws-dd854f7837b92be00fc9703e",
 "generation": 1,
 "unavailable": []
}
```

#### `07n-stat-render`
```sh
$ <sim-root>/mgr/releases/statistics-011/venv/bin/python <sim-root>/mgr/releases/statistics-011/tools/report_binding.py render --records $W/analysis/results.json --template $W/analysis/report.tmpl.md --report $W/analysis/report.md
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "status": "PASS",
 "action": "render",
 "bound_statements": 5,
 "bound_tables": 0,
 "bound_total": 5,
 "report": "<sim-root>/ws/tf-peptide-motif/analysis/report.md",
 "report_sha256": "796d6548ebfdd528c72444ab0e887afa6fd7a6ac5c93454e7bd62cc0a213eb1f"
}
```

#### `07o-stat-verify`
```sh
$ <sim-root>/mgr/releases/statistics-011/venv/bin/python <sim-root>/mgr/releases/statistics-011/tools/report_binding.py verify --records $W/analysis/results.json --template $W/analysis/report.tmpl.md --report $W/analysis/report.md
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "status": "PASS",
 "action": "verify",
 "bound_statements": 5,
 "bound_tables": 0,
 "bound_total": 5,
 "report": "<sim-root>/ws/tf-peptide-motif/analysis/report.md",
 "report_sha256": "796d6548ebfdd528c72444ab0e887afa6fd7a6ac5c93454e7bd62cc0a213eb1f"
}
```

#### `08a-core-doctor-advisor`
```sh
$ bioharness-host doctor --workspace $W
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "checks": [
  {
   "check": "workspace",
   "status": "OK",
   "detail": "<sim-root>/ws/tf-peptide-motif"
  },
  "…(共 7 项)"
 ]
}
```

#### `08b-mod-status-after-edit`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 status --workspace $W
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "bindings": null,
 "installations": [
  {
   "callable": "unknown",
   "configuration": [
    "{…3 keys}",
    "…(共 4 项)"
   ],
   "declared": true,
   "enabled": "unknown",
   "entrypoints": [
    "bioharness-literature",
    "…(共 3 项)"
   ],
   "id": "literature-022",
   "installation_status": "observed",
   "installed": true,
   "managed_locally": true,
   "missing_external": [
    "paperseek",
    "…(共 2 项)"
   ],
   "missing_modules": [],
   "module": "literature",
   "node": "sim1",
   "program_retained": true,
   "retired": false,
   "revision": "ad327879ad6d728f06224d1ea7141ca2c65c827b",
   "tree": "db7c9b21a4b5b56a0ef7c60a965b9ac13590f31e",
   "used": "unknown",
   "version": "0.2.2",
   "wheel_verified_at_install": true
  },
  "…(共 3 项)"
 ],
 "module_conflicts": {},
 "unregistered_releases": [],
 "workspace": {
  "binding_drift": false,
  "config_drift": true,
  "generation": 1,
  "pending_recovery": false,
  "rollback_available": true,
  "user_changes_pending": false
… (截断，原始共 48 行)
```

#### `08c-apply-while-drift`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 apply $W <sim-root>/ops/bindings.toml
```
退出码：`1`
stderr：
```
module management failed: generated configuration or binding drift; reconcile manually
```

#### `08d-apply-user-overrides`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 apply $W <sim-root>/ops/bindings.toml
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "generation": 2,
 "refresh_required": true,
 "workspace_id": "ws-dd854f7837b92be00fc9703e"
}
```

#### `09a-submit-prior`
```sh
$ bioharness-host call science_submit @<sim-root>/payloads/submit-prior.json --workspace $W
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "recorded": {
  "step_id": "prior",
  "status": "PARTIAL",
  "attempt": 1,
  "evidence": [
   "{…5 keys}",
   "…(共 2 项)"
  ],
  "review": {
   "state": "REVIEWED",
   "advisor": "sim-fake-advisor@0",
   "verdict": "CONCERNS",
   "summary": "FAKE: prior-work step has no literature source.",
   "concerns": [
    "No literature evidence was retrieved (literature module unavailable)."
   ],
   "suggestions": [
    "Retry literature when available or state the gap in limitations."
   ]
  }
 },
 "request_id": "sci-20261210-9d99f7",
 "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？请用本地 60 条肽段数据评估。",
 "question_type": "ANALYZE",
 "progress": {
  "done": 0,
  "total": 2,
  "steps": [
   "{…5 keys}",
   "…(共 2 项)"
  ]
 },
 "open_concerns": [
  {
   "about": "step prior",
   "concern": "No literature evidence was retrieved (literature module unavailable)."
  }
 ],
 "phase": "WORK",
 "action": "DO_STEP",
 "must_not_stop": true,
 "step": {
  "id": "prior",
… (截断，原始共 94 行)
```

#### `09b-submit-outside-root`
```sh
$ bioharness-host call science_submit @<sim-root>/payloads/submit-prior2.json --workspace $W
```
退出码：`1`
stdout（结构缩写）：
```json
{
 "ok": false,
 "error": {
  "code": "EVIDENCE_OUTSIDE_ROOTS",
  "message": "evidence file is outside the allowed directories: <sim-root>/mgr/releases/statistics-011/S…",
  "problems": [
   "{…3 keys}"
  ],
  "allowed_roots": [
   "<sim-root>/ws/tf-peptide-motif"
  ]
 }
}
```

#### `09c-submit-prior-done`
```sh
$ bioharness-host call science_submit @<sim-root>/payloads/submit-prior2.json --workspace $W
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "recorded": {
  "step_id": "prior",
  "status": "DONE",
  "attempt": 2,
  "evidence": [
   "{…5 keys}"
  ],
  "review": {
   "state": "REVIEWED",
   "advisor": "sim-fake-advisor@0",
   "verdict": "CONCERNS",
   "summary": "FAKE: prior-work step has no literature source.",
   "concerns": [
    "No literature evidence was retrieved (literature module unavailable)."
   ],
   "suggestions": [
    "Retry literature when available or state the gap in limitations."
   ]
  }
 },
 "request_id": "sci-20261210-9d99f7",
 "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？请用本地 60 条肽段数据评估。",
 "question_type": "ANALYZE",
 "progress": {
  "done": 1,
  "total": 2,
  "steps": [
   "{…5 keys}",
   "…(共 2 项)"
  ]
 },
 "open_concerns": [
  {
   "about": "step prior",
   "concern": "No literature evidence was retrieved (literature module unavailable)."
  }
 ],
 "phase": "WORK",
 "action": "DO_STEP",
 "must_not_stop": true,
 "step": {
  "id": "stats",
  "kind": "ANALYSIS",
… (截断，原始共 93 行)
```

#### `09d-submit-stats`
```sh
$ bioharness-host call science_submit @<sim-root>/payloads/submit-stats.json --workspace $W
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "recorded": {
  "step_id": "stats",
  "status": "DONE",
  "attempt": 1,
  "evidence": [
   "{…5 keys}",
   "…(共 4 项)"
  ],
  "review": {
   "state": "REVIEWED",
   "advisor": "sim-fake-advisor@0",
   "verdict": "SUPPORTED_WITH_LIMITATIONS",
   "summary": "FAKE: analysis consistent with question; synthetic library.",
   "concerns": [
    "Synthetic peptide library; no in vivo inference."
   ]
  }
 },
 "request_id": "sci-20261210-9d99f7",
 "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？请用本地 60 条肽段数据评估。",
 "question_type": "ANALYZE",
 "progress": {
  "done": 2,
  "total": 2,
  "steps": [
   "{…5 keys}",
   "…(共 2 项)"
  ]
 },
 "open_concerns": [
  {
   "about": "step prior",
   "concern": "No literature evidence was retrieved (literature module unavailable)."
  },
  "…(共 2 项)"
 ],
 "phase": "WORK",
 "action": "DO_STEP",
 "must_not_stop": true,
 "step": {
  "id": "prior",
  "kind": "KNOWLEDGE",
  "objective": "回顾 LxxLL 基序与核受体共激活因子结合的已知证据与常用检验方法",
… (截断，原始共 88 行)
```

#### `10a-hook-session-start`
```sh
$ sh -c bioharness-host hook session-start < <sim-root>/payloads/h-start.json
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "hookSpecificOutput": {
  "hookEventName": "SessionStart",
  "additionalContext": "BioHarness Core runs scientific work in this workspace. For any research question, idea to…"
 }
}
```

#### `10b-hook-post-tool`（第 1/2 次）
```sh
$ sh -c bioharness-host hook post-tool < <sim-root>/payloads/h-post.json
```
_本次输出已被后续同名重试覆盖；失败原因见上文“失败与绕行”。_

#### `10c-hook-stop`（第 1/2 次）
```sh
$ sh -c bioharness-host hook stop < <sim-root>/payloads/h-stop.json
```
_本次输出已被后续同名重试覆盖；失败原因见上文“失败与绕行”。_

#### `10b-hook-post-tool`（第 2/2 次）
```sh
$ sh -c bioharness-host hook post-tool < <sim-root>/payloads/h-post.json
```
退出码：`0`

#### `10c-hook-stop`（第 2/2 次）
```sh
$ sh -c bioharness-host hook stop < <sim-root>/payloads/h-stop.json
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "decision": "block",
 "reason": "BioHarness Core still expects work on this request; continue if execution can proceed.\n<ma…"
}
```

#### `10d-hook-stop-unreadable`
```sh
$ sh -c bioharness-host hook stop --workspace <sim-root>/wsc < <sim-root>/payloads/h-stop-c.json
```
退出码：`1`
stdout（结构缩写）：
```json
{
 "ok": false,
 "error": {
  "code": "HOOK_FAILED",
  "message": "BioHarness hook failed (REQUEST_UNREADABLE): request 'sci-20261210-9d99f7' is not valid JS…"
 }
}
```

#### `10e-now-unreadable`
```sh
$ bioharness-host now --workspace <sim-root>/wsc sci-20261210-9d99f7
```
退出码：`1`
stdout（结构缩写）：
```json
{
 "ok": false,
 "error": {
  "code": "REQUEST_UNREADABLE",
  "message": "request 'sci-20261210-9d99f7' is not valid JSON; preserve its state file and restore it be…"
 }
}
```

#### `11a-science-deliver`
```sh
$ bioharness-host call science_deliver @<sim-root>/payloads/deliver.json --workspace $W
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "delivered": true,
 "request_id": "sci-20261210-9d99f7",
 "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？请用本地 60 条肽段数据评估。",
 "phase": "DELIVERED",
 "action": "DONE",
 "must_not_stop": false,
 "delivery_kind": "FINAL",
 "answer": "在本地 60 条肽段中，含 LxxLL 样基序的肽段与共激活因子结合分数显著更高：均值差 0.701（95% CI 0.414–0.987，Welch p=8.3e-6），Mann…",
 "limitations": [
  "文献模块在本环境不可用，未取得文献先验",
  "…(共 3 项)"
 ],
 "unresolved_steps": [],
 "open_concerns": [
  {
   "about": "step prior",
   "concern": "No literature evidence was retrieved (literature module unavailable)."
  },
  "…(共 3 项)"
 ],
 "scientific_truth_verified": false,
 "execution_verified": false,
 "instruction": "Give the user your answer now. Include the disclosure line verbatim, and state every open …",
 "review_summary": {
  "plan": "UNREVIEWED",
  "steps_with_work": 2,
  "steps_reviewed": 2,
  "steps_unreviewed": [],
  "delivery": "REVIEWED:SUPPORTED_WITH_LIMITATIONS",
  "execution_verified": false
 },
 "disclosure": "科学评审状态：计划 未评审；步骤 2/2 已评审；交付 已评审（SUPPORTED_WITH_LIMITATIONS）。执行过程由 Agent 自行完成，未经 Core 独立核验。",
 "retained_historical_submissions": 1,
 "kind": "FINAL",
 "delivery_review": {
  "state": "REVIEWED",
  "advisor": "sim-fake-advisor@0",
  "verdict": "SUPPORTED_WITH_LIMITATIONS",
  "summary": "FAKE: analysis consistent with question; synthetic library.",
  "concerns": [
   "Synthetic peptide library; no in vivo inference."
  ]
 }
… (截断，原始共 46 行)
```

#### `11b-now-after-deliver`
```sh
$ bioharness-host now --workspace $W sci-20261210-9d99f7
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "request_id": "sci-20261210-9d99f7",
 "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？请用本地 60 条肽段数据评估。",
 "phase": "DELIVERED",
 "action": "DONE",
 "must_not_stop": false,
 "delivery_kind": "FINAL",
 "answer": "在本地 60 条肽段中，含 LxxLL 样基序的肽段与共激活因子结合分数显著更高：均值差 0.701（95% CI 0.414–0.987，Welch p=8.3e-6），Mann…",
 "limitations": [
  "文献模块在本环境不可用，未取得文献先验",
  "…(共 3 项)"
 ],
 "unresolved_steps": [],
 "open_concerns": [
  {
   "about": "step prior",
   "concern": "No literature evidence was retrieved (literature module unavailable)."
  },
  "…(共 3 项)"
 ],
 "scientific_truth_verified": false,
 "execution_verified": false,
 "instruction": "This request is delivered. Give the user the answer together with the disclosure line. A f…",
 "review_summary": {
  "plan": "UNREVIEWED",
  "steps_with_work": 2,
  "steps_reviewed": 2,
  "steps_unreviewed": [],
  "delivery": "REVIEWED:SUPPORTED_WITH_LIMITATIONS",
  "execution_verified": false
 },
 "disclosure": "科学评审状态：计划 未评审；步骤 2/2 已评审；交付 已评审（SUPPORTED_WITH_LIMITATIONS）。执行过程由 Agent 自行完成，未经 Core 独立核验。",
 "retained_historical_submissions": 1,
 "initial_scientific_guidance": {
  "reason": "no scientific advisor configured",
  "state": "UNREVIEWED",
  "note": "未评审: no scientific review was obtained. Continue; this is disclosed in the delivery."
 },
 "mainline": {
  "version": 1,
  "purpose": "用本地 60 条 TF 激活域肽段数据检验含 LxxLL 样基序的肽段与共激活因子结合分数是否更高，并结合文献判断其作为突变实验候选的价值",
  "requirements": {
   "R1": "评估 LxxLL 样短肽基序是否与共激活因子结合增强相关",
   "R2": "使用本地 60 条肽段数据评估"
… (截断，原始共 71 行)
```

#### `11c-hook-stop-after`
```sh
$ sh -c bioharness-host hook stop < <sim-root>/payloads/h-stop.json
```
退出码：`0`

#### `12a-record-notes`
```sh
$ bh-project --root $W record a9cf13c4-72e3-44ba-ae89-c9222d88572a --file <sim-root>/t3/notes.md
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
 "record_id": "f3cbce9c-eb29-4faf-809e-782fa80d60b9",
 "sha256": "8bfa312c375b7c2cd9fe2876cf1f00e6155e44ac80c722b4483126b3c64aca70"
}
```

#### `12b-record-handoff`
```sh
$ bh-project --root $W record a9cf13c4-72e3-44ba-ae89-c9222d88572a --file <sim-root>/t3/handoff.md --handoff
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
 "record_id": "8a7374ca-8bc1-4f03-92a0-f1601c0e6396",
 "sha256": "05971b636952030ac2a2ee8b662c2f6a10f7f99f76af0b157d0a4c4e3734fd2c"
}
```

#### `12c-enter-after-handoff`
```sh
$ bh-project --root $W enter
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "project": {
  "schema_version": 1,
  "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
  "name": "TF 肽段基序研究",
  "workspace_root": "<sim-root>/ws/tf-peptide-motif",
  "entry_cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a"
 },
 "cell": {
  "schema_version": 1,
  "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
  "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
  "name": "TF 肽段基序研究",
  "intent": {
   "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？",
   "purpose": "判断该基序是否值得作为后续突变实验的优先候选",
   "scope": "人源 TF 激活域肽段库（60 条，本地 TSV），不含体内实验",
   "expected_delivery": null
  },
  "parent_cell_id": null,
  "workdir": null,
  "capability_refs": [
   "module:literature",
   "…(共 3 项)"
  ],
  "request_ids": [
   "sci-20261210-9d99f7"
  ],
  "session_refs": [],
  "record_refs": [
   "{…3 keys}",
   "…(共 2 项)"
  ],
  "last_handoff": {
   "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
   "record_id": "8a7374ca-8bc1-4f03-92a0-f1601c0e6396",
   "sha256": "05971b636952030ac2a2ee8b662c2f6a10f7f99f76af0b157d0a4c4e3734fd2c"
  }
 },
 "workdir": "<sim-root>/ws/tf-peptide-motif",
 "handoff_text": "# 交接\n结论：含 LxxLL 样基序肽段结合分数更高（d=1.26）。\n未决：文献先验缺失；混杂因素（长度/组成）未校正。\n下一步建议：子 Cell 做混杂校正（线性模型：sco…",
 "damaged_records": [],
 "warnings": []
}
```

#### `13a-cell-create`
```sh
$ bh-project --root $W cell create --parent a9cf13c4-72e3-44ba-ae89-c9222d88572a --name 混杂校正 --question 控制肽段长度与疏水性后，LxxLL 样基序与结合分数的关联是否仍然成立？ --purpose 排除序列组成混杂，确认基序效应 --scope 同一 60 条肽段库；线性模型 --workdir analysis/confound --op-id 254d756e-dc8a-52e5-a148-397c49aa7e0c
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "schema_version": 1,
 "cell_id": "b3744ebf-befe-4776-95e4-8f9500bb74a0",
 "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
 "name": "混杂校正",
 "intent": {
  "question": "控制肽段长度与疏水性后，LxxLL 样基序与结合分数的关联是否仍然成立？",
  "purpose": "排除序列组成混杂，确认基序效应",
  "scope": "同一 60 条肽段库；线性模型",
  "expected_delivery": null
 },
 "parent_cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
 "workdir": "analysis/confound",
 "capability_refs": [],
 "request_ids": [],
 "session_refs": [],
 "record_refs": [],
 "last_handoff": null
}
```

#### `13a2-cell-create-replay`
```sh
$ bh-project --root $W cell create --parent a9cf13c4-72e3-44ba-ae89-c9222d88572a --name 混杂校正 --question 控制肽段长度与疏水性后，LxxLL 样基序与结合分数的关联是否仍然成立？ --purpose 排除序列组成混杂，确认基序效应 --scope 同一 60 条肽段库；线性模型 --workdir analysis/confound --op-id 254d756e-dc8a-52e5-a148-397c49aa7e0c
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "schema_version": 1,
 "cell_id": "b3744ebf-befe-4776-95e4-8f9500bb74a0",
 "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
 "name": "混杂校正",
 "intent": {
  "question": "控制肽段长度与疏水性后，LxxLL 样基序与结合分数的关联是否仍然成立？",
  "purpose": "排除序列组成混杂，确认基序效应",
  "scope": "同一 60 条肽段库；线性模型",
  "expected_delivery": null
 },
 "parent_cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
 "workdir": "analysis/confound",
 "capability_refs": [],
 "request_ids": [],
 "session_refs": [],
 "record_refs": [],
 "last_handoff": null
}
```

#### `13b-link-handoff`
```sh
$ bh-project --root $W link b3744ebf-befe-4776-95e4-8f9500bb74a0 --from-cell a9cf13c4-72e3-44ba-ae89-c9222d88572a --record 8a7374ca-8bc1-4f03-92a0-f1601c0e6396 --sha256 05971b636952030ac2a2ee8b662c2f6a10f7f99f76af0b157d0a4c4e3734fd2c
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "schema_version": 1,
 "cell_id": "b3744ebf-befe-4776-95e4-8f9500bb74a0",
 "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
 "name": "混杂校正",
 "intent": {
  "question": "控制肽段长度与疏水性后，LxxLL 样基序与结合分数的关联是否仍然成立？",
  "purpose": "排除序列组成混杂，确认基序效应",
  "scope": "同一 60 条肽段库；线性模型",
  "expected_delivery": null
 },
 "parent_cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
 "workdir": "analysis/confound",
 "capability_refs": [],
 "request_ids": [],
 "session_refs": [],
 "record_refs": [
  {
   "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
   "record_id": "8a7374ca-8bc1-4f03-92a0-f1601c0e6396",
   "sha256": "05971b636952030ac2a2ee8b662c2f6a10f7f99f76af0b157d0a4c4e3734fd2c"
  }
 ],
 "last_handoff": null
}
```

#### `13c-link-notes`
```sh
$ bh-project --root $W link b3744ebf-befe-4776-95e4-8f9500bb74a0 --from-cell a9cf13c4-72e3-44ba-ae89-c9222d88572a --record f3cbce9c-eb29-4faf-809e-782fa80d60b9 --sha256 8bfa312c375b7c2cd9fe2876cf1f00e6155e44ac80c722b4483126b3c64aca70
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "schema_version": 1,
 "cell_id": "b3744ebf-befe-4776-95e4-8f9500bb74a0",
 "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
 "name": "混杂校正",
 "intent": {
  "question": "控制肽段长度与疏水性后，LxxLL 样基序与结合分数的关联是否仍然成立？",
  "purpose": "排除序列组成混杂，确认基序效应",
  "scope": "同一 60 条肽段库；线性模型",
  "expected_delivery": null
 },
 "parent_cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
 "workdir": "analysis/confound",
 "capability_refs": [],
 "request_ids": [],
 "session_refs": [],
 "record_refs": [
  {
   "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
   "record_id": "8a7374ca-8bc1-4f03-92a0-f1601c0e6396",
   "sha256": "05971b636952030ac2a2ee8b662c2f6a10f7f99f76af0b157d0a4c4e3734fd2c"
  },
  "…(共 2 项)"
 ],
 "last_handoff": null
}
```

#### `13d-request-link-other`
```sh
$ bh-project --root $W request link b3744ebf-befe-4776-95e4-8f9500bb74a0 sci-20261210-9d99f7
```
退出码：`1`
stderr：
```
{
 "error": "RequestOwned",
 "request_id": "sci-20261210-9d99f7",
 "owner_cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
 "message": "request sci-20261210-9d99f7 already belongs to Cell a9cf13c4-72e3-44ba-ae89-c9222d88572a"
}
```

#### `13e-link-badsha`
```sh
$ bh-project --root $W link b3744ebf-befe-4776-95e4-8f9500bb74a0 --from-cell a9cf13c4-72e3-44ba-ae89-c9222d88572a --record f3cbce9c-eb29-4faf-809e-782fa80d60b9 --sha256 0000000000000000000000000000000000000000000000000000000000000000
```
退出码：`1`
stderr：
```
{
 "error": "InvalidProject",
 "message": "duplicate record reference in Cell b3744ebf-befe-4776-95e4-8f9500bb74a0"
}
```

#### `13f-cell-list`
```sh
$ bh-project --root $W cell list
```
退出码：`0`
stdout（结构缩写）：
```json
[
 {
  "schema_version": 1,
  "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
  "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
  "name": "TF 肽段基序研究",
  "intent": {
   "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？",
   "purpose": "判断该基序是否值得作为后续突变实验的优先候选",
   "scope": "人源 TF 激活域肽段库（60 条，本地 TSV），不含体内实验",
   "expected_delivery": null
  },
  "parent_cell_id": null,
  "workdir": null,
  "capability_refs": [
   "module:literature",
   "…(共 3 项)"
  ],
  "request_ids": [
   "sci-20261210-9d99f7"
  ],
  "session_refs": [],
  "record_refs": [
   "{…3 keys}",
   "…(共 2 项)"
  ],
  "last_handoff": {
   "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
   "record_id": "8a7374ca-8bc1-4f03-92a0-f1601c0e6396",
   "sha256": "05971b636952030ac2a2ee8b662c2f6a10f7f99f76af0b157d0a4c4e3734fd2c"
  }
 },
 "…(共 2 项)"
]
```

#### `14a-bh-resume`
```sh
$ bh --workspace $W resume --request sci-20261210-9d99f7
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "project_root": "<sim-root>/ws/tf-peptide-motif",
 "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
 "request_id": "sci-20261210-9d99f7",
 "context": {
  "project": {
   "schema_version": 1,
   "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
   "name": "TF 肽段基序研究",
   "workspace_root": "<sim-root>/ws/tf-peptide-motif",
   "entry_cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a"
  },
  "cell": {
   "schema_version": 1,
   "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
   "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
   "name": "TF 肽段基序研究",
   "intent": "{…4 keys}",
   "parent_cell_id": null,
   "workdir": null,
   "capability_refs": [
    "module:literature",
    "…(共 3 项)"
   ],
   "request_ids": [
    "sci-20261210-9d99f7"
   ],
   "session_refs": [],
   "record_refs": [
    "{…3 keys}",
    "…(共 2 项)"
   ],
   "last_handoff": "{…3 keys}"
  },
  "workdir": "<sim-root>/ws/tf-peptide-motif",
  "handoff_text": "# 交接\n结论：含 LxxLL 样基序肽段结合分数更高（d=1.26）。\n未决：文献先验缺失；混杂因素（长度/组成）未校正。\n下一步建议：子 Cell 做混杂校正（线性模型：sco…",
  "damaged_records": [],
  "warnings": []
 },
 "core": {
  "ok": true,
  "request_id": "sci-20261210-9d99f7",
  "question": "转录因子激活域中的 LxxLL 样短肽基序是否与共激活因子结合增强相关？请用本地 60 条肽段数据评估。",
  "phase": "DELIVERED",
… (截断，原始共 106 行)
```

#### `14b-enter-child`
```sh
$ bh-project --root $W enter --cell b3744ebf-befe-4776-95e4-8f9500bb74a0
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "project": {
  "schema_version": 1,
  "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
  "name": "TF 肽段基序研究",
  "workspace_root": "<sim-root>/ws/tf-peptide-motif",
  "entry_cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a"
 },
 "cell": {
  "schema_version": 1,
  "cell_id": "b3744ebf-befe-4776-95e4-8f9500bb74a0",
  "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
  "name": "混杂校正",
  "intent": {
   "question": "控制肽段长度与疏水性后，LxxLL 样基序与结合分数的关联是否仍然成立？",
   "purpose": "排除序列组成混杂，确认基序效应",
   "scope": "同一 60 条肽段库；线性模型",
   "expected_delivery": null
  },
  "parent_cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
  "workdir": "analysis/confound",
  "capability_refs": [],
  "request_ids": [],
  "session_refs": [],
  "record_refs": [
   "{…3 keys}",
   "…(共 2 项)"
  ],
  "last_handoff": null
 },
 "workdir": "<sim-root>/ws/tf-peptide-motif/analysis/confound",
 "handoff_text": null,
 "damaged_records": [],
 "warnings": []
}
```

#### `14c-resume-unlinked`
```sh
$ bh --workspace $W resume --request sci-nope
```
退出码：`1`
stderr：
```
{
 "ok": false,
 "error": {
  "code": "REQUEST_NOT_LINKED",
  "message": "exact Core Request is not linked to any Cell here",
  "request_id": "sci-nope",
  "project_root": "<sim-root>/ws/tf-peptide-motif"
 }
}
```

#### `14e-check-deep`
```sh
$ bh-project --root $W check --deep
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "damaged_t3": {},
 "orphan_t3": [],
 "temp_files": [],
 "stale_exports": [],
 "unknown_cell_dirs": [],
 "scan_errors": {},
 "deep_checked": 2
}
```

#### `14f-bh-begin-child`
```sh
$ bh --workspace $W begin --cell b3744ebf-befe-4776-95e4-8f9500bb74a0 --question 控制肽段长度与疏水性后，LxxLL 样基序与结合分数的关联是否仍然成立？
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "project_root": "<sim-root>/ws/tf-peptide-motif",
 "cell_id": "b3744ebf-befe-4776-95e4-8f9500bb74a0",
 "request_id": "sci-20261210-d12b46",
 "link_op_id": "79125b9b-e48c-452d-8126-c6c44a4e2c5b",
 "core": {
  "ok": true,
  "how_core_works": [
   "Core decides what is done now. You do it with your own tools and report back with evidence…",
   "…(共 5 项)"
  ],
  "request_id": "sci-20261210-d12b46",
  "question": "控制肽段长度与疏水性后，LxxLL 样基序与结合分数的关联是否仍然成立？",
  "phase": "NEEDS_PLAN",
  "action": "SUBMIT_PLAN",
  "must_not_stop": true,
  "instruction": "Read initial_scientific_guidance before proposing a plan. Treat provisional scientific fra…",
  "question_types": {
   "EXPLAIN": "The user wants to understand something. Often one KNOWLEDGE step: recall memory, survey so…",
   "EVALUATE": "The user wants a research idea judged and turned into a plan. Establish prior work, availa…",
   "ANALYZE": "The user wants an analysis run. Confirm inputs and design, choose an established method th…"
  },
  "guidance": [
   "State the objective that serves the original question; keep the original wording as author…",
   "…(共 10 项)"
  ],
  "available_resources": [
   "{…4 keys}",
   "…(共 4 项)"
  ],
  "plan_fields": {
   "question_type": "EXPLAIN (understand a topic) | EVALUATE (judge a research idea and plan it) | ANALYZE (run…",
   "objective": "required. The scientific purpose that serves the original question. With requirements it f…",
   "requirements": "list of the original question's explicit requests (R1, R2, ... in order), quoted where pos…",
   "significance": "optional. Why the answer matters",
   "knowledge_gap": "optional. What is currently unknown",
   "expected_findings": "optional list: the distinguishable possible outcomes, including no effect or unknown",
   "limits": "optional list of strings: what this work cannot conclude, and the boundary of what it can",
   "steps": "required, at least one item",
   "steps[].id": "required, short unique name such as 'survey' or 's1'",
   "steps[].kind": "KNOWLEDGE (find out / reason) | ANALYSIS (compute on data) | EXPLORE (a new idea; optional…",
   "steps[].objective": "required. What this step must establish",
   "steps[].serves": "list of requirement ids this step serves, such as [\"R1\"]; EXPLORE: the R it may affect",
   "steps[].why": "why the step serves those requirements (for EXPLORE: how it could change the answer)",
… (截断，原始共 96 行)
```

#### `14g-core-now-noid-multi`
```sh
$ bioharness-host now --workspace $W
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "request_id": "sci-20261210-d12b46",
 "question": "控制肽段长度与疏水性后，LxxLL 样基序与结合分数的关联是否仍然成立？",
 "phase": "NEEDS_PLAN",
 "action": "SUBMIT_PLAN",
 "must_not_stop": true,
 "instruction": "Read initial_scientific_guidance before proposing a plan. Treat provisional scientific fra…",
 "question_types": {
  "EXPLAIN": "The user wants to understand something. Often one KNOWLEDGE step: recall memory, survey so…",
  "EVALUATE": "The user wants a research idea judged and turned into a plan. Establish prior work, availa…",
  "ANALYZE": "The user wants an analysis run. Confirm inputs and design, choose an established method th…"
 },
 "guidance": [
  "State the objective that serves the original question; keep the original wording as author…",
  "…(共 10 项)"
 ],
 "available_resources": [
  {
   "id": "literature",
   "kind": "knowledge",
   "title": "文献检索与全文获取",
   "how_to_use": "使用已安装的 <sim-root>/mgr/releases/literature-022/venv/bin/bioharness-literature search 和 fetc…"
  },
  "…(共 4 项)"
 ],
 "plan_fields": {
  "question_type": "EXPLAIN (understand a topic) | EVALUATE (judge a research idea and plan it) | ANALYZE (run…",
  "objective": "required. The scientific purpose that serves the original question. With requirements it f…",
  "requirements": "list of the original question's explicit requests (R1, R2, ... in order), quoted where pos…",
  "significance": "optional. Why the answer matters",
  "knowledge_gap": "optional. What is currently unknown",
  "expected_findings": "optional list: the distinguishable possible outcomes, including no effect or unknown",
  "limits": "optional list of strings: what this work cannot conclude, and the boundary of what it can",
  "steps": "required, at least one item",
  "steps[].id": "required, short unique name such as 'survey' or 's1'",
  "steps[].kind": "KNOWLEDGE (find out / reason) | ANALYSIS (compute on data) | EXPLORE (a new idea; optional…",
  "steps[].objective": "required. What this step must establish",
  "steps[].serves": "list of requirement ids this step serves, such as [\"R1\"]; EXPLORE: the R it may affect",
  "steps[].why": "why the step serves those requirements (for EXPLORE: how it could change the answer)",
  "steps[].needs": "optional list from: memory, knowledge, data, workflow, compute, service",
  "steps[].method": "ANALYSIS: the workflow or method to use",
  "steps[].parameters": "ANALYSIS: object of result-affecting parameters",
  "steps[].deliverable": "optional. What comes back as evidence",
  "steps[].check": "optional. How to tell the deliverable is valid, and the evidence criterion for its conclus…",
… (截断，原始共 100 行)
```

#### `15a-gov-tree`
```sh
$ bioharness-governance --workspace $W tree --request-id sci-20261210-9d99f7
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "scope_guidance": "A tree lookup, scope selection or report heading does not bind a Core request. For new wor…",
 "request_binding": {
  "request_id": "sci-20261210-9d99f7",
  "scope_id": null,
  "path": null,
  "request_status": "DELIVERED",
  "plan_version": 1,
  "has_plan_or_work": true,
  "has_deliveries": true,
  "waiting_for_user": false,
  "source": ".bioharness/requests/sci-20261210-9d99f7.json"
 },
 "binding_note": "This request is unscoped and is not an unused open draft. Preserve its record and evidence…",
 "projects": [],
 "nodes": [],
 "note": "Select an explicit project_id to inspect a project.",
 "warnings": [],
 "view_semantics": "Current read-only projection; request status is not scientific validity. Concurrent change…"
}
```

#### `15b-gov-evidence`（第 1/2 次）
```sh
$ bioharness-governance --workspace $W evidence --request-id sci-20261210-9d99f7 --submission-index 4 --evidence-id e1 --sha256 --include-content
```
_本次输出已被后续同名重试覆盖；失败原因见上文“失败与绕行”。_

#### `15b-gov-evidence`（第 2/2 次）
```sh
$ bioharness-governance --workspace $W evidence --request-id sci-20261210-9d99f7 --submission-index 3 --evidence-id e1 --sha256 b30ce67e1b6db4d64bbd27d5310d912ce1baa27c46b6e6ab17f1351b4f93762a --include-content
```
退出码：`1`
stdout（结构缩写）：
```json
{
 "ok": false,
 "error": "Unknown scoped request in this workspace"
}
```

#### `16a-secret-stdin`
```sh
$ sh -c printf '<假密钥已脱敏>' | bh-mod --root <sim-root>/mgr --node sim1 secret-stdin sim-chat-key
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "secret_ref": "<sim-root>/mgr/credentials/sim-chat-key",
 "stored": true
}
```

#### `16b-model-route`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 model-route --kind chat --protocol openai --base-url https://api.example-llm.invalid/v1 --model sim-chat-1 --api-key-file <sim-root>/mgr/credentials/sim-chat-key --limit max_retries=10 --limit timeout=600 research-chat
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "fallback": [],
 "limits": [
  "max_retries",
  "…(共 2 项)"
 ],
 "model": "sim-chat-1",
 "protocol": "openai",
 "route": "research-chat"
}
```

#### `16b2-model-route-https`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 model-route --kind chat --protocol openai --base-url https://llm.example.com/v1 --model sim-chat-1 --api-key-file <sim-root>/mgr/credentials/sim-chat-key --limit max_retries=10 --limit timeout=600 research-chat
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "fallback": [],
 "limits": [
  "max_retries",
  "…(共 2 项)"
 ],
 "model": "sim-chat-1",
 "protocol": "openai",
 "route": "research-chat"
}
```

#### `16c-model-route-check`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 model-route-check --kind chat research-chat
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "fallback": [],
 "limits": [
  "max_retries",
  "…(共 2 项)"
 ],
 "model": "sim-chat-1",
 "protocol": "openai",
 "route": "research-chat"
}
```

#### `16e-show-config`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 show-config $W <sim-root>/ops/deployment.json memory-006 memory
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "configuration_target": "local-mcp",
 "fields": [
  {
   "configured": true,
   "kind": "path",
   "name": "BIOHARNESS_MEMORY_DB",
   "redacted": false,
   "required": true,
   "value": "<sim-root>/ops/mem/memory.sqlite3"
  },
  "…(共 8 项)"
 ],
 "installation_id": "memory-006",
 "instance_id": "memory",
 "module": "memory",
 "state": "stored"
}
```

#### `16f-set-enabled-hub-running`
```sh
$ timeout 20 bh-mod --root <sim-root>/mgr --node sim1 set-enabled --expected-generation 2 $W memory-006 memory false
```
退出码：`1`
stderr：
```
module management failed: workspace Hub is running; drain and stop it at a session boundary
```

#### `16g-set-enabled-false`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 set-enabled --expected-generation 2 $W memory-006 memory false
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "changed": true,
 "generation": 3,
 "refresh_required": true,
 "workspace_id": "ws-dd854f7837b92be00fc9703e"
}
```

#### `16h-set-enabled-stale-gen`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 set-enabled --expected-generation 2 $W memory-006 memory true
```
退出码：`1`
stderr：
```
module management failed: workspace generation differs; refresh status
```

#### `16i-set-enabled-true`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 set-enabled --expected-generation 3 $W memory-006 memory true
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "changed": true,
 "generation": 4,
 "refresh_required": true,
 "workspace_id": "ws-dd854f7837b92be00fc9703e"
}
```

#### `16j-hub-check-after`
```sh
$ bh-hub --root <sim-root>/mgr --node sim1 --workspace $W --deployment <sim-root>/ops/deployment.json --check
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "schema_version": 1,
 "status": "ready",
 "workspace_id": "ws-dd854f7837b92be00fc9703e",
 "generation": 4,
 "unavailable": []
}
```

#### `16k-apply-evroots-bad`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 apply $W <sim-root>/ops/bindings.toml
```
退出码：`1`
stderr：
```
module management failed: invalid Core advisor table
```

#### `16l-apply-evroots`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 apply $W <sim-root>/ops/bindings.toml
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "generation": 5,
 "refresh_required": true,
 "workspace_id": "ws-dd854f7837b92be00fc9703e"
}
```

#### `16l2-apply-evroots-retry`
```sh
$ bh-mod --root <sim-root>/mgr --node sim1 apply $W <sim-root>/mgr/workspaces/ws-dd854f7837b92be00fc9703e/workspace-binding.toml
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "generation": 6,
 "refresh_required": true,
 "workspace_id": "ws-dd854f7837b92be00fc9703e"
}
```

#### `16m-core-init-other`
```sh
$ bioharness-host init --workspace <sim-root>/ws/other
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "config": "<sim-root>/ws/other/.bioharness/config.toml",
 "note": "optional settings template written; the Host works without editing it"
}
```

#### `16n-core-init-again`
```sh
$ bioharness-host init --workspace <sim-root>/ws/other
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "ok": true,
 "config": "<sim-root>/ws/other/.bioharness/config.toml",
 "note": "already exists; left unchanged"
}
```

#### `18a-bh-begin-link-pending`（第 1/2 次）
```sh
$ bh --workspace <sim-root>/wsd begin --cell a9cf13c4-72e3-44ba-ae89-c9222d88572a --question LINK_PENDING 演练
```
_本次输出已被后续同名重试覆盖；失败原因见上文“失败与绕行”。_

#### `18a-bh-begin-link-pending`（第 2/2 次）
```sh
$ bh --workspace $W begin --cell b3744ebf-befe-4776-95e4-8f9500bb74a0 --question 混杂校正的稳健性：换用秩回归是否结论一致？
```
退出码：`1`
stderr：
```
{
 "ok": false,
 "error": {
  "code": "LINK_PENDING",
  "message": "Core Request exists but Projects link was not confirmed; reconcile before retrying",
  "request_id": "sci-20261210-da13a9",
  "cell_id": "b3744ebf-befe-4776-95e4-8f9500bb74a0",
  "project_root": "<sim-root>/ws/tf-peptide-motif",
  "link_op_id": "c0dac808-45b5-4577-863f-d003448b4918",
  "core": {
   "ok": true,
   "how_core_works": [
    "Core decides what is done now. You do it with your own tools and report back with evidence…",
    "…(共 5 项)"
   ],
   "request_id": "sci-20261210-da13a9",
   "question": "混杂校正的稳健性：换用秩回归是否结论一致？",
   "phase": "NEEDS_PLAN",
   "action": "SUBMIT_PLAN",
   "must_not_stop": true,
… (截断，原始共 53 行)
```

#### `18b-operation-absent`
```sh
$ bh-project --root $W operation c0dac808-45b5-4577-863f-d003448b4918
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "status": "ABSENT",
 "op_id": "c0dac808-45b5-4577-863f-d003448b4918"
}
```

#### `18c-reconcile-link`（第 1/2 次）
```sh
$ bh-project --root $W request link b3744ebf-befe-4776-95e4-8f9500bb74a0 sci-20261210-da13a9 --op-id c0dac808-45b5-4577-863f-d003448b4918
```
_本次输出已被后续同名重试覆盖；失败原因见上文“失败与绕行”。_

#### `18d-operation-committed`（第 1/2 次）
```sh
$ bh-project --root $W operation c0dac808-45b5-4577-863f-d003448b4918
```
_本次输出已被后续同名重试覆盖；失败原因见上文“失败与绕行”。_

> 操作员动作：`chmod 644 project.db-shm (fault-injection artifact)`


#### `18c-reconcile-link`（第 2/2 次）
```sh
$ bh-project --root $W request link b3744ebf-befe-4776-95e4-8f9500bb74a0 sci-20261210-da13a9 --op-id c0dac808-45b5-4577-863f-d003448b4918
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "schema_version": 1,
 "cell_id": "b3744ebf-befe-4776-95e4-8f9500bb74a0",
 "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
 "name": "混杂校正",
 "intent": {
  "question": "控制肽段长度与疏水性后，LxxLL 样基序与结合分数的关联是否仍然成立？",
  "purpose": "排除序列组成混杂，确认基序效应",
  "scope": "同一 60 条肽段库；线性模型",
  "expected_delivery": null
 },
 "parent_cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
 "workdir": "analysis/confound",
 "capability_refs": [],
 "request_ids": [
  "sci-20261210-d12b46",
  "…(共 2 项)"
 ],
 "session_refs": [],
 "record_refs": [
  {
   "cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
   "record_id": "8a7374ca-8bc1-4f03-92a0-f1601c0e6396",
   "sha256": "05971b636952030ac2a2ee8b662c2f6a10f7f99f76af0b157d0a4c4e3734fd2c"
  },
  "…(共 2 项)"
 ],
 "last_handoff": null
}
```

#### `18d-operation-committed`（第 2/2 次）
```sh
$ bh-project --root $W operation c0dac808-45b5-4577-863f-d003448b4918
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "status": "COMMITTED",
 "op_id": "c0dac808-45b5-4577-863f-d003448b4918",
 "result": {
  "capability_refs": [],
  "cell_id": "b3744ebf-befe-4776-95e4-8f9500bb74a0",
  "intent": {
   "expected_delivery": null,
   "purpose": "排除序列组成混杂，确认基序效应",
   "question": "控制肽段长度与疏水性后，LxxLL 样基序与结合分数的关联是否仍然成立？",
   "scope": "同一 60 条肽段库；线性模型"
  },
  "last_handoff": null,
  "name": "混杂校正",
  "parent_cell_id": "a9cf13c4-72e3-44ba-ae89-c9222d88572a",
  "project_id": "b2fb19d0-f6f1-4e36-a43c-1790c7e06cd1",
  "record_refs": [
   "{…3 keys}",
   "…(共 2 项)"
  ],
  "request_ids": [
   "sci-20261210-d12b46",
   "…(共 2 项)"
  ],
  "schema_version": 1,
  "session_refs": [],
  "workdir": "analysis/confound"
 }
}
```

#### `18e-check`
```sh
$ bh-project --root $W check
```
退出码：`0`
stdout（结构缩写）：
```json
{
 "damaged_t3": {},
 "orphan_t3": [],
 "temp_files": [],
 "stale_exports": [],
 "unknown_cell_dirs": [],
 "scan_errors": {}
}
```
