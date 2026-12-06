<!-- Generated from Lion docs-model/ by `bun run docs`. Edit `docs-model/`, not this file. -->

# Operating Procedure: Unified Project Database & Parallel Agents

Part of Lion's developer guidelines, which start in [AGENTS.md](../AGENTS.md).

> **IMPORTANT**: Every engineering session on Lion operates **DB-first (`db-first-v3`)** against the namespaced **Unified Lion Project Database** (`policy/project-db.json` + `policy/work-queue.json`), served via `bun run project:prime` and `bun run mcp:repo` (`.mcp.json` connects automatically to the shared `<git-common-dir>/lion-project.sqlite` WAL across linked worktrees; pass `--ephemeral` for isolated in-memory runs). Never guess whether a file is spec-generated, governed by a standing rule, or locked by a peer agent when one Datalog query answers with kernel-checked provenance.

## 1. Canonical Namespaces & Judge Isolation

- **`hist/*`**: lossless history notes, decisions, standing rules, probe-linked rule files (`hist/rule_file`), behaviors, features, and releases from `history/`.
- **`res/*`**: research sources, assumptions, leads, candidates, caveats, offers, and live capability verdicts indexed directly from `research/steps/*.json`.
- **`pol/*`**: all agent and human friction lessons (`pol/friction`) from `policy/friction/*.json` and modular invariants (`pol/invariant_file`).
- **`doc/*`**: developer guidelines (`doc/guideline`) and Diátaxis pages (`doc/page`) from `docs-model/`.
- **`code/*`**: live git-tree-SHA snapshot marker (`code/snapshot`), spec targets (`code/spec_target`), reach edges (`code/reaches`), and file hashes (`code/file_hash`).
- **`imp/*`**: read-only summary (`imp/note`) of `improvement/notes/`. The `improvement/` scoring judge MUST stay isolated on a pinned published Lion CLI so eval scores never grade themselves.
- **`work/*`, `board/*` & `eval/*`**: live multi-agent work queue (`work/task`, `work/blocks`, `work/lease`, `work/scope_lock`, `work/observation`, `work/stale_observation`, `work/preflight`, `work/friction_event`, `work/telemetry`, `work/merge_item`, `work/board_post`, `work/stalled_task`, `work/verification_gate`, `work/brief`, `work/milestone`), shared logic messaging board (`board/channel`, `board/presence`, `board/message`, `board/mention`, `board/ack`, `board/resolved`, `board/claim`, `board/supersedes`, `board/contradicts`, `board/proof`, `board/task_blocker`), and procedure evaluation runs (`eval/run`).

## 2. Magnitude-Tiered 6-Phase Procedure

- **`XS` (trivial single-file edit)**: run `bun run project:prime --fast --files <path>` (< 1s) — even `--fast` loads cached `code/reaches` to print `Quick test cmd: bunx vitest run ...`, `Spec outline:` (`constants@L`, `insertFnBefore=L`, `theorems@L`, `fns[N]`), and `Spec DSL tip:` for spec-generated files — confirm no `active_lock`, edit, run the surfaced test, and commit.
- **`S` / `M` / `L` / `P-N` (multi-file, design, or parallel work)**:
  1. **Prime & Preflight**: Run `bun run project:prime --fast --files <targets>` (or full without `--fast` / `work/preflight` via `lion_eval`) to inspect spec targets, standing rules, friction traps, active peer locks, `Quick test cmd`, `Spec outline`, and `Spec DSL tip`.
  2. **Claim & Fence**: Claim a `work/task` with a Kleppmann `was`-fenced monotonic `work/lease(task, agent, epoch, expires_at)` and declare disjoint `work/scope_lock(task, agent, path_prefix, mode)` (`read`/`write`). Workers operate under least-privilege `writableRelations` ACLs.
  3. **Observe & Detect Staleness**: Record `work/observation(agent, path, observed_hash, epoch)` for files you rely on, and re-query `work/stale_observation` before applying edits or assumptions after peer activity.
  4. **Reify Plan in Lion**: Scaffold `bun run history new-note <topic> [--friction]`, author assertions and probes, and verify `bun run history plan <topic>` starts `[TODO]`.
  5. **Execute & Verify**: Edit Lion specs (never hand-edit generated `.ts`), write property-based tests (`it.prop`/`it.effect.prop`), reach `plan_complete`, and run `extract --check`, `policy`, `check`, `test`, `docs`, and `history write`.
  6. **Land & Reflect**: Enqueue a fenced `work/merge_item` for the speculative merge queue (or run `bun run merge-main` for solo work), record `work/friction_event` + `work/telemetry`, and promote recurring lessons into `policy/friction/<topic>.json`.

## 3. Datalog Preflight Cookbook

```json
["query", ["work/preflight", ["quote", "packages/core/src/logic/journal.ts"], "?kind", "?ref", "?detail"]]
```

```json
["query", ["work/stale_observation", "?agent", "?path", "?observed_hash", "?current_hash"]]
```

```json
["query", ["work/claimable", "?task_id", "?title", "?magnitude"]]
```

## 4. Parallel Multi-Agent Coordination & Merge Queue

- **CALM partitioning (`policy/work-queue.json` & `bun run queue`)**: Monotonic task discoveries, observations, and friction events compose without coordination; only lease claiming, scope lock acquisition, and landing use `was`-fenced monotonic `epoch` invariants. All linked git worktrees automatically share one durable SQLite WAL at `<git-common-dir>/lion-project.sqlite` (`bun run queue enqueue|claim --next|renew|complete|release|clock|status|watch|enqueue-merge`). Embedding `[scope:write:path,read:path]` in a task title automatically declares per-task `work/scope_lock`s upon claim.
- **Autonomous worker pool (`bun run worker` & `packages/metrics/src/worker-cli.ts`)**: Spawns `N` (`--concurrency 1..16`) truly concurrent non-blocking (`runAgentPromptAsync`) headless agents (`--runner agy|claude|cmd|lion`) across isolated git branch worktrees, declaring `--scope` and per-task `[scope:...]` `work/scope_lock`s + `work/observation` file hashes on claim, running background `renewWorkLease` heartbeats, checking `work/stale_observation` before merge handoff (`stale-observation` friction logging), running an optional independent verifier & `screenCheating` gate (`--verifier-model <id> --integrity-mode standard|strict|benchmark --max-verifier-rounds <0..3>`, recording `work/verification_gate` + `work/milestone`), enqueuing `work/merge_item`s, optionally running continuously via `--watch [--poll <ms> --max-idle <n>]`, and draining via `--drain-merge-queue` atomic CAS landing.
- **Full Lion Procedure worker enforcement & telemetry (`specs/metrics/worker-procedure-kernel.lion.json`)**: `buildWorkerPrompt` injects Lion's complete `M`/`L`/`P-N` and `res-*` checklist (reified `history/notes/` plan, property tests, `docs-model/blog/<slug>.json` live blog publishing, `policy/friction/` logging, and research probe replay). Every run persists `work/telemetry` (with verified `computeWorkerAfi`), bounce/procedure `work/friction_event` rows, and `.cache/worker-runs/<task>-e<epoch>.json` (preserving `finalText` and published `https://lionlang.dev/blog/<slug>.html` URLs); pass `--strict-procedure` to fail closed before commit if feature deliverables are missing.
- **Shared Lion Agent Messaging Board (`bun run board`, `packages/agent/src/board-ontology.json`, `specs/agent/board*.lion.json`)**: Unifies cross-agent communication across `@lionlang/agent` (`board-post`/`board-eval`/`board-commit`, recursive subagents, TUI `/board`), autonomous workers (`bun run worker` prompt briefings), MCP (`bun run mcp:repo`), and Mission Control on `<git-common-dir>/lion-project.sqlite`, deriving Datalog inboxes, thread roots, open items, contradictions, `work/preflight` `board_notice`, and host-attested `board/proof`.
- **Lion Mission Control (`bun run ops`, `packages/metrics/ops/{app,formal-spec,tla-model}.lion.json`)**: Pure-Lion 7-tab control plane (including the live **Board** & Logic/Datalog/SMT/Proof Workbench, `proof/prove`+`proof/smt`+`proof/bounds` + TLA+ `proof/invariant`+`proof/bmc`+`proof/liveness`+`proof/refines`) over a hardened loopback HTTP+SSE host (`127.0.0.1:3040`, 4-predicate `Host`/`Sec-Fetch-Site`/`Origin`/mode-`0600` bearer token + `X-Lion-Ops: 1`, SWMR `syncReplica()`), with default-ON bounded auto-draining worker waves (`autoDrainWorkers: true`, `--no-auto-drain`), auto-landing merges (`autoLandBranches: true`), and offline docs at `/docs/docs.html#mission-control` (see [Mission Control](mission-control.md)).
- **Mission Control teamwork & research controls**: Visualizes and manages the work queue DAG, append-only Coordination Board & zero-token Stall Watchdog, HITL Campaign Briefs (`approve-brief`), Independent Verification Gates, streaming worker pools, harvested scout leads + 12-gate autonomous research cycles + 9×6 MAP-Elites frontier, merge queues, and live proofs.
- **Worktree isolation, workflows & compute slots**: Parallel workers run in isolated git worktrees, `@lionlang/agent` exposes outer declarative Lion JSON workflow combinators (`phase`, `parallel`, `pipeline`, `agent`, `makeWorkflowBindings`) plus model-selectable `subagent-invoke` `workspaceMode` (`inherit` | `worktree` with WIP-safe cleanup), unified `Deny > Ask > Allow` + shell-substitution exact-match hardening, non-delegable human ACLs with child approval bubbling, and opt-in OS sandboxing (`sandbox-exec`/`bwrap`/`unshare`). Heavy test/typecheck runs share host CPU via cross-worktree compute slots (`packages/metrics/src/compute-slots.ts`).
- **Speculative merge queue (`bun run merge-queue` & `packages/metrics/src/merge-queue.ts`)**: Batches scope-disjoint `work/merge_item`s (or `--branches`) in isolated detached temporary git worktrees with TCP-AIMD adaptive windowing (`+1` green / `÷2` red, window 1 at queue depth 1), optional `--require-verification-gate` epoch-bound admission checking against `work/verification_gate`, single-batch `regen`, binary bisection on batch failure, atomic compare-and-swap `git update-ref` advancement, single-transaction settlement (`settleMergeItemAndTaskAtomic`), and compute-slot-guarded crash recovery (`reconcileStuckMergeStates` / `reconcileMergeQueueInRepo`).

## 5. Procedure Evals & GEPA Hill-Climbing

- Run `bun run proc-eval [--from-db|--gepa-step --shared]` (or `--agents --concurrency 3 --rounds 2 --version db-first-v3 --runner agy --model gemini-4-neon-medium --compare-baseline --compare-v2 --gepa-step --shared` with optional `$LION_HELD_OUT/proc-eval-tasks.json`) to score live production `work/telemetry` + `work/friction_event` directly from SQLite WAL (`--from-db`) or run a 12-task executable-graded suite across parallel isolated detached worktrees (each with an isolated per-worktree `LION_PROJECT_DB`) and `stream-json` telemetry measuring pass rate, magnitude-normalized turns/tokens/USD, **Agent Friction Index (AFI)**, **Human Friction Index (HFI)** (automated checklist derived from human-caught lessons in `policy/friction/` plus generated-TS hand-edit checks), `query_before_act_rate`, `early_assumption_catch_ratio`, and parallel conflict rate.
- Statistical comparisons use `harness-stats.ts` (paired sign-flip permutation, hierarchical cluster bootstrap, Holm-Bonferroni, TOST) and `failure-analysis.ts`, with GEPA-style Pareto reflective prompt/procedure evolution (`packages/metrics/src/gepa-procedure.ts`) gated against the pinned judge.
- Agent harness candidates are evaluated end-to-end via `bun run jaz-eval` (spec-generated `packages/metrics/jaz-eval.ts` + `jaz-eval-cli.ts` + kernel-verified `specs/metrics/jaz-eval-kernel.lion.json`, supporting live Agy/Gemini 4 Neon, SubQ, Fireworks, and `--dry-run`), paired with `@lionlang/agent` lossless journal/ATIF-v1.6 replay (`exportReplayTurns`, `atifToRecordedTurns`, `diffAtifTrajectories`), `/helpers`/`/subagents`/`/replay` TUI commands, atomic confined `multi-edit`, declarative `policy_blocked_tool` least-privilege scoping, bounded `invokeSubagentsParallel`, and statically pre-validated multi-round `metaOptimize` bridged to Mission Control curation proposals.
