<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Operating Lion Mission Control (`bun run ops`)

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md). Also published in the interactive website docs at `docs/docs.html#mission-control` (clickable via **Docs** in Mission Control's top bar).

> **IMPORTANT**: Mission Control runs a single shared control plane over `<git-common-dir>/lion-project.sqlite` across all linked git worktrees. By default on `bun run ops` boot, **Auto-drain open queue** (`autoDrainWorkers: true`) and **Auto-land queued branches** (`autoLandBranches: true`) are both **ON**, so queued tasks are automatically claimed, executed in isolated worktrees, verified, and landed onto `main`.

## 1. Starting & Authenticating

```bash
bun run ops --autonomy --auto-workers 2 --worker-run <slug> # single-command 24/7 autonomy (research + auto-drain + reconciler + auto-land)
bun run ops --port 3040 --with-roadmap   # full autonomous loop (auto-drain + auto-land)
bun run ops --port 3040 --no-auto-drain  # start with auto-drain workers paused (toggleable in UI)
bun run ops --once-snapshot --json       # print one live snapshot and exit
```

- Startup prints `http://127.0.0.1:3040/?token=<secret>` and writes the bearer secret (`0600`) to `.cache/ops-server/token-<port>`.
- Open the printed `?token=` launch URL once in your browser to bootstrap the `HttpOnly; SameSite=Strict` session cookie (bare `http://127.0.0.1:3040/` returns `401` until bootstrapped).
- Click **Docs** in the top bar at any time to open `/docs/docs.html#mission-control` offline.

## 2. Autonomy Matrix (What Runs Automatically)

| Stage | Auto on Boot? | Guard & Control |
| --- | --- | --- |
| **Expired leases & 0-commit orphan branches** | **Yes (always)** | `advanceWorkClock` + orphan branch pruning on every 2.5s tick |
| **Queue-draining worker waves** | **Yes (default ON)** | `shouldAutoDrainWorkers` + `computeAutoDrainSlots` (30s cooldown, non-overlapping, respects external alive workers & `Concurrency` cap); toggle **Auto-drain open queue** on **Workers** tab or pass `--no-auto-drain` |
| **Stuck merge & orphan recovery** | **Yes (always)** | `reconcileMergeQueueInRepo` (compute-slot-guarded) settles post-CAS crashes, re-queues live testing crashes, and reopens orphaned merging tasks on every idle tick |
| **Speculative merge-queue landing** | **Yes (default ON)** | `shouldAutoLandMergeQueue` (30s cooldown) -> `bun run merge-queue --drain-all --auto-resolve-conflicts` with atomic `settleMergeItemAndTaskAtomic`; toggle **Auto-land queued branches** on **Merge** tab |
| **Research → Work Queue & Merge Queue** | **Yes (on 12/12 pass)** | `research/charter.json` (`autoPromoteToQueue: true`, `allowAutoMergeToMain: true`) gated by `shouldAutoPromoteResearchRun` and `canAutoLandResearchBranch` |
| **Scheduled autonomous research** | **Opt-in (Off by default)** | `shouldTriggerScheduledResearch` (charter budget-capped); enable `30m` / `60m` / `6h` on **Researchers** tab |

## 3. How Auto-Drain Workers Prevent Storms & Respect External Pools

- Each auto-drain cycle spawns a **bounded wave** (`--concurrency <slots> --once`) rather than an unbounded `--watch` daemon, where `slots = computeAutoDrainSlots(claimableCount, aliveLiveWorkers, targetConcurrency)` (`0..16`).
- Pausing **Auto-drain open queue** immediately prevents any future wave from starting while letting in-flight workers finish cleanly.
- External CLI workers (`bun run worker --concurrency 2 --watch`) are automatically detected via SQLite heartbeats (`snap.liveWorkers`) and subtracted from `targetConcurrency` so Mission Control never over-subscribes host slots.
- All safety, non-overlap, slot-bound, and liveness properties are machine-checked in `specs/metrics/ops-kernel.lion.json`, `packages/metrics/ops/formal-spec.lion.json`, and `packages/metrics/ops/tla-model.lion.json` (visible live on the **Proofs** tab).

## 4. The 6 Mission Control Tabs

1. **Overview**: Live KPIs, active local + external worker table, recent run summaries, Coordination Board & Stall Watchdog, HITL Campaign Briefs, and 1-click **Trace Memory & Proposals** curation.
2. **Queue**: Enqueue tasks with `blockedBy` DAG edges, inspect the dependency graph, trigger per-task **Run**, and inspect `work/scope_lock`s.
3. **Workers**: Monitor **Active Workers** + streaming logs, toggle **Auto-drain open queue**, configure concurrency/runner/model/effort/timeout, inspect DuoDiscover live fleet slots, release leases, retry/archive run reports, and review **Friction Events**.
4. **Researchers**: Submit primary + companion **Related URLs** via **Research Inbox**, track charter budget & optional schedules, inspect live phase pills + 12-gate scorecards + Markdown reports + interactive Research Explorer, view the 9×6 MAP-Elites frontier, and promote open **Adoption Roadmap** items.
5. **Merge**: Toggle **Auto-land queued branches**, drain or dry-run the speculative merge queue, inspect rejection details (`conflict (retryable)` with **Auto-Resolve & Merge** vs muted `already landed` / `closed (gone)`), click **Prune Closed** to retract historical non-actionable rows, and monitor any pending `research/auto/*` or `worker/*` branches awaiting automatic integration.
6. **Proofs**: Inspect all 75+ live Lion formal proofs (`proof/prove`, `proof/smt`, `proof/bounds`) and TLA+ checks (`proof/invariant`, negative `proof/bmc`, `proof/liveness`, `proof/refines`).

## 5. Speculative Merge Queue Rejection Dispositions

- `classifyRejectedMergeItem` (`specs/metrics/ops-kernel.lion.json`) gates **Auto-Resolve & Merge** strictly to `conflict (retryable)` rows: `status === "rejected"`, managed `worker/*` or `research/auto/*` branch, branch still exists in git with `commitsAhead > 0`, and no sibling `merged` row exists for the same branch.
- Historical deleted (`closed (gone)`) and zero-ahead/superseded (`already landed`) rows never render **Auto-Resolve & Merge** and can be cleared safely via **Prune Closed** (`prune-closed-merge-items`).
- `bun run merge-queue --branches <branch>` reuses existing `work/merge_item` IDs instead of spawning duplicate `branch:<name>` rows, marks sibling rows `merged` and closes matching `reconcile-*-r*` tasks on merge, and skips enqueuing reconcile tasks when the parent task is already `done`.
