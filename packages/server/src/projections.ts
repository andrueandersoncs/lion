/**
 * Watermark-gated durable reactive projections in `@lionlang/cli` with chunk-safe WAL cursors, bounded exponential-backoff retries, dead-letter queue (DLQ), dual generation-fencing + stop-preservation guards across async sink awaits, paginated online backfill/replay, and materialized ObjectStore JSON entity snapshots with empty-facts tombstones decoupled from the write hot path. Delivery semantics (`facn-c-at-least-once-sink-idempotency`): - Delivery is unordered and at-least-once. Sinks MUST treat `(deliveryId, watermark)` as an idempotency key. Bounded resource & lag guarantees (`facn-c-projection-lag-and-storage-amp`): - Projections are strictly opt-in per session/server. - Batch size, retry attempts, pending queue, and DLQ capacities are clamped via formally verified kernel bounds in `projections-kernel.ts`. - Scanning reads committed WAL entries up to the published watermark off the write hot path, never blocking `commit()`.
 */

import { randomUUID } from "node:crypto";
import { LogicError } from "@lionlang/core/errors/evaluation";
import { run } from "@lionlang/core/evaluation/evaluate";
import { decodeWire } from "@lionlang/core/evaluation/wire";
import {
  LogicDatabase,
  listenDatabase,
  type TxDatom,
} from "@lionlang/core/logic/database";
import { openReadReplica } from "@lionlang/core/logic/journal";
import {
  MemoryObjectStore,
  type ObjectStore,
  readJsonObject,
  writeJsonObject,
} from "@lionlang/core/logic/object-store";
import { Effect } from "effect";
import {
  canAdvanceChunkKey,
  clampProjectionMaxAttempts,
  clampProjectionMaxEntities,
  clampProjectionQueueCap,
  computeProjectionBackoffMs,
  computeProjectionLag,
  DEFAULT_PROJECTION_INITIAL_BACKOFF_MS,
  DEFAULT_PROJECTION_MAX_ATTEMPTS,
  DEFAULT_PROJECTION_MAX_BACKOFF_MS,
  DEFAULT_PROJECTION_MAX_DEAD_LETTERS,
  DEFAULT_PROJECTION_MAX_ENTITIES,
  DEFAULT_PROJECTION_MAX_PENDING_BATCHES,
  effectiveSnapshotWatermark,
  isDeliveryGenerationCurrent,
  resolveExhaustedFailureStatus,
} from "./projections-kernel.ts";
import {
  chunkEntities,
  collectActiveEntityFacts,
  collectAllActiveEntities,
  DEFAULT_ENTITY_PREFIX,
  DEFAULT_STATE_PREFIX,
  type MaterializedEntityDocument,
  materializedEntityPath,
  normalizePrefix,
  type ProjectionConfig,
  type ProjectionDeadLetter,
  type ProjectionDelivery,
  type ProjectionDurableState,
  type ProjectionManagerOptions,
  type ProjectionPendingBatch,
  type ProjectionSource,
  type ProjectionStatusSnapshot,
  type ProjectionTickResult,
  type ProjectionWatermarkMode,
  parseSeqFromWalPath,
  safeSegment,
  selectChangedEntities,
} from "./projections-selectors.ts";
import { readWalWindowUpToWatermark } from "./projections-wal.ts";

export interface ProjectionManager {
  readonly backfill: (name: string) => Promise<ProjectionStatusSnapshot>;
  readonly deliverDueBatches: (
    name: string,
    nowMs?: number
  ) => Promise<{ readonly delivered: number; readonly failed: number }>;
  readonly discardDeadLetters: (
    name: string,
    deliveryIds?: readonly string[]
  ) => Promise<{
    readonly discarded: number;
    readonly status: ProjectionStatusSnapshot;
  }>;
  readonly getProjectionStatus: (
    name: string
  ) => Promise<ProjectionStatusSnapshot>;
  readonly hasProjection: (name: string) => boolean;
  readonly listDeadLetters: (name: string) => readonly ProjectionDeadLetter[];
  readonly listProjections: () => Promise<readonly ProjectionStatusSnapshot[]>;
  readonly publishedWatermark: (
    mode: ProjectionWatermarkMode
  ) => Promise<number>;
  readonly replayDeadLetters: (
    name: string,
    deliveryIds?: readonly string[]
  ) => Promise<{
    readonly replayed: number;
    readonly status: ProjectionStatusSnapshot;
  }>;
  readonly replayFromStart: (name: string) => Promise<ProjectionStatusSnapshot>;
  readonly start: (name: string) => Promise<ProjectionStatusSnapshot>;
  readonly stepBackfill: (
    name: string,
    pageSize?: number
  ) => Promise<{ readonly done: boolean; readonly enqueuedBatches: number }>;
  readonly stop: (name: string) => Promise<ProjectionStatusSnapshot>;
  readonly tick: (
    name?: string,
    nowMs?: number
  ) => Promise<readonly ProjectionTickResult[]>;
}

interface NormalizedProjection {
  readonly config: ProjectionConfig;
  readonly deadLetterEnabled: boolean;
  readonly graph: string;
  readonly initialBackoffMs: number;
  readonly maxAttempts: number;
  readonly maxBackoffMs: number;
  readonly maxDeadLetters: number;
  readonly maxEntities: number;
  readonly maxPendingBatches: number;
  readonly watermarkMode: ProjectionWatermarkMode;
}

interface ProjectionRuntimeEntry {
  readonly inFlightIds: Set<string>;
  readonly normalized: NormalizedProjection;
  state: ProjectionDurableState;
}

interface ManagerContext {
  readonly entries: Map<string, ProjectionRuntimeEntry>;
  readonly nowFn: () => number;
  readonly objectStore: ObjectStore;
  readonly source: ProjectionSource;
  readonly statePrefix: string;
}

const VALID_PROJECTION_NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/;

const capTail = <T>(items: readonly T[], cap: number): readonly T[] =>
  items.length <= cap ? items : items.slice(items.length - cap);

const normalizeProjectionConfig = (
  config: ProjectionConfig
): NormalizedProjection => {
  if (!VALID_PROJECTION_NAME.test(config.name)) {
    throw new LogicError({
      message: `Invalid projection name "${config.name}": expected /^[a-z0-9][a-z0-9_-]{0,62}$/.`,
    });
  }
  const initialBackoffMs = Math.max(
    1,
    Math.floor(
      config.retry?.initialBackoffMs ?? DEFAULT_PROJECTION_INITIAL_BACKOFF_MS
    )
  );
  const maxBackoffMs = Math.max(
    initialBackoffMs,
    Math.floor(config.retry?.maxBackoffMs ?? DEFAULT_PROJECTION_MAX_BACKOFF_MS)
  );
  return {
    config,
    deadLetterEnabled: config.retry?.deadLetter !== false,
    graph: config.graph ?? "default",
    initialBackoffMs,
    maxAttempts: clampProjectionMaxAttempts(
      Math.floor(config.retry?.maxAttempts ?? DEFAULT_PROJECTION_MAX_ATTEMPTS)
    ),
    maxBackoffMs,
    maxDeadLetters: clampProjectionQueueCap(
      Math.floor(
        config.retry?.maxDeadLetters ?? DEFAULT_PROJECTION_MAX_DEAD_LETTERS
      )
    ),
    maxEntities: clampProjectionMaxEntities(
      Math.floor(config.batch?.maxEntities ?? DEFAULT_PROJECTION_MAX_ENTITIES)
    ),
    maxPendingBatches: clampProjectionQueueCap(
      Math.floor(
        config.retry?.maxPendingBatches ??
          DEFAULT_PROJECTION_MAX_PENDING_BATCHES
      )
    ),
    watermarkMode: config.watermarkMode ?? "manifest",
  };
};

const initialDurableState = (
  norm: NormalizedProjection
): ProjectionDurableState => ({
  backfill: {
    cursor: null,
    finishedAtMs: null,
    processed: 0,
    startedAtMs: null,
    status: "idle",
    watermark: 0,
  },
  cursorWatermark: 0,
  deadLetters: [],
  generation: 1,
  graph: norm.graph,
  name: norm.config.name,
  pendingBatches: [],
  stats: {
    deliveredBatches: 0,
    deliveredEntities: 0,
    failedDeliveries: 0,
    lastDeliveryAtMs: null,
    lastError: null,
  },
  status: norm.config.autoStart === false ? "stopped" : "running",
  walCursor: { lastChunkKey: "", lastSeq: 0 },
});

const getEntry = (
  ctx: ManagerContext,
  name: string
): ProjectionRuntimeEntry => {
  const entry = ctx.entries.get(name);
  if (entry === undefined) {
    throw new LogicError({ message: `Unknown projection "${name}".` });
  }
  return entry;
};

const persistEntry = async (
  ctx: ManagerContext,
  entry: ProjectionRuntimeEntry
): Promise<void> => {
  const path = `${ctx.statePrefix}${safeSegment(entry.normalized.config.name)}/state.json`;
  return await Effect.runPromise(
    writeJsonObject(ctx.objectStore, path, entry.state)
  );
};

const readPublishedWatermark = async (
  ctx: ManagerContext,
  mode: ProjectionWatermarkMode
): Promise<number> => {
  const osj = ctx.source.objectStoreJournal;
  if (osj !== undefined) {
    const manifest = await Effect.runPromise(osj.readLatestManifest());
    return mode === "checkpoint"
      ? manifest.lastCompactedRevision
      : manifest.latestRevision;
  }
  if (mode === "checkpoint") {
    const cp = await Effect.runPromise(
      ctx.source.journalStore.latestCheckpoint()
    );
    return cp?.revision ?? 0;
  }
  return ctx.source.revision;
};

const buildStatusSnapshot = async (
  ctx: ManagerContext,
  name: string
): Promise<ProjectionStatusSnapshot> => {
  const entry = getEntry(ctx, name);
  const published = await readPublishedWatermark(
    ctx,
    entry.normalized.watermarkMode
  );
  const state = entry.state;
  const normalized = entry.normalized;
  return {
    backfill: state.backfill,
    cursorWatermark: state.cursorWatermark,
    deadLetterCount: state.deadLetters.length,
    generation: state.generation,
    graph: state.graph,
    lag: computeProjectionLag(published, state.cursorWatermark),
    name: state.name,
    pendingCount: state.pendingBatches.length,
    publishedWatermark: published,
    sinkKind: normalized.config.sink.kind,
    stats: state.stats,
    status: state.status,
    walCursor: state.walCursor,
    watermarkMode: normalized.watermarkMode,
  };
};

const loadDatabaseAtRevision = async (
  ctx: ManagerContext,
  targetRevision: number
): Promise<LogicDatabase> => {
  if (targetRevision <= 0) {
    return new LogicDatabase();
  }
  if (targetRevision === ctx.source.revision) {
    return ctx.source.database;
  }
  const replica = await Effect.runPromise(
    openReadReplica(
      ctx.source.journalStore,
      ctx.source.environment,
      targetRevision
    )
  );
  return replica.database;
};

const scanUpToWatermark = async (
  ctx: ManagerContext,
  entry: ProjectionRuntimeEntry,
  watermark: number,
  nowMs: number
): Promise<number> => {
  const startGen = entry.state.generation;
  const walWin = await readWalWindowUpToWatermark(
    ctx.source.journalStore,
    ctx.source.objectStoreJournal,
    entry.state.walCursor,
    watermark
  );
  const entries = walWin.entries;
  const nextCursor = walWin.nextCursor;
  if (
    entries.length === 0 &&
    nextCursor.lastChunkKey === entry.state.walCursor.lastChunkKey &&
    watermark <= entry.state.cursorWatermark
  ) {
    return 0;
  }
  const changedDatoms: TxDatom[] = [] as TxDatom[];
  let replayDb: LogicDatabase;
  if (entries.length > 0) {
    replayDb =
      entry.state.walCursor.lastSeq > 0
        ? (
            await Effect.runPromise(
              openReadReplica(
                ctx.source.journalStore,
                ctx.source.environment,
                entry.state.walCursor.lastSeq
              )
            )
          ).database
        : new LogicDatabase();
    const unlisten = listenDatabase(replayDb, (report) => {
      for (const datom of report.txData) {
        changedDatoms.push(datom);
      }
    });
    try {
      for (const walEntry of entries) {
        const decoded = await Effect.runPromise(decodeWire(walEntry.program));
        await Effect.runPromise(
          run(decoded, ctx.source.environment, { database: replayDb })
        );
      }
    } finally {
      unlisten();
    }
  } else {
    replayDb = await loadDatabaseAtRevision(ctx, watermark);
  }
  const matchedEntities =
    changedDatoms.length > 0
      ? await selectChangedEntities(
          entry.normalized.config.select,
          changedDatoms,
          replayDb,
          ctx.source.environment
        )
      : [];
  if (!isDeliveryGenerationCurrent(startGen, entry.state.generation)) {
    return 0;
  }
  const newBatches: ProjectionPendingBatch[] = chunkEntities(
    matchedEntities,
    entry.normalized.maxEntities
  ).map((entities) => ({
    attempts: 0,
    createdAtMs: nowMs,
    deliveryId: `live-${startGen}-${watermark}-${randomUUID()}`,
    entities,
    generation: startGen,
    nextAttemptAtMs: nowMs,
    reason: "live",
    watermark,
  }));
  entry.state = {
    ...entry.state,
    cursorWatermark: Math.max(entry.state.cursorWatermark, watermark),
    pendingBatches: capTail(
      [...entry.state.pendingBatches, ...newBatches],
      entry.normalized.maxPendingBatches
    ),
    walCursor: nextCursor,
  };
  await persistEntry(ctx, entry);
  return entries.length;
};

const stepBackfillFor = async (
  ctx: ManagerContext,
  name: string,
  pageSize?: number
): Promise<{ readonly done: boolean; readonly enqueuedBatches: number }> => {
  const entry = getEntry(ctx, name);
  const bf = entry.state.backfill;
  if (bf.status !== "running") {
    return { done: bf.status === "completed", enqueuedBatches: 0 };
  }
  const startGen = entry.state.generation;
  const nowMs = ctx.nowFn();
  const limit = clampProjectionMaxEntities(
    pageSize ?? entry.normalized.maxEntities
  );
  const dbAtBackfill = await loadDatabaseAtRevision(ctx, bf.watermark);
  const allEntities = await collectAllActiveEntities(
    dbAtBackfill,
    entry.normalized.config.select,
    ctx.source.environment
  );
  const remaining =
    bf.cursor === null
      ? allEntities
      : allEntities.filter((id) => id > (bf.cursor as string));
  const page = remaining.slice(0, limit);
  const done = remaining.length <= limit;
  if (!isDeliveryGenerationCurrent(startGen, entry.state.generation)) {
    return { done: false, enqueuedBatches: 0 };
  }
  const newBatches: ProjectionPendingBatch[] = chunkEntities(
    page,
    entry.normalized.maxEntities
  ).map((entities) => ({
    attempts: 0,
    createdAtMs: nowMs,
    deliveryId: `backfill-${startGen}-${bf.watermark}-${randomUUID()}`,
    entities,
    generation: startGen,
    nextAttemptAtMs: nowMs,
    reason: "backfill",
    watermark: bf.watermark,
  }));
  entry.state = {
    ...entry.state,
    backfill: {
      ...bf,
      cursor: page.length > 0 ? (page.at(-1) ?? bf.cursor) : bf.cursor,
      finishedAtMs: done ? nowMs : null,
      processed: bf.processed + page.length,
      status: done ? "completed" : "running",
    },
    pendingBatches: capTail(
      [...entry.state.pendingBatches, ...newBatches],
      entry.normalized.maxPendingBatches
    ),
  };
  await persistEntry(ctx, entry);
  return { done, enqueuedBatches: newBatches.length };
};

const invokeSink = async (
  ctx: ManagerContext,
  entry: ProjectionRuntimeEntry,
  delivery: ProjectionDelivery
): Promise<void> => {
  const sink = entry.normalized.config.sink;
  if (sink.kind === "callback") {
    await sink.handler(delivery);
    return;
  }
  if (sink.kind === "webhook") {
    const fetchImpl = sink.fetchFn ?? globalThis.fetch;
    const resp = await fetchImpl(sink.url, {
      body: JSON.stringify(delivery),
      headers: {
        "content-type": "application/json; charset=utf-8",
        "idempotency-key": delivery.deliveryId,
        "x-lion-delivery-id": delivery.deliveryId,
        "x-lion-projection": delivery.projection,
        ...(sink.headers ?? {}),
      },
      method: "POST",
    });
    if (!resp.ok) {
      throw new Error(
        `Projection webhook sink returned HTTP ${resp.status} for "${delivery.projection}".`
      );
    }
    return;
  }
  const latestPublished = await readPublishedWatermark(
    ctx,
    entry.normalized.watermarkMode
  );
  const snapWatermark = effectiveSnapshotWatermark(
    delivery.watermark,
    latestPublished
  );
  const snapDb = await loadDatabaseAtRevision(ctx, snapWatermark);
  const targetStore = sink.objectStore ?? ctx.objectStore;
  const prefix = sink.prefix ?? DEFAULT_ENTITY_PREFIX;
  const graph = sink.graph ?? entry.normalized.graph;
  const entityCol =
    sink.entityColumn ?? entry.normalized.config.select?.entityColumn ?? 0;
  const updatedAt = ctx.nowFn();
  for (const entityId of delivery.entities) {
    const facts = await collectActiveEntityFacts(snapDb, entityId, entityCol);
    const doc: MaterializedEntityDocument = {
      facts,
      graph,
      id: entityId,
      tombstone: facts.length === 0,
      updatedAt,
      watermark: snapWatermark,
    };
    await Effect.runPromise(
      writeJsonObject(
        targetStore,
        materializedEntityPath(prefix, graph, entityId),
        doc
      )
    );
  }
};

const recordDeliveryFailure = async (
  ctx: ManagerContext,
  entry: ProjectionRuntimeEntry,
  batchId: string,
  deliveryGen: number,
  finishMs: number,
  sinkError: unknown
): Promise<boolean> => {
  const live = entry.state;
  const errMsg =
    sinkError instanceof Error ? sinkError.message : String(sinkError);
  const currentBatch = live.pendingBatches.find(
    (b) => b.deliveryId === batchId
  );
  if (currentBatch === undefined) {
    return false;
  }
  const nextAttempts = currentBatch.attempts + 1;
  const stats = {
    ...live.stats,
    failedDeliveries: live.stats.failedDeliveries + 1,
    lastError: errMsg,
  };
  if (nextAttempts < entry.normalized.maxAttempts) {
    const backoffMs = computeProjectionBackoffMs(
      nextAttempts,
      entry.normalized.initialBackoffMs,
      entry.normalized.maxBackoffMs
    );
    entry.state = {
      ...live,
      pendingBatches: live.pendingBatches.map((b) =>
        b.deliveryId === batchId
          ? {
              ...b,
              attempts: nextAttempts,
              lastError: errMsg,
              nextAttemptAtMs: finishMs + backoffMs,
            }
          : b
      ),
      stats,
    };
    await persistEntry(ctx, entry);
    return true;
  }
  const nextStatus = resolveExhaustedFailureStatus(
    live.status,
    deliveryGen,
    live.generation,
    entry.normalized.deadLetterEnabled
  );
  if (entry.normalized.deadLetterEnabled) {
    const dlEntry: ProjectionDeadLetter = {
      attempts: nextAttempts,
      createdAtMs: currentBatch.createdAtMs,
      deliveryId: currentBatch.deliveryId,
      entities: currentBatch.entities,
      failedAtMs: finishMs,
      generation: deliveryGen,
      lastError: errMsg,
      reason: currentBatch.reason,
      watermark: currentBatch.watermark,
    };
    entry.state = {
      ...live,
      deadLetters: capTail(
        [...live.deadLetters, dlEntry],
        entry.normalized.maxDeadLetters
      ),
      pendingBatches: live.pendingBatches.filter(
        (b) => b.deliveryId !== batchId
      ),
      stats,
      status: nextStatus,
    };
  } else {
    entry.state = {
      ...live,
      pendingBatches: live.pendingBatches.map((b) =>
        b.deliveryId === batchId
          ? { ...b, attempts: nextAttempts, lastError: errMsg }
          : b
      ),
      stats,
      status: nextStatus,
    };
  }
  await persistEntry(ctx, entry);
  return true;
};

const deliverDueBatchesFor = async (
  ctx: ManagerContext,
  name: string,
  nowMs: number
): Promise<{ readonly delivered: number; readonly failed: number }> => {
  const entry = getEntry(ctx, name);
  let delivered = 0;
  let failed = 0;
  const candidates = entry.state.pendingBatches.filter(
    (b) => b.nextAttemptAtMs <= nowMs && !entry.inFlightIds.has(b.deliveryId)
  );
  for (const batch of candidates) {
    if (entry.state.status !== "running") {
      break;
    }
    const deliveryGen = entry.state.generation;
    if (!isDeliveryGenerationCurrent(batch.generation, deliveryGen)) {
      continue;
    }
    const delivery: ProjectionDelivery = {
      deliveryId: batch.deliveryId,
      entities: batch.entities,
      generation: deliveryGen,
      graph: entry.normalized.graph,
      projection: entry.normalized.config.name,
      reason: batch.reason,
      watermark: batch.watermark,
    };
    entry.inFlightIds.add(batch.deliveryId);
    let sinkError: unknown;
    let ok = false;
    try {
      await invokeSink(ctx, entry, delivery);
      ok = true;
    } catch (err) {
      sinkError = err;
    } finally {
      entry.inFlightIds.delete(batch.deliveryId);
    }
    const finishMs = ctx.nowFn();
    const live = entry.state;
    if (!isDeliveryGenerationCurrent(deliveryGen, live.generation)) {
      continue;
    }
    if (ok) {
      entry.state = {
        ...live,
        pendingBatches: live.pendingBatches.filter(
          (b) => b.deliveryId !== batch.deliveryId
        ),
        stats: {
          ...live.stats,
          deliveredBatches: live.stats.deliveredBatches + 1,
          deliveredEntities:
            live.stats.deliveredEntities + batch.entities.length,
          lastDeliveryAtMs: finishMs,
        },
      };
      await persistEntry(ctx, entry);
      delivered += 1;
      continue;
    }
    if (
      await recordDeliveryFailure(
        ctx,
        entry,
        batch.deliveryId,
        deliveryGen,
        finishMs,
        sinkError
      )
    ) {
      failed += 1;
    }
  }
  return { delivered, failed };
};

const startProjection = async (
  ctx: ManagerContext,
  name: string
): Promise<ProjectionStatusSnapshot> => {
  const entry = getEntry(ctx, name);
  const nowMs = ctx.nowFn();
  const pendingBatches =
    entry.state.status === "error"
      ? entry.state.pendingBatches.map((b) => ({
          ...b,
          attempts: 0,
          nextAttemptAtMs: nowMs,
        }))
      : entry.state.pendingBatches;
  entry.state = { ...entry.state, pendingBatches, status: "running" };
  await persistEntry(ctx, entry);
  return buildStatusSnapshot(ctx, name);
};

const stopProjection = async (
  ctx: ManagerContext,
  name: string
): Promise<ProjectionStatusSnapshot> => {
  const entry = getEntry(ctx, name);
  entry.state = { ...entry.state, status: "stopped" };
  await persistEntry(ctx, entry);
  return buildStatusSnapshot(ctx, name);
};

const backfillProjection = async (
  ctx: ManagerContext,
  name: string
): Promise<ProjectionStatusSnapshot> => {
  const entry = getEntry(ctx, name);
  const nowMs = ctx.nowFn();
  const watermark = await readPublishedWatermark(
    ctx,
    entry.normalized.watermarkMode
  );
  const anchorLive =
    entry.state.cursorWatermark === 0 && entry.state.walCursor.lastSeq === 0;
  let nextWalCursor = entry.state.walCursor;
  if (anchorLive && watermark > 0) {
    const osj = ctx.source.objectStoreJournal;
    let lastChunkKey = "";
    if (osj !== undefined) {
      const walFiles = await Effect.runPromise(
        osj.objectStore.list(`${osj.prefix}wal/`)
      );
      for (const file of walFiles) {
        if (canAdvanceChunkKey(parseSeqFromWalPath(file), watermark)) {
          lastChunkKey = file;
        }
      }
    }
    nextWalCursor = { lastChunkKey, lastSeq: watermark };
  }
  entry.state = {
    ...entry.state,
    backfill: {
      cursor: null,
      finishedAtMs: null,
      processed: 0,
      startedAtMs: nowMs,
      status: "running",
      watermark,
    },
    cursorWatermark: anchorLive ? watermark : entry.state.cursorWatermark,
    walCursor: nextWalCursor,
  };
  await persistEntry(ctx, entry);
  return buildStatusSnapshot(ctx, name);
};

const replayProjectionFromStart = async (
  ctx: ManagerContext,
  name: string
): Promise<ProjectionStatusSnapshot> => {
  const entry = getEntry(ctx, name);
  entry.state = {
    ...entry.state,
    backfill: {
      cursor: null,
      finishedAtMs: null,
      processed: 0,
      startedAtMs: null,
      status: "idle",
      watermark: 0,
    },
    cursorWatermark: 0,
    deadLetters: [],
    generation: entry.state.generation + 1,
    pendingBatches: [],
    status: "running",
    walCursor: { lastChunkKey: "", lastSeq: 0 },
  };
  await persistEntry(ctx, entry);
  return buildStatusSnapshot(ctx, name);
};

const replayProjectionDeadLetters = async (
  ctx: ManagerContext,
  name: string,
  deliveryIds?: readonly string[]
): Promise<{
  readonly replayed: number;
  readonly status: ProjectionStatusSnapshot;
}> => {
  const entry = getEntry(ctx, name);
  const nowMs = ctx.nowFn();
  const filter = deliveryIds === undefined ? undefined : new Set(deliveryIds);
  const remaining: ProjectionDeadLetter[] = [] as ProjectionDeadLetter[];
  const requeued: ProjectionPendingBatch[] = [] as ProjectionPendingBatch[];
  for (const dl of entry.state.deadLetters) {
    if (filter === undefined || filter.has(dl.deliveryId)) {
      requeued.push({
        attempts: 0,
        createdAtMs: nowMs,
        deliveryId: dl.deliveryId,
        entities: dl.entities,
        generation: entry.state.generation,
        nextAttemptAtMs: nowMs,
        reason: "replay",
        watermark: dl.watermark,
      });
    } else {
      remaining.push(dl);
    }
  }
  entry.state = {
    ...entry.state,
    deadLetters: remaining,
    pendingBatches: capTail(
      [...entry.state.pendingBatches, ...requeued],
      entry.normalized.maxPendingBatches
    ),
  };
  await persistEntry(ctx, entry);
  return {
    replayed: requeued.length,
    status: await buildStatusSnapshot(ctx, name),
  };
};

const discardProjectionDeadLetters = async (
  ctx: ManagerContext,
  name: string,
  deliveryIds?: readonly string[]
): Promise<{
  readonly discarded: number;
  readonly status: ProjectionStatusSnapshot;
}> => {
  const entry = getEntry(ctx, name);
  const filter = deliveryIds === undefined ? undefined : new Set(deliveryIds);
  const remaining =
    filter === undefined
      ? []
      : entry.state.deadLetters.filter((dl) => !filter.has(dl.deliveryId));
  const discarded = entry.state.deadLetters.length - remaining.length;
  entry.state = { ...entry.state, deadLetters: remaining };
  await persistEntry(ctx, entry);
  return { discarded, status: await buildStatusSnapshot(ctx, name) };
};

const tickProjections = async (
  ctx: ManagerContext,
  name?: string,
  nowMs?: number
): Promise<readonly ProjectionTickResult[]> => {
  const effectiveNow = nowMs ?? ctx.nowFn();
  const names = name === undefined ? [...ctx.entries.keys()].sort() : [name];
  const results: ProjectionTickResult[] = [] as ProjectionTickResult[];
  for (const projName of names) {
    const entry = getEntry(ctx, projName);
    const watermark = await readPublishedWatermark(
      ctx,
      entry.normalized.watermarkMode
    );
    let scannedEntries = 0;
    let backfillEnqueued = 0;
    let deliveredBatches = 0;
    let failedBatches = 0;
    if (entry.state.status === "running") {
      scannedEntries = await scanUpToWatermark(
        ctx,
        entry,
        watermark,
        effectiveNow
      );
      if (entry.state.backfill.status === "running") {
        backfillEnqueued = (await stepBackfillFor(ctx, projName))
          .enqueuedBatches;
      }
      const deliv = await deliverDueBatchesFor(ctx, projName, effectiveNow);
      deliveredBatches = deliv.delivered;
      failedBatches = deliv.failed;
    }
    results.push({
      backfillEnqueued,
      deliveredBatches,
      failedBatches,
      lag: computeProjectionLag(watermark, entry.state.cursorWatermark),
      name: projName,
      scannedEntries,
      status: entry.state.status,
      watermark,
    });
  }
  return results;
};

export const createProjectionManager = async (
  options: ProjectionManagerOptions
): Promise<ProjectionManager> => {
  const objectStore =
    options.objectStore ??
    options.source.objectStoreJournal?.objectStore ??
    new MemoryObjectStore();
  const statePrefix = normalizePrefix(
    options.statePrefix ?? DEFAULT_STATE_PREFIX
  );
  const entries = new Map<string, ProjectionRuntimeEntry>();
  for (const cfg of options.projections ?? []) {
    const normalized = normalizeProjectionConfig(cfg);
    const path = `${statePrefix}${safeSegment(normalized.config.name)}/state.json`;
    const existing = await Effect.runPromise(
      readJsonObject<ProjectionDurableState>(
        objectStore,
        path,
        `projection state ${normalized.config.name}`
      )
    );
    const state = existing ?? initialDurableState(normalized);
    if (existing === undefined) {
      await Effect.runPromise(writeJsonObject(objectStore, path, state));
    }
    entries.set(normalized.config.name, {
      inFlightIds: new Set(),
      normalized,
      state,
    });
  }
  const ctx: ManagerContext = {
    entries,
    nowFn: options.now ?? Date.now,
    objectStore,
    source: options.source,
    statePrefix,
  };
  return {
    backfill: (name: string) => backfillProjection(ctx, name),
    deliverDueBatches: (name: string, nowMs?: number) =>
      deliverDueBatchesFor(ctx, name, nowMs ?? ctx.nowFn()),
    discardDeadLetters: (name: string, deliveryIds?: readonly string[]) =>
      discardProjectionDeadLetters(ctx, name, deliveryIds),
    getProjectionStatus: (name: string) => buildStatusSnapshot(ctx, name),
    hasProjection: (name: string) => ctx.entries.has(name),
    listDeadLetters: (name: string) => getEntry(ctx, name).state.deadLetters,
    listProjections: async () => {
      const out: ProjectionStatusSnapshot[] = [] as ProjectionStatusSnapshot[];
      for (const name of [...ctx.entries.keys()].sort()) {
        out.push(await buildStatusSnapshot(ctx, name));
      }
      return out;
    },
    publishedWatermark: (mode: ProjectionWatermarkMode) =>
      readPublishedWatermark(ctx, mode),
    replayDeadLetters: (name: string, deliveryIds?: readonly string[]) =>
      replayProjectionDeadLetters(ctx, name, deliveryIds),
    replayFromStart: (name: string) => replayProjectionFromStart(ctx, name),
    start: (name: string) => startProjection(ctx, name),
    stepBackfill: (name: string, pageSize?: number) =>
      stepBackfillFor(ctx, name, pageSize),
    stop: (name: string) => stopProjection(ctx, name),
    tick: (name?: string, nowMs?: number) => tickProjections(ctx, name, nowMs),
  };
};
