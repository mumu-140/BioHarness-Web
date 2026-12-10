# Usage: build_tsv.py [OUT_TSV]  (reads rows/*.txt next to this script; default output modules.tsv next to it).
import glob, re, csv, sys, collections, os
_HERE = os.path.dirname(os.path.abspath(__file__))
_OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(_HERE, "modules.tsv")
rows=[]
for f in sorted(glob.glob(os.path.join(_HERE, "rows", "*.txt"))):
    for i,line in enumerate(open(f,encoding="utf-8"),1):
        line=line.rstrip("\n")
        if not line.strip(): continue
        p=line.split("¦")
        if len(p)!=14:
            sys.exit(f"{f}:{i} has {len(p)} fields: {line[:120]}")
        rows.append(p)
hdr=["owner","component","parameter","kind","source_name","type","default","validation_or_range","scope","apply","consumed_at","settings_group","secret","notes"]
KINDS={"config_key","env","cli_flag","manifest_config","constant_hardcoded","call_input"}
SCOPES={"deployment_admin","hub","consumer","workspace","user","per_run","per_call"}
APPLY={"hot","restart","per_call","per_run"}
CMAP={"manager (bh-mod)":"integration:bh-mod","manager":"integration:bh-mod","contracts":"integration:contracts","contracts (CLI)":"integration:contracts","hub (bh-hub)":"integration:bh-hub","process-advisor":"integration:process-advisor","unified_http":"integration:unified_http","consumer_cli (bh)":"integration:bh","releases":"integration:bh-mod",
"memory-learn (curator)":"memory:curator","memory inbox curator":"memory:curator","memory-init":"memory:init","memory source registration":"memory:source-registration","memory evaluation":"memory:evaluation",
"literature CLI":"literature:cli","literature-pubmed CLI":"literature:cli","knowledge CLI":"knowledge:cli","firecrawl":"web-hub:firecrawl","model-api":"shared:model-api",
"bh-mod-swarm-legion oneclick installer":"bh-mod-swarm-legion:installer","bh-mod-bioharness-team-togospace runtime":"bh-mod-bioharness-team-togospace:runtime"}
FORCE_SHOULD={("memory:curator","curator TOML [api].api_key"),("memory:curator","curator request policy"),
("literature","pubmed config encoder_model"),("literature","pubmed_remote constants"),("workspace-hub","timeouts"),
("web-hub:firecrawl","firecrawl timeouts"),("knowledge","PDF layout subprocess timeout"),("bh-mod-swarm-legion:installer","oneclick_install.py flags"),
("integration:unified_http","JWKS refresh / max age"),("integration:bh-hub","consumer config body limit"),("document-parser","RPC limits"),
("scientific-review","evidence excerpt budget"),("project-governance","snapshot / preview caps"),("knowledge","existing-mode caps"),
("bh-mod-swarm-legion","options.api_retries")}
out=[]
for p in rows:
    d=dict(zip(hdr,p))
    d["component"]=CMAP.get(d["component"],d["component"])
    assert d["kind"] in KINDS, d
    assert d["scope"] in SCOPES, d
    if d["apply"]=="per_run": d["apply"]="per_call"   # normalize: per-invocation
    assert d["apply"] in {"hot","restart","per_call"}, d
    assert d["secret"] in {"yes","no"}, d
    n=d["notes"]; tags=[]
    blob=(n+" "+d["validation_or_range"]).upper()
    if re.search(r"\bCAPS?\b",n): tags.append("CAP")
    if re.search(r"\bLIMITS?\b",n): tags.append("LIMIT")
    if re.search(r"candidate configurable|candidate:|should become configurable|should be declared|candidate to make|— should become configurable|Candidate:|candidate operator-configurable|Consider surfacing|Hardcoded LIMITS; candidate",n,re.I) or "should become configurable" in n:
        tags.append("SHOULD_BE_CONFIGURABLE")
    if re.search(r"mismatch|NOT declared|not read by code|\bdead\b|unreferenced|\bstale vs|no in-repo caller|feature dormant|INLINE SECRET|diverges",n,re.I): tags.append("ISSUE")
    if (d["component"],d["parameter"]) in FORCE_SHOULD and "SHOULD_BE_CONFIGURABLE" not in tags: tags.append("SHOULD_BE_CONFIGURABLE")
    if tags: d["notes"]="["+",".join(dict.fromkeys(tags))+"] "+n
    out.append(d)
with open(_OUT,"w",encoding="utf-8",newline="") as fh:
    w=csv.writer(fh,delimiter="\t",lineterminator="\n",quoting=csv.QUOTE_MINIMAL)
    w.writerow(hdr)
    for d in out: w.writerow([d[h].replace("\t"," ") for h in hdr])
c=collections.Counter
print("rows",len(out))
print("by component",c(d["component"] for d in out).most_common())
print("by kind",c(d["kind"] for d in out))
print("by scope",c(d["scope"] for d in out))
print("by apply",c(d["apply"] for d in out))
print("by group",c(d["settings_group"] for d in out))
print("secret",c(d["secret"] for d in out))
tg=c()
for d in out:
    m=re.match(r"^\[([^\]]*)\]",d["notes"])
    if m: tg.update(m.group(1).split(","))
print("tags",tg)
