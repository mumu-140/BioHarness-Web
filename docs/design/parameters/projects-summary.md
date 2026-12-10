# BioHarness-Projects 参数/设置清单摘要（main 4c214eb）

- 仓库：`<projects-repo>`，HEAD `4c214eb`（只读，未修改；验证在 `/tmp` 副本中进行）
- 主表：`parameters/projects.tsv`（156 行，14 列）
- 生成脚本：`parameters/gen_projects_tsv.py`（从 `docs/reference/parameters.tsv` 映射，再加入源码核对补充项；会逐行检查每个 `consumed_at` 的行号是否存在）
- 已核对：`/tmp` 副本中 `tests/test_parameter_contract.py` 与 `tests/test_cli.py` 共 14 项通过；用真实 CLI 搭了一个演示 Project，跑通全部 15 个命令并抓取输出（第 3 节的 JSON 都是实测结果）。

---

## 1) 数量

| 维度 | 数量 |
|---|---|
| 总行数 | **156** = parameters.tsv 原有 116 行 + 新增 40 行 |
| 原表分层 | cli 35 · library 34 · model 34 · protocol 12 · packaging 1 |
| 新增（源码核对后补入） | 39 行硬编码常量/行为规则 + 1 行环境变量"无"的结论行 |
| kind | call_input 78 · constant_hardcoded 54 · cli_flag 14 · config_key 9 · env 1（结论为"不读任何环境变量"） |
| scope | per_call 73 · deployment_admin 55 · cell 19 · project 7 · user 2 |
| apply | per_call 98 · restart 55（实为"改代码并重新发布"）· hot 3 |
| secret | 0（没有任何密钥、token 或凭据参数） |

原表行号复核：116 行的 `consumed_at` 全部指向正确的源码行。原表与源码没有缺失的公开参数（`test_parameter_contract` 也强制这一点）。差距只在两处：硬编码协议、文件布局、CLI 输出约定未入表；以及若干校验描述不准。表中以 `CORRECTION vs parameters.tsv` 标注，主要几处如下：
- `link --from-cell/--record`、`RecordRef.record_id`、`ProjectManifest.project_id/entry_cell_id`、`CellManifest.project_id`：原表写 "source/model-owned"，实际由 validator 强制 canonical UUID。
- `workdir`（CLI、库、模型）：原表写 "BoundRoot; mount/symlink"，实际规则是 `validated_workdir`：相对路径、不含 `.`/`..`、不在 `.bioharness` 下、不经过符号链接、且必须是 Project 内已存在的目录（`_store_support.py:125`）。
- `CellManifest.request_ids`：原表写 "source/model-owned"，实际为 opaque ID + Cell 内唯一 + 整个 Project 只能属于一个 Cell。
- 原表没写的 CLI 约束：`init` 的 `--question/--purpose/--scope` 必须同时给或都不给（cli.py:86）；`cell capabilities` 的 `--ref` 与 `--clear` 必须二选一（cli.py:218，退出码 2）；`record --file` 按严格 UTF-8 解码。

## 2) 真正可配置的设置 vs 调用输入

**结论：Projects 没有部署级配置。** 没有环境变量（src/ 中无 `os.environ`/`getenv`），没有配置文件加载器、网络 API 或重试参数。全部 54 个 `constant_hardcoded`（SQLite WAL/FULL/外键、busy timeout ≈24.86 天、权限 0600/0755/0444、1 MiB 读缓冲、`.bioharness`/`project.db`/`project.lock` 文件名、T3 路径布局、discover 规则等）都只能改代码，Web 设置页只能只读展示。

**仅有的"设置"是持久化在 `.bioharness/project.db` 里的 Project/Cell 属性**，共 9 个 `config_key`，只能通过调用写入：

| 设置 | 范围 | 何时写 | 能否修改 | 建议 Web Settings 分组 |
|---|---|---|---|---|
| `ProjectManifest.name` | project | `init` | **不能**（没有改名 API） | Project 基本信息 |
| `CellManifest.name` | cell | `create_cell`（入口 Cell 在 init 时与 Project 同名） | 不能 | Cell 基本信息 |
| `ResearchIntent.question / purpose / scope` | cell | init / create_cell，必须非空 | 不能 | Cell 研究意图 |
| `ResearchIntent.expected_delivery` | cell | 只能经库 API；CLI 未暴露 | 不能 | Cell 研究意图 |
| `CellManifest.parent_cell_id` | cell | create_cell | 不能（树结构固定） | Cell 图结构 |
| `CellManifest.workdir` | cell | create_cell（`init --force` 提升时会自动加前缀） | 不能 | Cell 工作目录 |
| `CellManifest.capability_refs` | cell | create_cell 或 `set_capability_refs` | **可以：整体替换、去重、幂等**（apply=hot） | Cell 能力引用 |

此外有两类"半设置"的状态：`request_ids` 只能追加（`link_request`），`last_handoff` 由 `save_record(handoff=True)` 移动。它们是登记行为，不是设置。

**Web 自己应持有的用户设置**（Projects 不保存，scope=user）：Project 扫描根列表（对应 `discover` 的 roots / CLI `--root`），以及当前打开的 Project 路径。没有全局注册表，扫描也没有深度上限，所以应让用户选择根目录，不要直接扫 `/` 或 `$HOME`。

**调用输入（call_input，不是设置）**：所有 id（cell_id、parent、request_id、record_id、sha256、from_cell）、`op_id`、root/path、record 文本或 `--file`，以及只读的输出/派生字段（EntryContext.*、record_refs、last_handoff、SessionRef 兼容字段、schema_version 除外）。动作开关 `--deep/--force/--handoff/--clear` 标为 cli_flag + per_call。

## 3) 可视化 Web 需要读取的完整调用方合同

通用约定（来源：cli.py）：
- 调用形式：`bh-project --root <路径> <命令> ...`。`--root` 是全局选项，**必须写在子命令前面**。除 `discover`（它的 `--root` 是扫描目录）外，`--root` 可以是 Project 内任意子目录，`open()` 会先 `locate()`。
- 成功时 stdout 输出一行 JSON（`ensure_ascii=False`，值为 pydantic `model_dump(mode="json")`）。写操作成功后如有警告，stderr 另输出 `{"warnings":[...]}`。
- 失败时 stderr 输出 `{"error":"<类型>","message":...}`，退出码 1。带额外字段的类型：`UNKNOWN{op_id}`、`ProjectExists{root,project_id}`、`NestedProject{root,outer_root}`、`ContainsProject{root,inner_roots}`、`RequestOwned{request_id,owner_cell_id}`；有 `__notes__` 时附 `details`。用法错误（typer）退出码 2。
- 库：`from bioharness_projects import ProjectStore`，建议用 `with ProjectStore.open(path) as st:`。库与 CLI 语义一致。
- 读一致性：每次读都在一个 SQLite 快照内完成，并做完整校验（树结构、记录登记、边表与 manifest 一致）。**没有变更推送或游标**（`PRAGMA data_version` 是连接内计数，不对外暴露）。Web 只能轮询 `cell list` 后自行比对（推断）。
- 平台：只支持 Linux 本地文件系统（依赖 `/proc/self/fd` 和 SQLite WAL）。

### 3.1 定位 locate
- CLI：`bh-project --root <任意目录> locate` → `{"root": "/abs/canonical/project/root"}`
- 库：`ProjectStore.locate(path) -> pathlib.Path`
- 规则：向上查找，到挂载点停止；Project 内经符号链接进入的路径会被拒绝（ValueError）。找不到时报 `{"error":"ProjectNotFound","message":"no Project at or above ... (checked up to /)"}`。

### 3.2 发现 discover
- CLI（单根）：`bh-project --root <扫描目录> discover`
- 库（多根）：`ProjectStore.discover([root1, root2]) -> dict`
- 输出：`{"projects":[{"root":"/tmp/demo/ws","store":"sqlite"}], "scan_errors":{"<path>":"<ErrType: msg>"}}`
- `store` 取值为 `sqlite`（可打开）、`legacy`（旧 project.json，open 拒绝）或 `symlink`（.bioharness 是符号链接，不可打开）。扫描不进入隐藏目录，也不进入已发现的 Project。

### 3.3 打开 open（Project 节点）
- CLI：`bh-project --root <路径> project`
- 库：`st = ProjectStore.open(path)`；`st.project`、`st.root`
- 输出 ProjectManifest：
```json
{"schema_version":1,"project_id":"<uuid>","name":"P","workspace_root":"/tmp/demo/ws","entry_cell_id":"<uuid>"}
```

### 3.4 进入 enter（Cell 详情面板）
- CLI：`bh-project --root <路径> enter [--cell <cell_id>]`，不带 `--cell` 时进入入口 Cell
- 库：`st.enter(cell_id=None) -> EntryContext`
- 输出：
```json
{"project":{...ProjectManifest...},
 "cell":{...CellManifest...},
 "workdir":"/tmp/demo/ws/sub",          // 绝对路径；失效时为 null，原因写入 warnings
 "handoff_text":"handoff text\n",        // last_handoff 完整原文，不截断；没有交接时为 null
 "damaged_records":[{"cell_id":..,"record_id":..,"sha256":..}],
 "warnings":["workdir unavailable: ..." | "last handoff unreadable: ..."]}
```

### 3.5 Cell 图：节点与边（React Flow 的数据源）
- CLI：`bh-project --root <路径> cell list` → `CellManifest[]`；单个 Cell 用 `cell show <cell_id>`
- 库：`st.list_cells()`、`st.get_cell(cid)`。`st.cell_graph()` 返回 networkx DiGraph，**只含 parent 边**（实测验证）。
- CellManifest 结构（实测）：
```json
{"schema_version":1,"cell_id":"<uuid>","project_id":"<uuid>","name":"child",
 "intent":{"question":"q2","purpose":"p2","scope":"s2","expected_delivery":null},
 "parent_cell_id":"<uuid>|null","workdir":"sub|null",
 "capability_refs":["mod:foo","mod:bar"],"request_ids":["req-abc-1"],"session_refs":[],
 "record_refs":[{"cell_id":"<源Cell>","record_id":"<uuid>","sha256":"<64hex>"}],
 "last_handoff":{"cell_id":..,"record_id":..,"sha256":..}|null}
```
- 排序：入口 Cell 在最前，其余按 cell_id 升序，**不是创建顺序**。布局应按 parent 边做，不要依赖列表顺序。
- **没有 CLI 能直接输出边**，Web 要按 `store.py:185-193 derived_edges` 的规则从 manifest 推导：
  - **parent 边**：`parent_cell_id → cell_id`（每个 Cell 只有一个父；全图是一棵以 `entry_cell_id` 为根的树，`_store_validation.py:59` 强制）。
  - **ref 边**：对每个 Cell 的 `record_refs` 中 `ref.cell_id != cell.cell_id` 的条目，数据库存为 `(src=引用方 cell_id, dst=ref.cell_id, kind="ref", record_id)`。每个 (src, record_id) 最多一条。渲染时可以画成"来源 Cell → 引用 Cell"表示数据流，但存储方向是 引用方→来源。
  - `record_refs` 中 `ref.cell_id == cell.cell_id` 的条目是本 Cell 自己的 T3 记录，不是边。
- React Flow 映射建议：`nodes = cells.map(c => ({id:c.cell_id, data:{name, intent, workdir, capability_refs, request_ids, ownRecords, isEntry:c.cell_id===project.entry_cell_id}}))`；`edges = parent ∪ ref`，用 `type`/样式区分 `kind`，ref 边的 label 为 `record_id`。

### 3.6 T3 记录
- 列表：没有单独的"列出记录"命令。记录清单来自各 Cell 的 `record_refs`（自有 + 已链接）。
- 正文：
  - 交接原文：`enter` 的 `handoff_text`（CLI 可用）。
  - 任意记录原文：**只能用库** `st.read_record(RecordRef | dict) -> str`，会校验 sha256，损坏时抛 `DamagedRecord`；**CLI 没有对应命令**（这是 Web 的接入缺口，需要 Python 后端或给 Projects 补一个命令）。
  - 不要直接读 `.bioharness/cells/<cid>/records/<sha256>.md`（会绕过摘要校验），也不要把 `cells/<cid>/manifest.json` 当权威（它是派生导出，可能过期）。
- 写入（如果 Web 需要）：`bh-project --root R record <cell_id> --file f.md [--handoff] [--op-id U]` → `RecordRef {"cell_id","record_id","sha256"}`；`bh-project --root R link <cell_id> --from-cell <src> --record <rid> --sha256 <hex> [--op-id U]` → 更新后的 CellManifest。
- 健康状态：`bh-project --root R check [--deep]` → `{"damaged_t3":{"<cid>/<rid>":"reason"},"orphan_t3":[],"temp_files":[],"stale_exports":[],"unknown_cell_dirs":[],"scan_errors":{},"deep_checked":N}`（`deep_checked` 只在 `--deep` 时出现）；有损坏记录或扫描错误时退出码为 1。`gc()` 只有库接口，且会删除残留文件，不要自动调用。

### 3.7 Request 归属与登记
- 查询：`bh-project --root R request owner <request_id>` → 所属 CellManifest，或 `null`；库 `st.cell_for_request(rid) -> CellManifest | None`
- 登记：`bh-project --root R request link <cell_id> <request_id> [--op-id U]` → 更新后的 CellManifest；库 `st.link_request(cell_id, request_id, op_id=None)`
- 规则：request_id 是 Core 返回的不透明字符串，原样保存；一个 Request 只属于一个 Cell；重复登记到同一 Cell 幂等；登记到其他 Cell 报 `RequestOwned{request_id, owner_cell_id}`。按约定，未选 Cell 的对话归入口 Cell。Projects 不调用 Core。

### 3.8 能力引用
- 读：`CellManifest.capability_refs`（来自 list/show/enter）
- 写：`bh-project --root R cell capabilities <cell_id> (--ref A --ref B ... | --clear) [--op-id U]` → 更新后的 CellManifest；库 `st.set_capability_refs(cell_id, ["A","B"], op_id=None)`（必须传 list，不能传单个字符串）。整体替换、去重且保留顺序；只保存引用，安装与授权归 Modules。

### 3.9 写操作的 op_id 与对账
- 所有写操作都接受 `--op-id`（canonical UUID）。不传则自动生成 uuid4，这样 Web 重试时可能重复创建，**建议用 uuid5 从"会话 ID + 轮次 + 动作"派生**。
- 同 op_id、同载荷 → 返回原结果；同 op_id、不同载荷 → `OpConflict`；结果未知 → `UNKNOWN`，用 `bh-project --root R operation <op_id>` 对账，返回 `{"status":"ABSENT","op_id":..}` 或 `{"status":"COMMITTED","op_id":..,"result":{...原结果...}}`。
- 创建 Cell：`bh-project --root R cell create --parent P --name N --question Q --purpose U --scope S [--workdir rel] [--op-id U]` → CellManifest。

## 4) df1068d..4c214eb 的变化

共 7 个提交（e832689、692fe98、91b1757、e4f7793、4fea7f2、1e1c55f 文档 #6、4c214eb 合并 #7），18 个文件，+2187/−83。**project.db 表结构未变，T1 数据无需迁移。**

- **新增发现/定位**（`_discovery.py`，151 行，新文件）：`locate`（向上找、到挂载点停止、拒绝符号链接穿越）、`discover`（向下扫描、跳过隐藏目录、无深度上限、`store` 取值 sqlite/legacy/symlink）。`open()` 现在接受 Project 内任意子目录。
- **init 加固**：新增 `ProjectExists`（带 project_id）、`NestedProject`、`ContainsProject`。建库后在锁内双向复查，被拒的 init 会删掉自己建的 project.db。**新增 `init --force`**：下方恰有一个 Project 时把它提升到当前目录，过程分三步且可续跑（库内改根并记 op → 移动 `cells/` → 移动 `project.db`），要求同一文件系统、连接已关闭；内层 `.bioharness` 有其他 owner 的内容时拒绝。CLI 的 `init --name/--question/--purpose/--scope` 从必填改为可选（只有 reroot 可以省略），三项意图必须一起给。
- **新增调用方合同 API 与 CLI**：`enter`（`EntryContext` 新模型）、`link_request` / `cell_for_request`（`request link` / `request owner`）、`set_capability_refs`（`cell capabilities`），以及 CLI `locate`、`discover`。
- **校验与错误**：新增 `CellNotFound`（替代泛化的 ValueError）、`RequestOwned`、`ProjectNotFound`，并从 `__init__` 导出；`validate_new_intent` 对新写入要求非空名称和意图；`capability_refs`/`request_ids` 加 opaque ID 校验和去重；不再接受单个字符串当列表；快照校验加入"一个 Request 只属于一个 Cell"。
- **SQLite 与路径**：`_connect` 集中设置 busy timeout = 2147483.647 s；reroot 前做 WAL checkpoint(TRUNCATE) 并要求 WAL/SHM 已清；BoundRoot 拒绝符号链接根。
- **参数合同**：新增 `docs/reference/parameters.tsv`（116 行），通过 `MANIFEST.in` 和 `[tool.setuptools.data-files]` 安装到 `share/bioharness-projects/`；新增 `tests/test_parameter_contract.py`，强制表格与公开参数一一对应。
- **测试与文档**：新增 `tests/test_consumer_contract.py`（953 行）；`architecture.md` §4 写明调用方合同、op_id（建议 uuid5）和归属规则；roadmap 中 T2 标记为 PASS（Projects 本地合同），Web/Agent 接入仍为 NOT_STARTED。

## 给 Web 的接入缺口（据源码推断）
1. 没有 CLI 能读取任意 T3 记录正文（只有库 `read_record`）。
2. 没有 CLI 或库接口直接输出 parent+ref 边集合（需从 manifest 推导；`cell_graph()` 只含 parent 边）。
3. 没有变更通知或游标，只能轮询。
4. Project/Cell 的名称、意图、workdir 创建后不可修改，设置页对这些字段应为只读。
