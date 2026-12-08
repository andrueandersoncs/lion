// Generated from specs/metrics/reactive-journal-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure-Lion kernel governing Project DB role ACL normalization, SWMR replica compaction/spill bounds, DiskCachedObjectStore byte budgets, FairSemaphore admission bounds, and temporal db/since cutoffs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampCompactEvery disables compaction on replicas and stays in [0, 1000] (proved: true, proof/valid?: true)
 * - [prove] clampSpillThreshold disables spilling on replicas and bounds active spills inside [100, 100000] (proved: true, proof/valid?: true)
 * - [prove] clampDiskCacheMaxBytes always stays inside [65536, 268435456] (proved: true, proof/valid?: true)
 * - [prove] clampOpsAdmissionConcurrency stays in [1, 64] and clampOpsAdmissionQueueDepth stays in [0, 256] (proved: true, proof/valid?: true)
 * - [prove] normalizeTemporalTxCutoff is always non-negative and preserves non-negative cutoffs (proved: true, proof/valid?: true)
 */

const NORMALIZE_PROJECT_DB_ROLE_TABLE: Readonly<Record<string, "admin" | "conductor" | "evaluator" | "worker">> = {
  "": "admin",
  "admin": "admin",
  "conductor": "conductor",
  "evaluator": "evaluator",
  "worker": "worker",
};

/** Normalizes an untrusted Project DB role string into a valid role (admin, conductor, evaluator, worker), defaulting fail-closed to worker when unrecognized if non-empty or admin when empty. */
export const normalizeProjectDbRole = (raw: string): "admin" | "conductor" | "evaluator" | "worker" =>
  NORMALIZE_PROJECT_DB_ROLE_TABLE[raw] ?? "worker";

/** Returns true iff the normalized Project DB role is permitted to refresh derived repo schema and facts (admin only; least privilege for worker, conductor, and evaluator). */
export const canRoleRefreshDerivedFacts = (role: string): boolean =>
  role === "admin";

/** Computes the bounded journal auto-compaction interval: always 0 on read-only SWMR replicas or non-positive requests, otherwise clamped to [1, 1000]. */
export const clampCompactEvery = (isReplica: boolean, requested: number): number => {
  if (isReplica) {
    return 0;
  }
  if (requested <= 0) {
    return 0;
  }
  if (requested > 1000) {
    return 1000;
  }
  return requested;
};

/** Computes the bounded relation spillThreshold for Prolly spine spilling: always 0 on read-only SWMR replicas or non-positive requests, otherwise clamped to [100, 100000]. */
export const clampSpillThreshold = (isReplica: boolean, requested: number): number => {
  if (isReplica) {
    return 0;
  }
  if (requested <= 0) {
    return 0;
  }
  if (requested < 100) {
    return 100;
  }
  if (requested > 100_000) {
    return 100_000;
  }
  return requested;
};

/** Clamps DiskCachedObjectStore byte budget into [65536, 268435456] (64 KiB - 256 MiB), defaulting to 16777216 (16 MiB) when requested <= 0. */
export const clampDiskCacheMaxBytes = (requested: number): number => {
  if (requested <= 0) {
    return 16_777_216;
  }
  if (requested < 65_536) {
    return 65_536;
  }
  if (requested > 268_435_456) {
    return 268_435_456;
  }
  return requested;
};

/** Clamps Mission Control FairSemaphore maxConcurrent requests into [1, 64], defaulting to 16 when requested <= 0. */
export const clampOpsAdmissionConcurrency = (requested: number): number => {
  if (requested <= 0) {
    return 16;
  }
  if (requested > 64) {
    return 64;
  }
  return requested;
};

/** Clamps Mission Control FairSemaphore maxQueueDepth into [0, 256], defaulting to 64 when requested < 0. */
export const clampOpsAdmissionQueueDepth = (requested: number): number => {
  if (requested < 0) {
    return 64;
  }
  if (requested > 256) {
    return 256;
  }
  return requested;
};

/** Normalizes a temporal db/since transaction cutoff so it is always non-negative (>= 0). */
export const normalizeTemporalTxCutoff = (txCutoff: number): number =>
  txCutoff < 0 ? 0 : txCutoff;
