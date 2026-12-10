"""Generate the per-command section of SIMULATION.md from sim/commands.log and sim/<id>.{out,err,rc}.
Repeated ids keep only the last run's output (earlier failed attempts are described in the narrative)."""
import json, os, re, sys
from collections import Counter

D = os.path.dirname(os.path.abspath(__file__))


def shape(o, depth=0, maxd=3):
    if isinstance(o, dict):
        return {k: shape(v, depth + 1, maxd) for k, v in o.items()} if depth < maxd else f"{{…{len(o)} keys}}"
    if isinstance(o, list):
        if not o:
            return []
        head = [shape(o[0], depth + 1, maxd)]
        return head + ([f"…(共 {len(o)} 项)"] if len(o) > 1 else [])
    if isinstance(o, str):
        return o[:90] + ("…" if len(o) > 90 else "")
    return o


def abbreviate(text, maxlines=45):
    text = text.strip()
    if not text:
        return ""
    try:
        data = json.loads(text)
        out = json.dumps(shape(data), ensure_ascii=False, indent=1)
    except Exception:
        out = text
    lines = out.splitlines()
    if len(lines) > maxlines:
        lines = lines[:maxlines] + [f"… (截断，原始共 {len(out.splitlines())} 行)"]
    out = "\n".join(lines)
    return out[:3500]


def main():
    entries = [l.rstrip("\n").split("\t", 1) for l in open(os.path.join(D, "commands.log")) if l.strip()]
    counts = Counter(e[0] for e in entries)
    seen = Counter()
    out = []
    for e in entries:
        if len(e) == 1:
            out.append(f"\n> 操作员动作：`{e[0]}`\n")
            continue
        sid, cmd = e
        seen[sid] += 1
        cmd = cmd.replace("<sim-root>/ws/tf-peptide-motif", "$W")
        out.append(f"\n#### `{sid}`" + (f"（第 {seen[sid]}/{counts[sid]} 次）" if counts[sid] > 1 else ""))
        out.append("```sh\n$ " + cmd + "\n```")
        if seen[sid] < counts[sid]:
            out.append("_本次输出已被后续同名重试覆盖；失败原因见上文“失败与绕行”。_")
            continue
        rc = open(os.path.join(D, sid + ".rc")).read().strip() if os.path.exists(os.path.join(D, sid + ".rc")) else "?"
        so = open(os.path.join(D, sid + ".out")).read() if os.path.exists(os.path.join(D, sid + ".out")) else ""
        se = open(os.path.join(D, sid + ".err")).read() if os.path.exists(os.path.join(D, sid + ".err")) else ""
        out.append(f"退出码：`{rc}`")
        a = abbreviate(so)
        if a:
            out.append("stdout（结构缩写）：\n```json\n" + a + "\n```")
        b = abbreviate(se, 20)
        if b:
            out.append("stderr：\n```\n" + b + "\n```")
    sys.stdout.write("\n".join(out) + "\n")


main()
