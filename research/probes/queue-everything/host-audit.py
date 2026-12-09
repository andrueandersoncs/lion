#!/usr/bin/env python3
"""Host audit for the queue-everything research run: measures, from the repository,
Mission Control's merge-queue logs, and the 2026-12-09 queue audit, the figures the
run quotes. Run from the repository root: python3 research/probes/queue-everything/host-audit.py"""
import collections, glob, json, os, re, subprocess, sys
ROOT = os.getcwd(); HERE = os.path.join(ROOT, "research/probes/queue-everything")
LOGS = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, ".cache/ops-server/logs")
def git(*a): return subprocess.run(["git", *a], cwd=ROOT, capture_output=True, text=True).stdout.strip()
head = git("rev-parse", "--short=9", "HEAD")
cls = json.load(open(os.path.join(HERE, "gate-classification.json")))
src = {f: open(f).read() for f in glob.glob("packages/metrics/src/*.ts")}
defined = {g for g in re.findall(r"export const (should[A-Za-z]+)", "\n".join(t for f, t in src.items() if re.search(r"/(ops|research|worker|merge)-[^/]*\.ts$", f)))}
classified = [g for v in cls.values() for g in v]
out = [f"Lion host audit for queue-everything at HEAD {head}", "", "Section 1 - Autonomy decision gates"]
out.append(f"gates_defined={len(defined)}")
out.append(f"gates_classified={len(classified)}")
out.append(f"gates_unclassified={len(defined - set(classified))}")
out.append(f"gates_already_enqueue_or_hash_key={len(cls['baseline'])}")
out.append(f"gates_inline_predicates={len(cls['qe-queue-every-tick'])}")
outside = sum(len(v) for k, v in cls.items() if k not in ('baseline', 'qe-queue-every-tick'))
out.append(f"gates_run_side_effects_outside_queue={outside}")
ops = "\n".join(t for f, t in src.items() if os.path.basename(f).startswith("ops-"))
jobs = sorted(set(re.findall(r'"packages/metrics/([a-z0-9-]+)\.ts"', ops)) | set(re.findall(r'"run", "(policy|typecheck|test|history|extract|check)"', ops)))
out += ["", "Section 2 - Jobs Mission Control spawns directly", f"spawned_job_kinds={len(jobs)}", "spawned_jobs=" + ",".join(jobs)]
KNOWN_LOCKS = {".merge.lock": "merge-queue lock", ".write.lock": "Project DB writer lock", "lion-merge-queue.lock": "merge-queue lock (legacy name)", "conductor.json": "Mission Control conductor lease"}
blob = "\n".join(src.values())
locks = sorted(k for k in KNOWN_LOCKS if k in blob)
out += ["", "Section 3 - Lock files used for coordination", f"lion_lock_files={len(locks)}", "lock_files=" + ",".join(locks)]
runs = sorted(glob.glob(os.path.join(LOGS, "merge-queue-*.log")))
rej = collections.Counter(); merged = rejected = finished = 0
for r in runs:
    t = open(r, errors="replace").read()
    for b in set(re.findall(r"\] rejected: (\S+?):", t)): rej[b] += 1
    m = re.search(r"merged=(\d+) rejected=(\d+)", t)
    if m: finished += 1; merged += int(m.group(1)); rejected += int(m.group(2))
repeat = {b: n for b, n in rej.items() if n >= 2}
out += ["", "Section 4 - Merge queue runs (Mission Control logs)", f"merge_runs_finished={finished}", f"merge_runs_landed_items={merged}", f"merge_runs_rejected_items={rejected}",
        f"branches_rejected_in_two_or_more_runs={len(repeat)}", f"max_runs_rejecting_one_branch={max(repeat.values()) if repeat else 0}"]
rows = [l.rstrip("\n").split("\t") for l in open(os.path.join(HERE, "queue-audit-20261209.tsv")).readlines()[1:]]
v = collections.Counter(r[2].split(":")[0] for r in rows if r[1] == "done")
out += ["", "Section 5 - Queue audit of 2026-12-09 (every work/task against git)", f"tasks_total={len(rows)}", f"tasks_done={sum(1 for r in rows if r[1]=='done')}",
        f"done_verified_on_main={v['VERIFIED']}", f"done_closed_as_duplicate={v['CLOSED AS DUPLICATE']}", f"done_not_finished={v['NOT FINISHED'] + v['UNVERIFIED']}",
        f"tasks_merging={sum(1 for r in rows if r[1]=='merging')}", f"tasks_open_or_claimed={sum(1 for r in rows if r[1] in ('open','claimed'))}"]
hc = json.load(open(os.path.join(HERE, "handcheck-20261209.json")))
agent = open("packages/agent/src/lmstudio.ts").read()
slots = re.search(r"LM Studio's default of (\d+) parallel slots", agent)
rpc = open("packages/metrics/src/datalog-rpc.ts").read()
out += ["", "Section 6 - Hand check of the done-but-unfinished tasks, and design facts",
        f"done_hand_checked={len(hc['landed_via_merge_main']) + len(hc['empty_never_implemented'])}",
        f"done_landed_via_merge_main={len(hc['landed_via_merge_main'])}",
        f"done_empty_never_implemented={len(hc['empty_never_implemented'])}",
        f"llm_conflict_resolver_gates={sum(1 for g in defined if g.endswith('ConflictResolve'))}",
        f"datalog_rpc_single_writer={1 if 'single-writer' in rpc else 0}",
        f"lm_studio_parallel_slots={slots.group(1) if slots else 0}",
        f"graph_cycles_relation={1 if 'const cycles = (edges' in open('packages/core/src/modules/graph.ts').read() else 0}"]
print("\n".join(out))
