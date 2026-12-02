# What Can Lion Learn and Adopt from “The Bitter Lesson for Agent Memory”?

**Run:** `bitter-lesson-agent-memory` (steps `89-bl-frame`, `90-bl-lion`, `91-bl-sources`; also added `unexamined_adoption` to `01-frame.src.json` and `checks.json`)  
**Primary target analyzed:** Arjun Kumar, [*The bitter lesson for agent memory*](https://hatchery.build/blog/the-bitter-lesson-for-agent-memory) (Hatchery, 2026-12-02)  
**Corroborating primary sources:** Tardigrade Log Library & *Why Tardigrade?* (`bl-tardigrade-log`, `bl-tardigrade-why`, same publisher `Hatchery (Arjun Kumar)` so one voice never counts twice), Anthropic [*The components of agent memory*](https://www.anthropic.com/research/components-of-agent-memory) (`bl-anthropic-memory`, 2026-11-06), OpenAI Codex [`codex-rs/memories`](https://github.com/openai/codex/blob/main/codex-rs/memories/README.md) (`bl-codex-memories`), Letta & UC Berkeley [*Sleep-time Compute*](https://arxiv.org/abs/2504.13171) (`bl-letta-sleeptime`), Richard Sutton [*The Bitter Lesson*](http://www.incompleteideas.net/IncIdeas/BitterLesson.html) (`bl-sutton-bitter-lesson`), [SQLite FTS5 Documentation](https://www.sqlite.org/fts5.html) (`bl-sqlite-fts5`), and existing model source Datomic Log API (`dt-datomic-log`).  
**Lion version probed:** `@lionlang/core` `0.25.0` / `@lionlang/cli` `0.24.0` / `@lionlang/agent` at commit `12924fd`  
**Probes:** 4 executable Lion language probes (`research/probes/bl-*.json`, saved in `research/sources/lion-probes-bl-2026-12-02.txt`) + 6 host, scaling, and risk probes (`research/probes/bitter-lesson/run.mjs`, saved in `research/sources/lion-host-bl-2026-12-02.txt`).

---

## Executive Answer

Hatchery's thesis applies Richard Sutton's Bitter Lesson directly to agent memory: **specialized memory systems (Mem0, Supermemory, Mastra, open-loop compaction) lose task-relevant information by compressing raw experience before future queries are known.** Giving an agent closed-loop search and structured query tools over its own immutable event log defers compression until query time:

- **Beats specialized memory stores on accuracy and cost:** On DolphinBench (GPT-5.6 Luna), raw-log search scores **85.7% at \$4.73**, beating Graphon (84.0% at \$11.84) at under half the cost and Mem0 (70.7% at \$96.21) at one-twentieth the cost, while leading LongMemEval V1 (**94.6% S / 92.2% M**) and BEAM up to **10M tokens**.
- **Scales with model intelligence and context size:** Moving from GPT-6 Luna to GPT-6.1 Sol lifts DolphinBench from **87.2% (\$2.47) → 93.8% (\$36.38)** (beating bare 500K in-context learning at ~8–10× lower cost), and widens the accuracy gain as logs grow (**+6.4 pts on BEAM-100K → +9.9 pts on BEAM-1M → +13.8 pts on BEAM-10M**; **+8.8 pts on LongMemEval V1-S → +10.8 pts on V1-M**).
- **Dreaming / sleep-time wikis are a scaffold, not a universal win:** On Continual Learning Bench (`database_exploration`), sleep-time wikis lift mid/small models (**+0.227 Sonnet 5.5, +0.134 Haiku 5.5, +0.118 GPT-6 Luna**) but vanish on frontier models (**−0.004 GPT-6.1 Terra, −0.011 Opus 5.5**). Anthropic independently confirms wikis help on multi-document synthesis (**87% vs 73%** on merger questions; **61% vs 53%** and **−20,000 tokens/question** on 350K Stainless files), yet show no clear gain on single-document search and can bloat larger than the raw corpus (*Borges map*). Letta's *Sleep-time Compute* confirms pre-computation cuts test-time compute **~5×** when queries are *predictable*, while raw-context test-time compute wins when queries are unpredictable.

### How Lion Compares Today — and What to Adopt (With Full Lion-Impact Caveats)

Lion `0.25.0` **already has** the lossless L2 foundation and declarative L0 mechanics: append-only `JournaledDatabase` WAL + Prolly checkpoints, fast AVET range seeks (**2.08 ms** for a 21-row sequence window over 10,000 events), declarative L0 materialized views with automatic superseding invalidation (`assuming` flips `Lisbon → Berlin`) and kernel-verified provenance (`why` + `proof/valid? = true`), and **2.95 ms** 3-way CoW `journal.fork()` over 2,000 events.

Weighing **11 mechanisms** under Lion's shared ontology — with a frame invariant forbidding any `worth adopting` candidate from shipping without explicit Lion-impact caveats (`unexamined_adoption = 0`) — derives **6 gated Stage-1 candidates (`worth adopting`)**, **3 automatic deferrals** (`1` for Goal #2 complexity cost, `2` for Goal #1 composability breaks), **1 guarantee conflict**, and **1 already-native baseline**:

| Tier / Global Rank | Candidate & Package | Gains / Pubs | Derived Verdict | Concrete Lion Caveats & Required Gates |
|---|---|---:|---|---|
| **Tier 1 (Rank 1, tie)** | **`agent-closed-loop-log-retrieval`** (`@lionlang/agent`, `@lionlang/cli`) — Sandboxed `memory-query`, `log-search`, `log-read`, `log-describe` + multi-session archive | 3 / 3 | **Worth adopting** (Stage 1) | **1. Security/WAL bypass (Probe 6):** `queryMemory` currently runs unsandboxed (`queryMemoryAllowedWriteWithoutSandbox: true`, `journalRevisionUnchangedByRogueWrite: true`). **2. Compaction thrash:** tool results append back into `message`, re-triggering `compact_threshold`. **3. Cold-query latency** (`inherent_limit`). **Gate:** enforce `safeStdlib`, read-only `DatabasePermissions`, `ExecutionLimits`, and strict row/byte truncation. |
| **Tier 1 (Rank 1, tie)** | **`budgeted-provenance-l0-cache`** (`@lionlang/agent`) — Prompt-cache-stable, budgeted L0 cache with `source_seqs` and event/TTL invalidation | 3 / 3 | **Worth adopting** (Stage 1) | **1. LLM prompt-cache busting:** re-ordering L0 every turn by `usage_count` invalidates KV prefixes (5×–10× input cost; Codex sorts stably by thread ID). **2. Semantic staleness poisoning:** key-based rules cannot catch prose contradictions; bad notes poison every turn (Anthropic). **3. Eviction amnesia / rich-get-richer bias.** **Gate:** freeze L0 in stable ascending ID order per session epoch, mandate `source_seqs`, and support declarative + manual invalidation. |
| **Tier 1 (Rank 4)** | **`native-full-text-bm25-search`** (`@lionlang/core`) — Minimal opt-in inverted index, view-aware BM25/rank search, and snippets | 3 / 2 | **Worth adopting** (Stage 1) | **1. Core spec bloat (Goal #2):** `specs/database.lion.json` is already 17,884 lines. **2. Exact-number tension:** BM25 `ln` is irrational (`bm25()` returns a real float). **3. View & GDPR composability:** must respect `assuming`, `db/as-of`, `db/filter`, `why`, and scrub postings on `excise()`. **4. Memory/write amp & `LsmSpine`:** 1.5×–3× RAM over text columns; must not re-hydrate spilled `LsmSpine` relations. **Gate:** opt-in `{ fulltext: [columns] }`, Unicode tokenization only (**no English Porter stemmer in core**), rank-only or scaled exact rational scores with `valueKey` tie-breaking, view filtering, and `excise` scrubbing. |
| **Tier 2 (Rank 12, tie)** | **`checkpoint-preserving-tx-history`** (`@lionlang/core`) — Opt-in demand-paged, excise-aware tx history across `compact()` + reopen | 2 / 2 | **Worth adopting** (Stage 1) | **1. Unbounded storage growth:** retaining all tx history defeats `compact()`'s space reclamation on high-churn DBs. **2. Lazy restore regression:** eager hydration breaks `openJournal()`'s lazy Prolly restore (~1.5 ms / 3 reads). **3. GDPR `excise()` coupling:** must scrub persisted tx segments too. **Gate:** separate demand-paged Prolly segment tree loaded lazily only on `db/tx-log`/`history`/`as-of`/`since`, opt-in retention policy, and `excise` scrubbing. |
| **Tier 2 (Rank 12, tie)** | **`closed-loop-fork-replay-consolidation`** (`@lionlang/agent` only) — Held-out-validated CoW fork-and-replay consolidation | 2 / 2 | **Worth adopting** (Stage 1) | **1. Goodhart overfitting:** optimizing against past checkpoints hurts unpredictable future queries (Letta). **2. LLM replay cost & judge variance:** `V × K` inference multiplier even though CoW fork is `2.95 ms`. **3. Async merge drift (`ConflictError`).** **Gate:** async idle-time over bounded sample, held-out checkpoint split, kept strictly outside `@lionlang/core`, isolated consolidation relations. |
| **Tier 2 (Rank 18)** | **`event-log-shape-introspection`** (`@lionlang/core`, `@lionlang/cli`) — Bounded, filter-aware `db/describe` & richer `lion_inspect` | 2 / 1 | **Worth adopting** (Stage 1) | **1. O(N) scan cost** on open JSON payload columns. **2. Sampling blindness:** bounded samples can miss rare events or mid-log migrations (`prc_v2`). **3. PII leakage:** sample rows can leak private data. **Gate:** explicit `cursor`/`limit` pagination, report total vs sampled counts, honor `db/filter` & `DatabasePermissions` with opt-in redacted samples. |
| **Deferred (Goal #2)** | **`opt-in-citation-grounded-l1-wiki`** — Sleep-time LLM wiki consolidation pipeline | — | **Defer (high complexity)** (`passed_over`) | `complexity_cost` (`opt_in_mode`): sleep-time LLM prompts/orchestration/staleness lag with **zero or negative frontier-model gain** (`−0.004` GPT-6.1 Terra, `−0.011` Opus 5.5) and Borges wiki bloat risk; lossless logs + BM25 + `db/describe` + stable L0 cover the primary use case without `@lionlang/core` bloat. |
| **Deferred (Goal #1)** | **`lossy-ingest-time-fact-extraction`** — Open-loop per-turn atomic fact extraction discarding raw transcripts (Mem0 style) | — | **Defer (breaks composability)** (`passed_over`) | `composability_break` (`always_on`): disables lossless query-time recall and `why` provenance. |
| **Deferred (Goal #1)** | **`unbounded-static-memory-injection`** — Static prompt injection of all accumulated notes/wikis without budgets | — | **Defer (breaks composability)** (`passed_over`) | `composability_break` (`always_on`): degrades instruction adherence (Claude Code warning) and risks exceeding raw corpus size. |
| **Rejected** | **`raw-sql-text-query-frontend`** — Raw SQL text queries over SQLite event tables as native query layer | — | **Conflicts with what Lion guarantees** (`passed_over`) | Violates `"every program is valid JSON"`; Lion JSON Datalog + BM25 covers the same query surface. |
| **Baseline** | **`lossless-event-log-and-provenance`** — Append-only journal, AVET range windows, declarative L0 views, `why` + `proof/valid?` | — | **Lion does this already** | — |

---

## What Lion Probes Proved at `12924fd`

### 1. `@lionlang/agent` Traps the Agent in Lossy Compaction & Exposes Unsandboxed `queryMemory` (Probes 1 & 6)
- **L2 is already lossless (Probe 1):** After compaction (`compactionCutoff: 7`), `losslessL2MessageCount: 8` and `losslessL2RetainsBlueBottle: true`.
- **Closed-loop retrieval is missing (Probe 1):** `runTool` rejects `log-describe`, `memory-query`, and `log-search` with `Unknown tool "..."`.
- **L0 injection is unbounded and provenance-free (Probe 1):** All 15 `agent_note` rows are injected unconditionally with keys `["content", "id", "topic"]` (no `source_seqs`, no usage rank, no budget, no TTL).
- **Live security/durability hazard (Probe 6):** Calling `host.queryMemory(["fact", ["agent_note", "rogue-1", ...]])` succeeds (`queryMemoryAllowedWriteWithoutSandbox: true`), mutates live `journal.database` (`rogueFactVisibleInLiveDb: true`), and leaves `journal.revision` unchanged (`journalRevisionUnchangedByRogueWrite: true`) — bypassing the WAL completely because `packages/agent/src/runtime.ts` omits `safeStdlib`, `ExecutionLimits`, and read-only `DatabasePermissions`.

### 2. Silent `db/tx-log` & `db/history` Loss Across `JournaledDatabase.compact()` + Reopen (Probe 2)
- **Before compaction:** `txLogBeforeCompact: 3`, `historyBeforeCompact: 3`, `hasSessionMetaBeforeCompact: true`.
- **After compact + reopen:** `txLogAfterReopen: 1`, `historyAfterReopen: 1`, **`hasSessionMetaAfterReopen: false`**, `liveEventCountAfterReopen: 1`.
- **Tradeoff:** Preserving this history must live in an opt-in, demand-paged, `excise`-aware Prolly segment tree (`specs/prolly.lion.json` is already 7,826 lines) so `compact()` retains bounded storage by default and `openJournal()` stays lazy.

### 3. AVET Range Windows vs Linear Unindexed Text Scans (Probe 3, `bl-fts-gap.json`, `bl-db-search-missing.json`)
- **AVET range window (`seq >= mid-10 && seq <= mid+10`, 21 rows at `N=10,000`):** **`2.08 ms`**.
- **Unindexed two-term text scan (`string/includes` + `string/toLowerCase`, `N=10,000`):** **`57.55 ms`** (**~28× slower**).
- `["db/search", "msg", "Blue Bottle"]` errors (`Nothing is bound to "db/search"`), and `string/includes` misses unordered queries (`"coffee Blue Bottle"` → `[]`) and case variations (`"blue bottle"` → `[]`).
- **Core complexity boundary (Probe 6):** `specs/database.lion.json` is already **17,884 lines**, reinforcing that core FTS must stay strictly minimal (opt-in Unicode tokenization without English stemming, no floating-point BM25 inside proofs, view-filtered over `assuming`/`db/as-of`/`db/filter`, and `excise`-scrubbed).

### 4. MCP `lion_search` Is Schema-Only and `lion_inspect` Lacks Payload-Shape Introspection (Probe 4)
- `lionSearchForFactContentBlueBottle: 0` vs `lionSearchForSchemaTermEventLog: 1`.
- `lionInspectRelationKeys: ["columns", "description", "facts", "name"]` (`lionInspectHasSamplesOrObservedPayloadFields: false`).

### 5. Confirmed Native Strengths (`bl-l0-cache-provenance.json`, `bl-fork-replay-consolidation.json`, Probe 5)
- `l0_cache` derives `Lisbon` with `why` certified (`proof/valid?: true`) and flips to `Berlin` under `assuming`.
- Forking 3 CoW branches over 2,000 events takes **`2.95 ms`** (`mainRemainsUnmutated: true`), and declarative checkpoint replay scores `baseline_errors: 3`, `variant_a_stale_summary_errors: 3`, `variant_b_post_migration_errors: 0`.

---

## Package-Boundary Implementation Strategy (Zero-Core-Bloat First)

1. **Start outside `@lionlang/core` (`@lionlang/agent` & `@lionlang/cli` — zero core spec growth):**
   - Sandbox `queryMemory` (`safeStdlib` + read-only `DatabasePermissions` + `ExecutionLimits`), expose byte-capped `memory-query`, `log-read` (AVET seq window), `log-search`, and `log-describe` in `AgentHost.runTool`, and stabilize L0 context injection in ascending ID order per session epoch with mandatory `source_seqs` and strict token/line budgets.
2. **Keep `@lionlang/core` additions minimal, opt-in, and deeply integrated:**
   - `checkpoint-preserving-tx-history`: opt-in demand-paged tx-history Prolly segment tree scrubbed by `excise()`.
   - `native-full-text-bm25-search`: opt-in `{ fulltext: [columns] }` Unicode inverted index, deterministic rank-only or scaled-rational scoring (no floating-point `ln` in proofs, no English stemmer), view-aware across `assuming`/`db/as-of`/`db/filter`, scrubbed by `excise()`, and spill-safe on `LsmSpine`.
   - `event-log-shape-introspection`: cursor/limit-bounded, filter-aware `db/describe` reporting total vs sampled counts.
3. **Keep consolidation strictly in `@lionlang/agent` and defer wiki dreaming:**
   - `closed-loop-fork-replay-consolidation` runs offline with a held-out checkpoint split; `opt-in-citation-grounded-l1-wiki` is deferred (`defer (high complexity)`).

---

## Assumptions Tested

| Assumption | Verdict | Witness |
|---|---|---|
| `bl-agent-exposes-log-tools` | **Overturned** | `bl-l9` (Probe 1: `Unknown tool` for `memory-query`, `log-search`, `log-describe`) |
| `bl-compact-preserves-tx-log` | **Overturned** | `bl-l14` (Probe 2: `txLog` `3 → 1`, `history` `3 → 1`, `hasSessionMetaAfterReopen: false`) |
| `bl-lion-has-bm25-fts` | **Overturned** | `bl-l4` (`bl-db-search-missing.json`: `Nothing is bound to "db/search"`) |
| `bl-mcp-search-reads-content` | **Overturned** | `bl-l19` (Probe 4: `lionSearchForFactContentBlueBottle: 0`) |
| `bl-dreaming-always-helps-frontier` | **Overturned** | `bl-s21` (Hatchery CL-Bench `−0.004` / `−0.011`), `bl-s35` (Anthropic LAB single-doc no-gain & Borges bloat) |
| `bl-l0-views-provenance-work` | **Confirmed** | `bl-l1` (`bl-l0-cache-provenance.json`: `provenance_valid: true`, `Lisbon → Berlin`) |

---

## Limits & Evidence Notes

- **Unreachable companion repository:** `https://github.com/clavia-labs/agent-memory-benchmarks` returned `HTTP 404` on 2026-12-02; benchmark percentages are therefore single-origin to Hatchery (`bl-hatchery-blog`), while architectural conclusions and caveats are independently corroborated across six external primary publishers plus Lion probes.
- **Proposed L0/L1/L2 hierarchy not yet benchmarked by Hatchery:** As Arjun Kumar notes, the three-tier synthesis is a design proposal for a future post rather than a benchmarked implementation.
