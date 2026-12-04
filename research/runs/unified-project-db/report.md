# Unifying Lion's Project Databases, Agent Operating Procedure, Evals & Unlimited Parallel Work Queue

**Run ID:** `unified-project-db` (prefix `up-`, steps `99d-up-frame.json` to `99f-up-lion.json`)  
**Audited at commit:** `fd4811f7` (`@lionlang/core@0.26.0`, `@lionlang/cli@0.25.0`, 2026-12-04)  
**Interactive explorer:** `research/runs/unified-project-db/explorer.html` (rebuilt via `node skills/lion-research/scripts/build-explorer.mjs model.json --page runs/unified-project-db/page.json --out runs/unified-project-db/explorer.html`)

---

## Executive Verdict

**Yes — Lion should unify its twelve fragmented internal models into one namespaced, CALM-partitioned Lion Project Database serving as both the cross-domain knowledge graph and a formally verified multi-agent work/merge queue, backed by a single-source DB-first `AGENTS.md` → `CLAUDE.md` operating procedure and a real-repo procedure eval loop.** However, naive flat unification crashes immediately on **22 cross-silo relation name collisions (8 arity clashes)**, and running $N$ parallel agents against today's runtime hits two empirical core/CLI concurrency bugs and mathematically guarantees `bun run merge-main` fast-forward aborts at **$N \ge 4$ (default retries) / $N \ge 7$ (max retries)**.

The Lion research model evaluates **12 architectural options** across **6 newly fetched external primary sources** (`Beads/Dolt`, `Martin Kleppmann`, `Zuul CI`, `Anthropic Long-Running Harnesses`, `Anthropic Multi-Agent Research`, `GEPA ICLR 2026`), existing shared primary sources (`CALM`, `Dolt Prolly`, `SlateDB`, `Datomic`, `Freehand`, `Lion Self-Improvement Plan`), an **empirical HEAD host audit** (`lion-host-up-2026-12-04`), and **4 executable formal Lion probes** (`lion-probes-up-2026-12-04`, all kernel-verified `proof/valid? = true`):

- **Stage 1 Foundations (4 components — start immediately in parallel):**
  1. **`core-cli-concurrency-hardening`** (Global Rank 1, 3 gains) — Fix the live async `JournaledDatabase.commit` write-interleaving/rollback corruption bug, enable `LazyProllySpine` under schemas/invariants, add `PRAGMA busy_timeout` + persisted `stat` metadata in `SqliteObjectStore`, ref-count in-flight requests before `TenantHost.hibernate()` + tenant-bind `/v1/threads` + `cloneToPrefix` child forks, defer `tellWatchers` until post-commit with SSE `Last-Event-ID`, serialize `serveMcpStdio`, fix `withSharedMapLock`'s 1.5s lock-break bug, and bound `selectVitestMaxWorkers` under load.
  2. **`namespaced-unified-project-db`** (Global Rank 1, 3 gains; flags **`overturns`** on `separate siloed research, history, and improvement project models`) — Replace lossy `mcp-repo.ts` with a namespaced (`res/*`, `hist/*`, `plan/*`, `pol/*`, `doc/*`, `code/*`, `imp/*`, `work/*`, `eval/*`) unified Lion Project Database with git-tree-keyed refresh, cross-domain `work/preflight` (standing rules + friction lessons + research caveats + active peer leases + reached tests), one unified cached TS-AST `repo/*` probe engine, live `doc/doc_covers`, and one-shot `lion project prime`, while keeping `improvement/`'s experiment judge strictly isolated on a pinned published Lion binary.
  3. **`hash-id-sharded-conflict-free-records`** (Global Rank 8, 2 gains) — Replace sequential `NN-` filenames (`research/steps/NN-*`, `improvement/notes/NN-*`) and `replay.mjs`'s ASCII `.sort()` wraparound trap with content-hash/topic-slug shards carrying explicit `depends_on` metadata, upgrade `policy/repo-invariants.json` singleton ratchets (`spec_coverage_floor`, `complexity_ceiling`) to commutative ACI lattice `aggregate/max` / `aggregate/min` merges, extend semantic structural mergers to `docs-model/pages/**/*.json` & `specs/**/*.lion.json`, and fix the hardcoded 7-of-10 `GUIDELINES` list in `packages/history/src/record.ts` and missing `.pi/skills` symlinks.
  4. **`single-source-db-first-agents-procedure`** (Global Rank 11, 2 gains) — Eliminate the drifted manual `claude_body` in `docs-model/repo/agents.json` so `AGENTS.md`, auto-replicated `CLAUDE.md`, and `guidelines/operating-procedure.md` render from ONE structured Lion procedure ontology with live interpolated repo counts (replacing stale `"132 of its 142 non-test files"`), enforcing a **magnitude-tiered** 6-phase DB-first operating procedure under the 200-line ceiling (preserving a fast-path for 1–2 turn trivial edits, where Lion's solver proves a mandatory 2-turn DB bootstrap multiplies turn cost by **`[2x, 3x]`**).
- **Stage 2 Multi-Agent Queue & Procedure Hill-Climbing (2 components — build on Stage 1):**
  5. **`calm-fenced-agent-work-queue`** (builds on `core-cli-concurrency-hardening` + `namespaced-unified-project-db`) — CALM-partitioned multi-agent work queue inside the unified Project DB: coordination-free monotonic/lattice plane (observations, telemetry, friction, reach-map unions, SWMR read replicas) + strictly coordinated plane (`work/task`, `work/blocks` DAG acyclicity, `work/lease` with Kleppmann monotonic `epoch` fencing enforced by two-state `was` action invariants, TTL expiry/reclaim, `work/scope_lock` disjoint file/spec/symbol locks, `DatabasePermissions.writableRelations` role ACLs, cross-agent file-hash staleness notifications, and git-worktree-isolated `forkSubagent`).
  6. **`procedure-eval-and-gepa-hill-climbing`** (builds on `namespaced-unified-project-db` + `single-source-db-first-agents-procedure`) — Build `bun run proc-eval`: magnitude-stratified real-repo engineering tasks (`XS`/`S`/`M`/`L` + concurrent `P-N` swarms + external `$LION_HELD_OUT`) measuring pass rate, magnitude-normalized turns/tokens/USD, **Agent Friction Index (AFI)**, **Human Friction Index (HFI)** (seeded from all 20 historical human-caught friction classes + live PR review telemetry), `query_before_act_rate`, `assumption_overturn_rate`, and parallel conflict rate — wiring Lion's already-built `harness-stats.ts` (0 CLI callers today) and `failure-analysis.ts` (0 CLI callers today) into GEPA-style Pareto reflective evolution of `AGENTS.md` rules, MCP tool descriptions, and `work/preflight` queries under the pinned independent judge.
- **Stage 3 Speculative Parallel Landing (1 component — builds on Stage 2 + Stage 1):**
  7. **`speculative-merge-queue-conductor`** (builds on `calm-fenced-agent-work-queue` + `hash-id-sharded-conflict-free-records`) — Replace the $O(N^2)$ `bun run merge-main` fast-forward retry race with a Zuul-style fenced Merge-Queue Conductor driven by `work/merge_item`: batches scope-disjoint verified branches, runs speculative stacked verification with TCP-AIMD adaptive window (`+1` green / `÷2` red) + binary bisection, executes `regen` once per batch (exact solver-verified **`[42x, 52.5x]`** reduction at $N=20$ and **`[202x, 252.5x]`** at $N=100$, batch size 5), and coordinates cross-worktree CPU/Vitest compute slots.
- **Baseline (`Lion does this already`):** `lion-verified-unified-db-primitives` — Lion at HEAD already expresses and kernel-verifies namespaced Datalog ontologies, lattice merges, `assuming` counterfactuals, two-state `was` fencing rejection, unbounded symbolic `proof/invariant` lease safety, fair `proof/liveness` (`WF`/`SF`), `graph/cycles`, and `proof/valid?`.
- **Deferred / Rejected (`passed_over`):**
  - `naive-flat-unnamespaced-db-merge` → **`defer (breaks composability)`** (22 relation collisions + destroys pinned independent experiment judge)
  - `uncoordinated-git-jsonl-task-queue` → **`defer (breaks composability)`** (no Kleppmann fencing tokens -> zombie dual-writer corruption; $O(N^2)$ ff-only storms)
  - `unbounded-monolithic-agents-md` → **`defer (high complexity)`** (+ `overturns` 200-line ceiling; causes prompt bloat / frontier crutch-to-cage regression)
  - `external-dolt-or-postgres-project-db` → **`conflicts with what Lion guarantees`** (`evaluates entirely in memory`)

---

## 1. Empirical Audit of Lion's Fragmented Models at HEAD (`fd4811f7`)

### 1.1 The Twelve Disconnected Lion Silos (403 Audited Relations, 22 Collisions)

Auditing the 12 core Lion model/rule files across the repository (`lion-host-up-2026-12-04`) reveals **403 declared relations** (plus 25 modular `policy/invariants/*.json` files adding 67 more relations and 252 `specs/**/*.lion.json` specs):

| Silo | Key Files | Scale at HEAD | Current Cross-Silo Linkage |
|---|---|---|---|
| **History & Plans** | `history/core.json`, `history/research/steps/*.src.json`, `packages/history/src/plan-rules.json`, `history/notes/`, `history/research/probes/` | 407 notes, **6,153 claims** (617 decisions, 1,079 rules, 2,709 behaviors), 31 releases, 1,182 probes | Hardcodes only **7 of 10** guidelines (`record.ts`); duplicates `friction_lesson` validation in TS (`plan.ts`); disconnected from `research/` candidates |
| **Research** | `research/steps/00-core.json`, `01-frame.src.json`, `steps/` (141), `probes/capabilities/` (12 files, 133 probes) | **2,718 claims**, 593 sources, **206 candidates**, 142 relations | Separate regex-based `repo/exports` runtime (`research-live-probes.ts`) vs TS-AST (`history/src/repo.ts`); ASCII `.sort()` wraps steps `100+` before step `11`! |
| **Improvement Loop** | `improvement/steps/00-core.json`, `notes/` (53), `packages/metrics/loop.ts` | 70 relations, 43 version manifests, pinned `@lionlang/cli@0.14.0` judge | Scrapes `history` and `research` via stdout regexes; blind to `bun run policy`, `specs/`, and `docs-model/`; sequential `notes.length + 1` filename collisions |
| **Policy & Friction** | `policy/repo-invariants.json`, `policy/invariants/*.json` (25), `policy/friction/*.json` (61) + `friction.json` | 104 `policy_violation` kinds, **203 `friction_lesson`s** (**183 agent**, **20 human**) | Triple `.gitattributes` parser/relations; duplicates `docs-model/` regex scrapers; singleton ratchets fail-closed on concurrent merge |
| **Docs Model** | `docs-model/schema.json`, `render-repo.json`, `repo/{agents,guidelines,readme}.json`, `pages/` (50) | 50 Diátaxis pages, 808 `doc_block`s (322 live examples), **0 `doc_covers` facts** | Dead `doc_covers` bridge relation; `CLAUDE.md` hand-duplicated in `claude_body`; `AGENTS.md` (191 lines) never mentions `mcp:repo` and holds stale `"132 of its 142"` count |
| **Reach / Affected** | `packages/metrics/src/affected.json`, `reach.ts`, `affected-cli.ts` | 35 relations, shared `<git-common-dir>/lion-reach-map.json` | `withSharedMapLock` busy-spins 1.5s then mutates **without lock**; `selectVitestMaxWorkers` returns `undefined` (unbounded) when load forces `packageConcurrency <= 1` |
| **MCP Workspace Brain** | `.mcp.json` → `packages/metrics/src/mcp-repo.ts` (`--store .lion/repo.wal`) | 10 `SESSION_MEMORY_PROGRAM` relations + 12 generic MCP tools (0 resources/prompts) | Drops **331 of 617 (53.6%)** history decisions & all 5,536 non-decision claims; drops **139 of 142 (97.9%)** research relations; **never refreshes after `revision === 0`** (`1700.4 ms` cold seed); local single-worktree WAL only |
| **Evals & Telemetry** | `skill-eval.ts`, `capability.ts`, `efficacy.ts`, `research-audit.ts`, `harness-stats.ts`, `failure-analysis.ts`, `agent-errors.json` | 7 skill-eval cases, 61 corpus tasks, 25 outside-suite tasks, 10 static efficacy tasks | **`0` CLI callers** for `harness-stats.ts` and `failure-analysis.ts`; `capability --agents` discards `turns`/`minutes` from summary; 0 real-repo coding-agent procedure evals |

**Cross-Silo Relation Collisions (22 total — blocking naive flat merge):**
- **8 arity clashes:** `blocked` (2 vs 3), `changed` (2 vs 3), `expects` (2 vs 3), `paid_off` (2 vs 3), `predicts` (2 vs 3), `source` (3 vs 6), `stated` (2 vs 3), `untested` (1 vs 3).
- **14 same-arity collisions** (12 semantic domain clashes + 2 duplicates across `research` and `improvement`): `answer`, `answers`, `disputed`, `exhausted`, `holds`, `last_payoff`, `live`, `miss`, `overruled`, `precedent`, `progress`, `regressed`, `unread`, `violated`.

### 1.2 Live Core & CLI Concurrency Gaps Exposed at HEAD

1. **Unserialized `JournaledDatabase.commit` + Missing Store-Failure Rollback (Empirically Reproduced):** `FairSemaphore` in `packages/cli/src/server.ts` admits up to 16 concurrent HTTP/MCP requests per tenant, yet `JournaledDatabase.commit` mutates `this._database` in place before awaiting `store.append(entry)`. Under two concurrent async commits against `ObjectStoreJournalStore`, our probe (`lion-host-up-2026-12-04`) reproduced: **`concurrent async JournaledDatabase.commit rejected: 1 of 2 (in-memory facts=2, revision=2)`** — the rejected commit left its fact mutated in memory ahead of the persisted WAL revision and can self-fence `ObjectStoreJournalStore`.
2. **`LazyProllySpine` Disabled Under Any Invariant (Empirically Reproduced):** `loadDatabaseFromProlly` (`packages/core/src/logic/prolly.ts:910`) checks `if (invariants.length === 0)`. Because relation `"schema"` options desugar into invariants, any governed unified database loses demand-paged restore: **`LazyProllySpine attached with 0 invariants: true` vs `with 1 invariant: false`**.
3. **Storage, Multi-Tenant, Watch & MCP Gaps:**
   - `SqliteObjectStore` omits `PRAGMA busy_timeout` (immediate `SQLITE_BUSY` across processes), and `SqlObjectStore.stat` keeps `modifiedAt` only in an in-memory `Map` (breaking GC grace windows across restarts).
   - `TenantHost.hibernate()` lacks in-flight request ref-counting; `/v1/threads` omits tenant-scope verification in `authorizeRequest`; `allocateChildThread` performs full `saveDatabase()` serialization instead of `cloneToPrefix`.
   - `tellWatchers` fires synchronously inside `mutateDatabase` prior to `store.append` completion (allowing SSE `/v1/watch` to observe rolled-back writes), and SSE lacks `Last-Event-ID` cursor resume.
   - `serveMcpStdio` dispatches pipelined stdin JSON-RPC requests without serialization; `@lionlang/agent`'s `forkSubagent` shares the parent filesystem/shell without git worktree isolation.

---

## 2. Formal Proof Obligations Closed (`proof/valid? = true`)

All 4 obligations declared in `99d-up-frame.json` are mechanically closed (`open_obligation = []`):

| Obligation | Status | Verified Result (`proof/valid? = true`) |
|---|---|---|
| `up-ob-silo-and-mcp-audit` | **proved** | `22` cross-silo relation collisions (`8` arity clashes); `mcp-repo` drops `331/617` (`53.6%`) history decisions & `139/142` research relations (`1700.4 ms` cold seed, stale forever after `revision=0`); `203` friction lessons (`183` agent / `20` human); `0` CLI callers for `harness-stats.ts` & `failure-analysis.ts`. |
| `up-ob-concurrency-and-paging-gaps` | **proved** | Concurrent async `JournaledDatabase.commit` rejects `1 of 2` while leaving `2` facts mutated in memory ahead of `revision=2`; `LazyProllySpine` flips `true -> false` as soon as `1` invariant exists. |
| `up-ob-queue-safety-and-liveness` | **proved** | `up-unified-ontology.json` + `up-queue-protocol-proofs.json` + `up-fencing-zombie-reject.json`: namespaced `work/preflight` (`why` kernel-valid), commutative lattice ratchets (`85`, `15`), counterfactual scope collision & cross-agent staleness (`obs-1`), two-state `was` invariant rejecting zombie write (`old_epoch=2, new_epoch=1`), unbounded symbolic `proof/invariant` proving `0 <= holders <= 1` and `epoch >= last_fenced >= 0`, `proof/liveness` proving `ready ~> done` holds under `WF(claim, expire) + SF(complete)` and **fails (`false`) without expiry**, and `graph/cycles` detecting `0` clean vs `1` back-edge cycle. |
| `up-ob-scaling-and-eval-bounds` | **proved** | `up-scaling-and-eval-bounds.json`: `merge-main` guarantees `abort-max-retries` at **`N >= 4`** (`DEFAULT_MERGE_RETRIES=2`) and **`N >= 7`** (`MAX_MERGE_RETRIES=5`), wasting `45` / `190` / **`4,950`** pre-commit cycles at `N = 10 / 20 / 100` vs **`[42x, 52.5x]`** at `N=20` and **`[202x, 252.5x]`** at `N=100` for batch-5 speculative merging; a 2-turn DB bootstrap needs **`>= 3`** saved turns to break even and multiplies 1–2 turn trivial tasks by **`[2x, 3x]`**. |

---

## 3. Target Architecture: The Four Integrated Pillars

### Pillar 1: Namespaced Unified Project Ontology (`proj/*`)

One live, incrementally maintained Lion Project Database hosted by `lion serve` (Streamable HTTP MCP + HTTP JSON + SSE `/v1/watch`) backed by git-tracked hash-ID source shards and Prolly/ObjectStore WAL checkpoints:

- **Canonical Domain Namespaces (Zero Collisions):**
  - `res/*`: full research ontology (`res/source`, `res/claim`, `res/candidate`, `res/verdict`, `res/to_build`, `res/stage`, `res/caveat`, `res/live_lion_has`, `res/obligation`)
  - `hist/*`: full project record (`hist/commit`, `hist/decision`, `hist/rule`, `hist/behavior`, `hist/feature`, `hist/release`, `hist/finding`, `hist/at_risk`)
  - `plan/*`: executable Lion plans (`plan/expected`, `plan/observed`, `plan/satisfied`, `plan/pending`, `plan/complete`)
  - `pol/*`: architectural invariants, **all 203 `pol/friction` lessons**, and lattice `pol/ratchet_floor` (`aggregate/max`) / `pol/ratchet_ceiling` (`aggregate/min`)
  - `doc/*`: Diátaxis `doc/page`, `doc/block`, live `doc/covers`, and `doc/guideline` / `doc/procedure_phase`
  - `code/*`: `code/spec_module`, `code/symbol`, `code/file_hash`, `code/test_reaches` (union-lattice reach map)
  - `imp/*`: read-only projection of `improvement/` scores & directions (**experiment judging remains strictly executed by the pinned published Lion CLI** so HEAD changes cannot tamper with their own judge!)
  - `work/*`: live multi-agent operational state (`work/task`, `work/blocks`, `work/lease`, `work/scope_lock`, `work/assumption`, `work/observation`, `work/decision`, `work/verification`, `work/merge_item`, `work/friction_event`, `work/telemetry`)
  - `eval/*`: `eval/suite`, `eval/run`, `eval/metric`, `eval/pareto_frontier`
- **First-Class Cross-Domain Logical Connectives:**
  1. **`work/preflight(task_id)`**: joins `work/scope_lock` × `code/test_reaches` × `hist/rule_guards` × `pol/friction` × `res/caveat` × `work/active_lease` in **~5 ms** (benchmarked live: `5.05 ms` for 26 friction hits on 823 facts; `18.4 ms` load), surfacing every standing rule, past agent/human friction trap, peer lease overlap, and required test *before the agent writes a line of code*, with `why` + `proof/valid?` provenance.
  2. **End-to-End Lifecycle Lineage**: `res/candidate` ← `work/task` → `hist/decision` → `plan/complete` → `hist/release` → `doc/covers` → `imp/experiment`. Shipping a feature automatically resolves research `to_build` and updates doc coverage with zero manual `*-built.json` drift.
  3. **Cross-Agent Epistemic Staleness**: when Agent B lands a commit changing `code/file_hash(path, h2)`, Agent A's `work/observation(obs, task, path, h1, ...)` immediately derives `work/stale_observation(obs)` and notifies Agent A via SSE `watch`.
  4. **Git-Tree-Keyed Incremental Refresh + Schema Version Guard**: replaces `if (session.revision === 0)` so opening or querying after any commit/merge refreshes only changed shards, while a Beads-style schema version guard rejects stale CLI binaries cleanly.
  5. **Unified Cached TS-AST Probe Engine**: merges `packages/history/src/repo.ts` and `packages/site-runtime/src/research-live-probes.ts` into one shared content-addressed probe runtime (retiring regex `EXPORT_DECL_RE` drift).

### Pillar 2: Unlimited Parallel Multi-Agent Coordination (`CALM` + Kleppmann Fencing + Zuul Speculative Merge Queue)

To scale from $N = 1$ to arbitrary $N \gg 100$ concurrent agents without $O(N^2)$ merge storms or split-brain corruption:

1. **CALM Stratification (`analyzeCalm`):**
   - **Coordination-Free Plane (scales linearly to unlimited agents):** append-only hash-ID `work/observation`, `work/telemetry`, `work/friction_event`, `res/claim`, `code/test_reaches` (set union), `pol/ratchet_floor` (`aggregate/max`), `pol/ratchet_ceiling` (`aggregate/min`), plus horizontally scalable SWMR `ReadReplica`s for read-heavy preflight/research queries.
   - **Strictly Coordinated Plane (minimal critical section via CAS + `was` fencing):** `work/lease(task_id, agent_id, epoch, expires_at, worktree_id)`, `work/scope_lock(scope, task_id, agent_id, mode, epoch)`, and `work/merge_item(id, task_id, branch, head_sha, epoch)`.
2. **Kleppmann Fencing Tokens Enforced Inside Lion's Kernel:**
   - Every lease claim atomically increments `epoch` (`expectedRevision` OCC CAS).
   - Two-state `was` action invariant (`was(work/lease(t, _, e1)) ∧ work/lease(t, _, e2) ∧ e2 < e1 → REJECT`) + `epoch` verification on every task commit and merge submission guarantees a paused/GC'd/rate-limited zombie agent can NEVER corrupt a reclaimed task.
   - TTL lease expiry + `WF(expire)` guarantees starvation freedom (`ready ~> done` certified by `proof/liveness` + `proof/valid?`).
   - Fine-grained `read` (shared) vs `write` (exclusive) `work/scope_lock` at file/spec/symbol granularity prevents duplicate parallel implementations (like historical `duplicate-dist-freshness-scanners-after-concurrent-merge`) and feeds `work/claimable(task_id)`.
3. **Zuul-Style Speculative Merge-Queue Conductor (`Stage 3`):**
   - Agents never race `git merge --ff-only` on `main`. After passing local `plan_complete`, each agent enqueues `work/merge_item` and immediately claims the next unblocked `work/claimable` task.
   - One fenced Merge-Queue Conductor pops scope-disjoint batches (TCP-AIMD window: `+1` on green, `÷2` on red, floor 1), tests stacked speculative trees in parallel, bisects on failure, runs `regen` (`extract`, `build`, `docs`, `history write`) **once per batch** instead of $N(N-1)/2$ times, and fast-forwards `main`.
   - Cross-worktree compute-slot leases cap total concurrent Vitest/`tsc` worker pools across the host, eliminating `selectVitestMaxWorkers` oversubscription thrashing.

### Pillar 3: Required DB-First Operating Procedure (`AGENTS.md` → Auto-Replicated `CLAUDE.md`)

- **Single-Source Generation (`docs-model/repo/agents.json` + `render-repo.json`):** Delete the hand-duplicated `claude_body` prose blob; model goals, commands, and the 6-phase operating procedure as structured Lion facts rendered deterministically to `AGENTS.md` (≤ 200 lines), auto-replicated `CLAUDE.md` (≤ 200 lines, referencing `@AGENTS.md` + zero drifted repeats), `guidelines/operating-procedure.md` (full Datalog query cookbook & recovery manual), and dynamically interpolating live repo counts from the Project DB.
- **Magnitude-Tiered 6-Phase Database-First Operating Procedure:**
  - *Trivial Fast-Path (1–2 turn single-file typo/doc/comment edits):* lightweight `lion project prime --fast` (avoids the proven **`2x–3x`** turn multiplier on trivial tasks).
  - *Standard / Complex Tasks (multi-file, specs, policies, features, bugs, research):*
    1. **Prime & Claim:** `lion project prime` → claim `work/claimable` task (or register new hash-ID `work/task`) + fenced `work/lease` + `work/scope_lock`.
    2. **Reify Plan & Assumptions:** Assert `work/assumption` + `plan/expected` claims/probes into the Project DB before editing.
    3. **Preflight Query (Mandatory before 1st Edit):** Query `work/preflight(task_id)` for standing `hist/rule_guards`, past `pol/friction` traps (agent & human), `res/caveat`s, overlapping peer leases, and reached tests.
    4. **Execute & Observe:** Edit inside isolated worktree; record `work/observation` (bound to `code/file_hash`) and `work/decision` (`supersedes`/`contradicts`); react to any `work/stale_observation` from peer merges.
    5. **Verify (`plan_complete`):** Prove `plan/complete`, counterfactual `assuming` check, `policy`, `extract --check`, `affected --run`; attach `work/verification` facts (enforced by DB completion invariant).
    6. **Enqueue Merge & Record Friction:** Enqueue `work/merge_item` (carrying lease `epoch`) and emit structured `work/telemetry` + `work/friction_event` facts (never ephemeral chat-only reflections!).

### Pillar 4: Operating-Procedure Evals & Continuous GEPA Hill-Climbing (`bun run proc-eval`)

1. **Magnitude-Stratified Real-Repo Task Corpus:** Isolated ephemeral worktree clones across 5 tiers — `XS` (1-file probe/doc), `S` (bug fix + property test), `M` (spec extraction + policy invariant + history note), `L` (cross-package feature + docs-model + research live probe), and `P-N` (concurrent 4/8/16-agent swarm on mixed disjoint/overlapping scopes) — paired with an external `$LION_HELD_OUT` split (never readable by the optimizer).
2. **Core Derived Metrics (Computed in Lion Rules from Transcripts + Project DB):**
   - **Task Completion & First-Pass Gate Rate** (`plan_complete` + tests + policy + history + docs green on attempt 1)
   - **Magnitude-Normalized Turns, Tokens, USD & Wall-Minutes** (`turns / magnitude_weight`, fixing `capability --agents` discarding `turns`/`minutes`)
   - **Agent Friction Index (AFI):** pre-commit rejections + hook retries + schema/DSL errors + wasted edit-fail loops + `work/friction_event(source="agent")` per task
   - **Human Friction Index (HFI):** automated checklist audit seeded directly from all **20 historical human-caught friction classes** (monolith regrowth, hardcoded counts, unexamined caveats, skipped spec extraction, missing completion proof, stale SDK versions, silent CLI typos) + live PR human-intervention/review-round counters
   - **Epistemic Discipline:** `query_before_act_rate` (DB query before 1st edit) & `early_assumption_catch_ratio` (assumptions overturned pre-commit vs post-commit/human review)
   - **Parallel Scalability:** `merge_conflict_rate`, `ff_retry_count`, `duplicate_work_rate`, `effective_throughput_speedup(N)`
3. **Statistically Gated GEPA Reflective Hill-Climbing:**
   - Wire already-built `packages/metrics/src/harness-stats.ts` (`pairedSignFlipPermutation`, `hierarchicalClusterBootstrap`, `wilcoxonSignedRank`, `holmBonferroniAdjust`, `evaluateTostEquivalence`, `pairedInteractionDiD` across frontier & lower-tier models to catch crutch-to-cage reversals!) and `failure-analysis.ts` (`ppv@pi0`, exact Fisher, `earliest-unrecovered-failure`, `screenCheating`) directly into `bun run proc-eval` and `bun run loop`.
   - Feed `earliest-unrecovered-failure` + `work/friction_event` clusters to a GEPA-style natural-language reflector (ICLR 2026: up to 35× fewer rollouts than GRPO; Anthropic: agent-rewritten MCP tool descriptions cut completion time by **40%**) that proposes targeted updates to `docs-model/repo/agents.json`, MCP tool descriptions, or `work/preflight` rules — accepting a candidate ONLY when constraints & HFI do not regress, public paired permutation + 95% cluster-bootstrap CI + Holm-Bonferroni pass, and `$LION_HELD_OUT` confirms non-regression under the pinned published Lion judge.

---

## 4. Concrete Caveats, Tradeoffs & Required Gates (Goal #8 — Zero Unexamined Adoptions)

Every recommended adoption carries explicit caveats, package boundaries, and gates enforced by our run's `unexamined_adoption` invariant (`0` unexamined adoptions):

| Candidate (Stage) | Package Placement | Concrete Caveats & Lion Impacts | Required Gate / Mitigation |
|---|---|---|---|
| `core-cli-concurrency-hardening` (Stage 1, Rank 1) | `@lionlang/core` (3 targeted specs: `journal`, `prolly`, `watch`), `@lionlang/cli`, `@lionlang/metrics` | Modifies 3 `@lionlang/core` specs (complexity/perf risk); single-shard serialized write queue inherently caps single-shard peak write throughput (~100s–1000s tx/s). | Zero new public special forms; pass `measure`/`bench`/`scale`/`mutate`; gate `LazyProllySpine` lazy-open on read-only or relation-scoped invariant checks; route high-volume telemetry through CALM plane or tenant shards. |
| `namespaced-unified-project-db` (Stage 1, Rank 1) | `@lionlang/metrics`, `@lionlang/history`, `@lionlang/site-runtime`, `@lionlang/cli` (**0 `@lionlang/core` bloat**) | Full repo unification (~15k–30k facts) risks boot latency (`openRepoBrain` already takes `1700.4 ms` cold) and cross-worktree schema skew; **`overturns`** prior separate-model layout (`research-compounds` / `one-model-of-development`). | Git-tree-SHA snapshot caching + Beads-style schema-version guard; demand-page cold corpora via `LazyProllySpine`/`LsmSpine`; **keep `improvement/` judge isolated on pinned published CLI**; ask user before retiring silo boundaries. |
| `hash-id-sharded-conflict-free-records` (Stage 1, Rank 8) | `research/`, `improvement/`, `docs-model/`, `policy/`, `@lionlang/metrics` (**0 `@lionlang/core` bloat**) | Replacing `NN-` filenames breaks implicit lexical ordering unless shards declare explicit dependency/timestamp metadata; increases small file count in git. | Require `depends_on`/`created_at` fields on new hash-ID shards + deterministic topological replay while preserving backward-compatible loading of existing `00`–`105` files. |
| `single-source-db-first-agents-procedure` (Stage 1, Rank 11) | `docs-model/`, `AGENTS.md`, `CLAUDE.md`, `guidelines/` (**0 `@lionlang/core` bloat**) | Mandatory 2-turn DB bootstrap multiplies 1–2 turn trivial task cost by **`[2x, 3x]`** (`proof/bounds` verified) and needs `>= 3` saved turns to break even; over-prescriptive prompts risk frontier crutch-to-cage degradation. | Magnitude-tiered fast-path for trivial 1–2 turn single-file edits; keep `AGENTS.md` and auto-replicated `CLAUDE.md` ≤ 200 lines each; offload dynamic state to `lion project prime` and reference queries to `guidelines/operating-procedure.md`. |
| `calm-fenced-agent-work-queue` (Stage 2) | `@lionlang/metrics`, `@lionlang/agent`, `policy/` (**0 `@lionlang/core` bloat**) | Coarse scope locks over-serialize hub files (`package.json`, stdlib barrel); lease TTL expiry trades crash recovery latency against false expiry during slow builds; introduces shared daemon dependency. | File/spec/symbol granularity with `read` (shared) vs `write` (exclusive) modes; shard hub registries; out-of-band heartbeats + `was` fencing tokens; auto-spawn shared local `lion serve` per common git-dir with offline single-agent fallback. |
| `procedure-eval-and-gepa-hill-climbing` (Stage 2) | `@lionlang/metrics`, `improvement/` (**0 `@lionlang/core` bloat**) | Multi-agent evals consume 4×–15× chat tokens (real dollar cost & latency) and risk Goodhart overfitting to public eval cases or weakening procedure safety to game turn counts. | `$25` default experiment budget cap; screen on deterministic replay + ~20 stratified public tasks with paired permutation, cluster bootstrap, Holm-Bonferroni, TOST, DiD, and `screenCheating`; confirm winners on external `$LION_HELD_OUT` under pinned judge. |
| `speculative-merge-queue-conductor` (Stage 3) | `@lionlang/metrics` (**0 `@lionlang/core` bloat**) | Adds queueing overhead when $N=1$; high branch failure rates waste speculative stacked CI compute (Zuul's documented failure-retest tradeoff); autonomous merging conflicts with branch-only human approval for rule-overturning changes. | Fast-path window=1 at queue depth 0; mandatory local `plan_complete` pre-enqueue gate; TCP-AIMD window halving + binary bisection; require explicit human approval gate whenever `overturns` holds. |

---

## 5. Intentional Constraints Requiring User Confirmation (`overturns`)

Per `AGENTS.md` Goal #7, the research model mechanically flags two existing recorded decisions touched by this design:

1. **`separate siloed research, history, and improvement project models`** (`history/notes/research-compounds.json`, `history/notes/research-model-of-development.json`, `research/runs/self-improvement/plan.md` §8):
   - *Recommendation:* Approve **logical unification** into one namespaced Lion Project Database (`res/*`..`eval/*`) backed by the existing git-committed source folders, while explicitly preserving `improvement/`'s **isolated pinned published-CLI judge** so HEAD edits can never weaken their own scoring engine.
2. **`AGENTS.md and CLAUDE.md under 200 lines each`** (probed in `history/research/probes/`):
   - *Recommendation:* **Keep** the 200-line ceiling intact! Put the concise 6-phase DB-first operating procedure in `AGENTS.md` (≤ 200 lines) with automatic single-source replication to `CLAUDE.md` (≤ 200 lines), place the exhaustive query/schema/recovery manual in `guidelines/operating-procedure.md`, and serve dynamic project context via `lion project prime`. (Expanding `AGENTS.md` past 200 lines was automatically deferred as `unbounded-monolithic-agents-md`.)

---

## 6. Assumptions Tested (5 Overturned, 1 Confirmed) & Epistemic Limits

### Assumptions Overturned by HEAD Probes
1. `up-a-flat-merge-collision-free` — **Overturned (`up-l1`):** Expected `0` relation collisions across project models; found **`22`** (`8` arity clashes + `14` same-arity collisions).
2. `up-a-mcp-repo-complete` — **Overturned (`up-l4`):** Expected `0` dropped research relations in `mcp-repo.ts`; found **`139 of 142`** dropped (plus **`331 of 617`** history decisions dropped and permanent staleness after `revision === 0`).
3. `up-a-journal-concurrent-safe` — **Overturned (`up-l11`):** Expected `0` failures under concurrent async `JournaledDatabase.commit`; found **`1 of 2` rejected while leaving `2` facts mutated in memory ahead of `revision=2`**.
4. `up-a-prolly-lazy-with-invariants` — **Overturned (`up-l16`):** Expected `LazyProllySpine` active with invariants; found **`false`** (disabled whenever `invariants.length > 0`).
5. `up-a-harness-stats-wired` — **Overturned (`up-l7`):** Expected `harness-stats.ts` wired into CLI evals; found **`0` CLI callers** (same for `failure-analysis.ts`).

### Assumption Confirmed
6. `up-a-lion-proves-fenced-queue` — **Confirmed (`up-l25`, `up-l26`):** Lion at HEAD already expresses and kernel-verifies (`proof/valid? = true`) the namespaced preflight ontology, lattice ratchets, two-state `was` zombie rejection, unbounded symbolic lease safety, fair queue liveness, and DAG acyclicity.

### Epistemic Limits & Single-Origin Dependencies
- **Benchmark scope limit:** The unified namespaced prototype benchmark (`18.4 ms` load / `5.05 ms` preflight query) measured `823` facts (`617` decisions + `203` friction lessons + `3` work facts) in memory; full-corpus scaling (~20k–30k facts including all `6,153` history claims, `2,718` research claims, `808` doc blocks, and V8 reach maps) must be benchmarked with `LazyProllySpine`/`LsmSpine` once Stage 1 lands.
- **No live multi-agent LLM trial yet:** Turn-reduction and AFI/HFI gains from DB-first `AGENTS.md` are bounded analytically (`>= 3` saved turns to beat 2-turn bootstrap) and supported by external precedents (Anthropic's `40%` completion-time cut from tool-description refinement; GEPA's `6%–20%` gain at up to `35x` fewer rollouts), not yet measured on live Lion repo tasks — establishing that empirical baseline is literally Stage 2 (`procedure-eval-and-gepa-hill-climbing`).
- **Single-origin external claims:** GEPA's `35x` rollout reduction and Anthropic's `40%` tool-ergonomics speedup and `4x–15x` multi-agent token multiplier each rest on their respective single primary publishers; Lion's own `bun run proc-eval` will validate actual effect sizes on Lion's codebase.
- **Zero disputes, zero misquotes, zero unquoted numbers, zero probe contradictions:** Every quote across all 2,790 model claims matches its verbatim saved source (`check-quotes.mjs`: 0 missing).

---

## 7. Sources

- **Empirical & Formal Lion Sources (HEAD `fd4811f7`):** `lion-host-up-2026-12-04` (`research/probes/unified-project-db/run.mjs`), `lion-probes-up-2026-12-04` (`up-unified-ontology.json`, `up-queue-protocol-proofs.json`, `up-fencing-zombie-reject.json`, `up-scaling-and-eval-bounds.json`), and live offline capability probes (`research/probes/capabilities/unified-project-db.json`).
- **External Primary Sources:** `up-beads-readme` (Beads/Dolt README), `up-kleppmann-locking` (Martin Kleppmann, *How to do distributed locking*, 2016), `up-zuul-gating` (Zuul CI *Project Gating*), `up-anthropic-harnesses` (Anthropic, *Effective harnesses for long-running agents*, Nov 2025), `up-anthropic-multiagent` (Anthropic, *How we built our multi-agent research system*, Jun 2025), `up-gepa-arxiv` (Agrawal, Khattab, Stoica, Zaharia et al., *GEPA*, arXiv:2507.19457, ICLR 2026 Oral), and reused shared primary source `sc-calm-cacm` (Hellerstein & Alvaro, *Keeping CALM*, CACM).
