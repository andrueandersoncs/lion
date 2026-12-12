// Generated from specs/server/projections-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified kernel for watermark-gated durable reactive projections: bounded retry/DLQ/batch caps, monotone bounded exponential backoff, chunk-safe WAL cursor predicates, dual generation-fencing and stop-preservation async delivery guards, materialized snapshot freshness, and lag calculation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] canAdvanceChunkKey agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] clampProjectionMaxAttempts agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] clampProjectionMaxEntities agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] clampProjectionQueueCap agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] computeProjectionBackoffMs agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] computeProjectionLag agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isDeliveryGenerationCurrent agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isWalEntryInWatermarkWindow agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] resolveExhaustedFailureStatus agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] shouldInspectWalChunk agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] clampProjectionMaxEntities stays within [1, 1000] and is idempotent (proved: true, proof/valid?: true)
 * - [prove] clampProjectionMaxAttempts stays within [1, 20] and is idempotent (proved: true, proof/valid?: true)
 * - [prove] clampProjectionQueueCap stays within [1, 10000] and is idempotent (proved: true, proof/valid?: true)
 * - [prove] computeProjectionBackoffMs always stays within [init, max] whenever 1 <= init <= max (proved: true, proof/valid?: true)
 * - [prove] computeProjectionBackoffMs is step-monotonic (attempt a <= attempt a + 1) (proved: true, proof/valid?: true)
 * - [prove] isWalEntryInWatermarkWindow rejects entries at or below lastSeq and entries above watermark (proved: true, proof/valid?: true)
 * - [prove] canAdvanceChunkKey never advances past a chunk containing entries above watermark (proved: true, proof/valid?: true)
 * - [prove] isDeliveryGenerationCurrent rejects every pre-replay stale delivery generation (proved: true, proof/valid?: true)
 * - [prove] resolveExhaustedFailureStatus preserves stopped status and fences stale generations and DLQ-enabled runs (proved: true, proof/valid?: true)
 * - [prove] effectiveSnapshotWatermark is always at least both batchWatermark and latestWatermark (proved: true, proof/valid?: true)
 * - [prove] computeProjectionLag is always non-negative and zero when caught up (proved: true, proof/valid?: true)
 */

export type ProjectionStatus = "running" | "stopped" | "error";

export type ProjectionDeliveryReason = "live" | "backfill" | "replay";

export type ProjectionBackfillStatus = "idle" | "running" | "completed";

export const DEFAULT_PROJECTION_MAX_ENTITIES: number = 100;

export const MAX_PROJECTION_MAX_ENTITIES: number = 1000;

export const DEFAULT_PROJECTION_MAX_ATTEMPTS: number = 5;

export const MAX_PROJECTION_MAX_ATTEMPTS: number = 20;

export const DEFAULT_PROJECTION_INITIAL_BACKOFF_MS: number = 1000;

export const DEFAULT_PROJECTION_MAX_BACKOFF_MS: number = 60_000;

export const DEFAULT_PROJECTION_MAX_DEAD_LETTERS: number = 1000;

export const DEFAULT_PROJECTION_MAX_PENDING_BATCHES: number = 500;

export const MAX_PROJECTION_QUEUE_CAP: number = 10_000;

/** Clamps batch entity limit into [1, MAX_PROJECTION_MAX_ENTITIES] (1..1000). */
export const clampProjectionMaxEntities = (raw: number): number => {
  if (raw < 1) {
    return 1;
  }
  if (raw > MAX_PROJECTION_MAX_ENTITIES) {
    return MAX_PROJECTION_MAX_ENTITIES;
  }
  return raw;
};

/** Clamps retry attempt limit into [1, MAX_PROJECTION_MAX_ATTEMPTS] (1..20). */
export const clampProjectionMaxAttempts = (raw: number): number => {
  if (raw < 1) {
    return 1;
  }
  if (raw > MAX_PROJECTION_MAX_ATTEMPTS) {
    return MAX_PROJECTION_MAX_ATTEMPTS;
  }
  return raw;
};

/** Clamps pending batch or DLQ capacity into [1, MAX_PROJECTION_QUEUE_CAP] (1..10000). */
export const clampProjectionQueueCap = (raw: number): number => {
  if (raw < 1) {
    return 1;
  }
  if (raw > MAX_PROJECTION_QUEUE_CAP) {
    return MAX_PROJECTION_QUEUE_CAP;
  }
  return raw;
};

/** Computes bounded exponential retry backoff min(maxBackoffMs, initialBackoffMs * 2^(attempt - 1)), clamped to [initialBackoffMs, maxBackoffMs]. */
export const computeProjectionBackoffMs = (attempt: number, initialBackoffMs: number, maxBackoffMs: number): number => {
  if (maxBackoffMs <= initialBackoffMs) {
    return initialBackoffMs;
  }
  if (attempt <= 1) {
    return initialBackoffMs;
  }
  if (attempt === 2) {
    if ((initialBackoffMs * 2) > maxBackoffMs) {
      return maxBackoffMs;
    }
    return initialBackoffMs * 2;
  }
  if (attempt === 3) {
    if ((initialBackoffMs * 4) > maxBackoffMs) {
      return maxBackoffMs;
    }
    return initialBackoffMs * 4;
  }
  if (attempt === 4) {
    if ((initialBackoffMs * 8) > maxBackoffMs) {
      return maxBackoffMs;
    }
    return initialBackoffMs * 8;
  }
  if (attempt === 5) {
    if ((initialBackoffMs * 16) > maxBackoffMs) {
      return maxBackoffMs;
    }
    return initialBackoffMs * 16;
  }
  if (attempt === 6) {
    if ((initialBackoffMs * 32) > maxBackoffMs) {
      return maxBackoffMs;
    }
    return initialBackoffMs * 32;
  }
  if (attempt === 7) {
    if ((initialBackoffMs * 64) > maxBackoffMs) {
      return maxBackoffMs;
    }
    return initialBackoffMs * 64;
  }
  if (attempt === 8) {
    if ((initialBackoffMs * 128) > maxBackoffMs) {
      return maxBackoffMs;
    }
    return initialBackoffMs * 128;
  }
  if (attempt === 9) {
    if ((initialBackoffMs * 256) > maxBackoffMs) {
      return maxBackoffMs;
    }
    return initialBackoffMs * 256;
  }
  if (attempt === 10) {
    if ((initialBackoffMs * 512) > maxBackoffMs) {
      return maxBackoffMs;
    }
    return initialBackoffMs * 512;
  }
  if ((initialBackoffMs * 1024) > maxBackoffMs) {
    return maxBackoffMs;
  }
  return initialBackoffMs * 1024;
};

/** Returns true iff a WAL entry revision lies strictly after lastSeq and at or below the published watermark. */
export const isWalEntryInWatermarkWindow = (entryRev: number, lastSeq: number, watermark: number): boolean =>
  (entryRev > lastSeq) && (entryRev <= watermark);

/** Chunk-safe WAL cursor gate: inspects a WAL chunk iff it sorts strictly after lastChunkKey and its max revision exceeds lastSeq. */
export const shouldInspectWalChunk = (chunkMaxRev: number, lastSeq: number, chunkKeyAfterLast: boolean): boolean =>
  chunkKeyAfterLast && (chunkMaxRev > lastSeq);

/** Returns true iff every entry in a WAL chunk (up to chunkMaxRev) is at or below the published watermark so lastChunkKey can advance safely without skipping entries. */
export const canAdvanceChunkKey = (chunkMaxRev: number, watermark: number): boolean =>
  chunkMaxRev <= watermark;

/** GUARD_DELIVERY_GENERATION: accepts an async sink completion or failure iff deliveryGen matches the projection's live generation. */
export const isDeliveryGenerationCurrent = (deliveryGen: number, currentGen: number): boolean =>
  deliveryGen === currentGen;

/** Dual GUARD_DELIVERY_GENERATION + GUARD_STOP_ON_FAILURE status transition when a delivery exhausts maxAttempts. */
export const resolveExhaustedFailureStatus = (currentStatus: ProjectionStatus, deliveryGen: number, currentGen: number, deadLetterEnabled: boolean): ProjectionStatus => {
  if (!(isDeliveryGenerationCurrent(deliveryGen, currentGen))) {
    return currentStatus;
  }
  if (currentStatus === "stopped") {
    return "stopped";
  }
  if (deadLetterEnabled) {
    return currentStatus;
  }
  return "error";
};

/** Returns max(batchWatermark, latestWatermark) so delayed retries or backfill never overwrite newer materialized snapshots with older state. */
export const effectiveSnapshotWatermark = (batchWatermark: number, latestWatermark: number): number =>
  latestWatermark >= batchWatermark ? latestWatermark : batchWatermark;

/** Computes non-negative revision lag max(0, publishedWatermark - cursorWatermark). */
export const computeProjectionLag = (publishedWatermark: number, cursorWatermark: number): number =>
  publishedWatermark > cursorWatermark ? (publishedWatermark - cursorWatermark) : 0;
