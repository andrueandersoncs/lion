# Which Mission Control operations should become queue tasks?

**Yes: most of Mission Control's operational work should go through the work queue, and seven ideas are worth building, in two stages.** Today, 32 of the 62 autonomy decision gates in Mission Control, the worker, the merge queue and research autonomy start jobs or change state outside the queue. 9 already go through it, and 21 are small per-tick checks that should stay inline.

Every number below comes from the run's Lion model (`research/steps/20261209-17000*-qe-*.json`). It reads three outside sources and one host audit, `research/probes/queue-everything/host-audit.py`, which measures the repository, Mission Control's merge-queue logs, and the 2026-12-09 queue audit.

## The map: every gate, classified once

The universe is every `should*` gate exported from `packages/metrics/src/{ops,research,worker,merge}-*.ts`: 62 gates, found on disk. `research/probes/queue-everything/gate-classification.json` classifies each one exactly once. `research/probes/queue-everything-comprehensiveness-proof.json` proves the result: 62 of 62 accounted for, 0 double-counted, 0 gaps without a candidate, 0 candidates without a gate. All 6 proofs are kernel-valid (`proof/valid?`), and retracting one classification is caught as one unaccounted gate.

| Class | Gates | What they are |
|---|---|---|
| Already in the queue, or keyed by content hash | 9 | follow-up enqueueing, goal hill-climb tasks, `fix-main-*` tasks, QA fix tasks, research promotion (2), ceiling splits, the proof cache, trace ingestion |
| Run work outside the queue | 32 | merge runs, hot-reload, async verify, self-eval, compaction, research runs and harvests, jaz-eval, QA video, fast-forward, regen, branch/worktree pruning, provenance backfill, conflict resolution, lease clocks, breaker reset, worker waves |
| Inline predicates (stay inline) | 21 | SSE broadcast dedup, heartbeat log dedup, diff-line scanners, process-ring eviction, signal traps, guardrail/procedure promotion filters |

Mission Control spawns 13 kinds of job directly: `check`, `extract`, `history`, `jaz-eval`, `merge-queue`, `policy`, `proc-eval`, `quality`, `research-runner`, `research-scout`, `test`, `typecheck` and `worker`. Four lock or lease files order them: `.merge.lock`, `.write.lock`, `conductor.json` and `lion-merge-queue.lock`.

## What the evidence settled

- **No: status "done" does not mean the work landed.** Of 304 done tasks, 255 have merge records on `main` and 24 were closed as duplicates without being finished. The remaining 25 were checked by hand: 19 landed through `merge-main` (no merge record, but the deliverable is on `main`), and 6 never landed anything. Those 6 failed on every attempt and still merged an empty branch, which marked them done. The model's assumption that done means landed is overturned by those 6.
- **No: the merge pipeline does re-run failing inputs.** Across 22 finished merge runs (49 landed, 39 rejected), 5 branches were rejected in two or more runs, and one branch in 9. The cause was Mission Control's orphan-branch sweep re-queueing each rejected branch. The model's assumption that file locks are enough to order the jobs fairly is overturned. (A guard that stops re-queueing a branch at an already-rejected head landed on `main` at `35eeb72ce` while this run was in progress. These figures are from before it.)
- **Yes: the classification is complete** (62 of 62, proved as above).
- **Yes: every recommended idea carries a typed caveat** (7 ideas to build, 0 without a caveat).

## The ideas, verdicts and build order

The verdicts are derived by the shared research frame's rules from the sources and the live capability probes (`research/probes/capabilities/queue-everything.json`). Each probe reads the repository at `HEAD`, so a verdict flips to "Lion does this already" by itself once a feature lands. "In part" means the idea depends on a stage-1 idea.

| Stage | Idea | Verdict | Who already does it |
|---|---|---|---|
| 1 | Key every task and merge attempt by a hash of its inputs, and reuse the result until an input changes | worth adopting | Bazel's action cache ("a map of action hashes to action result metadata") |
| 1 | Derive "done" by a rule from landed, non-empty commits instead of assigning it | worth adopting | — |
| 1 | Make reloads, merge runs, verification, self-eval, research, compaction and regen queue tasks with declared preconditions | worth adopting | Kubernetes Job controller, which asks the API server to create work instead of running it |
| 1 | Schedule against the capacity of shared resources (LM Studio's 4 slots, the merge lock, provider credits) | worth adopting | — |
| 2 | One desired-state reconciler that emits tasks for the gap (needs input-addressed results) | worth adopting in part | Kubernetes controllers |
| 2 | Durable tasks that sleep until a Datalog condition holds (needs operations as tasks) | worth adopting in part | Temporal's persisted timers |
| 2 | Detect task-spawn loops from provenance (needs input-addressed results; `graph/cycles` already exists) | worth adopting in part | — |
| — | Also queue every per-tick check | defer (breaks composability) | — |
| — | Gates that already enqueue tasks or key results by hash | Lion does this already | — |

## Caveats and tradeoffs of every recommended idea

| Idea | Caveat | Kind | How to soften it |
|---|---|---|---|
| Input-addressed results | LLM-driven steps are nondeterministic, so a cached failure can be stale. The merge queue has 2 LLM conflict-resolution gates. | gateable tradeoff | Key LLM steps by their inputs plus the model id, with a small retry budget |
| Evidence-derived done | Work that lands outside the merge queue, or produces no commit, has no merge record (19 of today's 25 hand-checked tasks) | inherent limit | Several evidence kinds: merge-queue landings, `merge-main` landings, and non-commit deliverables such as research runs and QA videos |
| Operations as tasks | The queue and its single-writer Project DB become a hard dependency for every chore | inherent limit | Keep one small supervisor outside the queue for reload and Project DB recovery |
| Resource-aware scheduling | Declared capacity drifts from real limits, as when the old provider ran out of credits and 6 tasks failed into empty diffs | complexity cost | Learn capacity from observed failures and trip the resource, not the task |
| Desired-state reconciler | A loop that re-emits work for an unchanged gap thrashes, exactly as the orphan sweep did (9 runs) | gateable tradeoff | Key emitted tasks by their inputs, so an unchanged gap never re-emits |
| Wait-on-condition tasks | Wake conditions are re-checked as facts change, and the cost grows with the Project DB (423 tasks today) | gateable tradeoff (threshold-gated) | Index conditions by the relations they read |
| Livelock detection | A legitimate retry after a real change looks like a cycle unless inputs are compared (39 rejections in 22 runs) | inherent limit | Flag only cycles whose inputs are identical |
| Queue every tick (deferred) | Per-tick writes would flood the single-writer Project DB (21 inline predicates, evaluated every tick) | composability break | none, which is why it is deferred |

Effects on the host system, stated up front:
- **No `@lionlang/core` change** for any of the seven ideas. They are `@lionlang/metrics` and `policy/work-queue.json` changes; livelock detection reuses core's existing `graph/cycles`.
- **Storage:** input hashes and evidence rows add new relations to the Project DB.
- **Latency:** operations as tasks add queue latency before a job starts. That costs seconds, which suits merges and reloads but not interactive UI.
- **Determinism:** LLM-driven steps stay nondeterministic, which the first caveat covers.

## Limits of this run

- All the repository figures rest on one publisher, the run's own host audit (`Lion probes`). It is a deterministic script anyone can rerun, but it is still one voice. Each outside precedent also rests on one publisher (Kubernetes, Bazel or Temporal).
- The gate classification and the 25-task hand check are judgments, recorded in `gate-classification.json` and `handcheck-20261209.json`. The proof shows they are complete and disjoint, not that every call is right.
- Two brainstorm ideas were not weighed because no source bears on them: running the old and new Mission Control side by side for a zero-drain reload, and a queue that schedules changes to itself. The host audit shows one constraint the first would face: Mission Control has a single conductor lease and a single-writer Project DB.
- No sources disagree, no figure was restated, nothing was misquoted, and no answer is only second-hand. Every claim's quote was found in its saved source text.
