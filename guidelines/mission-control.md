<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Operating Lion Mission Control (`bun run ops`)

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md). Also published in the interactive website docs at `docs/docs.html#mission-control` (clickable via **Docs** in Mission Control's top bar).

> **IMPORTANT**: Mission Control runs a single shared control plane over `<git-common-dir>/lion-project.sqlite` across all linked git worktrees. By default on `bun run ops` boot, **Auto-drain open queue** (`autoDrainWorkers: true`) and **Auto-land queued branches** (`autoLandBranches: true`) are both **ON**, so queued tasks are automatically claimed, executed in isolated worktrees, verified, and landed onto `main`.

## 1. Starting & Authenticating

```bash
bun run ops                               # single-command 24/7 autonomy ON by default (16-slot max parallelism + Lion Agent + 0s timeout + 60m research + auto-land + auto-push + roadmap)
bun run ops --no-auto-drain --no-research # start with background workers and research paused (clean QA opt-outs)
bun run ops --once-snapshot --json        # print one live snapshot and exit
```

- Startup prints `http://127.0.0.1:3040/?token=<secret>` and writes the bearer secret (`0600`) to `.cache/ops-server/token-<port>`.
- Open the printed `?token=` launch URL once in your browser to bootstrap the `HttpOnly; SameSite=Strict` session cookie (bare `http://127.0.0.1:3040/` returns `401` until bootstrapped).
- Click **Docs** in the top bar at any time to open `/docs/docs.html#mission-control` offline.

## 2. Autonomy Matrix (What Runs Automatically)

| Stage | Auto on Boot? | Guard & Control |
| --- | --- | --- |
| **Expired leases & 0-commit orphan branches** | **Yes (always)** | `advanceWorkClock` + orphan branch pruning on every 2.5s tick |
| **Queue-draining worker waves & continuous retry** | **Yes (default ON)** | `shouldAutoDrainWorkersAtMaxParallelism` + `computeAutoDrainSlotsForMaxParallelism` (16-slot max parallelism, Lion Agent, `0s` timeout) + `classifyWorkerRepairWaveAction` / `reopenWorkTaskForContinuousRetry` continuously repair while progressing, save WIP checkpoints, and rotate stalled tasks to the FIFO tail (`open`, never `quarantined`); toggle **Auto-drain open queue** on **Workers** tab or pass `--no-auto-drain` |
| **Stuck merge & orphan recovery** | **Yes (always)** | `reconcileMergeQueueInRepo` (compute-slot-guarded) settles post-CAS crashes, re-queues live testing crashes, and reopens orphaned merging tasks to `open` with unbounded continuous reconcile waves on every idle tick (zero quarantine sinks) |
| **Background branch landing & selective QA** | **Yes (default ON)** | `shouldAutoLandMergeQueue` (30s cooldown) -> `settleMergedItemWithSelectiveQa` routes UI/user-facing/CLI merges into `awaiting_qa` and auto-completes internal merges to `done`; toggle **Auto-land queued branches** on **Queue** tab |
| **Autonomous trace memory & auto-decay** | **Yes (always)** | `shouldAutoStoreWorkerProcedure` / `shouldAutoStoreContrastiveProcedure` / `reconcileOpsAutonomousMemoriesOnStore` auto-store verified host worker, contrastive, and held-out eval memories (`host_attested` + `l0_entry`), auto-reject contaminated runs, auto-demote noisy guardrails (`>= 3` samples), and keep untrusted external MCP traces quarantined |
| **Research → Work Queue & Merge Queue** | **Yes (on 12/12 pass)** | `research/charter.json` (`autoPromoteToQueue: true`, `allowAutoMergeToMain: true`) gated by `shouldAutoPromoteResearchRun` and `canAutoLandResearchBranch` |
| **Scheduled autonomous research & continuous WIP retry** | **Yes (default ON: 60m)** | `planOpsScheduledResearchAction` + `evaluateOpsResearchDispatchGate` + `infinite-retry-kernel` run progress-aware 12-gate repair/self-review loops, resume WIP branches via `prepareResearchWorktreeForRun`, rotate stalled/zombie runs to `retrying` (never `failed`) in starvation-free round-robin order with bounded `15s..300s` backoff (`wip_checkpoint` excluded from yield breaker), and enforce bounded per-pass turns with zero USD or daily/weekly deep-dive caps; pass `--no-research` to pause |
| **Post-landing closure & QA video capture** | **Yes (on merge land)** | `runPostLandingClosureOnSession` (depth `<= 1`) auto-enqueues followups/cleanups/wire-ups and records Playwright `.webm` QA videos via `captureQaVideoForTask`, auto-enqueuing `qa-fix-*` on error |
| **Continuous zero-loss consolidation** | **Yes (always)** | `drainConsolidationOpportunitiesOnSession` (`consolidator-kernel` + `consolidator`) mines whole-repo dead surfaces, UI multi-homing, and schema overlaps across the 6×5 frontier and auto-enqueues bounded `consolidate-*` tasks traced to `power-density-100` under a hard zero-loss capability floor (`policy/capabilities-manifest.json`, enforced by `policy/invariants/continuous-consolidation.json`) |
| **Main branch asynchronous continuous verification** | **Yes (default ON: 15m)** | `maybeLaunchOpsAsyncVerify` (`ops-async-verify-kernel` + `ops-async-verify`) runs all 7 full-repo checks (`extract`, `typecheck`, `lint`, `policy`, `history`, `docs`, `tests`) against `main` in an isolated detached worktree, updates `main-async-verify-100`, and auto-enqueues deduplicated `fix-main-<check>` tasks on any failure so individual sessions stay fast with zero git hooks (`policy/invariants/async-verification.json`) |

## 3. How Auto-Drain Workers Prevent Storms & Respect External Pools

- Each auto-drain cycle fills all available headroom (`slots = computeAutoDrainSlotsForMaxParallelism(claimableCount, aliveLiveWorkers, pendingStartupSlots, MAX_AUTO_WORKER_CONCURRENCY)`, up to `16` parallel slots) using Lion Agent (`@lionlang/agent`) with zero timeout (`--runner lion --print-timeout 0s`) and never blocks behind straggler waves.
- Pausing **Auto-drain open queue** immediately prevents any future wave from starting while letting in-flight workers finish cleanly.
- External CLI workers (`bun run worker --watch`, defaulting to `16` slots) and newly launched worker processes during their 45s startup grace window (`computePendingStartupWorkerSlots`) are automatically subtracted from `16` so Mission Control maximizes parallelism without over-subscribing host slots.
- All safety, headroom-refill, startup-slot-reservation, zero-dead-config, and liveness properties are machine-checked in `specs/metrics/ops-kernel.lion.json`, `specs/agent/agy-session-kernel.lion.json`, and `packages/metrics/ops/proofs/max-parallelism-lion-runner.{formal,tla}.lion.json` (visible live on the **Proofs** tab).

## 4. The 6 Mission Control Tabs

1. **Overview**: Compact executive dashboard with **Intent Alignment & User Principles**, **Aligned Autonomy Index & Logical Goals** (paginated goals/metrics table including `main-async-verify-100`, `power-density-100`, and `zero-dead-surface` with live operator feedback), **Iteration Speed & Bottleneck Velocity**, **Main Branch Async Verification** (read-only 7-check status & auto-enqueued `fix-main-*` tasks), **Live Activity** (with direct nav links instead of duplicated tables), and **Autonomous Trace Memory**.
2. **Queue**: Unified single-queue lifecycle (`open` -> `claimed` -> `landing` -> `awaiting_qa` -> `done`), top **Awaiting Live Manual QA** card + **Live QA Change Inspector** with embedded Playwright `<video>` walkthroughs (`/api/ops/qa-media/<file>`), DAG graph, paginated task table with mandatory provenance columns (`Origin`, `Traced From`, `Goal`, `Rationale`) + Origin/Goal filters, **Enqueue Task**, bubbled child approvals, and clean **Background Landing Automation**.
3. **Workers**: Single canonical home for **Active Workers** + streaming logs, **Worker Pool** (max parallelism up to 16 slots, Lion Agent runner, zero timeout, strict procedure + verify gate + auto-merge always ON; only **Model** and **Auto-drain open queue** exposed), DuoDiscover live fleet slots, **Worker Run Reports & Published Blog Links**, paginated **Friction Events**, and **Full Live Agent Activity & Telemetry**.
4. **Researchers**: Submit primary + companion **Related URLs** via **Research Inbox** (auto-dispatched via Lion Agent with zero timeout; stalled runs checkpoint WIP onto their branch and rotate as `retrying (score · #N)` until 12/12 landed or human **Remove**; only **Research Model** and **Autonomous Schedule** exposed), track deep-dive caps & schedules, inspect live phase pills + 12-gate scorecards + Markdown reports + interactive Research Explorer, view the 9×6 MAP-Elites frontier, and inspect paginated **Adoption Roadmap** items.
5. **Board**: Shared Lion LogicDatabase messaging board (`board/*`) with compact summary strip, paginated Datalog inbox, contradiction tracking, and interactive Datalog/SMT/Proof + **Typed-Hole Live Incomplete Eval** (`typed-hole-demo`) workbench.
6. **Proofs**: Live **Power Density & Continuous Zero-Loss Consolidation** card (Power Density, `100%` Zero-Loss Integrity, Complexity Vector `C(R)`, 6×5 Frontier, and ROI-ranked opportunities), **Self-Improvement Eval Loop**, **Shared DB Health & Auto-Compaction**, and all 436+ live Lion formal proofs (`proof/prove`, `proof/smt`, `proof/bounds`, recursive define-then-enumerate proofs) and TLA+ checks (`proof/invariant`, negative `proof/bmc`, `proof/liveness`, `proof/refines`).

## 5. Selective Live QA & Intent Alignment Measurement

- `classifyQaSurfaceFromPath` (`specs/metrics/ops-kernel.lion.json`) routes UI (`packages/ui/`, `packages/repl/`, `packages/metrics/ops/`), CLI (`packages/cli/`, `packages/rex/`), and user-facing (`packages/site-runtime/`) commits into `awaiting_qa` upon landing on `main`, while internal core, policy, compiler, test, doc, and research tasks auto-complete directly to `done` with zero human intervention (`[qa:auto]` / `[qa:manual]` overrides supported).
- `work/qa_review`, `work/user_principle`, and `work/intent_signal` are restricted strictly to `CONDUCTOR_WRITABLE_RELATIONS` (`mcp-repo.ts`) — autonomous workers can never self-approve live QA or forge alignment metrics.
- `computeAlignmentScorePct` returns `-1` (`Unmeasured`) when `n = 0` (never faking 100%), weights `wrong_intent` and `mental_model_gap` at 2× routine defects, proposes draft `work/user_principle` rules (`status = proposed`, inactive until explicitly adopted) on intent/clarity mismatches, feeds honest `detectAlignmentEvalRegression` (`>= 3` verdicts) into Self-Eval, and tracks **Autonomy Rate** alongside **Interventions per Landed Task**.
- `pruneStaleTempWorktrees` (guarded by `canPruneTempWorktree`) automatically cleans aged orphaned `/tmp/lion-mq-*` and merged `0`-ahead `/tmp/lion-worker-wt-*` temp worktrees during recovery and 5-minute background sweeps without ever touching active leases, non-`/tmp` worktrees, or unmerged branches.
- In **Background Landing Automation**, `classifyRejectedMergeItem` still gates **Auto-Resolve & Merge** strictly to live `conflict (retryable)` branches (`ahead > 0`) and clears historical closed/landed rows safely via **Prune Closed**.
