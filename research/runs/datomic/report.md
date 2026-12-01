# What Can Lion Learn and Adopt from Datomic?

Run `datomic`, 2026-12-01, steps `80-dt-frame` to `82-dt-sources`. The interactive explorer page is `explorer.html` beside this file; build it with `build-explorer.mjs` as `research/README.md` says.

## Executive Verdict

**Yes — Lion can adopt 7 concrete, high-leverage mechanisms from Datomic without giving up Lion's stronger relational, incremental, or formal-verification foundations.**

Lion *already* matches or surpasses Datomic on several of Datomic's signature selling points:
- **SWMR read replicas & immutable segment caching (`ReadReplica`, `ObjectStoreJournalStore`, `Prolly`):** Already built in `@lionlang/core` (verified live by `lion-datomic-probe-2026-12-01`: `ReadReplica.sync()` incrementally applies committed WAL deltas locally with zero writer contention) — plus Lion supports true copy-on-write branching (`ForkedJournalStore`), which Datomic explicitly cannot do (*"`as-of` is not a branch"*).
- **Speculative pure-function counterfactuals (`assuming` vs. `d/with`):** Already built into Lion's core language (verified by `dt-temporal-history.json` and `dt-filter-views.json`) — and Lion's `assuming` works *inline* inside Datalog rules, `find`, queries, and `proof/*`, whereas Datomic's `d/with` is a host-level API call.
- **Open-schema EAVT expressibility *with* structural schemas:** Verified by `dt-eavt-and-schemas.json` — Lion's n-ary relations natively express Datomic's 5-column EAVT datoms (`["relation", "datom", ["e", "a", "v", "tx", "added"]]`) *while also* enforcing structural `schema` invariants automatically on every row (something Datomic's universal EAVT model explicitly trades away).
- **Query optimization, incremental view maintenance, and formal verification:** Lion already has worst-case optimal Generic Join, DBSP-style incremental maintenance (`weights.ts`), exact arbitrary-precision numbers, and kernel-verified SMT/PDR proofs (`proof/*`), none of which exist in Datomic.

Where Datomic *does* genuinely pull ahead of Lion today — verified empirically by six Lion probes (`lion-probes-dt-2026-12-01`) and one host benchmark/API probe (`lion-datomic-probe-2026-12-01`) at commit `6130872` — is in **ergonomic graph projection (`pull`), first-class temporal/provenance queryability (reified transactions, log API, `as-of`/`since`/`history` multi-DB joins), ordered range indexes (`AVET`), per-clause `query-stats`, composable predicate-filtered DB views (`filter`), and GDPR-grade excision**.

---

## Derived Rankings & Two-Stage Roadmap

The research model weighs **9 Datomic mechanisms** against **19 external sources** (13 Datomic official reference chapters, 3 `trydatomic.org` guides, plus DataScript, Datalevin, and XTDB as independent system precedents) and **2 primary Lion probe runs** (25 Lion claims + 55 external claims; 0 unquoted numbers, 0 unanswered claims, 0 unsettled assumptions, 0 disputes).

### Stage 1 — Start Now (No Unmet Prerequisites)

| Stage 1 Rank | Candidate | Gains | Independent Publishers | Verdict | Precedents | Key Caveat |
|---:|---|---:|---:|---|---|---|
| **1** | **Declarative hierarchical Pull projection** (`declarative-pull-api`) | 3 | 4 | `worth adopting` | Datomic, DataScript, Datalevin (+ Try Datomic) | None blocking (builds directly on Lion's existing `references` FK metadata) |
| **2** | **Reified transactions & queryable log** (`reified-tx-and-log`) | 3 | 3 | `worth adopting` | Datomic, XTDB (+ Try Datomic) | Transaction time (`txInstant`) is not domain valid time; unbounded history grows storage monotonically without `:db/noHistory` or excision |
| **3** | **Ordered range indexes (AVET) & pushdown** (`ordered-range-indexes`) | 2 | 3 | `worth adopting` | Datomic, DataScript, Datalevin | Range-indexed columns add write-path maintenance overhead (make opt-in per column or background-merged) |
| **4 (tie)** | **Composable predicate-filtered DB views** (`predicate-filtered-views`) | 2 | 2 | `worth adopting` | Datomic, DataScript | Per-row filter predicates are not free; filter only the query inputs that need filtering |
| **4 (tie)** | **Opt-in per-clause `query-stats` profiler** (`query-stats-profiler`) | 2 | 2 | `worth adopting` | Datomic (+ Try Datomic) | Runtime instrumentation adds query overhead; keep opt-in outside hot production paths |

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

---

## Empirical Measurements & Architectural Deep Dive

### 1. Declarative Hierarchical `pull` Projection (`declarative-pull-api` — Stage 1, Rank #1)

- **What Datomic & Try Datomic do (`dt-datomic-pull`, `dt-trydatomic-pull`, `dt-datascript-readme`, `dt-datalevin-readme`):**
  - `(pull ?e [:pokemon/name (:pokemon/category :default :none) {:evolution/next ...} {:evolution/_next [:pokemon/name]}])` projects normalized facts directly into nested JSON/EDN trees.
  - Preserves entities missing optional attributes (whereas an inner join silently drops 3 of 4 rows in `dt-pull-projection.json`), supports forward & reverse reference traversal (`_attr`), `:as` renaming, `:default` fallbacks, `:limit` caps, and **cycle-safe bounded/unbounded recursion (`...` or depth `N`)**.
  - Decouples *matching entities* (`:where`) from *shaping the returned tree* (`pattern` parameter).
- **What Lion has today (`dt-pull-projection.json`):**
  - Lion ALREADY supports declared foreign keys (`{"references": {"pokemon_id": ["pokemon", "id"]}}` on `relation`) and data-confirmed FK discovery (`discoverForeignKeys` in `packages/core/src/logic/ontology.ts`)!
  - Lion's `find` templates can manually nest one hop (`["find", {"name": "?name", "next": ["find", ...]}, ...]`), but cannot express arbitrary-depth cycle-safe recursion, automatic reverse FK traversal, `:default`, `:limit`, or wildcard attribute expansion without verbose hand-written outer-join boilerplate.
- **How to adopt in Lion:** Add a `["pull", relation, keyExpr, pattern]` special form / `find` projection powered by Lion's declared `references` (and `key`) metadata — reusing Lion's existing JSON syntax (`{"as": ..., "default": ..., "limit": ..., "depth": ...}` and `"reverse"` traversal along `references`) so it works identically in plain code, `find`, `query`, and MCP tools.

### 2. Reified Transactions & Queryable Log (`reified-tx-and-log` — Stage 1, Rank #2)

- **What Datomic & XTDB do (`dt-datomic-tx-model`, `dt-datomic-tx-data`, `dt-datomic-log`, `dt-trydatomic-timetravel`, `dt-xtdb-intro`):**
  - Every transaction is a first-class entity stamped with `:db/txInstant` and arbitrary user provenance metadata (`"datomic.tx"` — actor, source URL, confidence score, import batch, valid-time release date).
  - Every fact carries its asserting/retracting `tx` and polarity (`added: true/false`), and the time-ordered log (`tx-range`, `tx-ids`, `tx-data`) is directly queryable inside Datalog for O(changed transactions) audit queries.
- **What Lion has today (`lion-datomic-probe-2026-12-01`):**
  - `JournalEntry` already captures `revision`, `timestampMs`, and `meta?: Record<string, unknown>`, **but none of it is visible to Lion Datalog**: `Live database relations visible to Datalog: ["pokemon_type","user_pii"] (system tx/journal relation exposed: false)`.
  - `retract` erases prior base facts from `LogicDatabase`, and `why` returns only `{"fact": [...], "given": true}` with no `tx` ID or timestamp (`dt-temporal-history.json`).
- **How to adopt in Lion:** Expose virtual/system relations backed by `JournaledDatabase` (e.g., `tx(id, instant, meta)` and `tx/delta(tx, relation, tuple, added)`) plus an opt-in per-relation `history: false` (Datomic's `:db/noHistory`) for high-churn relations that do not need unbounded retention. Preserve the crucial distinction documented by Try Datomic: `txInstant` is *transaction time* (when Lion recorded the fact), while *valid time* remains domain-modeled (or optionally bitemporal as in XTDB).

### 3. Ordered Range Indexes (`AVET`) & Predicate Pushdown (`ordered-range-indexes` — Stage 1, Rank #3)

- **Measured Gap in Lion (`lion-datomic-probe-2026-12-01`):**
  - Querying 1 matching row from `item(id, price)` via equality (`["item", "?id", N-1]`) vs. selective range (`["and", ["item", "?id", "?p"], ["number/greaterThan", "?p", N-2]]`):

| Facts (`N`) | Equality Point Lookup (`TupleSet` hash) | Selective Range `>` (1 matching row) | Range / Point Slowdown |
|---:|---:|---:|---:|
| 1,000 | 0.14 ms | 1.36 ms | **9.71×** |
| 5,000 | 0.15 ms | 4.39 ms | **29.27×** |
| 20,000 | **0.10 ms** | **14.43 ms** | **144.3×** (growth power **0.79**) |

- **Why:** `TupleSet` in `packages/core/src/logic/model.ts` maintains only hash-map equality buckets (`Map<string, Tuple[]>`). Comparison predicates (`number/lessThan`, `number/greaterThan`, `string/lessThan`, `time/before`, etc.) cannot seek an index and scan every row of the relation.
- **How to adopt in Lion:** Add opt-in sorted column indexes (`{"index": ["price"]}` or automatic ordered B-tree/sorted-array index on columns filtered by range operators) in `TupleSet` + pushdown of `<`, `<=`, `>`, `>=` bounds in `model.ts` — respecting Datomic Pro's caveat that AVET is more expensive to maintain on write, so opt-in or lazy-on-first-range-query materialization avoids penalizing write-heavy relations.

### 4. Composable Predicate-Filtered Database Views (`predicate-filtered-views` — Stage 1, Rank #4 tie)

- **What Datomic & DataScript do (`dt-datomic-filters`, `dt-datascript-readme`):**
  - `d/filter(db, pred)` produces a reusable, non-mutating filtered database value for row-level security (hiding `:user/passwordHash`), quarantining erroneous transaction IDs, or filtering by transaction provenance (`:source/confidence > 90`), and allows joining `$plain` and `$filtered` in a single query so filtering overhead is paid only where needed.
- **What Lion has today (`dt-filter-views.json`):**
  - `DatabasePermissions` controls only coarse relation-level write permissions (`readOnly`, `writableRelations`).
  - `assuming` + `retract ... {"where": ...}` can hide rows for a single expression (`dt-filter-views.json`), but clones/retracts rather than exposing a reusable filtered DB value that composes with multi-DB queries and unmodified rules.
- **How to adopt in Lion:** Add a read-only predicate view wrapper over `LogicDatabase` (or `JournalView.filter(predicate)`) that composes cleanly with `ReadReplica` and multi-DB query inputs while keeping unfiltered queries at zero overhead.

### 5. Opt-In Per-Clause `query-stats` Profiler (`query-stats-profiler` — Stage 1, Rank #4 tie)

- **What Datomic does (`dt-datomic-query-stats`, `dt-trydatomic-timetravel`):**
  - `:query-stats true` returns per-phase clause schedule (`:sched`), `:rows-in`, `:rows-out`, `:binds-in`, `:binds-out`, top-3 `:expansion` hotspots, and `:warnings` (`:unbound-vars` when a clause enters with zero bound variables), plus full-scan protection on unbounded history queries.
- **What Lion has today (`dt-query-stats-option.json`, `lion-datomic-probe-2026-12-01`):**
  - `query` options are strictly `["order", "limit", "offset", "assert"]`; passing `{"stats": true}` fails with `Unknown query option "stats"`.
  - `explainPlan` / `profileRun` (`packages/core/src/evaluation/profile.ts`) return only DB-level keys (`["invariants","relations","revision","rules","schemas","strata","totalBaseFacts","totalDerivedRows"]`) and aggregate `["durationMs","steps","totalFacts"]` — zero per-clause visibility.
- **How to adopt in Lion:** Add opt-in `{"stats": true}` (or `profileQuery`) instrumenting Generic Join / clause evaluation in `packages/core/src/logic/model.ts` to emit per-clause `rowsIn`, `rowsOut`, `bindsIn`, `bindsOut`, top expansion hotspots, and `unboundVars` warnings — zero overhead when disabled.

### 6. Stage 2: First-Class Temporal Views (`as-of`, `since`, `history`) & Multi-DB Queries (`temporal-multidb-views`)

- **Depends on:** `reified-tx-and-log` (`fact-level transaction stamping and assertion/retraction history`).
- **What Datomic, XTDB & Try Datomic do (`dt-datomic-filters`, `dt-trydatomic-timetravel`, `dt-xtdb-intro`, `dt-datascript-readme`):**
  - Lazy `as-of(t)`, `since(t)`, and `history` views let unmodified Datalog queries inspect past states, and multi-DB inputs (`:in $ $then`) let a **single query** join or `not`-diff two revisions (`[$ ?e :stat/attack ?now] [$then ?e :stat/attack ?before] [(< ?before ?now)]`) — while keeping present-time queries strictly zero-overhead (*"The Present Pays No Penalty"*).
- **What Lion has today (`dt-asof-option.json`, `lion-datomic-probe-2026-12-01`):**
  - Host TypeScript `JournaledDatabase.checkout(1)` replays from checkpoint + journal into an isolated `LogicDatabase`, but inside Lion programs `query` rejects `{"asOf": 1}` and there is no way to query `history`/`since` or join two revisions in one query.
- **How to adopt in Lion:** Keep Lion's hot current-state `TupleSet` untouched (preserving zero penalty for "now" queries), maintain an append-only fact-history index `(relation, tuple, tx, added)` alongside the journal, and add scoped temporal/multi-DB forms (e.g., `["as-of", tx, goal]`, `["since", tx, goal]`, `["history", goal]`) that generalize Lion's existing `was` unary goal operator!

### 7. Stage 2: Audit-Preserving Physical Excision (`audit-preserving-excision`)

- **Depends on:** `reified-tx-and-log`.
- **Measured Gap in Lion (`lion-datomic-probe-2026-12-01`):** Retracting `["user_pii", "u42", "alice@example.com"]` and calling `jdb.compact()` drops the live row (`live user_pii rows=0`) **but leaves `"alice@example.com"` permanently readable in `store.readRange(0)` (`retracted PII still present in WAL readRange(0)=true`)**.
- **What Datomic does (`dt-datomic-excision`, `dt-datomic-bg-indexing`):**
  - Physically scrubs matching datoms from both indexes and the transaction log during background compaction while keeping an **un-excisable audit marker** (*"forgetting and remembering that you forgot"*).
- **Caveat (and why it is optional/background-only):** Single-origin precedent (Datomic Pro only); Datomic explicitly warns excision defeats sublinear indexing (O(N) compaction scan) and left it out of Datomic Cloud. In Lion, implement it strictly as an explicit offline/background `JournaledDatabase.excise(predicate)` compaction pass that rewrites Prolly checkpoints + WAL segments and appends a protected `excision` audit record — never on the synchronous write path.

---

## What to Learn from `trydatomic.org` (Developer Experience)

Beyond core database internals, `trydatomic.org` (`dt-trydatomic-index`, `dt-trydatomic-pull`, `dt-trydatomic-timetravel`) demonstrates a remarkably effective pedagogy for Datalog adoption: **15 short, progressive browser chapters all querying one coherent, richly linked real dataset (all 151 original Pokemon across game generations)** — moving from 2-clause pattern matching through negation, aggregation, `pull`, recursive rules, and finally cross-generation `as-of` / `since` / `history` time-travel diffs in the same runnable editor. Lion already ships `@lionlang/site-runtime` and a browser worker; adopting a single recurring, multi-generation interactive tutorial dataset on Lion's website (progressing through Datalog, `assuming`, `why`, `pull`, time-travel, and `proof/*`) would dramatically lower Lion's learning curve.

---

## Epistemic Audit & Beliefs Tested

Every figure and verdict above is derived by Lion rules in `research/model.json` (`steps/80-dt-frame.json`–`82-dt-sources.json`):

- **Assumptions overturned by Lion probes (4 of 5):**
  1. `dt-range-uses-index` (**VIOLATED** by `dt-l18`): Lion's `TupleSet` does *not* index range predicates; `range_gt` took `14.43 ms` (`144.3×` slower than `0.10 ms` point lookup, growth power `0.79`) at `N = 20,000`.
  2. `dt-journal-meta-queryable` (**VIOLATED** by `dt-l20`): `JournalEntry.meta` and transaction timestamps are invisible to Lion Datalog (`system tx/journal relation exposed: false`).
  3. `dt-query-has-clause-stats` (**VIOLATED** by `dt-l6`, `dt-l24`): Neither `query` nor `explainPlan`/`profileRun` exposes per-clause `rows-in`, `rows-out`, `binds-in`, `binds-out`, expansion hotspots, or `:unbound-vars` warnings.
  4. `dt-retract-compact-erases-wal` (**VIOLATED** by `dt-l22`): Retracting PII and calling `compact()` leaves the retracted value readable in WAL history (`readRange(0)`).
- **Assumptions confirmed by Lion probes (1 of 5):**
  5. `dt-assuming-covers-speculative-tx` (**CONFIRMED**): Lion's `assuming` already provides pure speculative counterfactuals, and Lion's n-ary relations already express EAVT datoms alongside enforced structural schemas.
- **Integrity checks:** `unquoted`: `[]`, `unanswered`: `[]`, `disputed`: `[]`, `unjudged`: `[]`, `unsettled`: `[]`; both leads (`dt-lead-temporal-tx` and `dt-lead-pull-query`) are `done` (corroborated by 2+ independent publishers).
- **Single-origin limit:** `audit-preserving-excision` rests on Datomic alone (1 publisher); all other 6 adoptable mechanisms have 2–4 independent publishers across Datomic, DataScript, Datalevin, XTDB, and Try Datomic.
