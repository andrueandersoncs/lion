/**
 * Watermark-gated durable reactive projections in `@lionlang/server` with
 * chunk-safe WAL cursors, bounded exponential-backoff retries, dead-letter
 * queue (DLQ), dual generation-fencing + stop-preservation guards across async
 * sink awaits, paginated online backfill/replay, and materialized ObjectStore
 * JSON entity snapshots with empty-facts tombstones.
 */

import { randomUUID } from "node:crypto";
import { MemoryObjectStore } from "@lionlang/store/browser";
import {
  buildStatusSnapshot,
  capTail,
  deliverDueBatchesFor,
  getEntry,
  initialDurableState,
  normalizeProjectionConfig,
  type ProjectionManagerContext,
  type ProjectionRuntimeEntry,
  persistEntry,
  readPublishedWatermark,
} from "./projections-delivery.ts";
import {
  canAdvanceChunkKey,
  clampProjectionMaxEntities,
  computeProjectionLag,
  isDeliveryGenerationCurrent,
} from "./projections-kernel.ts";
import {
  chunkEntities,
  collectAllActiveEntities,
  DEFAULT_STATE_PREFIX,
  normalizeProjectionPrefix,
  type ProjectionDeadLetter,
  type ProjectionDurableState,
  type ProjectionManagerOptions,
  type ProjectionPendingBatch,
  type ProjectionStatusSnapshot,
  type ProjectionTickResult,
  type ProjectionWatermarkMode,
  safeSegment,
  selectChangedEntities,
} from "./projections-selectors.ts";
import {
  computeWindowDatoms,
  epochRefPath,
  loadDatabaseAtEpoch,
  readWalWindowUpToWatermark,
} from "./projections-wal.ts";
import { readJsonObject, writeJsonObject } from "./wire.ts";

export * from "./projections-kernel.ts";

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

const scanUpToWatermark = async (
  ctx: ProjectionManagerContext,
  entry: ProjectionRuntimeEntry,
  watermark: number,
  nowMs: number
): Promise<number> => {
  const startGen = entry.state.generation;
  const walWin = await readWalWindowUpToWatermark(
    ctx.source.distributedStore,
    ctx.branch,
    entry.state.walCursor,
    watermark,
    ctx.source.scopeDomain
  );
  if (
    walWin.entries.length === 0 &&
    walWin.nextCursor.lastChunkKey === entry.state.walCursor.lastChunkKey &&
    watermark <= entry.state.cursorWatermark
  ) {
    return 0;
  }
  const { changedDatoms, dbAtWatermark } = await computeWindowDatoms(
    ctx.source.distributedStore,
    ctx.branch,
    entry.state.walCursor.lastSeq,
    walWin.entries,
    ctx.source.database,
    ctx.source.revision,
    ctx.source.scopeDomain
  );
  const matchedEntities =
    changedDatoms.length > 0
      ? selectChangedEntities(
          entry.normalized.config.select,
          changedDatoms,
          dbAtWatermark,
          ctx.source.bindings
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
    walCursor: walWin.nextCursor,
  };
  await persistEntry(ctx, entry);
  return walWin.entries.length;
};

const stepBackfillFor = async (
  ctx: ProjectionManagerContext,
  name: string,
  pageSize?: number,
  nowMs = ctx.nowFn()
): Promise<{ readonly done: boolean; readonly enqueuedBatches: number }> => {
  const entry = getEntry(ctx, name);
  const bf = entry.state.backfill;
  if (bf.status !== "running") {
    return { done: bf.status === "completed", enqueuedBatches: 0 };
  }
  const startGen = entry.state.generation;
  const limit = clampProjectionMaxEntities(
    pageSize ?? entry.normalized.maxEntities
  );
  const dbAtBackfill = await loadDatabaseAtEpoch(
    ctx.source.distributedStore,
    ctx.branch,
    bf.watermark,
    ctx.source.database,
    ctx.source.revision,
    ctx.source.scopeDomain
  );
  const allEntities = collectAllActiveEntities(
    dbAtBackfill,
    entry.normalized.config.select,
    ctx.source.bindings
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

const startProjection = async (
  ctx: ProjectionManagerContext,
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
  ctx: ProjectionManagerContext,
  name: string
): Promise<ProjectionStatusSnapshot> => {
  const entry = getEntry(ctx, name);
  entry.state = { ...entry.state, status: "stopped" };
  await persistEntry(ctx, entry);
  return buildStatusSnapshot(ctx, name);
};

const backfillProjection = async (
  ctx: ProjectionManagerContext,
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
    const key = epochRefPath(
      ctx.source.distributedStore,
      ctx.branch,
      watermark
    );
    nextWalCursor = {
      lastChunkKey: canAdvanceChunkKey(watermark, watermark) ? key : "",
      lastSeq: watermark,
    };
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
  ctx: ProjectionManagerContext,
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
  ctx: ProjectionManagerContext,
  name: string,
  deliveryIds?: readonly string[]
): Promise<{
  readonly replayed: number;
  readonly status: ProjectionStatusSnapshot;
}> => {
  const entry = getEntry(ctx, name);
  const nowMs = ctx.nowFn();
  const filter = deliveryIds === undefined ? undefined : new Set(deliveryIds);
  const remaining: ProjectionDeadLetter[] = [];
  const requeued: ProjectionPendingBatch[] = [];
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
  ctx: ProjectionManagerContext,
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
  ctx: ProjectionManagerContext,
  name?: string,
  nowMs?: number
): Promise<readonly ProjectionTickResult[]> => {
  const effectiveNow = nowMs ?? ctx.nowFn();
  const names = name === undefined ? [...ctx.entries.keys()].sort() : [name];
  const results: ProjectionTickResult[] = [];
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
        backfillEnqueued = (
          await stepBackfillFor(ctx, projName, undefined, effectiveNow)
        ).enqueuedBatches;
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

/** Creates a durable watermark-gated `ProjectionManager` backed by `ObjectStore` + `DistributedStore`. */
export const createProjectionManager = async (
  options: ProjectionManagerOptions
): Promise<ProjectionManager> => {
  const objectStore =
    options.objectStore ??
    options.source.distributedStore.objectStore ??
    new MemoryObjectStore();
  const statePrefix = normalizeProjectionPrefix(
    options.statePrefix ??
      (options.source.scopeDomain === undefined
        ? DEFAULT_STATE_PREFIX
        : `${options.source.distributedStore.prefix}${DEFAULT_STATE_PREFIX}${encodeURIComponent(options.source.scopeDomain)}/`)
  );
  const entries = new Map<string, ProjectionRuntimeEntry>();
  for (const cfg of options.projections ?? []) {
    const normalized = normalizeProjectionConfig(cfg);
    const path = `${statePrefix}${safeSegment(normalized.config.name)}/state.json`;
    const existing = await readJsonObject<ProjectionDurableState>(
      objectStore,
      path,
      `projection state ${normalized.config.name}`
    );
    const state = existing ?? initialDurableState(normalized);
    if (existing === undefined) {
      await writeJsonObject(objectStore, path, state);
    }
    entries.set(normalized.config.name, {
      inFlightIds: new Set(),
      normalized,
      state,
    });
  }
  const ctx: ProjectionManagerContext = {
    branch: options.source.branch ?? "main",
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
      const out: ProjectionStatusSnapshot[] = [];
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
