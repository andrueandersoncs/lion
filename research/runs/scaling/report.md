# Scaling Lion: Storage, Concurrency, Multi-Writer Sync, and Multi-Tenant Hosting

Run `scaling`, 2026-11-26, steps `61-sc-frame` to `64-sc-distributed`. The interactive explorer page is `explorer.html` beside this file; build it with `build-explorer.mjs` as `research/README.md` says.

## The question

Today a Lion database lives in memory in a single process, and `lion --database <file>` loads and rewrites one monolithic JSON snapshot. The user asked:

1. Does a single JSON file have to hold all facts and rules today, and is there any distributed / CAP-theorem solution yet?
2. How should Lion scale across **all four dimensions**:
   - **Dataset size** (too large for monolithic JSON rewrites, or larger than RAM);
   - **Concurrency & read/write throughput** (many concurrent readers, agents, and services);
   - **Multi-writer / offline / geo-distributed sync** (CAP tradeoffs and convergence);
   - **Multi-tenant cloud hosting** (thousands of independent Lion databases, serverless scale-to-zero, instant forks).
3. What can Lion learn or copy from [SlateDB](https://github.com/slatedb/slatedb) and other database / distributed-logic systems?

## What Lion actually has and where it breaks today

Probing Lion at commit `e71fe90` (`probes/scaling/run.mjs`, saved as `lion-scaling-probe`; `probes/sc-lattice-order.json` and `probes/sc-nonmonotonic-order.json`, saved as `lion-probes-sc`) establishes both Lion's hidden strengths and its immediate scaling bottlenecks:

- **Pluggable persistence boundary exists, but has zero durable backends:** `@lionlang/core` already separates its in-memory engine from persistence via `JournalStore` and `JournaledDatabase` (`packages/core/src/logic/journal.ts`), providing append-only WAL entries, checkpoints, optimistic concurrency (`expectedRevision`), time-travel (`checkout`), and `fork()`/`merge()`. However, `packages/` ships only **1** `JournalStore` implementation (`MemoryJournalStore`), and no out-of-core spill, read-replica WAL tailing, or multi-writer sync exists yet.
- **Full-snapshot operations already degrade linearly at modest sizes** (single-relation `edge` database, `N = 1,000` to `N = 20,000`, 612.13 KB snapshot):

| Operation | N = 1,000 | N = 5,000 | N = 20,000 | Growth power | Why |
|---|---:|---:|---:|---:|---|
| `single_commit` (1 fact) | 0.26 ms | 0.19 ms | **0.28 ms** | ~0 | Incremental WAL append + `weights.ts` delta |
| `multi_begin_commit` (2 facts in `begin`) | 0.90 ms | 2.21 ms | **5.41 ms** | 0.60 | **19.32× slower** than `single_commit`: takes a full `saveDatabase()` rollback snapshot before every multi-form `begin` |
| `save` (`saveDatabase` + JSON) | 0.30 ms | 1.43 ms | **3.43 ms** | 0.81 | Serializes every relation, rule, and fact |
| `load` (`loadDatabase`) | 3.44 ms | 12.12 ms | **28.99 ms** | 0.71 | Replays full snapshot from scratch |
| `fork` (`JournaledDatabase.fork`) | 2.25 ms | 12.15 ms | **33.35 ms** | 0.90 | Serializes and reloads the entire database |
| `createProofEnvelope` | 0.68 ms | 2.67 ms | **6.36 ms** | 0.75 | Canonicalizes and SHA-256 hashes the entire snapshot |

- **Lion's logic semantics already split cleanly along the CALM theorem's boundary:**
  - `sc-lattice-order.json` proves `"confluent": true`: recursive monotonic Datalog rules (`reach`) combined with lattice-merged keyed relations (`metric` with `merge: {"v": "aggregate/max"}`) yield the exact same answers whether facts arrive forward, reversed, or duplicated.
  - `sc-nonmonotonic-order.json` proves `"upsert_order_dependent": true` and `"retract_order_dependent": true`: non-merged keyed upserts and `retract` depend on operation order and therefore *cannot* converge without coordination or tombstone/version encoding.

## The answer: derived rankings and staged scaling architecture

The research model weighs **8 architectural candidates** against 14 primary sources (SlateDB, Litestream, Neon, Dolt, Feldera, CozoDB, Datomic, Hellerstein & Alvaro's CALM paper, Hydro, Cloudflare Durable Objects, FoundationDB, and Lion's own probes). Every candidate preserves Lion's core guarantees (valid JSON programs, order-independent rules, and ability to evaluate entirely in memory).

### Stage 1 — Start now (no dependencies)

| Rank | Candidate | Gains | Publishers | Scaling Axis | Precedents | Key Caveat |
|---:|---|---:|---:|---|---|---|
| **1** | **Prolly-tree snapshots & CoW branching** (`prolly-snapshots`) | 3 | 3 | Dataset size, multi-tenant | Dolt, Neon, SlateDB | Small write overhead from content-defined chunking |
| **2 (tie)** | **Object-store WAL, manifest & CAS fencing** (`object-store-journal`) | 3 | 2 | Dataset size, multi-tenant | SlateDB, Litestream | Object-store write latency higher than local disk (mitigated by MemTable batching) |
| **2 (tie)** | **CALM monotonicity analysis & lattice sync** (`calm-lattice-sync`) | 3 | 2 | Multi-writer & CAP/CALM | Bloom, Hydro | Non-monotonic writes (`retract`, `not`, unmerged upserts, invariants) still require coordination |
| **5 (tie)** | **Single-threaded stateful actor hosting** (`actor-sharded-hosting`) | 2 | 2 | Multi-tenant, concurrency | Cloudflare Durable Objects, Neon | Bounded per-actor throughput/storage (scales out across tenants, not up per DB) |
| **5 (tie)** | **Pluggable transactional KV backend** (`kv-backed-datalog`) | 2 | 2 | Dataset size | CozoDB, FoundationDB | **Feldera rejected RocksDB & FoundationDB** for incremental weighted Z-sets due to overhead and alignment mismatch |
| **7** | **LSM-backed disk-spilling weighted spines** (`lsm-spilling-spines`) | 2 | 1 | Dataset size (past RAM) | Feldera | Up to 2×–3× runtime slowdown when spilling heavily to disk (in exchange for 25%–75% peak memory reduction) |

### Stage 2 — Builds on `object-store-journal`

| Stage | Candidate | Waits for | Scaling Axis | Precedents | Key Caveat |
|---:|---|---|---|---|---|
| **2** | **SWMR read replicas & immutable segment caching** (`swmr-read-replicas`) | `object-store-journal` | Read/write concurrency | Datomic, SlateDB | Single-writer per database: no per-DB horizontal write scaling |
| **2** | **Quorum WAL consensus & decoupled pageservers** (`quorum-wal-consensus`) | `object-store-journal` | Concurrency, HA failover | Neon | Requires an external coordination cluster (Paxos safekeepers) |

---

## Deep dive by question

### 1. What to copy (and not copy) from SlateDB

**Copy from SlateDB (`sc-slatedb-readme`, `sc-slatedb-manifest`):**
1. **Object-store WAL + immutable manifest + CAS writer fencing (`object-store-journal`):** SlateDB tracks active state in numbered `manifest/` files updated via object-store compare-and-swap (`If-None-Match` / `PutIfNotExists`) and fences zombie writers via a monotonically increasing `writer_epoch` stored in both the manifest and WAL object metadata. This plugs directly into Lion's `JournalStore` interface (`append`, `saveCheckpoint`, `latestCheckpoint`, `readRange`) and gives Lion durable cloud persistence with **zero external consensus cluster** (no Raft/etcd/ZooKeeper to operate).
2. **Tiered background compaction:** SlateDB (and Litestream's L0→L1→L2→L3 LTX compaction, `sc-litestream-how`) compacts WAL batches into larger runs off the write path, using manifest snapshots/pins so garbage collection never deletes files active readers still need.
3. **SWMR read scaling (`swmr-read-replicas`):** Readers read the manifest, pin a snapshot, and poll the `wal/` directory for contiguous new segments. For Lion, each read replica can feed new WAL entries directly into `LogicDatabase` + `weights.ts` to maintain live materialized Datalog views and answer `find`, `why`, and `proof/*` locally without touching the writer.
4. **Zero-copy clones:** SlateDB clones reference the source manifest's immutable SSTs rather than copying data — the exact cure for Lion's 33.35 ms `fork()` copy.

**Do *not* copy blindly from SlateDB:**
- SlateDB explicitly warns that *"object storage has a higher latency and higher API cost than local disk"* (RFC 0001 targets `< 100ms–300ms` latency via MemTable batching). Putting remote object-store KV reads inside Lion's hot Datalog join loops would wreck query latency and violate Lion's in-memory evaluation guarantee. Use SlateDB's architecture for **durability, log/checkpoint storage, fencing, and replication** — not as a raw byte-KV replacement for Lion's in-memory indexes.

### 2. Solving dataset size: Prolly trees + LSM spines (not naive KV-under-Datalog)

The scaling probe uncovered three immediate O(N) bottlenecks in Lion *before* a database even approaches RAM limits:
1. **`JournaledDatabase.commit()`** copies the entire DB via `saveDatabase()` on every multi-form `begin` (19.32× slower at 20K facts).
2. **`JournaledDatabase.fork()`** serializes and reloads the entire DB (33.35 ms at 20K facts, scaling ~O(N^0.9)).
3. **`createProofEnvelope()`** canonicalizes and SHA-256 hashes the entire serialized snapshot (6.36 ms at 20K facts).

**Stage 1 fix (`prolly-snapshots`, Rank #1):** Adopt Dolt's **Prolly Trees** (`sc-dolt-prolly`) for relation snapshots and checkpoints:
- Content-defined chunking makes the tree **history-independent**: the same set of facts produces the exact same Merkle root hash regardless of insertion order.
- `fork()` and multi-form rollback become **O(1) metadata pointers** (copy-on-write, like Neon and SlateDB clones).
- `createProofEnvelope()` gets an **O(log N) Merkle root `modelHash`** automatically updated on commit instead of re-hashing the whole database.
- `lion diff` and branch `merge()` run in **O(diff)** time proportional to changed chunks rather than total database size.

**Scaling past RAM (`lsm-spilling-spines` vs. `kv-backed-datalog`):**
- CozoDB (`sc-cozodb-readme`) proves a Datalog engine can run over pluggable transactional KV engines (in-memory, SQLite, RocksDB, TiKV), sustaining 250K+ read QPS on a 1.6M-row relation in ~50 MB RAM.
- **However**, Feldera (`sc-feldera-storage`) — whose DBSP weighted Z-set model is the direct ancestor of Lion's `weights.ts` — **tested and rejected both RocksDB and FoundationDB** for incremental view maintenance, citing overhead and data-alignment mismatches. Instead, Feldera converted its in-memory sorted-run spines into **LSM-backed disk-spilling weighted spines** (where identical records merge by adding weights and cancel out at weight 0), cutting peak memory by **25%–75%** across 100M–200M Nexmark events at a **1.02×–2.18×** (up to 3×) runtime cost, while keeping in-memory vector batches as the default fallback.
- **Lesson for Lion:** Because `weights.ts` already tracks weighted candidate sets, Feldera's LSM-backed weighted spine (with a runtime fallback between in-memory and spilled runs) is a much cleaner fit than bolting RocksDB underneath incremental joins.

### 3. Solving read/write concurrency: Datomic-style SWMR + Actor sharding

- **Reads (`swmr-read-replicas`, Datomic + SlateDB):** Datomic (`sc-datomic-arch`) is Lion's closest architectural sibling: immutable facts, Datalog queries, time-travel (`as-of`), and counterfactuals (`d/with`, analogous to Lion's `assuming`). Datomic achieves *"trivial read scaling"* by shipping immutable index segments and recent log deltas to embedded reader peers that cache segments lock-free across RAM/SSD and execute Datalog locally inside application processes. Combined with `object-store-journal`, Lion gets Datomic's read scaling over commodity S3/R2.
- **Writes (`actor-sharded-hosting`, Cloudflare Durable Objects):** Single-writer databases cannot scale writes horizontally *within* one database (both Datomic and SlateDB explicitly list this tradeoff). The practical cure for multi-tenant SaaS, AI agent memory, and workspace-scoped knowledge bases is **sharding by tenant/workspace into single-threaded stateful actors** (`sc-cloudflare-do`) — one isolated Lion `JournaledDatabase` per actor with colocated transactional storage and automatic idle hibernation. Each actor runs zero-lock, sub-millisecond single-threaded transactions, while the fleet scales elastically to millions of databases.
- **Zero-RPO HA (`quorum-wal-consensus`, Neon):** When a single database needs sub-second write failover without waiting for object-store flushes or losing uncommitted local state, Neon's architecture (`sc-neon-arch`) separates WAL durability into a Paxos quorum of safekeepers and asynchronous pageservers, keeping object storage off the hot path. This trades operational simplicity (requires a consensus quorum) for zero-RPO high availability, so it belongs as an optional Stage 2 tier rather than the baseline.

### 4. Solving CAP & multi-writer / offline / geo-distributed sync: CALM + Lattices

The CAP theorem is a negative boundary over *arbitrary* stateful programs. Hellerstein & Alvaro's **CALM Theorem** (`sc-calm-cacm`) sharpens CAP into a constructive design rule specifically suited to Datalog languages like Lion:

> *A program has a consistent, coordination-free distributed implementation if and only if it is monotonic.* — Theorem 1, Keeping CALM

Because Lion is a declarative Datalog language with first-class **lattice merges** (`relation ... {"key": ..., "merge": ...}`), Lion can do something traditional imperative/SQL databases cannot:

1. **Static CALM analysis over Lion rules & schemas (`calm-lattice-sync`, Rank #2 tie):** Inspecting a Lion database's declarations immediately partitions it into:
   - **Monotonic / lattice-confluent stratum** (pure `fact` additions, positive Datalog rules, and lattice-merged relations): **available under partition and guaranteed to converge without locks or consensus** (as verified by `sc-lattice-order.json`). Multiple geo-distributed or offline writers can append facts and merge deltas peer-to-peer (or via gossip/CRDT sync) with zero coordination.
   - **Non-monotonic boundary ("points of order")** (`retract`, `not`, non-lattice aggregates, unmerged keyed upserts, and cross-fact `invariant` checks — as verified by `sc-nonmonotonic-order.json`): routed through the fenced single-writer journal (`object-store-journal` or quorum WAL), or refactored into monotonic tombstones/compensations where appropriate.
2. This lets Lion offer **hybrid AP+CP by construction**: coordination-free multi-writer sync for monotonic knowledge/event/lattice relations, and strict serializable CAS-fenced transactions for invariants and non-monotonic state transitions.

## Beliefs the evidence broke (and confirmed)

Four assumptions going into the run were **violated** by empirical probes and primary sources:

- **`sc-has-persistent-journal` (VIOLATED by `sc-l4`):** Lion has `JournalStore`, but ships only `MemoryJournalStore` (1 implementation in `packages/`), with no durable disk or object-store backend.
- **`sc-fork-is-metadata` (VIOLATED by `sc-l12`):** `JournaledDatabase.fork()` is not metadata-only; it serializes and reloads the full database snapshot (33.35 ms at N=20,000, growth power 0.90).
- **`sc-begin-no-snapshot` (VIOLATED by `sc-l13`):** Multi-form `begin` commits in `JournaledDatabase.commit()` take a full `saveDatabase()` rollback guard upfront, making a 2-fact `begin` **19.32× slower** than a single-fact commit at N=20,000 (5.41 ms vs 0.28 ms).
- **`sc-general-kv-fits-ivm` (VIOLATED by `sc-s33`, `sc-s34`):** General-purpose transactional KV stores (RocksDB, FoundationDB) were explicitly tested and rejected by Feldera for incremental weighted Z-set maintenance in favor of purpose-built LSM spines.

Two assumptions were **confirmed** by Lion probes:

- **`sc-monotonic-confluent` (CONFIRMED):** Monotonic Datalog rules and lattice-merged keyed relations in Lion already converge identically under reordered and duplicated inputs.
- **`sc-nonmonotonic-ordered` (CONFIRMED):** Unmerged keyed upserts and `retract` depend on operation order and represent genuine non-monotonic coordination boundaries.

## Recommended build sequence

1. **Immediate quick win (in-memory):** Replace `JournaledDatabase.commit()`'s upfront full-snapshot rollback guard with Lion's existing `followBack` / undo-log rollback so multi-form `begin` commits stop paying O(N) serialization.
2. **Stage 1A — `prolly-snapshots` (Rank #1):** Content-addressed Prolly-tree snapshot representation for O(1) CoW `fork()`, O(log N) `modelHash` in `ProofEnvelope`, and O(diff) `lion diff` / `merge()`.
3. **Stage 1B — `object-store-journal` (Rank #2 tie):** SlateDB-inspired `ObjectStoreJournalStore` (S3/R2/GCS/local-fs) using immutable WAL batches, CAS-fenced manifests (`writer_epoch`), and background tiered compaction.
4. **Stage 1C — `actor-sharded-hosting` (Rank #5) & `calm-lattice-sync` (Rank #2 tie):**
   - Package `JournaledDatabase` + `ObjectStoreJournalStore` / SQLite-backed `JournalStore` for Cloudflare Durable Objects / single-writer actor hosting (multi-tenant scale).
   - Add a static CALM monotonicity checker (`lion check` / analysis pass) and lattice-delta sync protocol so monotonic and lattice-merged relations replicate multi-writer / offline without coordination.
5. **Stage 2 — `swmr-read-replicas` & `lsm-spilling-spines` (then optional `quorum-wal-consensus`):**
   - Build read-only Lion replicas that tail the object-store manifest/WAL and feed deltas into local `weights.ts` views (Datomic + SlateDB SWMR).
   - When single-database state exceeds RAM, add Feldera-style optional LSM-backed disk-spilling runs to `weights.ts` while preserving the default 100% in-memory mode.
   - Add Paxos/Raft WAL safekeepers only for deployments requiring zero-RPO sub-second write failover beyond object-store durability.

## Post-Implementation Verification (`c239708`)

Re-running `research/probes/scaling/run.mjs` on `c239708` (`research/sources/lion-scaling-probe-after.txt`, recorded in `research/steps/65-sc-implemented.json`) after implementing commits `0f17393`, `fa45cf2`, `4ee9b2e`, and `c239708`:

| Metric (N = 20,000 facts) | Baseline (`e71fe90`) | Implemented (`c239708`) | Improvement |
|---|---:|---:|---:|
| `multi_begin_commit` | 5.41 ms (`n^0.95`) | **0.25 ms** (`n^0.19`) | **21.6× faster** |
| `JournaledDatabase.fork()` | 33.35 ms | **2.47 ms** | **13.5× faster** |
| `JournalStore` implementations | 1 (`MemoryJournalStore`) | **3** (`ObjectStoreJournalStore`, `ForkedJournalStore`, `MemoryJournalStore`) | Durable CAS + CoW |
| Storage/scaling modules in `packages/` | 1 | **10** (`prolly`, `object-store`, `calm`, `spine`, `storage`, `tenants`, `server`, `mcp`, `index`, `cloudflare-do`) | Full 4-dimension stack |
