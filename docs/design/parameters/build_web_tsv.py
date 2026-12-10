# Usage: build_web_tsv.py [OUT_TSV]  (default: web.tsv next to this script).
# Rows are hand-curated against the Web repo; this script does not read the repo.
import csv, os, sys
_OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "web.tsv")
B="backend/bioharness_web/"
U="ui/client/src/"
H=U+"host/"
R=[]
def r(*a):
    assert len(a)==9, a
    R.append(a)
E="env only"
# ---------- env ----------
r("service_id","env","BIOHARNESS_WEB_SERVICE_ID","bioharness-web","service","GET /api/meta (service)",B+"settings.py:550; api.py:530; capabilities.py:605,652; runtime.py:258","Web","短标识，校验 _ID")
r("access_token","env","BIOHARNESS_WEB_ACCESS_TOKEN","(required, >=16 chars)","service","env only; login via POST /api/session",B+"settings.py:539,625; app.py:169,173,239","Web","浏览器只拿 HMAC 会话 cookie bhweb_session；诊断仅报 token_length_ok")
r("workspaces","env","BIOHARNESS_WEB_WORKSPACES","(required unless SCRATCH_ROOT set) JSON {id: path | {path|locator, evidence_roots, upload_root, history_only}}","service","GET /api/meta (workspaces, workspace_details)",B+"settings.py:596,652-737; settings.py:368 (settings.workspace)","Projects","Web 自持项目/工作区注册表；按 12-09 裁定项目身份与目录由 Projects 拥有 → Web 重复")
r("workspaces.*.evidence_roots","config_key","BIOHARNESS_WEB_WORKSPACES[id].evidence_roots","[] (workspace path always first)","workspace","env only",B+"settings.py:702-707; evidence.py (path_permitted)","Projects","证据预览可读根目录；与 Core 证据根/Projects Cell workdir 重叠")
r("workspaces.*.upload_root","config_key","BIOHARNESS_WEB_WORKSPACES[id].upload_root","None (uploads disabled)","workspace","GET /api/meta workspace_details.upload_enabled; GET /api/workspaces/{id}/inputs",B+"settings.py:708-724; inputs.py:150-160,172","Web","Web 写入研究输入目录 = 运行输入功能；可视化-only 后应移除或交 Projects")
r("workspaces.*.history_only","config_key","BIOHARNESS_WEB_WORKSPACES[id].history_only","false","workspace","GET /api/meta workspace_details.history_only",B+"settings.py:725; api.py:273","Web","仅允许续接已有 request（运行侧语义）")
r("workspaces.*.locator","config_key","BIOHARNESS_WEB_WORKSPACES[id].locator {node_id, canonical_path}","—","workspace","GET /api/meta workspace_details.display_name/location_status",B+"settings.py:676-699; settings.py:155 locator_id","Projects","Nexus 节点+规范路径导入的目录身份；Projects 拥有项目身份")
r("poll_interval_seconds","env","BIOHARNESS_WEB_POLL_INTERVAL_SECONDS","5 (>=1)","service","GET /api/meta poll_interval_seconds; SSE /api/workspaces/{id}/stream",B+"settings.py:554; api.py:543,1276; stream.py:76","Web","可视化轮询；Core 视图每 CORE_POLL_EVERY=3 次读一次")
r("evidence_preview_max_bytes","env","BIOHARNESS_WEB_EVIDENCE_PREVIEW_MAX_BYTES","131072 (>=4096)","service","GET /api/workspaces/{id}/evidence-preview",B+"settings.py:557; api.py:1079","Web","纯展示")
r("max_upload_bytes","env","BIOHARNESS_WEB_MAX_UPLOAD_BYTES","None","service","GET /api/workspaces/{id}/inputs (max_upload_bytes); UI bh-subagent-limit-max_upload_bytes",B+"settings.py:560,380; api.py:586; inputs.py:89,158","Web","只播种 SubagentLimits.max_upload_bytes 并在列表回显；POST inputs (api.py:1016) 不传入 → 不执行")
r("model.base_url","env","BIOHARNESS_WEB_MODEL_BASE_URL","None (runtime disabled)","service","GET /api/settings/models (provider env-default)",B+"settings.py:564-573; model_config.py:160-175; app.py:166","Modules","Web 自建 OpenAI-compatible 客户端，未用 Modules shared/model-api → 重复")
r("model.api_key","env","BIOHARNESS_WEB_MODEL_API_KEY","None","service","GET /api/settings/models (masked)",B+"settings.py:564-573; model_config.py:168; runtime.py:137 (scrub)","Modules","明文落盘到 model_config.json(0600)")
r("model.name","env","BIOHARNESS_WEB_MODEL_NAME","None","service","GET /api/meta runtime.model; GET /api/settings/models",B+"settings.py:564-573; api.py:525; model_config.py:169","Modules","三项须与 LEDGER 同时设置")
r("ledger_path","env","BIOHARNESS_WEB_LEDGER","None (runtime disabled)","service","env only",B+"settings.py:565,574,611; app.py:152; model_config.py:143","Web","运行账本 SQLite；同目录存 model_config.json；可视化-only 后归运行器(拟 Modules 无 UI runner)")
r("core_call_timeout_seconds","env","BIOHARNESS_WEB_CORE_CALL_TIMEOUT_SECONDS","None","service","GET/PUT /api/settings/models subagent_limits.core_call_timeout_seconds; UI bh-subagent-limit-core_call_timeout_seconds",B+"settings.py:577,609,377","Core","仅进 SubagentLimits，代码中无消费者（死设置）")
r("subagents_enabled","env","BIOHARNESS_WEB_SUBAGENTS_ENABLED","0","service","GET /api/meta runtime.subagents.*",B+"settings.py:581,603; api.py:556-561; runtime.py:544,1333; model_config.py:308","Web","运行器功能开关（拟迁出）")
r("subagent_tools","env","BIOHARNESS_WEB_SUBAGENT_TOOLS","{} JSON {server/tool: sha256}","service","env only",B+"settings.py:584,533-537; runtime.py:1383,1950","Modules","子代理工具白名单+指纹；工具身份属 Modules Hub")
r("subagent_efforts","env","BIOHARNESS_WEB_SUBAGENT_EFFORTS","{} JSON {endpoint|model: [low|high]}","service","GET /api/meta runtime.subagents.reasoning_efforts; available_models[].reasoning_efforts",B+"settings.py:587,524-531,440; model_config.py:307; runtime.py:548; api.py:529","Modules","模型能力元数据，应属 model-api")
r("model_windows","env","BIOHARNESS_WEB_MODEL_WINDOWS","{} JSON {endpoint|model: {input_tokens, shared_context_tokens, output_tokens, source}}","service","env only",B+"settings.py:590,495-500,443; runtime.py:1649,1699,1788","Modules","上下文窗口元数据→压缩决策；应属 model-api")
r("subagent_token_budget","env","BIOHARNESS_WEB_SUBAGENT_TOKEN_BUDGET","None","service","→ SubagentLimits.token_budget (API/UI)",B+"settings.py:607,372; subagents.py:358,369-371; runtime.py:902","Web","仅软观测 record_only")
r("subagent_timeout_seconds","env","BIOHARNESS_WEB_SUBAGENT_TIMEOUT_SECONDS","None","service","→ SubagentLimits.timeout_seconds (API/UI)",B+"settings.py:608,373","Web","无消费者（死设置）")
r("mcp_servers","env","BIOHARNESS_WEB_MCP_SERVERS","{} JSON {name: [argv]} ({workspace} 占位)","service","GET /api/meta runtime.module_tool_servers; capabilities probe",B+"settings.py:612,740; settings.py:421-428; runtime.py:1213; capabilities.py:89","Modules","Web 直接起 stdio MCP；配置 Hub 时被 managed_stdio_servers 隐藏")
r("module_hubs","env","BIOHARNESS_WEB_MODULE_HUBS","{} JSON {workspace_id: {url, token_file[, manager_workspace_id, management_token_file]}}","workspace","GET /api/workspaces/{id}/modules/manager",B+"settings.py:613,778; settings.py:386-389; api.py:793","Modules","仅 127.0.0.1:/mcp；token 文件须 0600 且在研究根外")
r("default_module_hub","env","BIOHARNESS_WEB_DEFAULT_MODULE_HUB","None JSON {url, token_file, manager_workspace_id, management_token_file, node_id}","service","GET /api/workspaces/{id}/modules/manager",B+"settings.py:614,803; settings.py:390-395; api.py:787","Modules","共享 Hub profile，execution_path=工作区目录")
r("managed_stdio_servers","env","BIOHARNESS_WEB_MANAGED_STDIO_SERVERS","'' (csv)","service","env only",B+"settings.py:620,513-515,427","Modules","被 Hub 取代的 stdio 名称")
r("scratch_root","env","BIOHARNESS_WEB_SCRATCH_ROOT","None (ordinary chat off)","service","GET /api/meta ordinary_chat.route=~chat",B+"settings.py:593,397-419,486-494; api.py:220,532,573,786","Web","普通对话临时目录（运行功能）")
r("local_node_id","env","BIOHARNESS_WEB_LOCAL_NODE_ID","None (node_[32hex])","service","env only",B+"settings.py:594,457; project_directories.py:123,216","Projects","Nexus 本地节点身份；定义方不在本仓库，归属待核")
r("import_roots","env","BIOHARNESS_WEB_IMPORT_ROOTS","{} JSON {name: abs dir}","service","GET /api/workspace-directories/roots|candidates; POST .../import|create",B+"settings.py:595,821; project_directories.py:45,138,156; app.py:160,191","Projects","新建/导入项目目录 = Projects 职能（12-09 裁定）→ Web 重复")
r("local_manager_file","env","BIOHARNESS_WEB_LOCAL_MANAGER_FILE","None","service","GET/POST /api/local-modules*",B+"settings.py:618; local_manager.py:87,104,354,386","Modules","bh-mod 目标白名单；仅 loopback")
r("local_manager_operator_token_file","env","BIOHARNESS_WEB_LOCAL_MANAGER_OPERATOR_TOKEN_FILE","None","service","env only (header for /api/local-modules)",B+"settings.py:619; local_manager.py:97-100","Modules","须与 access_token 不同")
r("tool_env_passthrough","env","BIOHARNESS_WEB_TOOL_ENV","'' (csv)","service","env only",B+"settings.py:622,450-456; app.py:156; capabilities.py:112; runtime.py:1227,2024","Modules","禁止 BIOHARNESS_STATE/WORKSPACE/CONFIG 与 BIOHARNESS_WEB_*")
r("core_cli","env","BIOHARNESS_WEB_CORE_CLI","bioharness-host","service","GET /api/meta tools.core",B+"settings.py:626; api.py:544; app.py:157; capabilities.py:414,573; core.py:75,97; sources.py:263","Core","")
r("governance_cli","env","BIOHARNESS_WEB_GOVERNANCE_CLI","bioharness-governance","service","GET /api/meta tools.project-governance",B+"settings.py:627; api.py:545; sources.py:270; capabilities.py:553,574","Modules","Governance tree/context/routes 已裁定退役")
r("literature_cli","env","BIOHARNESS_WEB_LITERATURE_CLI","bioharness-literature","service","GET /api/workspaces/{id}/domain-modules; POST .../modules/literature/run",B+"settings.py:628; domain_modules.py:332,823,834; capabilities.py:575","Modules","Web 直接执行模块 CLI")
r("paperseek_cli","env","BIOHARNESS_WEB_PAPERSEEK_CLI","paperseek","service","GET .../domain-modules",B+"settings.py:629; domain_modules.py:334,830; capabilities.py:569","Modules","")
r("papersearch_cli","env","BIOHARNESS_WEB_PAPERSEARCH_CLI","paper-search","service","GET .../domain-modules",B+"settings.py:630; domain_modules.py:335,838; capabilities.py:570","Modules","")
r("statistics_cli","env","BIOHARNESS_WEB_STATISTICS_CLI","bioharness-statistics-report-binding","service","POST .../modules/statistics/report-binding",B+"settings.py:631; domain_modules.py:338,1050,1059; capabilities.py:576","Modules","")
r("protein_cli","env","BIOHARNESS_WEB_PROTEIN_CLI","bioharness-protein-methods","service","POST .../modules/protein/run",B+"settings.py:632; domain_modules.py:353,1230; capabilities.py:577","Modules","")
r("host","env","BIOHARNESS_WEB_HOST","127.0.0.1","service","env only",B+"settings.py:633; __main__.py:13; local_manager.py:89","Web","")
r("port","env","BIOHARNESS_WEB_PORT","8080","service","env only",B+"settings.py:634; __main__.py:13","Web","")
r("static_dir","env","BIOHARNESS_WEB_STATIC_DIR","'' (no SPA served)","service","env only",B+"app.py:136","Web","不经 Settings；直接读 os.environ")
r("modules_root","env","BIOHARNESS_MODULES_ROOT","~/.local/share/bioharness-modules","service","env only",B+"domain_modules.py:64","Modules","Web 读取 Modules 安装目录的 release 元数据 → 越界读 Modules 私有布局")
r("advisor_bindings","env","BIOHARNESS_ADVISOR_BINDINGS","(unset)","service","env only",B+"cli.py:25,128-130","Core","仅透传给 core_cli 子进程（旧 0.6.7/0.7.x advisor 桥）")
# ---------- code-only Settings fields ----------
for name,line,cons,owner,note in [
 ("tool_timeout_seconds","320","settings.py:376; app.py:155 (CliRunner, non-binding); capabilities.py:111,141,416,461; module_bindings.py:468; sources.py:269","Web","无 env 映射；经 limits 读取，cli.py:79 注明数值不强制"),
 ("core_read_timeout_seconds","343","settings.py:378","Core","无 env；无消费者"),
 ("module_tool_timeout_seconds","344","settings.py:379; capabilities.py:182,226,233; runtime.py:2023","Modules","无 env；传给 mcp_tools.call_tool timeout"),
 ("max_model_turns_per_run","345","runtime.py:39,604","Web","无 env；→ max_parent_turns 软阈值 SOFT_TURN_THRESHOLD_OBSERVED"),
 ("model_context_chars","347","settings.py:375; runtime.py:40","Web","无 env；→ parent_context_chars"),
]:
    r(name,"config_key","Settings."+name+" (dataclass field, no env)","None","service","GET /api/meta runtime.strategies[] (max_turns/context_chars) / limits",B+"settings.py:"+line+"; "+cons,owner,note)
# ---------- model_config.json / API ----------
MC="GET/PUT /api/settings/models"
r("providers[]","api_setting","model_config.json providers[] {id,name,protocol,base_url,api_key,models[],enabled,source}","seed: env-default provider if MODEL_* set; else []",
  "service (persisted <ledger dir>/model_config.json, 0600)",MC+"; POST /api/settings/models/reset; UI bh-provider-tab-*, bh-add-provider-btn",
  B+"model_config.py:73-82,405-446; resolve 313-403; runtime reconfigure model_config.py:547,568","Modules","仅 openai-compatible 可运行；anthropic/gemini 仅保留禁用记录；与 shared/model-api 重复")
r("providers[].api_key","api_setting","model_config.json providers[].api_key (+clear_api_key)","''","service",MC+" (masked api_key_masked/has_api_key); UI bh-provider-api-key-input, bh-provider-masked-key",B+"model_config.py:428-433,64","Modules","服务器端明文 0600")
r("providers[].models","api_setting","model_config.json providers[].models[]","[]","service",MC+"; POST /api/settings/models/fetch-models; UI bh-fetch-models-btn, bh-discovered-models",B+"model_config.py:434,472-525,342","Modules","/models 发现无超时；models 列表即按次覆盖白名单")
r("presets","constant_hardcoded","PROVIDER_PRESETS","magpie(127.0.0.1:3425/v1), openai, deepseek, ollama","service","GET /api/settings/models presets",B+"model_config.py:28-57,276","Modules","硬编码服务商预设")
r("slots.chat.provider_id / model","api_setting","model_config.json slots.chat","env-default / MODEL_NAME","service",MC+"; UI bh-chat-slot-provider, bh-chat-slot-model, bh-models-active-chat",B+"model_config.py:85-89,362-384,545-548","Modules","保存即热重载 runtime.model")
r("slots.chat.temperature","api_setting","model_config.json slots.chat.temperature","None (0..2)","service",MC+" (UI 无控件)",B+"model_config.py:89,359,383; provider.py:249-250","Modules","UI 不暴露，仅 API")
r("slots.vision","api_setting","model_config.json slots.vision {provider_id, model, image_size}","{null,'','1024x1024'}","service",MC+" (UI 仅保留默认值，无控件)",B+"model_config.py:92-96,182","Modules","存储但后端无消费者（死配置）")
r("slots.speech","api_setting","model_config.json slots.speech {provider_id, asr_model, tts_model, voice}","{null,'','','alloy'}","service",MC+" (UI 无控件)",B+"model_config.py:99-104,183","Modules","无消费者（死配置）")
r("slots.embedding","api_setting","model_config.json slots.embedding {provider_id, model, dimensions}","{null,'',null}","service",MC+" (UI 无控件)",B+"model_config.py:107-111,184","Modules","无消费者（死配置）")
r("legacy_resource_limits","api_setting","model_config.json legacy_resource_limits","(v1 store only)","service","GET /api/settings/models",B+"model_config.py:198-201,275","Web","旧硬配额只读回显、不执行")
# SubagentLimits
SL=B+"settings.py:28-71"
lim=[
("max_concurrency","None","—","Web","无消费者"),
("max_children","None","subagents.py:359","Web","软观测 children_started"),
("max_requests","None","runtime.py:902; subagents.py:357,369","Web","软观测 model_requests"),
("max_child_turns","None","runtime.py:1519-1522","Web","超出仅发 notice"),
("max_parent_turns","None (seed max_model_turns_per_run)","runtime.py:604","Web","SOFT_TURN_THRESHOLD_OBSERVED"),
("token_budget","None (seed SUBAGENT_TOKEN_BUDGET)","runtime.py:902; subagents.py:358,369-371","Web","软观测 over_budget_tokens"),
("timeout_seconds","None (seed SUBAGENT_TIMEOUT_SECONDS)","—","Web","无消费者"),
("child_output_tokens","None","—","Web","无消费者"),
("parent_output_tokens","None","—","Web","无消费者"),
("child_context_chars","None","—","Web","无消费者"),
("max_child_tool_calls_per_turn","None","—","Web","无消费者"),
("parent_reserve_requests","None","—","Web","无消费者"),
("parent_reserve_percent","None","—","Web","无消费者"),
("context_compaction_tokens","500000","runtime.py:979,984,1132,1135,1527,1533","Web","唯一真正生效的上下文策略：触发 SummarizingCompaction（provider.py）"),
("context_compaction_keep_tokens","None","runtime.py:985,1136,1534","Web","压缩保留量"),
("parent_context_chars","None (seed model_context_chars)","runtime.py:607","Web","进入 budget.context_chars"),
("tool_timeout_seconds","None (seed Settings.tool_timeout_seconds)","capabilities.py:111,141,416,461,550; module_bindings.py:468; sources.py:269","Web","Hub/Manager HTTP 与 MCP list_tools 超时"),
("core_call_timeout_seconds","None (seed env)","—","Core","无消费者"),
("core_read_timeout_seconds","None","—","Core","无消费者"),
("module_tool_timeout_seconds","None","capabilities.py:182,226,233; runtime.py:2023","Modules","MCP call_tool timeout"),
("cli_output_bytes","None","capabilities.py:550; sources.py:269","Web","Hub read_json_object max_bytes"),
("cli_concurrency","None","—","Web","无消费者"),
("max_message_chars","None","—","Web","无消费者"),
("max_attachments","None","—","Web","无消费者（常量 MAX_ATTACHMENTS_PER_MESSAGE 也未用）"),
("max_upload_bytes","None (seed env)","api.py:586 → inputs.py:89","Web","仅回显"),
("max_listed_files","None","—","Web","无消费者"),
("table_max_columns","None","—","Web","无消费者"),
("table_max_cell_chars","None","—","Web","无消费者"),
("report_max_chars","None","—","Core","无消费者；报告结构属 Core/子代理报告"),
("report_item_max_chars","None","—","Core","无消费者"),
("report_max_findings","None","—","Core","无消费者"),
("report_max_evidence_refs","None","—","Core","无消费者"),
("report_max_counterevidence","None","—","Core","无消费者"),
("report_max_limitations","None","—","Core","无消费者"),
("report_max_unresolved_questions","None","—","Core","无消费者"),
]
for k,d,c,o,n in lim:
    r("subagent_limits."+k,"api_setting","SubagentLimits."+k+" (model_config.json subagent_limits)",d,
      "service default; per-request ContextVar active_resource_limits (app.py:221, runtime.py:626)",
      MC+" subagent_limits (+subagent_limits_schema); UI bh-subagent-limit-"+k,
      SL+"; "+(B+c if c!="—" else "no consumer"),o,n+"；全部为软观测，不截断/取消")
# per-run API
RUN="POST /api/workspaces/{ws}/conversations ; POST .../conversations/{cid}/runs"
r("model_override","api_setting","NewConversation/NewRun.model_override {provider_id, model}","None (chat slot)","per-run",RUN+"; UI bh-quick-model-select",B+"api.py:62-65,283-294,399-410; model_config.py:313","Modules","须在 provider.models 白名单内")
r("strategy","api_setting","NewConversation/NewRun.strategy","standard (concise/thorough 兼容别名)","per-run",RUN+"; GET /api/meta runtime.strategies; UI bh-strategy-select",B+"api.py:91,99; runtime.py:29-54","Web","三者执行语义相同；仅 standard 被公告")
r("subagents.mode","api_setting","RunSubagents.mode","off (meta default_mode auto if enabled)","per-run",RUN+"; UI bh-subagents-trigger",B+"api.py:68-73,221-235; runtime.py:543","Web","off|on|auto")
r("subagents.model_override","api_setting","RunSubagents.model_override","None (inherit parent)","per-run",RUN+"; UI 子模型 select (bh-subagents-trigger popover)",B+"api.py:248-254","Modules","")
r("subagents.reasoning_effort","api_setting","RunSubagents.reasoning_effort","inherit","per-run",RUN+"; UI 推理强度 select",B+"api.py:71,255-259; runtime.py:547,612-617; provider.py:251","Modules","inherit|default|low|high（须 SUBAGENT_EFFORTS 核准）")
r("subagents.preferred_role_ids","api_setting","RunSubagents.preferred_role_ids","[]","per-run",RUN+"; UI bh-role-{id}",B+"api.py:72,244; runtime.py:593-597; subagents.py:22-35","Web","ROLE_PRESETS: evidence-auditor / method-checker / critical-reviewer")
r("scope","api_setting","NewConversation.scope {id, create, parent_id, related_request_ids}","None","per-request",RUN.split(' ;')[0]+"; UI BioHarnessScopePicker",B+"api.py:52-59,310","Core","Core 校验；Governance scope 已裁定退役、Projects 接管组织")
r("attachments","api_setting","NewConversation/NewRun.attachments[] {path, sha256, name, bytes}","None","per-run",RUN+"; UI bh-attached-inputs, bh-ref-input-*",B+"api.py:76-81,296-304,413-424; inputs.py:329,387; runtime.py:746-760","Web","运行输入；摘录预算见 MAX_ATTACHMENT_* 常量")
r("memory.recall.mode/limit","api_setting","MemoryRecallBody.mode / limit","FAST / 10 (1..32)","per-call","POST /api/workspaces/{ws}/memory/recall; UI bh-memory-mode-*, bh-memory-recall-form",B+"api.py:110-116,647-680; capabilities.py:154","Modules","DEEP 未实现")
r("memory.expand.detail","api_setting","MemoryExpandBody.detail","T2","per-call","POST .../memory/expand; UI bh-memory-expand-t1/t2/t3-*",B+"api.py:119-124,682-705","Modules","")
r("memory.report_use / propose","api_setting","MemoryReportUseBody / MemoryProposeBody","—","per-call","POST .../memory/report-use, .../memory/propose; UI bh-memory-use-*, bh-memory-propose-submit",B+"api.py:127-134,186-196,707-777","Modules","写操作（Memory 候选/使用反馈）")
r("literature.run params","api_setting","LiteratureRunBody {operation, source, maximum, iterations, lanes, save_output}","source=openalex, maximum=10, iterations=3, lanes=true, save_output=true","per-call","POST .../modules/literature/run; UI bh-lit-search-btn, bh-lit-provider-*",B+"api.py:143-155,904-931; domain_modules.py:762","Modules","Web 直接执行模块")
r("literature.inspect paging","api_setting","LiteratureInspectBody.offset/limit","0 / 25 (UI sends 10)","per-call","POST .../modules/literature/inspect; UI bh-lit-inspect-btn",B+"api.py:137-140,834-903; domain_modules.py:577-636",  "Web","读已保存产物，可视化")
r("statistics.report_binding params","api_setting","StatisticsReportBindingBody {action, records_path, template_path, report_path, save_output}","action=inspect, save_output=true","per-call","POST .../modules/statistics/report-binding; UI bh-stat-*",B+"api.py:158-166,933-957; domain_modules.py:954","Modules","")
r("protein.run params","api_setting","ProteinRunBody {operation, input_path, reference_path, mapping_path, mode, verify_files, model_index, save_output}","verify_files=false, save_output=true","per-call","POST .../modules/protein/run; UI bh-protein-*",B+"api.py:169-184,959-986; domain_modules.py:1203","Modules","")
r("capabilities.probe_mcp / doc_*","api_setting","GET capabilities query: probe_mcp, doc_contract/guide/status/findings_index, scope_id, request_id","probe_mcp=false","per-call","GET /api/workspaces/{ws}/capabilities; UI bh-cap-probe-btn, bh-doc-role-*",B+"api.py:588-623; capabilities.py:391","Web","只读")
r("invocations paging","api_setting","GET invocations ?before&limit","limit=50 (1..100); UI 25","per-call","GET .../conversations/{cid}/invocations",B+"api.py:365-373; "+H.replace(B,"")+"scientificViews.ts:42","Web","只读")
r("evidence-table paging","api_setting","GET evidence-table ?offset&limit","0 / 100","per-call","GET /api/workspaces/{ws}/evidence-table",B+"api.py:1221-1259","Web","只读")
r("views paging","api_setting","GET views/{view} ?offset&limit&include_descendants...","limit=None","per-call","GET /api/workspaces/{ws}/views/{view}",B+"api.py:1024-1052; sources.py:29-45","Web","Core/Governance 视图投影")
r("local manager action","api_setting","Action {operation enable|disable|unbind|uninstall, installation, instance, revision, consumer, generation, confirmed}","—","per-call","POST /api/local-modules/{target}/action; UI bh-local-manager, bh-local-release-*",B+"local_manager.py:54-61,401","Modules","模块生命周期写操作")
r("project directory import/create","api_setting","ProjectDirectorySelection {root_id, directory_name}","—","per-call","POST /api/workspace-directories/import|create; UI BioHarnessProjectDirectoryPicker",B+"api.py:469-513; project_directories.py:149","Projects","Projects 职能：已有目录初始化/新建目录")
# ---------- constants ----------
C=[
("MIN_TOKEN_LENGTH","16","settings.py:22,292,300,539","Web",""),
("CHAT_ROUTE","~chat","settings.py:23","Web",""),
("SUBAGENT_EFFORT_LEVELS","('low','high')","settings.py:25,529; provider.py:28,303","Modules",""),
("_FORBIDDEN_TOOL_ENV","BIOHARNESS_STATE/WORKSPACE/CONFIG","settings.py:93,450","Core",""),
("SESSION_COOKIE","bhweb_session","app.py:27,175,242","Web","httponly, samesite=strict"),
("_REAP_SECONDS","5.0","cli.py:20,57","Web","被取消子进程回收等待"),
("_CHILD_ENV","PATH,HOME,USER,LOGNAME,LANG,LANGUAGE,TMPDIR,TZ (+LC_*)","cli.py:19,24","Web",""),
("_MAX_SKILL_BYTES","32768","capabilities.py:25,347","Web","SKILL.md 预览截断"),
("_MAX_DOC_SCAN","40","capabilities.py:26,386","Web",""),
("HASH_LIMIT_BYTES","64 MiB","evidence.py:28","Web","已定义未引用"),
("MAX_CONTENT_RANGE_BYTES","8 MiB","evidence.py:174,251","Web","evidence-content Range 单块上限"),
("TABLE_PARSE_LIMIT_BYTES","16 MiB","evidence.py:175","Web","已定义未引用"),
("TABLE_MAX_COLUMNS","200","evidence.py:176","Web","已定义未引用"),
("TABLE_MAX_CELL_CHARS","4096","evidence.py:177","Web","已定义未引用"),
("ALLOWED_UPLOAD_EXTENSIONS","(frozenset)","inputs.py:23,67,127,159,494; api.py:577","Web",""),
("DEFAULT_MAX_UPLOAD_BYTES","20 MiB","inputs.py:29","Web","已定义未引用"),
("MAX_LISTED_FILES","100","inputs.py:30","Web","已定义未引用"),
("MAX_ATTACHMENTS_PER_MESSAGE","12","inputs.py:260","Web","已定义未引用"),
("MAX_ATTACHMENT_EXCERPT_CHARS","8000","inputs.py:268,391,428; runtime.py:750","Web","附件给模型的摘录"),
("MAX_ATTACHMENT_TOTAL_CHARS","16000 (resume 无新附件时 6000 字面量)","inputs.py:269; runtime.py:749","Web",""),
("MAX_EVENT_CHARS","60000","ledger.py:95","Web","已定义未引用"),
("MAX_RESULT_CHARS","60000","mcp_tools.py:24","Modules","已定义未引用"),
("MAX_CHILD_RESULT_CHARS","6000","subagents.py:62","Web","已定义未引用"),
("MAX_RECORDED_TOOL_PAGE_CHARS","16000","subagents.py:63,206; runtime.py:371","Web","传输分页"),
("SUBSCRIBER_QUEUE","2000","runtime.py:88,197","Web","SSE 订阅队列"),
("CORE_OPEN_LISTING","20","sources.py:42,193-196","Core","Core 开放 request 列表上限的镜像"),
("_CACHE_ENTRIES","64","sources.py:45,244","Web",""),
("CORE_POLL_EVERY","3","stream.py:24,76","Web",""),
("ROLE_PRESETS","3 roles","subagents.py:22-35; runtime.py:595","Web",""),
("MUTATING / MODEL_TOOLS","science_begin/plan/submit/deliver; science_now/plan/submit/deliver","core.py:21,23","Core","Core 工具名硬编码"),
("PREAMBLE / CHILD_INSTRUCTIONS","(system prompts)","runtime.py:57; subagents.py:376-394","Core","Web 内置给模型的系统提示（运行器职责）"),
]
for n,d,c,o,note in C:
    r(n,"constant_hardcoded",n,d,"service","—",B+c,o,note)
# ---------- UI ----------
r("settings dialog tab requested","ui_setting","settingsRequestedTabAtom (jotai, memory)","null","browser session","Settings dialog deep-link (bh-sidebar-models-btn, bh-header-models-btn)",H+"workspace.tsx:14; "+U+"components/Nav/Settings/Dialog.tsx:34-41","Web","")
for tid,lab,file,line,owner,note in [
 ("bioharness-models","Settings › 模型 tab (bh-models-settings)","BioHarnessModelsSettings.tsx","1-704","Modules","服务商/槽位/高级资源阈值(bh-subagent-limits)；保存 bh-save-models-btn，重置 bh-reset-models-btn"),
 ("bioharness-skills","Settings › 技能 tab (bh-settings-skills-panel)","BioHarnessCapabilitiesSettings.tsx","34-107","Web","只读：GET capabilities"),
 ("bioharness-memory","Settings › 记忆 tab (bh-settings-memory-panel)","BioHarnessCapabilitiesSettings.tsx","108-173","Modules","只读：GET memory/status"),
 ("bioharness-modules","Settings › 模块 tab (bh-settings-modules-panel, bh-local-manager)","BioHarnessCapabilitiesSettings.tsx","174-177 → BioHarnessLocalManagerSettings.tsx / BioHarnessModuleManagerSettings.tsx","Modules","ModuleManager 只读投影；LocalManager 有 enable/disable/unbind/uninstall 写操作"),
 ("bioharness-diagnostics","Settings › 诊断 tab (bh-settings-diagnostics-panel)","BioHarnessCapabilitiesSettings.tsx","178-322","Web","bh-diagnostics-refresh/copy/download-btn, bh-diagnostics-json"),
]:
    r(tid,"ui_setting","registry bioHarnessEntries id="+tid,"—","server (via API)",lab,U+"components/Nav/Settings/registry.tsx (bioHarnessEntries 908-950); "+H+file+":"+line,owner,note)
r("composer quick model","ui_setting","Composer model select","chat slot","per-run (component state)","Composer bh-quick-model-select",H+"BioHarnessComposer.tsx:399","Modules","→ model_override")
r("composer strategy","ui_setting","Composer strategy select","standard","per-run","Composer bh-strategy-select",H+"BioHarnessComposer.tsx:437","Web","→ strategy")
r("composer subagents","ui_setting","Composer subagents popover (mode / 子模型 / effort / roles)","auto if enabled else off","per-run","Composer bh-subagents-trigger, bh-role-{id}",H+"BioHarnessComposer.tsx:461-575","Web","→ RunSubagents")
r("composer drafts/continuation","ui_setting","sessionStorage DRAFT_PREFIX/CONT_PREFIX","—","browser tab","(implicit)",H+"workspace.tsx:102-184","Web","运行输入草稿")
r("query staleTime","constant_hardcoded","react-query staleTime (5s/10s/15s/30s/0)","various","browser","—",H+"scientificViews.ts:46,103; BioHarnessChatRoute.tsx:118-174; BioHarnessEvidenceRoute.tsx:227-321 等","Web","")
r("MAX_VIEWPORTS","constant_hardcoded","MAX_VIEWPORTS","32","browser","plan canvas viewport memory",H+"canvasViewport.ts:15","Web","")
# retained donor LibreChat entries
donor=[("theme",84),("language",100),("fontSize",108),("uiScale",116),("maximizeChatSpace",149),("centerFormOnLanding",160),("showLia",171),("showScrollButton",186),("mobileDrawerStrip",197),("chatTitleInTab",210),("unseenTabBadge",219),("replyNotifications",232),("replyNotificationSound",252),("keepScreenAwake",273),("adminPanel",285),("enterToSend",296),("saveDrafts",317),("plusCommand",374),("slashCommand",386),("enableUserMsgMarkdown",399),("collapseLongUserMessages",410),("latexParsing",431),("smoothStreaming",454),("copyRichText",467),("autoExpandTools",480),("newChatSwitchToHistory",492),("autoScroll",503),("advancedPrompts",546),("alwaysMakeProd",554),("autoSendPrompts",565),("langfuseConnection",775),("about",897)]
for i,l in donor:
    tab="General" if l<296 else ("Chat" if l<575 else ("Langfuse" if i=="langfuseConnection" else "About"))
    r("librechat."+i,"ui_setting","LibreChat registry id="+i,"LibreChat default","browser (recoil/localStorage or cookie)","Settings › "+tab,U+"components/Nav/Settings/registry.tsx:"+str(l),"Web","LibreChat 原生保留项；部分 show() 依赖 donor ctx，宿主下可能不显示（未逐项实测）")
r("librechat.excluded","ui_setting","HOST_UNAVAILABLE_TABS (Speech/Data/Account) + HOST_UNAVAILABLE_SETTING_IDS (13 ids)","hidden","—","not shown",U+"components/Nav/Settings/types.ts:120-124; registry.tsx:952-976","Web","duringRunDefaultAction, clientImageResize, pasteLongTextAsFile, saveBadgesState, atCommand, usernameDisplay, showThinking, modularChat, defaultTemporaryChat, forkSettings, chatDirection, clockFormat, weekStart")
hdr=["parameter","kind","source_name","default","scope","where_exposed","consumed_at","owner_of_truth","notes"]
with open(_OUT,"w",newline="") as f:
    w=csv.writer(f,delimiter="\t",lineterminator="\n",quoting=csv.QUOTE_MINIMAL)
    w.writerow(hdr)
    for row in R:
        assert all("\t" not in x and "\n" not in x for x in row)
        w.writerow(row)
import collections
print(len(R), collections.Counter(x[1] for x in R), collections.Counter(x[7] for x in R))
