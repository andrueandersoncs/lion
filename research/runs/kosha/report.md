# What Can Lion Learn and Apply from Kosha?

Run `kosha`, 2026-12-02, steps `86-ko-frame` to `88-ko-sources`. Sources are primary architecture docs and Rust source files from [`decover-tech/kosha`](https://github.com/decover-tech/kosha) (commit `3d93276`, 2026-12-02) paired with live Lion language and host probes at commit `af3e65f` (`probes/ko-conditional-write.json`, `probes/ko-lexical-search.json`, `probes/kosha/run.mjs`).

## Executive Verdict

[Kosha](https://github.com/decover-tech/kosha) is an Apache-2.0, S3-native Rust search engine ("S3 is the source of truth, local NVMe is a cache, and compute nodes are disposable"). Because Lion's `scaling` and `datomic` runs already built an S3-backed `ObjectStoreJournalStore`, CAS manifests, `writerEpoch` fencing, `Prolly` checkpoints, `LsmSpine`, SWMR `ReadReplica`, `TenantHost`, and `lion serve`, **the most valuable lessons from Kosha are not basic object-store persistence — they are the production hardening, multi-tenant isolation, durability testing, and honest operational contracts that Kosha built after hitting real staging and multi-tenant failure modes.**

Weighing **10 Kosha mechanisms** in Lion's research model (`steps/86-ko-frame.json`–`88-ko-sources.json`):

- **8 mechanisms are `worth adopting` (all Stage 1 — ready to start now):** led by four 3-gain priorities (`safe-gc-and-content-integrity`, `disk-cache-fair-eviction`, `fair-admission-and-error-contract`, and `durability-failpoints-and-fuzzing`), followed by four 2-gain upgrades (`strong-replica-read-consistency`, `spine-zone-maps-and-blooms`, `code-checked-guarantees-page`, and optional `bm25-and-hybrid-search-index`).
- **1 mechanism is `Lion does this already`:** `conditional-document-writes` — Lion already expresses atomic conditional upserts natively (`ko-conditional-write.json` returns `r_stale: "skipped"`, `r_fresh: "applied"`, `r_new: "applied"`) inside full OCC (`expectedRevision`) + `idempotencyKey` + Datalog `invariant` transactions.
- **1 mechanism `conflicts with what Lion guarantees`:** `external-postgres-control-plane` — a mandatory external Postgres control plane conflicts with Lion's core guarantee (`evaluates entirely in memory`) and gives up `zero external coordination cluster` (Kosha's own `DESIGN.md §17` flags Postgres as an availability-critical write-side dependency).

---

## Derived Rankings (Stage 1 — All Ready Now)

| Priority Tier | Candidate | Gains | Verdict | Concrete Gap Proven in Lion (`af3e65f`) | Key Caveat |
|---|---|---:|---|---|---|
| **Tier 1 (3 gains)** | **Safe GC, `_COMMIT` markers & content-hash integrity** (`safe-gc-and-content-integrity`) | 3 | `worth adopting` | `ObjectStoreBlockStore.get()` **silently returned a tampered Prolly block** (`detectedCorruption: false`, `returnedTampered: true`); `ObjectStoreJournalStore.gc()` immediately deleted unpinned checkpoints and an in-flight orphan block (`inflightOrphanBlockSurvivedGc: false`, `replicaOpenPinsCount: 0`) | Grace windows delay object reclamation until retention elapses |
| **Tier 1 (3 gains)** | **Local NVMe read-through cache + per-tenant fair SIEVE/S3-FIFO eviction** (`disk-cache-fair-eviction`) | 3 | `worth adopting` | **0 / 32** hot blocks (320 hits) survived a single 32-block cold scan in `CachedBlockStore`; `storage.ts` has no local disk read-through cache for `S3ObjectStore`, no per-tenant fair shares, and no active-read pinning | Ephemeral cache pays cold-start rewarm cost on node replacement |
| **Tier 1 (3 gains)** | **Fair tenant admission, fail-closed scoped keys & retryable error contract** (`fair-admission-and-error-contract`) | 3 | `worth adopting` | `lion serve` started wide-open without `authToken`; no `maxBodyBytes` cap (`413`); no per-tenant `FairSemaphore`; no scoped/hashed tenant keys; error responses return only `{"error": ...}` with no `code`, `retryable`, `Retry-After`, or `X-Request-Id` | Per-pod limits require tuning for bulk backfills and scale with replica count |
| **Tier 1 (3 gains)** | **Named durability failpoints, interleaving schedules & decoder fuzzing** (`durability-failpoints-and-fuzzing`) | 3 | `worth adopting` | `chaos.test.ts` has op-index `FaultyObjectStore` tests, but **0** named write-path crash-point failpoints across upload/CAS/truncate, **0** seeded concurrency interleaving schedules, and **0** byte-mutation/truncation decoder proptests | Adds CI runtime and test harness maintenance |
| **Tier 2 (2 gains)** | **Per-request `strong` / `eventual` consistency & fallback diagnostics** (`strong-replica-read-consistency`) | 2 | `worth adopting` | `ReadReplica.read()` returned stale `["a"]` after writer committed `["b"]`; `server.ts` has no `consistency`, `maxStalenessMs`, `consistencyFallback`, or `manifestLag` controls | Strong reads across pods pay an extra catch-up round trip |
| **Tier 2 (2 gains)** | **Per-run Bloom filters & column min/max zone maps in `LsmSpine`** (`spine-zone-maps-and-blooms`) | 2 | `worth adopting` | `LsmSpine.weightOf(["missing_key", 99999])` executed **7** backing block reads across 8 uncompacted runs (`blockGetsForMissingKey: 7`) because runs lack Bloom filters and min/max zone maps | Modest write-path CPU and metadata overhead per run |
| **Tier 2 (2 gains)** | **CI-verified operational guarantees page** (`code-checked-guarantees-page`) | 2 | `worth adopting` | No `docs/guarantees.md` or CI policy checking runtime limits, defaults, error retryability, or committed benchmark citations against source constants | Updating a runtime limit requires updating the guarantees page in the same PR |
| **Tier 2 (2 gains)** | **Optional BM25 + Levenshtein fuzzy + hybrid RRF search index** (`bm25-and-hybrid-search-index`) | 2 | `worth adopting` | `ko-lexical-search.json` matched `"breach"` via O(N) `string/includes` but returned `[]` for 1-edit typo `"recieve"`; no inverted index, BM25/WAND, fuzzy expansion, or RRF | Floating-point BM25/ANN scoring sits outside Lion's exact-rational arithmetic proofs |

---

## Deep Dive: What to Apply to Lion (and How)

### 1. Fix Two Silent Storage Correctness Risks First (`safe-gc-and-content-integrity`)

Running `probes/kosha/run.mjs` against `@lionlang/core` at `af3e65f` exposed two real correctness hazards that Kosha explicitly guards against:

1. **Silent block corruption in `ObjectStoreBlockStore.get()` (`packages/core/src/logic/object-store.ts:488`):**
   - When `blocks/<hash>.json` was overwritten with syntactically valid but tampered JSON, `ObjectStoreBlockStore.get(rootHash)` returned the tampered node silently (`detectedCorruption: false`, `returnedTampered: true`).
   - **Apply from Kosha (`segment_commit.rs`, `DESIGN.md §6.2`):** Because Lion's Prolly blocks are already addressed by their SHA-256 hash (`putNode` computes `sha256Hex(JSON.stringify(node))`), `ObjectStoreBlockStore.get(hash)` should verify the SHA-256 digest on read (and fail loudly with a corrupt-block `LogicError` on mismatch). Similarly, multi-object checkpoint/spine uploads should verify integrity via a commit record or checksum before being treated as durable.
2. **Zero-grace GC & in-flight orphan deletion in `ObjectStoreJournalStore.gc()` (`packages/core/src/logic/object-store.ts:433`):**
   - `openReadReplica()` opens without calling `pinSnapshot()` (`replicaOpenPinsCount: 0`), and `gc()` immediately deletes obsolete checkpoints, WAL objects, AND any unreferenced block in `blocks/` — including a brand-new block uploaded by an in-flight `compact()` before its manifest CAS commits (`inflightOrphanBlockSurvivedGc: false`).
   - **Apply from Kosha (`DESIGN.md §11`):** Carry a `retired: [{ path, retiredAtMs, retiredInManifest }]` list inside the manifest CAS itself (so retirement and manifest update are atomic), require a configurable `gcGraceMs` (default e.g. 1 h) for retired objects and `orphanGraceMs` (default e.g. 24 h) for untracked objects, re-read the manifest version right before deleting, and default `gc` CLI/HTTP routes to `dryRun: true`.

### 2. Upgrade `CachedBlockStore` & Add a Non-Authoritative Disk Cache for `S3ObjectStore` (`disk-cache-fair-eviction`)

- **Empirical gap in Lion:** `CachedBlockStore` (`packages/core/src/logic/prolly.ts:152`) is an in-memory, block-count-bounded global LRU map. Accessing 32 hot blocks 10× each (320 hits) and running a single 32-block cold scan evicted **all 32 hot blocks** (`hotBlocksSurvivingOnePassScan: 0`). Meanwhile `S3ObjectStore` (`packages/cli/src/storage.ts`) has no local disk read-through cache, so every cold restart re-fetches blocks from S3.
- **Apply from Kosha (`kosha-cache/src/lib.rs`, `policy.rs`, `DESIGN.md §9`):**
  1. Replace global LRU in `CachedBlockStore` with **SIEVE** (Zhang et al., NSDI'24 — ~30 lines: a FIFO ring + hand + 1 visited bit!) or **S3-FIFO** so one-touch cold scans never flush frequently used blocks.
  2. Add a **non-authoritative `DiskCachedObjectStore`** wrapper around `S3ObjectStore` (backed by ephemeral local NVMe/disk, keyed by object path + byte budget, writing via temp+rename so partial files never appear at the final key).
  3. In `TenantHost`, track cache bytes **per tenant** and evict from the tenant furthest over its weighted share (`TenantShares`) rather than globally, plus pin active block/checkpoint sets during query evaluation.
  4. Optionally persist a lightweight `_warmset.json` (exponential half-life decay of top tenants/blocks) to prewarm restarted stateless pods within a bounded byte budget.

### 3. Harden `lion serve` for Real Multi-Tenant Production (`fair-admission-and-error-contract`)

- **Empirical gap in Lion:** Probing `startLionServer({ multiTenant: true })` showed it starts with **no authentication at all** (`startedWithoutAuthToken: true`), enforces no `maxBodyBytes` limit (`readBody` buffers unbounded chunks in `server.ts:106`), has a single flat `authToken` with no tenant scoping or expiry, has no per-tenant fair queuing, and returns ad-hoc `{ error }` JSON with no `code`, `retryable`, `Retry-After`, or `X-Request-Id`.
- **Apply from Kosha (`fair_admission.rs`, `api_error.rs`, `docs/api/errors.md`, `docs/reference/auth.md`):**
  1. **Deficit-round-robin `FairSemaphore` with drop-from-longest-queue shedding:** When `lion serve` is overloaded, a bursting tenant sheds *its own* newest queued waiter (`429 overloaded` with `Retry-After`), never starving a quiet tenant.
  2. **Unified machine error contract:** Every non-2xx response carries `{ error, code, retryable, retry_after_ms?, request_id, details }`, echoed with `X-Request-Id` and `Retry-After` by construction whenever `retryable: true`. Any forwarded/ambiguous write whose outcome is unknown forces `retryable: false` and `details.outcome: "unknown"`.
  3. **Fail-closed, scoped, tenant-bound hashed API keys:** Refuse to bind non-loopback `lion serve` without credentials unless `--insecure-no-auth` is explicitly passed; store keys as SHA-256 hashes with independent scopes (`read`, `write`, `admin`), tenant/branch allow-lists, expiry, zero-downtime overlap rotation, and **non-escalating delegation** (a key can never issue a key with wider scopes, tenants, or expiry than itself).
  4. **Hard pod limits:** Cap request body bytes (`413 payload_too_large` upfront on `Content-Length`), concurrent evals/commits, and queue wait timeouts.

### 4. Upgrade Storage Testing from Op-Index Faults to Failpoints + Interleavings + Corruption Fuzzing (`durability-failpoints-and-fuzzing`)

- **What Lion already does well:** `packages/core/src/logic/tests/chaos.test.ts` already uses `FaultyObjectStore` to inject transient faults by operation index during commits and compaction.
- **What Kosha adds (`docs/testing.md`):**
  1. **Named durability failpoint matrix:** Instrument exact write-path seams (`wal.put.before`, `wal.put.after_before_manifest`, `checkpoint.blocks_written_before_manifest`, `manifest.cas.after_before_ack`, `gc.before_delete`) and crash at first, middle, and last hit — then reopen from storage and assert zero acknowledged-write loss, zero duplicates, and every manifest reference intact.
  2. **Seeded randomized interleaving schedules:** Park concurrent `commit`, `compact`, `gc`, and `ReadReplica.sync` fibers at explicit scheduling points under a seeded Effect scheduler (printing seed + trace on failure) to catch races like the `compact()` vs `gc()` orphan-block race.
  3. **Byte-mutation & truncation decoder property tests:** Using Lion's existing `it.effect.prop` (`@effect/vitest`), randomly flip bits and truncate serialized WAL entries, manifests, checkpoints, and Prolly blocks, asserting every decode returns a typed `LogicError` and never throws an uncaught `TypeError`/`RangeError`.

### 5. Per-Request Consistency & Graceful Degradation on SWMR `ReadReplica` (`strong-replica-read-consistency`)

- **Empirical gap in Lion:** `ReadReplica` (`packages/core/src/logic/journal.ts:639`) only catches up on explicit `sync()` or background `replicaSyncMs` polling; `lion serve` exposes no `consistency` or staleness controls.
- **Apply from Kosha (`docs/guarantees.md`, `DESIGN.md §11`):** Add per-request `consistency: "strong" | "eventual"` and `maxStalenessMs` (or `minRevision`) to `ReadReplica.read()` and `/v1/eval`. Under `strong` (or when lag exceeds `maxStalenessMs`), the replica runs an on-demand `sync()` (bounded by a wait timeout); if the object store is briefly unreachable, serve the last-known-good snapshot with explicit `stalenessMs` / `consistencyFallback` diagnostics instead of hard-failing cached reads.

### 6. Per-Run Bloom Filters & Column Min/Max Zone Maps in `LsmSpine` (`spine-zone-maps-and-blooms`)

- **Empirical gap in Lion:** Flushing 8 runs of 50 tuples into `LsmSpine` and calling `weightOf(["missing_key", 99999])` performed **7** cold backing block reads (`blockGetsForMissingKey: 7`).
- **Apply from Kosha (`DESIGN.md §6.2`, `#244`, `#702`):** Record a compact per-run Bloom filter (over tuple keys + indexed column values) and per-column `(min, max)` zone maps inside each `SpineManifest` run entry (`ProllyRoot` metadata). Point lookups and range predicates (`<`, `<=`, `>`, `>=`) then skip non-overlapping runs with **0** Prolly block reads before touching `CachedBlockStore` or S3.

### 7. CI-Checked Operational Guarantees Page (`code-checked-guarantees-page`)

- **Why this fits Lion uniquely well:** Lion ALREADY builds all docs from `docs-model/` (`bun run docs`), enforces architectural invariants in Lion via `policy/repo-invariants.json` (`bun run policy`), and tracks probe staleness via `bun run stale`. Adding a `docs-model/pages/reference/guarantees.json` page modeled on Kosha's `docs/guarantees.md` + `scripts/docs/check_guarantees.py` — where every runtime limit, default timeout, HTTP error code/retryability, durability mode, and committed benchmark figure is mechanically checked against source constants in `bun run policy`, and unmeasured items explicitly say **"not yet measured"** — would turn Lion's operational promises into machine-checked invariants too.

### 8. Optional BM25 / Fuzzy / Hybrid RRF Search Index (`bm25-and-hybrid-search-index`)

- **Empirical gap in Lion:** `ko-lexical-search.json` confirms Lion can filter text via O(N) `string/includes` / `string/matchAll`, but misses typos (`"recieve"` -> `[]`) and has no ranked BM25 or vector/RRF retrieval.
- **How to adopt carefully:** Keep full-text BM25 (with Kosha's clever per-segment versioned analyzer chains and namespace-level IDF statistics) and optional vector/RRF search as an **opt-in relation index** (like `RangeIndex` / `LsmSpine`), cleanly separated from Lion's exact-rational solver so floating-point relevance scores never contaminate exact proofs.

---

## What Lion Already Surpasses — and What NOT to Copy

1. **Do NOT copy Kosha's mandatory Postgres control plane (`external-postgres-control-plane` — `conflicts with what Lion guarantees`):** Kosha requires Postgres for manifests, writer leases, `wal_heads`, and `LISTEN/NOTIFY`, making Postgres a write-side SPOF (`DESIGN.md §17`). Lion's `ObjectStoreJournalStore` already achieves CAS manifests + `writerEpoch` fencing on S3/R2/FS/SQLite/Durable Objects with zero external coordination cluster and full in-memory evaluation.
2. **Do NOT copy Kosha's single global write lock or in-memory segment counter (`DESIGN.md §15`, `docs/design-high-throughput-ingest.md`):** Kosha's own v2 ingest post-mortem shows how a global `CONDITIONAL_WRITES` mutex and synchronous flush-on-collision collapsed 241-namespace backfill throughput to ~1,300 rows/s at 14% CPU. Lion's `TenantHost` already isolates each tenant into its own actor/journal; keep all future locking strictly per-tenant and per-namespace, never process-global.
3. **Lion already surpasses Kosha's per-document `WriteCondition` (`conditional-document-writes` — `Lion does this already`):** Lion supports arbitrary multi-fact conditional logic (`ko-conditional-write.json`), `expectedRevision` OCC, `idempotencyKey` receipts, and full Datalog `invariant` rollback inside atomic commits.

---

## Epistemic Audit & Beliefs Tested

Every verdict, ranking, caveat, and block above is derived by Lion rules in `research/model.json` (`steps/86-ko-frame.json`–`88-ko-sources.json`, 12 primary sources, 66 claims):

- **Assumptions overturned by live Lion probes (5 of 6):**
  1. `ko-prolly-verifies-hash` (**VIOLATED** by `ko-l4`): `ObjectStoreBlockStore.get()` returned a tampered block silently (`detectedCorruption: false`, `returnedTampered: true`).
  2. `ko-gc-protects-inflight` (**VIOLATED** by `ko-l5`): `ObjectStoreJournalStore.gc()` immediately deleted prior checkpoints, WAL objects, and an in-flight orphan block (`inflightOrphanBlockSurvivedGc: false`, `replicaOpenPinsCount: 0`).
  3. `ko-cache-survives-scan` (**VIOLATED** by `ko-l7`): **0 / 32** hot blocks survived a single 32-block cold scan in `CachedBlockStore`.
  4. `ko-spine-skips-runs` (**VIOLATED** by `ko-l11`): negative lookup across 8 runs did **7** backing block reads.
  5. `ko-server-fail-closed` (**VIOLATED** by `ko-l18`): `lion serve` started without auth and lacks scoped tenant keys, body limits, fair admission, and a retryable error contract.
- **Assumptions confirmed (1 of 6):**
  6. `ko-conditional-write-native` (**CONFIRMED** by `ko-l1`): `ko-conditional-write.json` natively skips stale versions and applies newer/new records atomically.
- **Integrity checks:** `unquoted: []`, `unanswered: []`, `unjudged: []`, `unsettled: []`, zero new disputes.
- **Single-origin limit:** External evidence for the Kosha mechanisms comes from Kosha's own primary docs and code (`DecoverAI`, 1 publisher); where Kosha itself cites peer-reviewed or independent precedents (SIEVE NSDI'24, S3-FIFO SOSP'23, Iceberg/Delta Lake manifests, Turbopuffer, Quickwit, Elasticsearch), those are noted in context.
