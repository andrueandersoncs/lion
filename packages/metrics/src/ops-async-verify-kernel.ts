// Generated from specs/metrics/ops-async-verify-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure scheduling, health-scoring, deduplicated remediation, status classification, and bounded backoff kernel for Mission Control Asynchronous Continuous Verification against main.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampAsyncVerifyIntervalMin is always bounded in [0, 1440] (proved: true, proof/valid?: true)
 * - [prove] shouldLaunchAsyncVerify fails closed on disabled, overlapping, unchanged green, or premature intervals (proved: true, proof/valid?: true)
 * - [prove] computeAsyncVerifyHealthPct is bounded in [0, 100] for all positive totalChecks (proved: true, proof/valid?: true)
 * - [prove] computeAsyncVerifyHealthPct honestly reports -1 when totalChecks <= 0 (proved: true, proof/valid?: true)
 * - [prove] shouldEnqueueAsyncVerifyFixTask suppresses passing checks, duplicate active fix tasks, and burst-cap overflows (proved: true, proof/valid?: true)
 * - [prove] classifyAsyncVerifyStatus exhaustively partitions all states into the 5 canonical statuses (proved: true, proof/valid?: true)
 * - [prove] computeAsyncVerifyBackoffMs stays strictly within [baseIntervalMs, maxIntervalMs] (proved: true, proof/valid?: true)
 */

export type AsyncVerifyStatus = "failing" | "green" | "running" | "stale" | "unverified";

export const DEFAULT_ASYNC_VERIFY_INTERVAL_MIN: number = 15;

export const MIN_ASYNC_VERIFY_INTERVAL_MIN: number = 1;

export const MAX_ASYNC_VERIFY_INTERVAL_MIN: number = 1440;

export const MAX_ASYNC_VERIFY_FIX_TASKS_PER_CYCLE: number = 4;

export const DEFAULT_ASYNC_VERIFY_MAX_BACKOFF_MS: number = 3_600_000;

/** Clamps an asynchronous verification interval in minutes to {0} union [1, 1440] where 0 disables scheduled sweeps. */
export const clampAsyncVerifyIntervalMin = (rawMin: number): number => {
  if (rawMin <= 0) {
    return 0;
  }
  if (rawMin > 1440) {
    return 1440;
  }
  return rawMin;
};

/** Fail-closed guard for launching a full asynchronous verification cycle against main: fires iff enabled (intervalMin > 0), zero cycles are in flight, main moved or previously failed or was never verified, and elapsedMs >= intervalMin * 60000. */
export const shouldLaunchAsyncVerify = (intervalMin: number, inFlightCount: number, mainMoved: boolean, lastCycleFailed: boolean, neverVerified: boolean, elapsedMs: number): boolean =>
  (intervalMin > 0) && (inFlightCount <= 0) && (mainMoved || lastCycleFailed || neverVerified) && (elapsedMs >= (intervalMin * 60_000));

/** Computes honest integer main-branch async verification health percentage in [0, 100], or -1 when totalChecks <= 0. */
export const computeAsyncVerifyHealthPct = (passedChecks: number, totalChecks: number): number => {
  if (totalChecks <= 0) {
    return -1;
  }
  if (passedChecks <= 0) {
    return 0;
  }
  if (passedChecks >= totalChecks) {
    return 100;
  }
  return Math.floor(((passedChecks * 100) / totalChecks));
};

/** Fail-closed guard for enqueuing a deduplicated fix-main-<check> remediation task: enqueues iff the check failed, zero active fix tasks already exist for that check, and the per-cycle burst cap is not exhausted. */
export const shouldEnqueueAsyncVerifyFixTask = (checkPassed: boolean, hasActiveFixTask: boolean, enqueuedSoFar: number, maxPerCycle: number): boolean =>
  !(checkPassed) && !(hasActiveFixTask) && (maxPerCycle > 0) && (enqueuedSoFar >= 0) && (enqueuedSoFar < maxPerCycle);

/** Exhaustively classifies Mission Control's main-branch asynchronous verification status into one of five disjoint states: running, unverified, failing, stale, or green. */
export const classifyAsyncVerifyStatus = (totalRuns: number, inFlight: boolean, failedChecks: number, mainDrifted: boolean): AsyncVerifyStatus => {
  if (inFlight) {
    return "running";
  }
  if (totalRuns <= 0) {
    return "unverified";
  }
  if (failedChecks > 0) {
    return "failing";
  }
  if (mainDrifted) {
    return "stale";
  }
  return "green";
};

/** Computes bounded linear-capped retry interval in [baseIntervalMs, maxIntervalMs] when transient infrastructure errors interrupt an async verification sweep. */
export const computeAsyncVerifyBackoffMs = (baseIntervalMs: number, consecutiveErrors: number, maxIntervalMs: number): number => {
  if (baseIntervalMs <= 0) {
    return 0;
  }
  if (maxIntervalMs <= baseIntervalMs) {
    return baseIntervalMs;
  }
  if (consecutiveErrors <= 0) {
    return baseIntervalMs;
  }
  if (consecutiveErrors === 1) {
    if ((baseIntervalMs * 2) > maxIntervalMs) {
      return maxIntervalMs;
    }
    return baseIntervalMs * 2;
  }
  if (consecutiveErrors === 2) {
    if ((baseIntervalMs * 3) > maxIntervalMs) {
      return maxIntervalMs;
    }
    return baseIntervalMs * 3;
  }
  return maxIntervalMs;
};
