"""Generate projects.tsv from docs/reference/parameters.tsv (116 rows) + source-verified additions.
Repo: <projects-repo> @ 4c214eb (read-only)."""
import csv, re, sys
from pathlib import Path
# Usage: gen_projects_tsv.py [PROJECTS_REPO] [OUT_TSV]
#   PROJECTS_REPO defaults to $BH_PROJECTS_REPO; OUT_TSV defaults to projects.tsv next to this script.
import os
_HERE = Path(__file__).resolve().parent
_repo = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("BH_PROJECTS_REPO")
if not _repo:
    sys.exit("usage: gen_projects_tsv.py PROJECTS_REPO [OUT_TSV]  (or set BH_PROJECTS_REPO)")
REPO = Path(_repo)
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else _HERE / "projects.tsv"
COLS = ["owner","component","parameter","kind","source_name","type","default","validation_or_range",
        "scope","apply","consumed_at","settings_group","secret","notes"]
src = list(csv.DictReader(open(REPO/"docs/reference/parameters.tsv", encoding="utf-8"), delimiter="\t"))
assert len(src) == 116

def clean_type(t):
    return re.sub(r"<class '([\w.]+)'>", r"\1", t).replace("bioharness_projects.models.", "")

UUID = "canonical lower-case UUID string (str(UUID(v))==v)"
OPAQUE = "opaque ID: non-empty, no surrounding whitespace, no control chars (ord<32 or 127)"
WORKDIR = ("relative path; no '.'/'..' parts; not under .bioharness; no symlink component; must resolve to an "
           "existing directory inside Project root (validated_workdir, _store_support.py:125)")
INTENT = "non-blank str on new write (validate_new_intent, _store_support.py:144); legacy stored text not re-validated"
OPID = UUID + "; omitted => uuid4 generated (store.py:481); same op_id+same payload fingerprint => replay; different payload => OpConflict; commit failure => UnknownOperation (reconcile via find_op/operation)"

# fields that are persisted Project/Cell attributes a caller chooses (=the only real 'settings')
CONFIG_FIELDS = {
    ("model","ResearchIntent","question"):("cell","per_call","Cell 研究意图 (创建时设定, 之后不可改)"),
    ("model","ResearchIntent","purpose"):("cell","per_call","Cell 研究意图 (创建时设定, 之后不可改)"),
    ("model","ResearchIntent","scope"):("cell","per_call","Cell 研究意图 (创建时设定, 之后不可改)"),
    ("model","ResearchIntent","expected_delivery"):("cell","per_call","Cell 研究意图 (创建时设定, 之后不可改)"),
    ("model","CellManifest","name"):("cell","per_call","Cell 基本信息 (创建时设定, 之后不可改)"),
    ("model","CellManifest","parent_cell_id"):("cell","per_call","Cell 图结构 (创建时设定, 之后不可改)"),
    ("model","CellManifest","workdir"):("cell","per_call","Cell 工作目录 (创建时设定, 之后不可改)"),
    ("model","CellManifest","capability_refs"):("cell","hot","Cell 能力引用 (可整体替换)"),
    ("model","ProjectManifest","name"):("project","per_call","Project 基本信息 (init 时设定, 无改名 API)"),
}
def map_row(r):
    layer, iface, p = r["layer"], r["interface"], r["parameter"]
    key = (layer, iface, p)
    o = dict(owner="Projects", component=f"{layer}:{iface}", parameter=p, source_name="", type=clean_type(r["type"]),
             default=r["default"], validation_or_range=r["validation"], scope="per_call", apply="per_call",
             consumed_at=r["consumed_at"], settings_group="n/a (调用输入)", secret="no", notes="")
    notes = [f"parameters.tsv semantic={r['semantic']}; cli_equivalent={r['cli_equivalent']}"]
    if layer == "cli":
        flag = "--root" if p == "root" else ("--cell" if (iface.endswith("enter") and p=="cell_id") else None)
        positional = p in ("cell_id","request_id","op_id") and iface in (
            "bh-project cell capabilities","bh-project cell show","bh-project link","bh-project record",
            "bh-project request link","bh-project request owner","bh-project operation")
        if p == "op_id" and iface != "bh-project operation": positional = False
        if p == "request_id" or (p=="cell_id" and iface!="bh-project enter"): positional = True
        o["source_name"] = (f"{iface} <{p.upper()}> (positional)" if positional and flag is None
                            else f"{iface} {flag or '--'+p.replace('_','-')}")
        if p in ("deep","force","handoff","clear"):
            o["kind"] = "cli_flag"
            o["settings_group"] = {"deep":"维护与诊断 (动作参数)","force":"Project 初始化 (动作参数)",
                                   "handoff":"记录与交接 T3 (动作参数)","clear":"Cell 能力引用 (动作参数)"}[p]
        elif p in ("name","question","purpose","scope","workdir","ref") and iface in ("bh-project init","bh-project cell create","bh-project cell capabilities"):
            o["kind"] = "cli_flag"
            tgt = "ProjectManifest.name + entry CellManifest" if iface=="bh-project init" else "CellManifest"
            o["scope"] = "project" if iface=="bh-project init" else "cell"
            o["apply"] = "hot" if p=="ref" else "per_call"
            o["settings_group"] = ("Project 基本信息/研究意图" if iface=="bh-project init" else
                                   "Cell 能力引用 (可整体替换)" if p=="ref" else "Cell 基本信息/研究意图/工作目录")
            notes.append(f"CLI transport for persisted {tgt} field (stored in project.db cells/project body JSON)")
        else:
            o["kind"] = "call_input"
        if p == "root":
            o["scope"]="user"; o["settings_group"]="Project 发现/定位 (调用方保存的扫描根或当前路径)"
            notes.append("global callback option; for every command except discover it may be any dir inside a Project (open() = locate()); for discover it is the directory to scan (single root)")
            o["validation_or_range"] = "must be existing dir; symlinked root refused (BoundRoot); locate() walks up, refuses symlink crossings, stops at mount point"
        if p == "file":
            o["validation_or_range"] = "readable file; bytes decoded as strict UTF-8 (cli.py:146) else UnicodeDecodeError -> exit 1"
        if iface=="bh-project link" and p in ("from_cell","record"):
            o["validation_or_range"] = UUID + " (via RecordRef, cli.py:162); source Cell must have registered the record and its bytes must verify"
            notes.append("CORRECTION vs parameters.tsv: TSV says 'source/model-owned validation' but RecordRef enforces canonical UUID")
        if p == "workdir":
            o["validation_or_range"] = WORKDIR
            notes.append("CORRECTION vs parameters.tsv: real rule is validated_workdir, not BoundRoot mount checks")
        if iface == "bh-project init" and p in ("question","purpose","scope"):
            o["validation_or_range"] += "; CLI requires all three or none (cli.py:86)"
        if iface == "bh-project cell capabilities" and p in ("ref","clear"):
            o["validation_or_range"] += "; exactly one of --ref (>=1) or --clear (cli.py:218-219, typer BadParameter exit 2)"
        if iface == "bh-project init" and p == "name":
            o["scope"]="project"
    elif layer == "library":
        o["source_name"] = f"ProjectStore.{iface}({p}=...)"
        o["kind"] = "call_input"
        if p in ("deep","force","handoff"):
            o["kind"] = "call_input"; notes.append("boolean action switch; library kwarg (CLI flag twin is cli_flag)")
        if iface in ("create_cell","init") and p in ("name","intent","workdir","capability_refs"):
            o["scope"] = "project" if iface=="init" else "cell"
            o["settings_group"] = "Project 基本信息/研究意图" if iface=="init" else ("Cell 能力引用 (可整体替换)" if p=="capability_refs" else "Cell 基本信息/研究意图/工作目录")
            notes.append("carries a persisted Project/Cell attribute; still a per-call argument, not a config file key")
        if iface == "set_capability_refs" and p == "refs":
            o["scope"]="cell"; o["apply"]="hot"; o["settings_group"]="Cell 能力引用 (可整体替换)"
            o["validation_or_range"] = OPAQUE + "; must be a list (bare str rejected, store.py:86); de-duplicated preserving order (_store_support.py:225); full replace"
        if p == "capability_refs":
            o["validation_or_range"] = OPAQUE + "; list not bare str (store.py:86); de-duplicated"
        if p == "workdir":
            o["validation_or_range"] = WORKDIR
        if p == "roots":
            o["scope"]="user"; o["settings_group"]="Project 发现/定位 (调用方保存的扫描根或当前路径)"
            notes.append("library accepts many roots; no global registry, no depth limit; hidden dirs skipped")
        if p in ("path","root"):
            o["settings_group"]="Project 发现/定位 (调用方保存的扫描根或当前路径)"
    elif layer == "model":
        o["source_name"] = f"{iface}.{p}"
        o["scope"] = "per_call"
        if key in CONFIG_FIELDS:
            sc, ap, grp = CONFIG_FIELDS[key]
            o.update(kind="config_key", scope=sc, apply=ap, settings_group=grp)
            o["source_name"] += " (persisted in .bioharness/project.db)"
            notes.append("persisted Project/Cell attribute in project.db JSON body; NOT a config file key; set only through init/create_cell" +
                         ("; replaceable via set_capability_refs / bh-project cell capabilities" if p=="capability_refs" else "; no update API"))
            if iface=="ResearchIntent":
                notes.append("ResearchIntent is used by both ProjectManifest's entry Cell (init) and every child Cell; it lives on CellManifest.intent")
        elif iface == "EntryContext":
            o["kind"]="call_input"; notes.append("OUTPUT field of enter(); read-only, not a setting")
            o["settings_group"]="n/a (输出字段)"
        elif p == "schema_version":
            o["kind"]="constant_hardcoded"; o["scope"]="deployment_admin"; o["apply"]="restart"
            o["settings_group"]="协议/Schema (只读)"; notes.append("Literal[1]; code change required")
        elif iface == "SessionRef" or p == "session_refs":
            o["kind"]="call_input"; o["settings_group"]="n/a (兼容字段)"
            notes.append("historic compatibility field; no write API; Web may display read-only")
        else:
            o["kind"]="call_input"; o["settings_group"]="n/a (身份/派生字段)"
            notes.append("identity or derived state written by Projects operations; read-only to consumers")
        if p in ("cell_id","project_id","entry_cell_id","record_id") or (iface=="CellManifest" and p=="parent_cell_id"):
            if "UUID" not in o["validation_or_range"] or iface in ("ProjectManifest",) or p in ("project_id","record_id"):
                o["validation_or_range"] = UUID + ("; None allowed only for entry Cell" if p=="parent_cell_id" else "")
                if r["validation"].startswith("source/model-owned"):
                    notes.append("CORRECTION vs parameters.tsv: field_validator enforces canonical UUID")
        if p == "request_ids":
            o["validation_or_range"] = OPAQUE + "; unique within Cell; one owning Cell per Project (_store_validation.py:49); append-only via link_request"
            notes.append("CORRECTION vs parameters.tsv: TSV says source/model-owned; models.py:62 validates opaque+unique")
            o["settings_group"]="Request 关联 (只追加)"
        if p == "record_refs":
            notes.append("own records (ref.cell_id==cell_id) + linked refs (ref.cell_id!=cell_id => ref edge)")
        if p == "last_handoff":
            notes.append("must be one of this Cell's own record_refs (models.py:76 validator)")
        if p == "workdir" and iface=="CellManifest":
            o["validation_or_range"] = WORKDIR + "; model itself does not check, store does at create/enter/resolve_workdir"
    elif layer == "packaging":
        o.update(kind="constant_hardcoded", source_name="[project.scripts] bh-project", scope="deployment_admin",
                 apply="restart", settings_group="打包/安装 (只读)")
    elif layer == "protocol":
        o.update(kind="constant_hardcoded", source_name=f"{iface}:{p}", scope="deployment_admin", apply="restart",
                 settings_group=("存储与持久化 (只读)" if iface=="SQLite" else
                                 "文件系统安全 (只读)" if iface=="filesystem" else "协议/Schema (只读)"))
        notes.append("not configurable; changing requires a code change and new release")
        if p == "busy_timeout_seconds":
            notes.append("= 2^31-1 ms ≈ 24.86 days; Python sqlite3 timeout seconds; effectively wait forever for the lock")
    o["notes"] = "; ".join(notes)
    return o

rows = [map_row(r) for r in src]

def add(component, parameter, kind, source_name, typ, default, val, scope, apply, at, group, notes):
    rows.append(dict(owner="Projects", component=component, parameter=parameter, kind=kind, source_name=source_name,
                     type=typ, default=default, validation_or_range=val, scope=scope, apply=apply, consumed_at=at,
                     settings_group=group, secret="no", notes="ADDED (not in parameters.tsv); " + notes))
C, D, R = "constant_hardcoded", "deployment_admin", "restart"
S, F, P = "存储与持久化 (只读)", "文件系统安全 (只读)", "协议/Schema (只读)"
DISC = "Project 发现/定位 (只读行为)"
add("env","(none)","env","(no os.environ / os.getenv anywhere in src/)","n/a","n/a","grep of src/ and pyproject.toml returns no env access","deployment_admin","restart","n/a (no consumer)","n/a","Projects reads ZERO environment variables and has no config file loader; this row documents the negative result")
add("filesystem","metadata_dir_name",C,'".bioharness"',"str",".bioharness","fixed; symlinked .bioharness is reported as root so open fails closed",D,R,"src/bioharness_projects/_discovery.py:32",DISC,"also _store_support.py:43 (mkdir) and :46; shared directory name with Core (Core-only .bioharness without marker is not a Project)")
add("filesystem","project_markers",C,"MARKERS","tuple[str,str]",'("project.db","project.json")',"presence of either under .bioharness marks a Project root; project.json = legacy, open() refuses",D,R,"src/bioharness_projects/_discovery.py:15",DISC,"discover returns store kind sqlite|legacy|symlink (_discovery.py:50-54)")
add("SQLite","db_filename",C,"DB","str","project.db","single SQLite authority file at .bioharness/project.db",D,R,"src/bioharness_projects/store.py:35",S,"sidecars project.db-wal/-shm/-journal must be regular, unaliased files (_store_support.py:77)")
add("filesystem","lock_filename",C,'"project.lock"',"str","project.lock","flock(LOCK_EX) writer lock; regular file required",D,R,"src/bioharness_projects/_store_support.py:47",F,"mode 0600 already in parameters.tsv (lock_file_mode)")
add("filesystem","legacy_store_refusal",C,'"project.json"',"str","refuse","open/init refuse legacy or mixed authority; explicit offline migration required",D,R,"src/bioharness_projects/store.py:1030",P,"also init store.py:729, reroot store.py:874")
add("filesystem","t3_record_path_layout",C,"_Dirs.records","path template",".bioharness/cells/<cell_id>/records/<sha256>.md","content-addressed, write-once; existing different bytes => DamagedRecord",D,R,"src/bioharness_projects/store.py:221",F,"files read at store.py:366/396; Web must NOT read these directly — use read_record/enter (digest verified)")
add("filesystem","derived_manifest_export",C,"_export","path + JSON doc",'.bioharness/cells/<cell_id>/manifest.json = {authority:".bioharness/project.db", exported_after_op, derived_read_only:true, manifest:CellManifest}',"written after commit, may be stale; check() reports stale_exports; gc() regenerates",D,R,"src/bioharness_projects/store.py:520",S,"derived only, never authority; a Web view should not treat it as source of truth")
add("filesystem","temp_file_prefix",C,'".tmp-"+uuid4',"str",".tmp-<uuid4>","crash residue reported by check(temp_files), removed by gc()",D,R,"src/bioharness_projects/store.py:257",F,"also export temp store.py:525")
add("discovery","discover_skip_hidden",C,'n.startswith(".")',"bool","true","discover() does not descend hidden dirs nor into a found Project",D,R,"src/bioharness_projects/_discovery.py:150",DISC,"inner_projects() (init safety scan) DOES include hidden dirs except .bioharness (_discovery.py:80)")
add("discovery","discover_depth_limit",C,"os.walk(followlinks=False)","int|None","none (unbounded)","no depth limit; symlinks not followed; scan errors returned in scan_errors",D,R,"src/bioharness_projects/_discovery.py:137",DISC,"caller chooses roots — scanning / or $HOME can be slow; Web should keep a user-chosen root list")
add("discovery","locate_stop_at_mount",C,"os.path.ismount","bool","true","upward walk stops at a mount point; any symlink between start and root => ValueError",D,R,"src/bioharness_projects/_discovery.py:107",DISC,"DVC Repo.find_root pattern; returns resolved canonical root")
add("SQLite","isolation_level",C,"sqlite3.connect(isolation_level=None)","None","None (autocommit; explicit BEGIN/BEGIN IMMEDIATE)","fixed",D,R,"src/bioharness_projects/store.py:114",S,"writes use BEGIN IMMEDIATE under flock (store.py:486)")
add("SQLite","open_uri_mode",C,"?mode=rw / ?mode=rwc","str","rw (open); rwc (init)","fixed",D,R,"src/bioharness_projects/store.py:113",S,"DB reached via /proc/self/fd/<meta_fd>/project.db")
add("SQLite","required_tables",C,'{"project","cells","edges","records","ops"}',"set[str]","5 tables","missing => InvalidProject('not a Project database')",D,R,"src/bioharness_projects/store.py:297",P,"schema DDL store.py:36-49")
add("SQLite","edge_kinds",C,"edges.kind CHECK","enum","parent | ref","parent: single-parent unique index one_parent; ref: one per (src,record_id) one_ref; parent<=>record_id NULL",D,R,"src/bioharness_projects/store.py:42",P,"edges derived from manifests (store.py:185-193): parent=(parent_cell_id->cell_id); ref=(citing cell -> source cell, record_id). Library cell_graph() only contains parent edges")
add("SQLite","op_id_length_check",C,"ops.op_id CHECK(length=36)","int","36","canonical UUID only",D,R,"src/bioharness_projects/store.py:47",P,"")
add("protocol","op_payload_fingerprint",C,"sha256(canonical JSON {kind,**payload})","str","sha256","sort_keys, compact separators, ensure_ascii=False",D,R,"src/bioharness_projects/store.py:482",P,"replay with same op_id but different fingerprint => OpConflict")
add("protocol","snapshot_version_token",C,"PRAGMA data_version","str","sqlite-hybrid:<n>","per-connection counter; not an op id; not exposed via CLI",D,R,"src/bioharness_projects/store.py:382",P,"Web cannot use it as a cross-process change cursor; poll and diff instead (inferred)")
add("protocol","list_cells_order",C,"sorted key","rule","entry Cell first, then by cell_id ascending","fixed",D,R,"src/bioharness_projects/store.py:1088",P,"not creation order; Web should lay out by parent edges, not list order")
add("protocol","record_text_encoding",C,'text.encode("utf-8")',"str","UTF-8","record text must be str; CLI decodes file strictly as UTF-8",D,R,"src/bioharness_projects/_store_support.py:174",P,"CLI cli.py:146; read side decode store.py:1133/1154")
add("protocol","record_size_limit",C,"(none)","int|None","none","no record size cap; streamed in 1 MiB chunks",D,R,"src/bioharness_projects/store.py:234",S,"explicitly 'not a research record cap' (parameters.tsv stream_read_buffer_bytes)")
add("protocol","damage_detection_policy",C,"_load_in_tx stat pass","rule","stat+size at every snapshot; sha256 on every read; all digests only with check(deep=True)","same-length tampering of non-handoff records only detected by read_record or check --deep",D,R,"src/bioharness_projects/store.py:376",P,"damaged records surface as EntryContext.damaged_records / check.damaged_t3")
add("filesystem","reroot_owned_entries",C,"owned set","set[str]","{project.lock, project.db, cells, project.db-wal/-shm/-journal}","any other entry in inner .bioharness (e.g. Core data) => reroot refused",D,R,"src/bioharness_projects/store.py:131",F,"protects other owners' metadata during init --force")
add("filesystem","reroot_same_filesystem",C,"st_dev compare","rule","required","inner Project on another filesystem => InvalidProject",D,R,"src/bioharness_projects/store.py:869",F,"rename is the atomic step")
add("protocol","platform_proc_fd",C,'"/proc/self/fd/<fd>"',"path","Linux /proc","Linux-only path contract (I4)",D,R,"src/bioharness_projects/store.py:290",P,"Web backend must run on Linux local FS with WAL support; not NFS (inferred from WAL requirement)")
add("protocol","fsync_policy",C,"_write_once_at/_sync_init","rule","fsync(file)+rename+fsync(dir) before commit; ancestors re-synced on init","fixed",D,R,"src/bioharness_projects/store.py:983",S,"T3 write store.py:264-268")
add("model","strict_models",C,'ConfigDict(extra="forbid", frozen=True)',"rule","forbid extra; frozen","unknown JSON keys rejected",D,R,"src/bioharness_projects/models.py:31",P,"Web must not add fields to manifests")
add("model","uuid_identity_rule",C,"_uuid_string","rule","canonical UUID","str(UUID(v))==v",D,R,"src/bioharness_projects/models.py:11",P,"applies to cell_id, project_id, entry_cell_id, parent_cell_id, record_id, op_id")
add("model","opaque_id_rule",C,"_opaque_id","rule","opaque","non-empty, stripped, no control chars",D,R,"src/bioharness_projects/models.py:21",P,"applies to request_ids, capability_refs")
add("model","request_single_owner",C,"validate request_owner","rule","one Cell per Request","duplicate across Cells => InvalidProject at load; link to other Cell => RequestOwned",D,R,"src/bioharness_projects/_store_validation.py:49",P,"re-link to same Cell is a no-op")
add("model","cell_tree_invariant",C,"nx.is_arborescence","rule","one tree rooted at entry Cell","cycles / second roots => InvalidProject",D,R,"src/bioharness_projects/_store_validation.py:59",P,"parent edges form the tree; ref edges are extra DAG edges outside the tree")
add("cli","output_format",C,"_emit","rule","one JSON doc per line on stdout, ensure_ascii=False","fixed",D,R,"src/bioharness_projects/cli.py:34",P,"no --format option; pydantic model_dump(mode='json')")
add("cli","warnings_channel",C,"_emit_warnings","rule",'stderr {"warnings":[...]}',"emitted after successful writes (init/create/record/link/capabilities/request link)",D,R,"src/bioharness_projects/cli.py:39",P,"")
add("cli","error_contract",C,"_errors","rule",'stderr {"error":<Type>,"message",...}; exit 1',"typed extras: UNKNOWN{op_id}, ProjectExists{root,project_id}, NestedProject{root,outer_root}, ContainsProject{root,inner_roots}, RequestOwned{request_id,owner_cell_id}; details=__notes__",D,R,"src/bioharness_projects/cli.py:66",P,"typer usage errors exit 2")
add("cli","check_exit_code",C,"check","rule","exit 1 if damaged_t3 or scan_errors non-empty","report still printed on stdout",D,R,"src/bioharness_projects/cli.py:182",P,"")
add("cli","typer_app_flags",C,"typer.Typer(add_completion=False,no_args_is_help=True)","rule","no shell completion; help when no args","fixed",D,R,"src/bioharness_projects/cli.py:16",P,"")
add("packaging","parameters_reference_install",C,"[tool.setuptools.data-files]","path","share/bioharness-projects/parameters.tsv","read-only reference, not runtime config",D,R,"pyproject.toml:24","打包/安装 (只读)","MANIFEST.in includes it in sdist")
add("packaging","python_and_deps",C,"requires-python / dependencies","spec",">=3.12; pydantic>=2,<3; networkx>=3,<4; typer>=0.12,<1","install-time",D,R,"pyproject.toml:9","打包/安装 (只读)","")
add("library","op_id_default",C,"_publish","rule","uuid4 when omitted","caller should pass deterministic op_id (uuid5 recommended in architecture §4) to make retries idempotent",D,R,"src/bioharness_projects/store.py:481",P,"a Web retry without op_id may duplicate a create")

OUT.parent.mkdir(parents=True, exist_ok=True)
with OUT.open("w", encoding="utf-8", newline="") as f:
    w = csv.DictWriter(f, fieldnames=COLS, delimiter="\t", lineterminator="\n"); w.writeheader(); w.writerows(rows)
# verify every consumed_at line exists
bad=[]
for r in rows:
    if r["consumed_at"].startswith("n/a"): continue
    fp, ln = r["consumed_at"].rsplit(":",1)
    lines=(REPO/fp).read_text().splitlines()
    if not (0 < int(ln) <= len(lines)): bad.append(r)
    for c in COLS: assert "\t" not in r[c] and "\n" not in r[c]
print("rows", len(rows), "bad", len(bad))
