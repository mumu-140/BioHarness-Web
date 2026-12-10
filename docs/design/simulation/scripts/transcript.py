"""Build, check or render simulation/transcript.jsonl.

  python transcript.py build  <raw-dir> [--sim-root PATH] > transcript.jsonl
      Consolidate a raw run directory (r.sh output: <step>.{out,err,rc}, commands.log,
      plus the extra JSON/stderr files written by mcpcall.py and runner_spike.py) into one
      JSON line per step. --sim-root replaces that absolute path by "<sim-root>"; the
      recorded sha256 is of the stored (sanitised) text, which for the committed run equals
      the original file bytes because those files were already sanitised.
  python transcript.py check  [transcript.jsonl]
      Recompute every sha256 from the stored text and report mismatches.
  python transcript.py render [transcript.jsonl]
      Print the per-step Markdown log (structure-abbreviated JSON) formerly kept in
      simulation.md section 4.

Record fields: step, kind (command | operator_action | artifact), command (last attempt,
from commands.log; null when the call was not wrapped by r.sh), attempts (all commands.log
lines for the step, in order; only the last attempt's output survives), log_lines (1-based
commands.log line numbers), rc, stdout, stderr, content (artifact files), files
({original file name: {"sha256", "bytes"}}), note.
"""
import hashlib
import json
import os
import re
import sys
from collections import OrderedDict

NOTES = {
    "02e-discover-lib": "Projects library ProjectStore.discover([...]) in a Python session (multi-root).",
    "07l-hub": "scripts/mcpcall.py over stdio bh-hub; its JSON outputs are the 07l-hub.* artifact steps.",
    "07m-mgmt-status": "curl GET /management/v1/status on the HTTP Hub (management token).",
    "07m-mgmt-probe": "curl GET /management/v1/probe on the HTTP Hub (management token).",
    "07m-mgmt-cli-bindings": "curl GET /management/v1/cli-bindings on the HTTP Hub (management token).",
    "07m-mgmt-core-config": "curl GET /management/v1/core-config on the HTTP Hub (management token).",
    "13g-graph-lib": "Projects library ProjectStore.cell_graph() in a Python session.",
    "13h-derived-edges": "Edges derived by hand from `cell list` record_refs during the design study. "
                         "This derivation re-implements Projects edge semantics and is NOT a Web workaround (gaps.tsv G42).",
    "14d-read-record-lib": "Projects library ProjectStore.read_record(ref) in a Python session.",
    "14h-now-delivered-full": "bioharness-host now <request_id> after delivery, full JSON kept.",
    "16d-mgmt-status-after-apply": "curl GET /management/v1/status after set-enabled and apply.",
    "17a-runner-spike": "scripts/runner_spike.py (pydantic-ai FunctionModel + Core MCP + Hub MCP); events in step 17a-runner-spike-events.",
    "19-latency": "Timing loop over owner CLIs and the Projects library.",
}


def sha(b):
    return hashlib.sha256(b).hexdigest()


def order_key(step):
    m = re.match(r"(\d+)([a-z]*)(\d*)", step)
    return (int(m.group(1)), m.group(2), int(m.group(3) or 0), step) if m else (999, step, 0, step)


def build(raw, sim_root=None):
    def text(name):
        b = open(os.path.join(raw, name), "rb").read()
        t = b.decode("utf-8")
        if sim_root:
            t = t.replace(sim_root, "<sim-root>")
        return t

    recs = OrderedDict()
    log = []
    if os.path.exists(os.path.join(raw, "commands.log")):
        log = [l.rstrip("\n") for l in text("commands.log").splitlines(True)]
    op_n = 0
    for n, line in enumerate(log, 1):
        if not line.strip():
            continue
        parts = line.split("\t", 1)
        if len(parts) == 1:
            op_n += 1
            prev = next((r for r in reversed(recs.values()) if r["kind"] == "command"), None)
            recs[f"operator-action-{op_n}"] = {"step": f"operator-action-{op_n}", "kind": "operator_action",
                                              "command": parts[0], "log_lines": [n],
                                              "after_step": prev["step"] if prev else None}
            continue
        sid, cmd = parts
        r = recs.setdefault(sid, {"step": sid, "kind": "command", "attempts": [], "log_lines": []})
        r["attempts"].append(cmd)
        r["log_lines"].append(n)
        r["command"] = cmd
    for name in sorted(os.listdir(raw)):
        p = os.path.join(raw, name)
        if not os.path.isfile(p) or name in ("commands.log",):
            continue
        m = re.match(r"(.+)\.(out|err|rc|stderr)$", name)
        if m:
            sid, ext = m.group(1), m.group(2)
            r = recs.setdefault(sid, {"step": sid, "kind": "command", "command": None})
            t = text(name)
            if ext == "rc":
                r["rc"] = int(t.strip())
            else:
                r["stdout" if ext == "out" else "stderr"] = t
        elif name.endswith(".json"):
            sid = name[:-5]
            r = recs.setdefault(sid, {"step": sid, "kind": "artifact"})
            r["content"] = text(name)
        else:
            continue
        r.setdefault("files", {})[name] = {"sha256": sha(text(name).encode("utf-8")), "bytes": len(text(name).encode("utf-8"))}
    out = []
    for r in recs.values():
        if r["step"] in NOTES:
            r["note"] = NOTES[r["step"]]
        if r["kind"] == "command":
            for k in ("rc", "stdout", "stderr"):
                r.setdefault(k, None)
        out.append(r)
    out.sort(key=lambda r: order_key(r.get("after_step") or r["step"]) + ((1,) if r.get("after_step") else (0,)))
    field_order = ["step", "kind", "command", "attempts", "log_lines", "after_step", "rc", "stdout", "stderr",
                   "content", "files", "note"]
    for r in out:
        sys.stdout.write(json.dumps({k: r[k] for k in field_order if k in r}, ensure_ascii=False) + "\n")


def load(path):
    return [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]


def check(path):
    bad = 0
    for r in load(path):
        for name, meta in r.get("files", {}).items():
            ext = name.rsplit(".", 1)[-1]
            if ext == "rc":
                data = f"{r['rc']}\n"
            elif ext == "out":
                data = r["stdout"]
            elif ext in ("err", "stderr"):
                data = r["stderr"]
            else:
                data = r["content"]
            if sha(data.encode("utf-8")) != meta["sha256"]:
                bad += 1
                print(f"MISMATCH {r['step']} {name}")
    print(f"checked {sum(len(r.get('files', {})) for r in load(path))} files, {bad} mismatches")
    return bad


def shape(o, depth=0, maxd=3):
    if isinstance(o, dict):
        return {k: shape(v, depth + 1, maxd) for k, v in o.items()} if depth < maxd else f"{{…{len(o)} keys}}"
    if isinstance(o, list):
        if not o:
            return []
        return [shape(o[0], depth + 1, maxd)] + ([f"…(共 {len(o)} 项)"] if len(o) > 1 else [])
    if isinstance(o, str):
        return o[:90] + ("…" if len(o) > 90 else "")
    return o


def abbreviate(text, maxlines=45):
    text = (text or "").strip()
    if not text:
        return ""
    try:
        out = json.dumps(shape(json.loads(text)), ensure_ascii=False, indent=1)
    except Exception:
        out = text
    lines = out.splitlines()
    if len(lines) > maxlines:
        lines = lines[:maxlines] + [f"… (截断，原始共 {len(out.splitlines())} 行)"]
    return "\n".join(lines)[:3500]


def render(path):
    out = []
    for r in load(path):
        if r["kind"] == "operator_action":
            out.append(f"\n> 操作员动作（{r['step']}）：`{r['command']}`\n")
            continue
        out.append(f"\n#### `{r['step']}`")
        if r.get("command"):
            cmd = r["command"].replace("<sim-root>/ws/tf-peptide-motif", "$W")
            n = len(r.get("attempts", []))
            out.append(("_共 {} 次尝试，仅保留最后一次输出。_\n".format(n) if n > 1 else "") + "```sh\n$ " + cmd + "\n```")
        if r.get("note"):
            out.append(f"_{r['note']}_")
        if r["kind"] == "command":
            out.append(f"退出码：`{r['rc'] if r['rc'] is not None else '?'}`")
        a = abbreviate(r.get("stdout") or r.get("content"))
        if a:
            out.append("输出（结构缩写）：\n```json\n" + a + "\n```")
        b = abbreviate(r.get("stderr"), 20)
        if b:
            out.append("stderr：\n```\n" + b + "\n```")
    sys.stdout.write("\n".join(out) + "\n")


if __name__ == "__main__":
    here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "transcript.jsonl")
    cmd = sys.argv[1] if len(sys.argv) > 1 else "check"
    if cmd == "build":
        root = None
        if "--sim-root" in sys.argv:
            root = sys.argv[sys.argv.index("--sim-root") + 1]
        build(sys.argv[2], root)
    elif cmd == "check":
        sys.exit(1 if check(sys.argv[2] if len(sys.argv) > 2 else here) else 0)
    elif cmd == "render":
        render(sys.argv[2] if len(sys.argv) > 2 else here)
    else:
        sys.exit(__doc__)
