# RFD0016: Projections

## Status

Draft (2026-12-01); in progress for v0.4.

**Owner's decisions:**
- Projections are configured statically in `cloudflare.config.ts` (`fatedb({ ..., projections })`) so deployments are explicit and easy to control.
- Triggering happens at the graph's **published watermark** (not on the partition write path) for stability and natural batching.
- Selectors support both **entity-kind** and **fact-based** matching.
- The primary sink is a **Workers RPC service binding** so the consuming Worker decides whether to handle changes inline, enqueue them to Cloudflare Queues, or write to another store.
- A **built-in R2 projection** (one JSON object per entity) is included as the first sample/built-in projection, disabled by default and easy to opt into. Entities always keep an R2 object with their URI/ID even when all facts are retracted (empty facts serve as the tombstone; no R2 deletion).
- Sink failures are Worker errors on the consumer's side and must never impact graph writes or indexing.
- Projections are **scoped per graph** (each projection declares the graph or graphs it watches).
- Delivery is unordered, batched per graph, with retries, optional dead-letter handling, start/stop, replay, and backfill.
- The Console includes a **Projections** UI showing status, lag, errors/dead letters, and operational controls (start/stop, backfill, replay).

**Assistant's design choices (unreviewed):**
- Dedicated `ProjectionDO` Durable Object per `(graph, projection)` for fault isolation, durable SQLite cursors, retries, dead-letter storage, and backfill state.
- Reading incremental changes from the graph's **durable partition log** (`log.ts` R2 chunks + `PartitionDO.logRows`) gated by `manifest.watermark`, rather than from compacted index segments (which drop retracted facts during full compaction).
- Tracking both `seq` and `chunkKey` per partition so archiving SQLite rows into R2 chunks mid-consumption never skips rows inside a chunk.
- `GraphRootDO` tracking per-projection wake watermarks and retrying failed wakes so the final write before a graph goes idle is never dropped.
- Exact `cloudflare.config.ts` projection schema, RPC method name (`onProjectionBatch`) and `ProjectionDelivery` payload shape, built-in R2 JSON document schema, and index-backed backfill with live-cursor anchoring at backfill start.

## Summary

A **projection** watches a graph's published watermark, selects entities whose facts changed (by entity kind, by field/predicate, or by a Datalog-like `where` clause), batches their deduplicated entity IDs per graph, and delivers them to either a bound **Workers RPC sink** or the **built-in R2 JSON exporter**. Each `(graph, projection)` runs in its own `ProjectionDO` with durable cursors, exponential-backoff retries, optional dead-lettering, start/stop, replay, and online backfill — all inspectable and controllable from the Console and RPC/HTTP admin API.

## Context

Graphs in FateDB store normalized facts optimized for fast partitioned writes and Datalog queries (RFD0008). Applications frequently need derived views outside the graph: search indexes, caches, downstream workflows, static JSON snapshots in R2, or (in v0.5) entity-scoped consolidation workers that derive new facts.

### What the watermark is and why projections trigger there

Every `transact` lands in a `PartitionDO` and is stamped with a hybrid logical clock timestamp whose top bits are a 50 ms **epoch**. Roughly once per second, each `IndexShardDO` asks every partition to **close** past epochs and hand over all facts in those epochs; once a partition closes epoch `E`, it never stamps a new write at or below `E`. Each shard writes immutable R2 segments and reports its watermark to `GraphRootDO`. `GraphRootDO` computes the **graph watermark** — the minimum watermark across all shards — and publishes a new R2 `Manifest` at most once per second.

Triggering projections at the published watermark gives four guarantees:
1. **Zero write-path overhead:** `transact` latency and throughput stay decoupled from slow or broken sinks.
2. **Sealed, queryable snapshots:** Every fact at or below `watermark` is already durably indexed in the R2 segments named by the manifest, so a sink querying FateDB for the notified entity IDs immediately sees the changes without racing half-indexed writes.
3. **Natural batching and deduplication:** Rapid edits to the same entity within a ~1 s window collapse into a single notification in the batch.
4. **Resumable progress across growth and splits:** Progress is anchored to published watermarks and monotonic per-partition log sequence numbers, unaffected by partition growth or index shard splits.

### Why incremental changes come from the durable log, not compacted segments

Full compaction in `IndexShardDO` (`run.start === 0`) runs `resolveActive(all)`, which permanently drops retracted facts from R2 index segments. If a projection is stopped or lagging while compaction runs, scanning segments would silently miss retractions (including an entity having all of its facts retracted).

By contrast, `PartitionDO` + `log.ts` preserve every transaction verbatim in SQLite rows (`AUTOINCREMENT seq`) and archive them to immutable R2 log chunks (`graphs/<graph>/log/<partition>/<firstSeq>.json`) before deleting any row. Reading each partition's log up to `manifest.watermark` guarantees that every assertion and every retraction is observed even across long pauses and compactions.

## Decision

### 1. Static configuration in `cloudflare.config.ts`

`fatedb({ ..., projections })` accepts an optional `projections` map keyed by projection name (`/^[a-z0-9][a-z0-9_-]{0,62}$/`):

```ts
export default defineConfig({
  worker: fatedb({
    name: "my-db",
    entrypoint,
    grants,
    projections: {
      "crew-sync": {
        graph: "onepiece", // or ["onepiece", "marine"] or "*"
        select: {
          entityKind: "crew", // optional; string or readonly string[]
          typeField: "schema:entity:type", // optional; defaults to graph type fields (schema:entity:type + subfields)
          fields: ["crew:bounty", "crew:role"], // optional fact-based filter
          where: "crew:status(E, 'active')", // optional Datalog-like filter binding E (or first head var)
        },
        sink: {
          kind: "worker",
          worker: "crew-projector",
          entrypoint: "CrewProjector", // optional named WorkerEntrypoint export
        },
        batch: { maxEntities: 100 }, // optional, default 100, max 1,000
        retry: { maxAttempts: 5, initialBackoffMs: 1_000, maxBackoffMs: 60_000 },
        deadLetter: true, // default true
        autoStart: true, // default true
      },
      "entities-r2": {
        graph: "onepiece",
        select: { entityKind: "character" },
        sink: {
          kind: "r2",
          bucket: "my-entities-export",
          prefix: "entities/", // optional, default ""
        },
      },
    },
  }),
});
```

`fatedb(...)` validates the projection configs in Node (zero `cloudflare:workers` imports), adds `ProjectionDO` to `exports` and `PROJECTIONS` to `env`, serializes the validated descriptors into `PROJECTIONS_CONFIG` (JSON binding), and automatically wires each unique sink binding into `env`:
- `kind: "worker"` → `{ type: "worker", worker, ...(entrypoint ? { exportName: entrypoint } : {}) }`
- `kind: "r2"` → `{ type: "r2", name: bucket }`

No projections are enabled by default.

### 2. Selector semantics

A projection's `select` descriptor is evaluated per batch of changed facts in `(prevSeq, nextSeq]` up to `watermark`:

- **Omitted / empty `{}`:** selects every entity touched by any asserted or retracted fact in the batch.
- **Fact-based (`fields`):** selects entities touched by any fact (asserted or retracted) whose `field` is in `fields`.
- **Entity-kind (`entityKind`, optional `typeField`):**
  - Resolves the type fields for the graph (`[typeField]` if configured; otherwise `schema:entity:type` plus any fields declared `schema:field:subfield_of` `schema:entity:type` in the graph's schema).
  - An entity touched by any fact in the batch is selected if **either**:
    1. One of its changed facts in the batch asserts or retracts a type fact matching `entityKind` (so adding *or removing* an entity from the kind notifies the sink), **or**
    2. At `watermark`, the entity holds an active type fact matching `entityKind` (so changing *any* attribute like `bounty` on an existing `crew` entity notifies the sink).
  - This entity-kind selector is the exact foundation for v0.5 Consolidation.
- **Datalog-like pattern (`where`):** parsed with `parseDatalog`. Must have at least one variable (the entity variable is `E` if present, otherwise the first variable in the query). An entity touched in the batch is selected if it satisfies `where` at `watermark`, **or** if a retracted fact in the batch matched a predicate referenced in `where` (so entities leaving the pattern are also notified).
- **Composition:** When multiple criteria (`entityKind`, `fields`, `where`) are specified together, they compose as an intersection (AND): e.g. `{ entityKind: "crew", fields: ["crew:bounty"] }` notifies `crew` entities whose `crew:bounty` changed.

### 3. Sinks

#### Workers RPC service binding (`kind: "worker"`)

Target Workers implement `ProjectionSink`:

```ts
export type ProjectionDeliveryReason = "live" | "backfill" | "replay";

export type ProjectionDelivery = Readonly<{
  projection: string;
  graph: string;
  watermark: number;
  deliveryId: string;
  reason: ProjectionDeliveryReason;
  entities: readonly string[];
}>;

export interface ProjectionSink {
  onProjectionBatch(batch: ProjectionDelivery): Promise<void> | void;
}
```

- Delivery is **unordered** and **at-least-once**.
- `entities` are deduplicated within each batch and bounded by `batch.maxEntities` (default 100, max 1,000).
- Any thrown/rejected error from `onProjectionBatch` is treated as a sink failure: caught, logged, recorded in `ProjectionDO`, and retried with exponential backoff.

#### Built-in R2 JSON projection (`kind: "r2"`)

For each entity ID in a delivered batch:
1. Reads the entity's active facts from the graph's **latest** published manifest (`Math.max(batch.watermark, latestManifest.watermark)`) so a delayed retry or backfill never overwrites newer state with an older snapshot.
2. Writes one JSON object to R2 at `entities/{ns}/{kind}/{id}.json` by default (i.e. `${prefix}{ns}/{kind}/{id}.json`, with `prefix` defaulting to `"entities/"`; two-part IDs use `graph` as `{ns}` and single-segment / URL IDs use `${graph}/entity/{encodedEntity}.json`) with `content-type: application/json`:
   ```json
   {
     "id": "character:luffy",
     "graph": "onepiece",
     "watermark": 35123456,
     "updatedAt": 1764631200000,
     "facts": [
       { "field": "name", "value": { "type": "text", "value": "Monkey D. Luffy" }, "source": "wiki" }
     ]
   }
   ```
3. When all facts of an entity have been retracted, `ProjectionDO` still writes the object with `"id": "<uri>"` and `"facts": []` as a tombstone; objects are never deleted.

### 4. `ProjectionDO` durability, log cursors, retries, dead letters, and wake protocol

Each `(graph, projection)` runs in one SQLite-backed `ProjectionDO` (named `${graph}\0${projection}`):

- **State tables:**
  - `projection` (singleton row): `graph`, `name`, `status` (`running` | `stopped` | `error`), `cursor_watermark`, `backfill_status` (`idle` | `running` | `completed`), `backfill_watermark`, `backfill_cursor`, `backfill_processed`, `backfill_started_at`, `backfill_finished_at`, counters (`delivered_batches`, `delivered_entities`, `failed_deliveries`), `last_delivery_at`, `last_error`.
  - `partition_cursors`: `partition INTEGER PRIMARY KEY, last_seq INTEGER NOT NULL, last_chunk_key TEXT NOT NULL`.
  - `pending_batches`: `delivery_id TEXT PRIMARY KEY, watermark INTEGER NOT NULL, reason TEXT NOT NULL, entities TEXT NOT NULL, attempts INTEGER NOT NULL, next_attempt_at INTEGER NOT NULL, last_error TEXT, created_at INTEGER NOT NULL`.
  - `dead_letters`: `delivery_id TEXT PRIMARY KEY, watermark INTEGER NOT NULL, reason TEXT NOT NULL, entities TEXT NOT NULL, attempts INTEGER NOT NULL, last_error TEXT NOT NULL, created_at INTEGER NOT NULL, failed_at INTEGER NOT NULL`.

- **Atomic log-cursor advancement:** `ProjectionDO` scans partitions from `(last_seq, last_chunk_key)` up to `manifest.watermark` (bounded per tick by row/fact limits), selects matching entities, splits them into `pending_batches`, and commits `INSERT INTO pending_batches` + `UPDATE partition_cursors` + `cursor_watermark` in **one `transactionSync`** before calling the sink. A crash or sink failure never loses entities or skips rows.

- **Chunk-safe log resumption:** Because a partition may archive rows `[1..50]` into R2 chunk `000000000001.json` after `ProjectionDO` has already read `last_seq = 25` from SQLite, `ProjectionDO` lists R2 chunks with `startAfter: last_chunk_key` (not `logKey(last_seq)`), filters transactions inside the first chunk to `seq > last_seq`, and advances `last_chunk_key` only after consuming a chunk completely.

- **GraphRootDO wake protocol:** After publishing a manifest, `GraphRootDO` wakes every projection matching `this.graph` (`projectionStub(...).wake({ graph, projection, watermark, partitions })`). `GraphRootDO` tracks `notifiedProjectionsWatermark` and schedules a retry alarm if any wake RPC fails, ensuring the final write before idle always reaches every projection.

- **Retries and Dead-Letter Queue:**
  - `pending_batches` are delivered on alarm ticks when `next_attempt_at <= now`.
  - On success: delete from `pending_batches`, increment counters, update `last_delivery_at`.
  - On failure: increment `attempts` and record `last_error`.
    - If `attempts < maxAttempts`: schedule exponential backoff (`min(maxBackoffMs, initialBackoffMs * 2^(attempts - 1))`).
    - If `attempts >= maxAttempts` and `deadLetter === true`: move atomically into `dead_letters` so subsequent batches keep flowing.
    - If `attempts >= maxAttempts` and `deadLetter === false`: keep the batch in `pending_batches`, set `status = 'error'`, and stop retrying until the operator calls `start` or `replay`.

### 5. Lifecycle controls: start, stop, backfill, replay

- **`start()`:** Sets `status = 'running'`, resets `error` batch attempt counters if resuming from `error`, and schedules an immediate alarm.
- **`stop()`:** Sets `status = 'stopped'` durably. In-flight cursors, pending retries, and backfill progress are preserved; no deliveries run until `start()` is called.
- **`backfill()`:**
  - Reads the latest `manifest.watermark` (`W`).
  - Anchors live tailing at `W` if the projection has never started (or preserves its existing live cursor if already running), so all writes *after* `W` are captured by the live stream while backfill scans the index snapshot at `W`.
  - Scans matching entities from the R2 index in bounded lexicographical pages (`backfill_cursor` = last emitted entity ID) across alarm ticks, enqueueing `reason: "backfill"` batches into `pending_batches`.
  - Safe to overlap with live writes: at-least-once delivery ensures every entity written before, during, or after backfill is delivered.
- **`replayDeadLetters(deliveryIds?)`:** Moves all (or selected) rows from `dead_letters` back into `pending_batches` with `reason = 'replay'`, `attempts = 0`, `next_attempt_at = now`, and wakes the alarm if running.
- **`discardDeadLetters(deliveryIds?)`:** Deletes selected (or all) dead-letter entries.
- **`replayFromStart()`:** Clears `partition_cursors` and live `pending_batches`, resets `cursor_watermark = 0`, and wakes the alarm to replay the entire durable log from seq 0.

### 6. Admin API & Console UI

- **Admin RPC / HTTP endpoints** (gated by graph read grant for inspection, write grant for mutations):
  - `GET /api/graphs/:graph/projections` — list projections configured for `:graph` with live status, lag, backfill progress, counters, and dead-letter count.
  - `GET /api/graphs/:graph/projections/:name/dead-letters` — list dead-lettered deliveries.
  - `POST /api/graphs/:graph/projections/:name/start`
  - `POST /api/graphs/:graph/projections/:name/stop`
  - `POST /api/graphs/:graph/projections/:name/backfill`
  - `POST /api/graphs/:graph/projections/:name/replay` (body `{ mode: "dead-letters", deliveryIds? }` or `{ mode: "from-start" }`)
  - `POST /api/graphs/:graph/projections/:name/dead-letters/discard`
- **Console UI (`packages/fatedb-console`):**
  - Adds a **Projections** tab per graph showing each configured projection's status, sink target, selector summary, cursor watermark vs. graph watermark, lag, backfill progress, delivered/failed counts, last error, control buttons (Start/Stop, Backfill, Replay from start), and an expandable Dead-Letter table with per-entry and bulk Replay/Discard.

## Validation

- **Formal protocol models (`specs/`):**
  - `specs/projection-delivery.spock`: models chunk archival during log consumption, atomic batch enqueue + cursor commit, wake RPC loss before idle, retries, dead-lettering, and replay (`fixed` passes; `list_from_seq_skips_chunk`, `advance_cursor_before_persist`, and `untracked_wake_loss` fail as expected).
  - `specs/projection-backfill.spock`: models overlapping index backfill + live tailing + delayed retries on the built-in R2 sink (`fixed` passes; `r2_writes_stale_snapshot` and `live_cursor_after_backfill` fail as expected).
  - `specs/projection-alarm.spock`: models workerd's running-alarm semantics, concurrent `stop()`, and concurrent `replayFromStart()` (`fixed` passes; `wake_trusts_running_get_alarm`, `stale_meta_undoes_stop`, and `stale_scan_overwrites_replay` fail as expected).
- **Unit & Worker integration tests (`packages/fatedb/tests/`):**
  - `tests/storage/projections.test.ts` (8/8): built-in R2 exporter + empty-facts tombstone, `entityKind` create/update/retract, `entityKind` + `fields` intersection, Datalog `where` + retraction, compaction + paused projection, chunk archival mid-consumption, paginated online backfill + concurrent live writes, and Console API read/write grant enforcement.
  - `tests/node/projections.test.ts` (4/4): `fatedb({ projections })` config validation and binding generation, plus real multi-Worker Miniflare RPC delivery (`onProjectionBatch`), retries with backoff, dead-letter queue + replay, and `deadLetter: false` error state + recovery.
- **Chaos testing:** dedicated fault-injection suites covering sink failures, R2 faults, DO evictions/restarts, compaction + paused projections, and backfill + concurrent writes.

## Alternatives

- **Triggering inside `PartitionDO.append`:** adds latency and failure coupling to the write hot path, defeats deduplication across burst writes, and exposes unindexed writes to sinks that query back into FateDB.
- **Reading incremental changes from R2 index segments:** misses retracted facts whenever full compaction (`run.start === 0`) drops them before a paused or lagging projection catches up.
- **Dynamic runtime registration of projections:** harder to audit and cannot wire static Cloudflare Workers RPC service bindings or R2 bucket bindings at deploy time.
- **Deleting R2 objects when all facts are retracted:** loses tombstone visibility for downstream readers/caches; writing `{ id, graph, watermark, updatedAt, facts: [] }` keeps every entity's tombstone explicit and idempotent.

## Open

- Whether `ProjectionSink` should later support returning a structured partial-retry list `{ retry: string[] }` in addition to `Promise<void>`.
- Whether v0.5 Consolidation shares `ProjectionDO` directly or runs a sibling `ConsolidationDO` reusing the same watermark-gated durable log reader and `entityKind` selector.

## References

- RFD0008 (partitioned log, epochs, watermarks, R2 log chunks, manifest)
- RFD0009 (self-hosted `fatedb()` config in `cloudflare.config.ts`)
- RFD0012 (Console and admin API)
- RFD0013 (descriptive `schema:*` vocabulary and `schema:entity:type` / `schema:field:subfield_of`)
- RFD0015 (plain `Result` API across Workers RPC and DOs)
