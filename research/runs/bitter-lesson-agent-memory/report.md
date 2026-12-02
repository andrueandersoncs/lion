# What Can Lion Learn and Adopt from “The Bitter Lesson for Agent Memory”?

**Run:** `bitter-lesson-agent-memory` (steps `89-bl-frame`, `90-bl-lion`, `91-bl-sources`)  
**Primary target analyzed:** Arjun Kumar, [*The bitter lesson for agent memory*](https://hatchery.build/blog/the-bitter-lesson-for-agent-memory) (Hatchery, 2026-12-02)  
**Corroborating primary sources:** Tardigrade Log Library & *Why Tardigrade?* (`bl-tardigrade-log`, `bl-tardigrade-why`, same publisher `Hatchery (Arjun Kumar)` so one voice never counts twice), Anthropic [*The components of agent memory*](https://www.anthropic.com/research/components-of-agent-memory) (`bl-anthropic-memory`, 2026-11-06), OpenAI Codex [`codex-rs/memories`](https://github.com/openai/codex/blob/main/codex-rs/memories/README.md) (`bl-codex-memories`), Letta & UC Berkeley [*Sleep-time Compute*](https://arxiv.org/abs/2504.13171) (`bl-letta-sleeptime`), Richard Sutton [*The Bitter Lesson*](http://www.incompleteideas.net/IncIdeas/BitterLesson.html) (`bl-sutton-bitter-lesson`), [SQLite FTS5 Documentation](https://www.sqlite.org/fts5.html) (`bl-sqlite-fts5`), and existing model source Datomic Log API (`dt-datomic-log`).  
**Lion version probed:** `@lionlang/core` `0.25.0` / `@lionlang/cli` `0.24.0` / `@lionlang/agent` at commit `12924fd`  
**Probes:** 4 executable Lion language probes (`research/probes/bl-*.json`, saved in `research/sources/lion-probes-bl-2026-12-02.txt`) + 5 host & scaling probes (`research/probes/bitter-lesson/run.mjs`, saved in `research/sources/lion-host-bl-2026-12-02.txt`).

---

## Executive Answer

Hatchery's thesis applies Richard Sutton's Bitter Lesson directly to agent memory: **specialized memory systems (Mem0, Supermemory, Mastra, open-loop compaction) lose task-relevant information by compressing raw experience before future queries are known.** Instead, giving an agent closed-loop search and structured query tools over its own immutable event log defers compression until query time:

- **Beats specialized memory stores on accuracy and cost:** On DolphinBench (GPT-5.6 Luna), raw-log search scores **85.7% at \$4.73**, beating Graphon (84.0% at \$11.84) at under half the cost and Mem0 (70.7% at \$96.21) at one-twentieth the cost, while leading LongMemEval V1 (**94.6% S / 92.2% M**) and BEAM up to **10M tokens**.
- **Scales with model intelligence and context size:** Moving from GPT-6 Luna to GPT-6.1 Sol lifts DolphinBench from **87.2% (\$2.47) → 93.8% (\$36.38)** (beating bare 500K in-context learning at ~8–10× lower cost), and widens the accuracy gain as logs grow (**+6.4 pts on BEAM-100K → +9.9 pts on BEAM-1M → +13.8 pts on BEAM-10M**; **+8.8 pts on LongMemEval V1-S → +10.8 pts on V1-M**).
- **Dreaming / sleep-time wikis are a scaffold, not a universal win:** On Continual Learning Bench (`database_exploration`), sleep-time wikis lift mid/small models (**+0.227 Sonnet 5.5, +0.134 Haiku 5.5, +0.118 GPT-6 Luna**) but vanish on frontier models (**−0.004 GPT-6.1 Terra, −0.011 Opus 5.5**). Anthropic independently confirms wikis shine when paired with search on multi-document synthesis (**87% vs 73%** on merger questions; **61% vs 53%** and **−20,000 tokens/question** on 350K Stainless files), yet show no clear gain on single-document search and can even bloat larger than the raw corpus (*Borges map*). Letta's *Sleep-time Compute* independently confirms pre-computation cuts test-time compute **~5×** when queries are *predictable*, while raw-context test-time compute wins when queries are unpredictable.
- **Target architecture — 3-Tier Memory Hierarchy over an Immutable Event Log:**
  - **L2 (Lossless Event Log):** Immutable append-only source of truth, unlimited capacity (`behavior = f(log)`).
  - **L1 (High-Scent Index, 1 hop):** BM25 full-text search with highlighted snippets, event-shape `describe`, and linked episode/session summaries pointing into L2 sequence ranges.
  - **L0 (Hot Cache, 0 hops):** Small, access-frequency-ranked materialized views injected in context with mandatory L2 provenance references and event-driven / TTL invalidation.

### How Lion Compares Today — and What to Adopt

Lion is **remarkably close** to being the ideal native substrate for this exact L0/L1/L2 architecture — our probes prove Lion `0.25.0` **already has**:
1. Lossless append-only `JournaledDatabase` WAL + Prolly Merkle checkpoints and append-only `message` retention in `@lionlang/agent`,
2. Sub-millisecond ordered AVET range seeks (**0.69 ms** for a 21-row sequence window over 10,000 events),
3. Declarative L0 materialized views with automatic event-driven superseding invalidation (`assuming` flips `Lisbon → Berlin`) and kernel-verified provenance (`why` + `proof/valid? = true`),
4. **1.55 ms** CoW `journal.fork()` across 3 isolated branches over 2,000 events for closed-loop variant evaluation.

Yet our probes also uncovered **five concrete, high-impact gaps** — including a live retrieval disconnect in `@lionlang/agent` and a silent `db/tx-log` durability bug across `JournaledDatabase.compact()`. Weighing **11 mechanisms** under Lion's shared research ontology derives **7 clean/cleanly-gated Stage-1 candidates (`worth adopting`)**, **2 automatic Goal #1 deferrals (`defer (breaks composability)`)**, **1 guarantee conflict**, and **1 already-native baseline**:

| Tier / Global Rank | Candidate | Gains | Pubs | Derived Verdict | Caveat Kind / Required Gate |
|---|---|---:|---:|---|---|
| **Tier 1 (Rank 1, tie)** | **`agent-closed-loop-log-retrieval`** — Expose `log-describe`, `log-search`, `log-read` (`fromSeq..toSeq`), and `memory-query` in `@lionlang/agent`, content search in MCP, and multi-session immutable archive index | 3 | 3 | **Worth adopting** (Stage 1) | `inherent_limit` (`always_on`): extra tool-call latency on cold queries (mitigated by L0 cache) |
| **Tier 1 (Rank 1, tie)** | **`budgeted-provenance-l0-cache`** — Replace unbounded `notes`/`decisions` prompt dump with usage-frequency/recency-ranked L0 cache, strict token/line budget (e.g. 200 lines / 25 KB), mandatory L2 `source_seqs`, and event/TTL invalidation | 3 | 3 | **Worth adopting** (Stage 1) | None |
| **Tier 1 (Rank 4)** | **`native-full-text-bm25-search`** — First-class in-memory inverted full-text index (Unicode + Porter stemming), composable Datalog BM25 ranking, and highlighted context snippets with row/seq pointers | 3 | 2 | **Worth adopting** (Stage 1) | `gateable_tradeoff` (`threshold_gated`) → **Gate:** opt-in per relation/column `{ fulltext: [columns] }` so non-text relations pay zero indexing cost |
| **Tier 2 (Rank 11)** | **`opt-in-citation-grounded-l1-wiki`** — Opt-in sleep-time L1 episode-summary & linked-wiki library (Codex 2-phase extraction + usage-ranked diff, one-writer-per-entity, transcript verification) | 2 | 3 | **Worth adopting** (Stage 1) | `gateable_tradeoff` (`opt_in_mode`) → **Gate:** strictly opt-in L1 index paired with raw-log search, capped below source size, gated by model tier or multi-doc synthesis |
| **Tier 2 (Rank 13, tie)** | **`checkpoint-preserving-tx-history`** — Preserve per-transaction `db/tx-log` metadata, tx IDs, timestamps, and historical retractions across `JournaledDatabase.compact()` and `openJournal()` reopen | 2 | 2 | **Worth adopting** (Stage 1) | None (fixes live L2 durability bug discovered by Probe 2) |
| **Tier 2 (Rank 13, tie)** | **`closed-loop-fork-replay-consolidation`** — Closed-loop memory consolidation runner over CoW `journal.fork()`, `db/as-of`, and `reconcile` trajectory checking scoring variants on past checkpoints | 2 | 2 | **Worth adopting** (Stage 1) | `gateable_tradeoff` (`threshold_gated`) → **Gate:** run asynchronously during idle/sleep-time over a bounded sample of recent and high-error checkpoints |
| **Tier 2 (Rank 19)** | **`event-log-shape-introspection`** — Upgrade `lion_inspect` and add `db/describe` returning observed event types, nested JSON payload keys/types, seq min/max bounds, and sample rows | 2 | 1 | **Worth adopting** (Stage 1) | None |
| **Deferred (Goal #1)** | **`lossy-ingest-time-fact-extraction`** — Open-loop per-turn LLM extraction into atomic vector facts discarding raw transcripts (Mem0 style) | — | — | **Defer (breaks composability)** (`passed_over`) | `composability_break` (`always_on`): disables lossless query-time recall and `why` provenance |
| **Deferred (Goal #1)** | **`unbounded-static-memory-injection`** — Static prompt injection of all accumulated notes, summaries, or full wikis without budgets | — | — | **Defer (breaks composability)** (`passed_over`) | `composability_break` (`always_on`): degrades prompt adherence (Claude Code warning) and risks exceeding raw corpus size |
| **Rejected** | **`raw-sql-text-query-frontend`** — Raw SQL text query strings over external SQLite event tables as native Lion query layer | — | — | **Conflicts with what Lion guarantees** (`passed_over`) | Violates `"every program is valid JSON"`; Lion JSON Datalog + BM25 covers the same query surface |
| **Baseline** | **`lossless-event-log-and-provenance`** — Append-only journal, AVET range windows, declarative L0 views with superseding invalidation, and `why` + `proof/valid?` | — | — | **Lion does this already** | — |

---

## What Lion Probes Proved at `12924fd`

### 1. `@lionlang/agent` Traps the Agent in Lossy Compaction Despite Keeping Lossless L2 Logs (Probe 1)
Running a real `AgentHost` with `compactThreshold: 25` (`research/probes/bitter-lesson/run.mjs`, Probe 1):
- **L2 is already lossless:** After compaction fires (`compactionCutoff: 7`), `losslessL2MessageCount: 8` and `losslessL2RetainsBlueBottle: true` — every pre-compaction message stays intact in the append-only `message` relation.
- **Closed-loop retrieval is completely missing:** `handlers.infer` hands the model only the lossy `compactionSummary` (`"Compacted 2 older messages into a generic summary omitting restaurant names."`) and `promptMessagesAfterCompaction: 0`. When the agent attempts to query its own history, `runTool` rejects every retrieval call:
  - `Unknown tool "log-describe".`
  - `Unknown tool "memory-query".`
  - `Unknown tool "log-search".`
- **L0 context injection is unbounded and provenance-free:** All 15 inserted `agent_note` facts were dumped into `AgentModelRequest` (`promptUnboundedNotesInjected: 15`) with only `["content", "id", "topic"]` — zero usage-frequency ranking, zero token/line cap, zero TTL/invalidation fields, and zero `source_seq` pointers back to L2 messages.

### 2. Silent `db/tx-log` & `db/history` Loss Across `JournaledDatabase.compact()` + Reopen (Probe 2)
Committing 3 transactions with `{ meta: { session: "s1" } }` (including an assertion + retraction), compacting via `j1.compact()`, and reopening via `openJournal(store, stdlib)`:
- **Before compaction:** `txLogBeforeCompact: 3`, `historyBeforeCompact: 3`, `hasSessionMetaBeforeCompact: true`.
- **After compact + reopen:** `txLogAfterReopen: 1`, `historyAfterReopen: 1`, **`hasSessionMetaAfterReopen: false`**, `liveEventCountAfterReopen: 1`.
- **Root cause:** Prolly/snapshot checkpoints serialize live base facts, not the historical `txLog` stream; reopening loads the snapshot as a single synthetic transaction, silently erasing per-transaction `meta`, historical tx IDs, timestamps, and retracted datoms. Fixing this is essential before any long-lived agent uses `db/tx-log` / `db/history` / `db/as-of` as its durable L2 event log.

### 3. Ordered Range Windows Are Sub-Millisecond, While Text Search Scales Linearly at 92× Slower (Probe 3 & `bl-fts-gap.json`, `bl-db-search-missing.json`)
- **AVET range window (`seq >= mid-10 && seq <= mid+10`, 21 rows):** `1.32 ms` at `N=1,000` → `0.75 ms` at `N=5,000` → **`0.69 ms` at `N=10,000`**. Verbatim window reads (`sessions_read(fromSeq, toSeq)`) already scale sublinearly in Lion!
- **Unindexed two-term text scan (`string/includes` + `string/toLowerCase`):** `6.84 ms` at `N=1,000` → `23.45 ms` at `N=5,000` → **`63.55 ms` at `N=10,000`** (**92× slower** than range seeks).
- **No native full-text search or snippets:** `["db/search", "msg", "Blue Bottle"]` fails with `Nothing is bound to "db/search"`, and `string/includes` misses unordered multi-term queries (`"coffee Blue Bottle"` → `[]`) and case variations (`"blue bottle"` → `[]`) while returning full unhighlighted columns instead of compact high-scent snippets.

### 4. MCP `lion_search` Is Schema-Only and `lion_inspect` Lacks Payload-Shape Introspection (Probe 4)
- `lionSearchForFactContentBlueBottle: 0` vs `lionSearchForSchemaTermEventLog: 1` — `lion_search` indexes ontology metadata (`relations`, `columns`, `description`, `synonyms`) only, never event-log fact content.
- `lionInspectRelationKeys: ["columns", "description", "facts", "name"]` (`lionInspectHasSamplesOrObservedPayloadFields: false`) — unlike Tardigrade's `describe(type?, cursor?, limit?)`, agents inspecting a relation with open JSON payload columns (`args`, `payload`, `says`) cannot see observed event types, nested payload keys, seq min/max bounds, or sample rows without issuing manual exploratory queries.

### 5. Confirmed Native Strengths: L0 Provenance Cache & 1.55 ms CoW Forking (`bl-l0-cache-provenance.json`, `bl-fork-replay-consolidation.json`, Probe 5)
- **L0 materialized views + provenance (`bl-l0-cache-provenance.json`):** Lion natively derives `l0_cache(user_city, Lisbon, 1042, "2026-03-03T09:00:00Z")` from an immutable L2 `event` log, certifies its `why` derivation with **`proof/valid?: true`**, and automatically invalidates and replaces it (`Berlin`, seq `2050`) under `assuming` when a move event arrives.
- **Closed-loop variant scoring (`bl-fork-replay-consolidation.json`, Probe 5):** Forking 3 CoW branches over 2,000 events and committing candidate memory rules takes **`1.55 ms`** (`mainRemainsUnmutated: true`), and declarative checkpoint replay cleanly scores `baseline_errors: 3`, `variant_a_stale_summary_errors: 3`, `variant_b_post_migration_errors: 0`.

---

## Concrete Adoption Blueprint for Lion (3-Tier L0 / L1 / L2 Architecture)

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ L0: Hot Cache (0 hops, injected in context)                             │
│ • Budgeted top-K derived views & notes (<= 200 lines / token cap)       │
│ • Ranked by usage_count + recency (Codex / Hatchery)                    │
│ • Mandatory L2 source_seqs + why provenance; event/TTL invalidation     │
├─────────────────────────────────────────────────────────────────────────┤
│ L1: High-Information-Scent Index (1 hop, closed-loop agent tools)       │
│ • Native opt-in BM25 inverted index + highlighted snippets (db/search)  │
│ • Event-shape introspection: db/describe / lion_describe (fields/samples│
│ • Multi-session catalog + opt-in citation-grounded sleep-time wiki      │
├─────────────────────────────────────────────────────────────────────────┤
│ L2: Lossless Immutable Event Log (unlimited capacity, source of truth)  │
│ • Append-only Lion JournaledDatabase + Prolly checkpoints               │
│ • Checkpoint-preserving db/tx-log + db/history + AVET seq windows       │
│ • Closed-loop CoW fork-and-replay consolidation over past checkpoints   │
└─────────────────────────────────────────────────────────────────────────┘
```

### Priority 1 — Immediate High-Leverage Wins (Tier 1, 3 gains each)
1. **`agent-closed-loop-log-retrieval`** (`packages/agent/src/runtime.ts`, `packages/agent/src/harness.json`, `packages/cli/src/mcp.ts`)
   - Expose read-only closed-loop tools in `AgentHost.runTool`: `memory-query` (wired directly to existing `queryMemory`), `log-read` (`fromSeq..toSeq` using existing AVET range index), `log-search` (BM25 + snippets once built, regex/token fallback), and `log-describe`.
   - Extend `harness.json` with `session(id, started_at, ended_at, turn_count, summary)` and `session_id` on `message` so agents can list, search, and read verbatim turn windows across past sessions (`sessions_list`, `sessions_search`, `sessions_read`).
   - Add content search alongside schema search in `lion mcp` (`lion_search_content` or `scope: "ontology" | "content" | "all"`).
2. **`budgeted-provenance-l0-cache`** (`packages/agent/src/harness.json`, `packages/agent/src/runtime.ts`)
   - Add `source_seqs`, `usage_count`, `last_used_seq`, and optional `expires_at` / `invalidated_by` columns to `agent_note` / `l0_cache` relations in `harness.json`.
   - Cap injected L0 context in `handlers.infer` by token/line budget (defaulting to a tight budget inspired by Claude Code's 200 lines / 25 KB cap), ordered by `usage_count` then recency, with an index pointer telling the agent how to retrieve evicted entries via `log-search` / `log-read`.
   - Increment `usage_count` whenever a cached L0 entry is cited or matched during retrieval, and auto-invalidate via declarative superseding / TTL rules.
3. **`native-full-text-bm25-search`** (`specs/database.lion.json`, `specs/mod-db.lion.json`, `specs/compile.lion.json`)
   - Add opt-in `{ fulltext: ["content"] }` (or `{ fulltext: { columns: [...], tokenizer: "unicode" | "porter" } }`) on `relation` declarations so non-text relations pay **zero** overhead (required gate).
   - Maintain an incremental in-memory inverted index (token → posting list + document lengths + `avgdl`) updated on `fact`/`retract` commits, integrated with `assuming`, `db/as-of`, and `db/filter`.
   - Expose `db/search` (and a composable Datalog search goal) returning exact BM25-ranked rows with highlighted compact snippets (`snippet`), matching positions, and row/seq keys — usable directly in plain code, Datalog rules, and `why`.

### Priority 2 — Durability, Introspection & Verified Consolidation (Tier 2, 2 gains each)
4. **`checkpoint-preserving-tx-history`** (`specs/prolly.lion.json`, `specs/journal.lion.json`)
   - Persist compacted `txLog` segments as a shallow content-addressed Prolly log (mirroring Datomic's segment tree) or lazily hydrate `txLog` from WAL segments before checkpoint revision when `db/tx-log`, `db/history`, `db/as-of`, or `db/since` is queried. Preserves per-transaction `meta`, timestamps, and retractions across restarts while keeping hot startup lazy.
5. **`event-log-shape-introspection`** (`specs/ontology.lion.json`, `specs/mod-db.lion.json`, `packages/cli/src/mcp.ts`)
   - Add `db/describe` and enrich `lion_inspect` (opt-in `includeSamples: true` or dedicated `lion_describe`) to return: observed discriminator counts (e.g., `role`, `type`, `kind`), nested JSON payload key paths and observed value types, numeric/seq min/max bounds, and bounded sample records.
6. **`closed-loop-fork-replay-consolidation`** (`packages/agent/src/consolidate.ts`, `packages/core/src/logic/reconcile.ts`)
   - Leverage Lion's `1.55 ms` `journal.fork()` + `db/as-of` + `reconcile` trajectory checker to run closed-loop consolidation during idle periods: fork candidate memory edits (dedup, prune stale notes, rewrite L1 summaries), replay a bounded sample of historical checkpoints (`t1..tk`), score error rate & token savings, and merge only strictly better variants with provenance verification.
7. **`opt-in-citation-grounded-l1-wiki`** (`packages/agent/src/wiki.ts` or standalone library)
   - Implement Codex-style 2-phase idle consolidation (`Phase 1` per-session extraction with one-writer-per-entity isolation to avoid Anthropic's 41/57 overwrite loss; `Phase 2` usage-ranked diff consolidation) + Anthropic transcript-verification pass.
   - **Strictly gated:** opt-in only, always paired with raw-log search, mandatory L2 `seq` citations on every claim, and budget-capped strictly smaller than the raw log so it can never devolve into an unbounded Borges map.

---

## Assumptions Tested

| Assumption | Verdict | Witness |
|---|---|---|
| `bl-agent-exposes-log-tools`: `@lionlang/agent` already exposes closed-loop retrieval tools over compacted messages | **Overturned** | `bl-l9` (Probe 1: `Unknown tool "memory-query"`, `"log-search"`, `"log-describe"`) |
| `bl-compact-preserves-tx-log`: `JournaledDatabase.compact()` + reopen preserves `db/tx-log` metadata and retractions | **Overturned** | `bl-l14` (Probe 2: `txLog` collapsed `3 → 1`, `history` `3 → 1`, `hasSessionMetaAfterReopen: false`) |
| `bl-lion-has-bm25-fts`: Lion already provides built-in BM25 full-text search and snippets | **Overturned** | `bl-l4` (`bl-db-search-missing.json`: `Nothing is bound to "db/search"`) |
| `bl-mcp-search-reads-content`: MCP `lion_search` already searches event-log content | **Overturned** | `bl-l19` (Probe 4: `lionSearchForFactContentBlueBottle: 0`) |
| `bl-dreaming-always-helps-frontier`: Sleep-time dreaming wikis always improve frontier models over raw logs | **Overturned** | `bl-s21` (Hatchery CL-Bench: `−0.004` GPT-6.1 Terra, `−0.011` Opus 5.5), `bl-s35` (Anthropic LAB single-doc no-gain & Borges bloat) |
| `bl-l0-views-provenance-work`: Lion already expresses declarative L0 views with superseding invalidation & `why` provenance | **Confirmed** | `bl-l1` (`bl-l0-cache-provenance.json`: `provenance_valid: true`, `Lisbon → Berlin` under `assuming`) |

---

## Limits & Evidence Notes

- **Unreachable companion repository:** The Hatchery blog links to `https://github.com/clavia-labs/agent-memory-benchmarks` for full benchmark harness code, which returned `HTTP 404` on 2026-12-02 (likely private or not yet published). All benchmark figures cited in this run are therefore single-origin to Hatchery (`bl-hatchery-blog`), while the architectural principles (raw-log retrieval, L0 context budgets, 2-phase consolidation, transcript verification, sleep-time predictability trade-offs, and BM25/snippet indexing) are independently corroborated across **six external primary publishers** (Hatchery/Tardigrade, Anthropic, OpenAI Codex, Letta & UC Berkeley, Richard Sutton, SQLite FTS5, and Datomic).
- **Proposed L0/L1/L2 hierarchy not yet benchmarked by Hatchery:** As Arjun Kumar explicitly notes in the essay (*"This essay doesn't go deeper into an implementation of this approach and how it performs. That will be for a future one."*), the three-tier L0/L1/L2 synthesis is a design proposal synthesized from the raw-log benchmark results plus Codex/Anthropic/Letta production systems — making Lion's closed-loop CoW fork-and-replay evaluation especially valuable for empirically validating each tier as we build it.
