/**
 * Durable state persistence, watermark reading, sink delivery (callback,
 * webhook, materialized object-store snapshots + tombstones), exponential
 * backoff retries, and dead-letter handling for `ProjectionManager`.
 */

import type { ObjectStore } from "@lionlang/store/browser";
import { ApiError } from "./http-utils.ts";
import {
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
  collectActiveEntityFacts,
  DEFAULT_ENTITY_PREFIX,
  type MaterializedEntityDocument,
  materializedEntityPath,
  type ProjectionConfig,
  type ProjectionDeadLetter,
  type ProjectionDelivery,
  type ProjectionDurableState,
  type ProjectionSource,
  type ProjectionStatusSnapshot,
  type ProjectionWatermarkMode,
  safeSegment,
} from "./projections-selectors.ts";
import { loadDatabaseAtEpoch } from "./projections-wal.ts";
import {
  assertResolvedCommitScope,
  checkpointObjectKey,
  type SessionCheckpointRecord,
} from "./session-scope.ts";
import { readJsonObject, writeJsonObject } from "./wire.ts";

export interface NormalizedProjection {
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

export interface ProjectionRuntimeEntry {
  readonly inFlightIds: Set<string>;
  readonly normalized: NormalizedProjection;
  state: ProjectionDurableState;
}

export interface ProjectionManagerContext {
  readonly branch: string;
  readonly entries: Map<string, ProjectionRuntimeEntry>;
  readonly nowFn: () => number;
  readonly objectStore: ObjectStore;
  readonly source: ProjectionSource;
  readonly statePrefix: string;
}

export const capTail = <T>(items: readonly T[], cap: number): readonly T[] =>
  items.length <= cap ? items : items.slice(items.length - cap);

const VALID_PROJECTION_NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/;

export const normalizeProjectionConfig = (
  config: ProjectionConfig
): NormalizedProjection => {
  if (!VALID_PROJECTION_NAME.test(config.name)) {
    throw new Error(
      `Invalid projection name "${config.name}": expected /^[a-z0-9][a-z0-9_-]{0,62}$/.`
    );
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

export const initialDurableState = (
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

export const buildStatusSnapshot = async (
  ctx: ProjectionManagerContext,
  name: string
): Promise<ProjectionStatusSnapshot> => {
  const entry = getEntry(ctx, name);
  const published = await readPublishedWatermark(
    ctx,
    entry.normalized.watermarkMode
  );
  const { normalized, state } = entry;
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

export const getEntry = (
  ctx: ProjectionManagerContext,
  name: string
): ProjectionRuntimeEntry => {
  const entry = ctx.entries.get(name);
  if (entry === undefined) {
    throw new Error(`Unknown projection "${name}".`);
  }
  return entry;
};

export const persistEntry = (
  ctx: ProjectionManagerContext,
  entry: ProjectionRuntimeEntry
): Promise<void> => {
  const path = `${ctx.statePrefix}${safeSegment(entry.normalized.config.name)}/state.json`;
  return writeJsonObject(ctx.objectStore, path, entry.state);
};

export const readPublishedWatermark = async (
  ctx: ProjectionManagerContext,
  mode: ProjectionWatermarkMode
): Promise<number> => {
  if (mode === "checkpoint") {
    if (ctx.source.checkpointWatermark !== undefined) {
      return await ctx.source.checkpointWatermark();
    }
    const cp = await readJsonObject<SessionCheckpointRecord>(
      ctx.source.distributedStore.objectStore,
      checkpointObjectKey(
        ctx.source.distributedStore.prefix,
        ctx.branch,
        ctx.source.scopeDomain
      ),
      `checkpoint "${ctx.branch}"`
    );
    if (ctx.source.scopeDomain !== undefined && cp !== undefined) {
      if (cp.commitId != null) {
        await assertResolvedCommitScope(
          ctx.source.distributedStore,
          ctx.source.scopeDomain,
          cp.commitId
        );
      } else if (cp.revision > 0) {
        throw new ApiError({
          code: "forbidden",
          details: { branch: ctx.branch, expected: ctx.source.scopeDomain },
          message: `Checkpoint for branch "${ctx.branch}" has no verified commit for scopeDomain "${ctx.source.scopeDomain}".`,
          tag: "PermissionError",
        });
      }
    }
    return cp?.revision ?? 0;
  }
  const head = await ctx.source.distributedStore.getBranchHead(ctx.branch);
  const wm = Math.max(head?.epoch ?? 0, ctx.source.revision);
  if (ctx.source.scopeDomain !== undefined) {
    if (head?.headCommitId != null) {
      await assertResolvedCommitScope(
        ctx.source.distributedStore,
        ctx.source.scopeDomain,
        head.headCommitId
      );
    } else if (wm > 0) {
      throw new ApiError({
        code: "forbidden",
        details: { branch: ctx.branch, expected: ctx.source.scopeDomain },
        message: `Branch "${ctx.branch}" has no verified commit for scopeDomain "${ctx.source.scopeDomain}".`,
        tag: "PermissionError",
      });
    }
  }
  return wm;
};

const invokeSink = async (
  ctx: ProjectionManagerContext,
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
  const snapDb = await loadDatabaseAtEpoch(
    ctx.source.distributedStore,
    ctx.branch,
    snapWatermark,
    ctx.source.database,
    ctx.source.revision,
    ctx.source.scopeDomain
  );
  const targetStore = sink.objectStore ?? ctx.objectStore;
  const prefix =
    sink.prefix ??
    (ctx.source.scopeDomain === undefined
      ? DEFAULT_ENTITY_PREFIX
      : `${ctx.source.distributedStore.prefix}${DEFAULT_ENTITY_PREFIX}${encodeURIComponent(ctx.source.scopeDomain)}/`);
  const graph = sink.graph ?? entry.normalized.graph;
  const entityCol =
    sink.entityColumn ?? entry.normalized.config.select?.entityColumn ?? 0;
  const updatedAt = ctx.nowFn();
  for (const entityId of delivery.entities) {
    const facts = collectActiveEntityFacts(snapDb, entityId, entityCol);
    const doc: MaterializedEntityDocument = {
      facts,
      graph,
      id: entityId,
      tombstone: facts.length === 0,
      updatedAt,
      watermark: snapWatermark,
    };
    await writeJsonObject(
      targetStore,
      materializedEntityPath(prefix, graph, entityId),
      doc
    );
  }
};

const recordDeliveryFailure = async (
  ctx: ProjectionManagerContext,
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

export const deliverDueBatchesFor = async (
  ctx: ProjectionManagerContext,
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
