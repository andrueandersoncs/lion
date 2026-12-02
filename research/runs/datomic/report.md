# What Can Lion Learn and Adopt from Datomic and DataScript?

Run `datomic`, 2026-12-01, steps `80-dt-frame` to `84-dt-datascript`. The interactive explorer page is `explorer.html` beside this file; build it with `build-explorer.mjs` as `research/README.md` says.

## Executive Verdict

**Yes — Lion can adopt 9 concrete, high-leverage mechanisms from Datomic and DataScript without giving up Lion's stronger relational, incremental, or formal-verification foundations.**

Lion *already* matches or surpasses Datomic and DataScript on several of their signature selling points:
- **SWMR read replicas & immutable segment caching (`ReadReplica`, `ObjectStoreJournalStore`, `Prolly`):** Already built in `@lionlang/core` (verified live by `lion-datomic-probe-2026-12-01`: `ReadReplica.sync()` incrementally applies committed WAL deltas locally with zero writer contention) — plus Lion supports true copy-on-write branching (`ForkedJournalStore`), which Datomic explicitly cannot do (*"`as-of` is not a branch"*).
- **Speculative pure-function counterfactuals (`assuming` vs. `d/with`):** Already built into Lion's core language (verified by `dt-temporal-history.json` and `dt-filter-views.json`) — and Lion's `assuming` works *inline* inside Datalog rules, `find`, queries, and `proof/*`, whereas Datomic/DataScript's `d/with` is a host-level API call.
- **Open-schema EAVT expressibility *with* structural schemas:** Verified by `dt-eavt-and-schemas.json` — Lion's n-ary relations natively express Datomic's 5-column EAVT datoms (`["relation", "datom", ["e", "a", "v", "tx", "added"]]`) *while also* enforcing structural `schema` invariants automatically on every row (something Datomic's universal EAVT model explicitly trades away).
- **Querying plain in-memory JSON collections directly:** Verified by `dt-datascript-collections.json` — Lion's `in` already reproduces DataScript's README query over plain arrays/records without inserting database facts.
- **Query optimization, incremental view maintenance, and formal verification:** Lion already has worst-case optimal Generic Join (avoiding DataScript's clause-by-clause `(R1 × R2)` cartesian hash-join blowups documented in `dt-datascript-internals`), DBSP-style incremental maintenance (`weights.ts`), exact arbitrary-precision numbers, and kernel-verified SMT/PDR proofs (`proof/*`).

Where Datomic and DataScript genuinely pull ahead of Lion today — verified empirically by seven Lion language probes and two host benchmark/API probes (`lion-probes-dt-2026-12-01`, `lion-datomic-probe-2026-12-01`, `lion-datascript-probe-2026-12-01`, `lion-probes-ds-2026-12-01`) — is in **ergonomic graph projection (`pull` with an explicit-stack state machine), first-class temporal/provenance queryability (reified transactions, log API, `as-of`/`since`/`history` multi-DB joins), zero-read lazy demand-paged persistent B+ tree storage (`BTSet` / `IStorage`), ordered range indexes (`AVET`), structured `TxReport` deltas + relation-scoped `listen!`, per-clause `query-stats`, protocol-driven predicate-filtered DB views (`filter`), and GDPR-grade excision**.

---

## Derived Rankings & Two-Stage Roadmap

The research model weighs **12 Datomic and DataScript mechanisms** against **23 external sources** (13 Datomic official reference chapters, 5 DataScript docs & internals deep dives, 3 `trydatomic.org` guides, Datalevin, and XTDB) and **4 primary Lion probe runs** (35 Lion claims + 75 external claims; 0 unquoted numbers, 0 unanswered claims, 0 unsettled assumptions, 0 disputes).

### Stage 1 — Start Now (No Unmet Prerequisites)

| Stage 1 Rank | Candidate | Gains | Independent Publishers | Verdict | Precedents | Key Caveat |
|---:|---|---:|---:|---|---|---|
| **1** | **Declarative hierarchical Pull projection** (`declarative-pull-api`) | 3 | 4 | `worth adopting` | Datomic, DataScript, Datalevin (+ Try Datomic) | Use DataScript's explicit-stack state machine so unbounded `...` recursion never overflows the JS call stack |
| **2** | **Reified transactions & queryable log** (`reified-tx-and-log`) | 3 | 3 | `worth adopting` | Datomic, XTDB (+ Try Datomic) | Transaction time (`txInstant`) is not domain valid time; unbounded history grows storage monotonically without `:db/noHistory` or excision |
| **3** | **Zero-read lazy demand-paged persistent B+ tree storage (`BTSet` / `IStorage`)** (`lazy-demand-paged-btree`) | 3 | 2 | `worth adopting` | DataScript, Datomic | Storage GC of unreferenced old tree nodes can be slow (`dt-datascript-storage`); DataScript's lazy `IStorage` is JVM-only while Lion's `Prolly` + `ObjectStore` already runs in JS/TS |
| **4** | **Ordered range indexes (`AVET`) & pushdown** (`ordered-range-indexes`) | 2 | 3 | `worth adopting` | Datomic, DataScript, Datalevin | Range-indexed columns add write-path maintenance overhead (make opt-in per column or background-merged) |
| **5 (tie)** | **Composable predicate-filtered DB views** (`predicate-filtered-views`) | 2 | 2 | `worth adopting` | Datomic, DataScript | Per-row filter predicates are not free; filter only the query inputs that need filtering |
| **5 (tie)** | **Opt-in per-clause `query-stats` profiler** (`query-stats-profiler`) | 2 | 2 | `worth adopting` | Datomic (+ Try Datomic) | Runtime instrumentation adds query overhead; keep opt-in outside hot production paths |
| **5 (tie)** | **Structured `TxReport` deltas & `listen!` subscriptions** (`tx-report-delta-listeners`) | 2 | 2 | `worth adopting` | DataScript, Datomic | Keep delta capture lightweight by piggybacking on `weights.ts` base-fact `net()` changes |

### Stage 2 — Builds on `reified-tx-and-log`

| Stage | Candidate | Gains | Independent Publishers | Builds On | Verdict | Precedents | Key Caveat |
|---:|---|---:|---:|---|---|---|---|
| **2** | **First-class temporal views (`as-of`, `since`, `history`) & multi-DB queries** (`temporal-multidb-views`) | 3 | 4 | `reified-tx-and-log` (`fact-level transaction stamping and assertion/retraction history`) | `worth adopting in part` | Datomic, DataScript, XTDB (+ Try Datomic) | `as-of` is not a branch (use Lion's `fork()` for branching); unindexed time-only `since`/`history` queries scan the database unless served via the log index |
| **2** | **Audit-preserving physical excision** (`audit-preserving-excision`) | 2 | 1 | `reified-tx-and-log` (`fact-level transaction stamping and assertion/retraction history`) | `worth adopting in part` | Datomic *(single-origin)* | Defeats sublinear indexing (potentially O(N) full-DB compaction rewrite — omitted from Datomic Cloud for this reason) |

### Already in Lion (Do Not Replace)

| Candidate | Verdict | Why |
|---|---|---|
| **Speculative counterfactual DB evaluation (`d/with`)** (`speculative-counterfactual-db`) | `Lion does this already` | Lion's `assuming` already evaluates speculative assertions/retractions/rules without mutating live state (`dt-temporal-history.json`) and composes inside Datalog rules, `find`, and `proof/*`. |
| **Universal schema-free EAVT triple store** (`universal-eavt-datom-model`) | `Lion does this already` *(with schema caveat)* | Lion's n-ary relations already express open-schema EAVT datoms natively (`dt-eavt-and-schemas.json`) **without** sacrificing Lion's automatic structural `schema` enforcement, which Datomic's universal EAVT model explicitly lacks (`sc-datomic-arch`). |
| **Direct Datalog querying over plain in-memory JSON collections** (`query-plain-collections`) | `Lion does this already` | Lion's `in` already queries plain arrays and records directly alongside predicates without asserting database facts (`dt-datascript-collections.json`). |

---

## Empirical Measurements & Architectural Deep Dive

### 1. Declarative Hierarchical `pull` Projection (`declarative-pull-api` — Stage 1, Rank #1)

- **What Datomic, DataScript & Try Datomic do (`dt-datomic-pull`, `dt-trydatomic-pull`, `dt-datascript-internals`, `dt-datalevin-readme`):**
  - `(pull ?e [:pokemon/name (:pokemon/category :default :none) {:evolution/next ...} {:evolution/_next [:pokemon/name]}])` projects normalized facts directly into nested JSON/EDN trees.
  - Preserves entities missing optional attributes (whereas an inner join silently drops 3 of 4 rows in `dt-pull-projection.json`), supports forward & reverse reference traversal (`_attr`), `:as` renaming, `:default` fallbacks, `:limit` caps, and **cycle-safe bounded/unbounded recursion (`...` or depth `N`)**.
  - **Open-source implementation blueprint from DataScript (`dt-datascript-internals`):** Implement recursive pull as an **explicit-stack state machine** rather than JS call-stack recursion so arbitrary-depth `...` graph projections never hit stack overflow.
- **How to adopt in Lion:** Add a `["pull", relation, keyExpr, pattern]` special form / `find` projection powered by Lion's existing `references` FK metadata (`packages/core/src/logic/ontology.ts`) and `key` declarations.

### 2. Reified Transactions & Queryable Log (`reified-tx-and-log` — Stage 1, Rank #2)

- **What Datomic & XTDB do (`dt-datomic-tx-model`, `dt-datomic-tx-data`, `dt-datomic-log`, `dt-trydatomic-timetravel`, `dt-xtdb-intro`):**
  - Every transaction is a first-class entity stamped with `:db/txInstant` and arbitrary user provenance metadata (`"datomic.tx"`), every fact links to its asserting/retracting `tx` and polarity (`added: true/false`), and the time-ordered log (`tx-range`, `tx-ids`, `tx-data`) is queryable inside Datalog.
- **What Lion has today (`lion-datomic-probe-2026-12-01`):**
  - `JournalEntry` already stores `revision`, `timestampMs`, and `meta`, **but none of it is visible to Datalog** (`system tx/journal relation exposed: false`), and `why` returns only `{"fact": [...], "given": true}` with no `tx` ID or history (`dt-temporal-history.json`).
- **How to adopt in Lion:** Expose virtual system relations (`tx(id, instant, meta)` and `tx/delta(tx, relation, tuple, added)`) backed by `JournaledDatabase`, plus opt-in per-relation `history: false` (`:db/noHistory`) for high-churn relations.

### 3. Zero-Read Lazy Demand-Paged Persistent B+ Tree Storage (`lazy-demand-paged-btree` — Stage 1, Rank #3, from `tonsky/datascript`)

- **What DataScript's open-source internals reveal (`dt-datascript-storage`, `dt-datascript-internals`):**
  - **Zero-read lazy restore:** `d/restore(storage)` performs **0 reads** on open; a point lookup faults only `~2 + log_512(N)` = 3–6 B-tree blocks on demand.
  - **Contiguous-array persistent B+ tree (`BTSet`):** Wide branching factor (`64`–`512`) over contiguous JS arrays gives **~3× faster range scans** than Red-Black binary trees AND O(log N) structural sharing so `d/store` only visits dirty nodes (`addr == null`) while cold subtrees unload under memory pressure (`:soft`/`:weak`/LRU).
- **Measured Gap in Lion (`lion-datascript-probe-2026-12-01` at `N = 5,000`):**

| Operation (`N = 5,000` facts, height 3 Prolly tree) | Lion Today (`prolly.ts` + `journal.ts`) | DataScript `IStorage` / `BTSet` |
|---|---:|---:|
| Initial `compact()` / `d/store` | `13.32 ms`, **159** `put` calls | Writes all initial tree nodes |
| Second `compact()` after **1** new fact | `6.37 ms`, **3** `put` calls *(dedups chunks, but re-encodes all 5,003 facts in RAM)* | Only walks & writes `O(log N)` dirty path (`addr == null`) |
| `openJournal()` BEFORE running any query | **`22.35 ms`, 159 / 159 `blockStore.get` calls (100% eager load!)** | **0 reads** on `d/restore`; 3–6 reads on first point lookup |

- **Why:** `loadDatabaseFromProlly` (`packages/core/src/logic/prolly.ts`) eagerly calls `readProllyEntries(root, store)` to hydrate the entire database on open, and `snapshotDatabaseToProlly` re-encodes every fact in `database.facts` from scratch instead of mutating a persistent B+ tree.
- **How to adopt in Lion:** Attach per-relation lazy Prolly/B+ tree roots on `openJournal` (reusing Lion's existing `CachedBlockStore` + `RelationSpine`!), and back live `TupleSet` ordered indexes with a persistent array-backed B+ tree (`BTSet`) so range scans, O(1) CoW `fork()`/`assuming`, and dirty-path incremental `compact()` all unify under one data structure.

### 4. Ordered Range Indexes (`AVET`) & Predicate Pushdown (`ordered-range-indexes` — Stage 1, Rank #4)

- **Measured Gap in Lion (`lion-datomic-probe-2026-12-01`):**

| Facts (`N`) | Equality Point Lookup (`TupleSet` hash) | Selective Range `>` (1 matching row) | Range / Point Slowdown |
|---:|---:|---:|---:|
| 1,000 | 0.14 ms | 1.36 ms | **9.71×** |
| 5,000 | 0.15 ms | 4.39 ms | **29.27×** |
| 20,000 | **0.10 ms** | **14.43 ms** | **144.3×** (growth power **0.79**) |

- **Why:** `TupleSet` in `packages/core/src/logic/model.ts` builds only hash-map equality buckets (`Map<string, Tuple[]>`). Pushing `<`, `<=`, `>`, `>=` into an opt-in array-backed persistent B+ tree (`BTSet`) closes both this 144.3× range gap and `lazy-demand-paged-btree`'s persistent index need simultaneously.

### 5. Composable Predicate-Filtered Views (`predicate-filtered-views` — Stage 1, Rank #5 tie)

- **DataScript's clean architecture trick (`dt-datascript-internals`):** Filtered databases require almost zero engine duplication when the query evaluator talks to narrow storage protocols (`IDB`, `ISearch`, `IIndexAccess`) rather than concrete `Map<string, TupleSet>` fields. Wrapping a read-only `LogicDatabase` / `ReadReplica` behind a minimal `RelationView` interface gives reusable row-level security, bad-tx quarantine, and provenance-filtered views joinable with an unfiltered DB (`$plain` + `$filtered`).

### 6. Opt-In Per-Clause `query-stats` Profiler (`query-stats-profiler` — Stage 1, Rank #5 tie)

- `query` currently rejects `{"stats": true}` (`dt-query-stats-option.json`) and `explainPlan`/`profileRun` expose only DB-level keys (`lion-datomic-probe-2026-12-01`). Add opt-in `{"stats": true}` instrumenting `model.ts` clause/Generic-Join steps to report `sched`, `rowsIn`, `rowsOut`, `bindsIn`, `bindsOut`, top expansion hotspots, and `unboundVars` warnings with zero cost when disabled.

### 7. Structured `TxReport` Deltas & `listen!` Subscriptions (`tx-report-delta-listeners` — Stage 1, Rank #5 tie, from `tonsky/datascript`)

- **Measured Gap in Lion (`lion-datascript-probe-2026-12-01`):**
  - `CommitResult` exposes only `["changed","entry","metrics","revision","value"]` — no structured `TxReport` (`dbBefore`, `dbAfter`, `txData` of asserted/retracted facts).
  - `watchQuery` (`packages/core/src/logic/watch.ts`) re-executes every watcher's entire `ask()` callback on EVERY mutation: watching `item` triggered **3 `ask()` calls** (`1` initial + `2` after commits to a completely unrelated `audit` relation) while emitting `0` notifications.
- **How to adopt in Lion:** Surface `weights.ts` / `FactChange.net()` directly on `CommitResult.txData` (`{ added, retracted, touchedRelations }`) and add relation-scoped `listen!` subscribers + touched-relation filtering in `tellWatchers` so unrelated writes skip re-evaluation in O(1).

### 8. Stage 2: First-Class Temporal Views (`temporal-multidb-views`) & Audit-Preserving Excision (`audit-preserving-excision`)

- Both build on `reified-tx-and-log`:
  - **`temporal-multidb-views`:** Generalize Lion's `was` operator to `["as-of", tx, goal]`, `["since", tx, goal]`, and `["history", goal]` + multi-DB joins, while keeping present-time queries zero-overhead (*"The Present Pays No Penalty"*).
  - **`audit-preserving-excision`:** `lion-datomic-probe-2026-12-01` proved retracting PII + `compact()` leaves `"alice@example.com"` readable in `store.readRange(0)`. Add an explicit offline/background `JournaledDatabase.excise(predicate)` compaction pass that scrubs targeted WAL + Prolly records while keeping an un-excisable audit marker (never on the synchronous write path, respecting Datomic Cloud's linear-reindexing caveat).

---

## What NOT to Copy from DataScript or Datomic

1. **DataScript's clause-by-clause cartesian hash-join engine (`dt-datascript-internals`):** DataScript resolves disconnected clauses by computing `(R1 × R2) hash-join R3` and has no incremental view maintenance. Lion's Generic Join + `weights.ts` is strictly superior.
2. **Datomic's universal schema-free EAVT triple store as a replacement for n-ary relations (`sc-datomic-arch`):** Trades away automatic structural table schemas (`schema`), whereas Lion already supports both n-ary typed relations and open EAVT relations side by side.
3. **Synchronous/hot-path excision (`dt-datomic-bg-indexing`):** Linear in total DB size; keep strictly offline/background.

---

## What to Learn from `trydatomic.org` (Developer Experience)

`trydatomic.org` (`dt-trydatomic-index`, `dt-trydatomic-pull`, `dt-trydatomic-timetravel`) teaches Datalog in 15 progressive browser chapters all querying **one richly linked multi-generation dataset (all 151 original Pokemon)** — progressing from 2-clause queries through `pull`, recursive rules, and cross-generation time-travel diffs. Reusing a single recurring interactive dataset in Lion's docs (`@lionlang/site-runtime`) across Datalog, `assuming`, `why`, `pull`, time-travel, and `proof/*` would dramatically accelerate adoption.

---

## Epistemic Audit & Beliefs Tested

Every figure and verdict above is derived by Lion rules in `research/model.json` (`steps/80-dt-frame.json`–`84-dt-datascript.json`):

- **Assumptions overturned by Lion probes (6 of 7):**
  1. `dt-range-uses-index` (**VIOLATED** by `dt-l18`): `range_gt` took `14.43 ms` (`144.3×` slower than `0.10 ms` point lookup, slope `0.79`) at `N = 20,000`.
  2. `dt-journal-meta-queryable` (**VIOLATED** by `dt-l20`): `JournalEntry.meta` and tx timestamps are invisible to Lion Datalog (`system tx/journal relation exposed: false`).
  3. `dt-query-has-clause-stats` (**VIOLATED** by `dt-l6`, `dt-l24`): Neither `query` nor `explainPlan`/`profileRun` exposes per-clause row counts, bound variables, or expansion hotspots.
  4. `dt-retract-compact-erases-wal` (**VIOLATED** by `dt-l22`): Retracting PII and calling `compact()` leaves the retracted value readable in WAL history (`readRange(0)`).
  5. `dt-prolly-restore-is-lazy` (**VIOLATED** by `dt-dsl1`): `openJournal()` eagerly executes **159 / 159 `blockStore.get()` reads** (`22.35 ms`) at `N = 5,000` before any query runs, vs. 0 reads in DataScript `d/restore`.
  6. `dt-watch-skips-unrelated-writes` (**VIOLATED** by `dt-dsl5`): `CommitResult` lacks `txData`/`dbBefore`/`dbAfter`, and `watchQuery` re-ran `ask()` (`1 → 3` calls) across 2 commits to an unrelated `audit` relation.
- **Assumptions confirmed by Lion probes (1 of 7):**
  7. `dt-assuming-covers-speculative-tx` (**CONFIRMED**): Lion's `assuming` already provides pure speculative counterfactuals, and Lion's n-ary relations express EAVT datoms alongside structural schemas.
- **Integrity checks:** `unquoted: []`, `unanswered: []`, `disputed: []`, `unjudged: []`, `unsettled: []`; all 3 leads (`dt-lead-temporal-tx`, `dt-lead-pull-query`, `dt-lead-datascript-internals`) are `done`.
- **Single-origin limit:** `audit-preserving-excision` rests on Datomic alone (1 publisher); all other 8 adoptable mechanisms have 2–4 independent publishers across Datomic, DataScript, Datalevin, XTDB, and Try Datomic.
