// Generated from specs/metrics/merge-queue-lock-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified advisory-lock mutual exclusion, stranded-[testing] recovery classification, bare-worktree auto-heal safety, cross-repo LION_PROJECT_DB isolation, and bounded WAL retry backoff kernel for Lion's shared merge-queue and Project DB.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] Absent advisory lock always decides acquire regardless of liveness or age (proved: true, proof/valid?: true)
 * - [prove] Live fresh advisory lock always enforces mutual exclusion by returning skip_busy (proved: true, proof/valid?: true)
 * - [prove] Dead owner PID or expired lock age always enables crash recovery via reclaim_stale (proved: true, proof/valid?: true)
 * - [prove] classifyStrandedTestingItem partitions missing, already-merged, and unmerged branches cleanly (proved: true, proof/valid?: true)
 * - [prove] Genuine bare repositories are never auto-healed while corrupted working checkouts are healed (proved: true, proof/valid?: true)
 * - [prove] shouldUseEnvProjectDb isolates unrelated temp git repos while honoring linked worktrees and repo-local overrides (proved: true, proof/valid?: true)
 * - [prove] computeSharedQueueBackoffMs stays strictly within [35, 650] ms across negative, nominal, and saturating inputs (proved: true, proof/valid?: true)
 * - [prove] decideWriteLockAction enforces mutual exclusion, dead-PID reclaim, and bounded wait liveness (proved: true, proof/valid?: true)
 * - [prove] computeWriteLockWaitMs stays strictly within [25, 250] ms across negative, nominal, and saturating inputs (proved: true, proof/valid?: true)
 * - [prove] classifyMergeCommitFailure partitions single-item rejection vs multi-item batch bisection (proved: true, proof/valid?: true)
 * - [prove] isProdProjectDbWriteBlocked fails closed on writable test-runner writes to the live repo DB and never blocks read-only, isolated, override, or non-test callers (proved: true, proof/valid?: true)
 * - [prove] decideSharedMergeLockWaitAction enforces strict fail-closed mutual exclusion on live fresh locks and reclaims dead or expired locks (proved: true, proof/valid?: true)
 */

export type MergeCommitFailureAction = "reject_single" | "bisect_batch";

export type MergeLockDecision = "acquire" | "reclaim_stale" | "skip_busy";

export type SharedMergeLockWaitDecision = "acquire" | "reclaim_stale" | "wait" | "timeout_busy";

export type StrandedTestingDecision = "requeue" | "mark_merged" | "mark_rejected";

export type WriteLockDecision = "acquire" | "reclaim_stale" | "wait" | "timeout_proceed";

export const MERGE_QUEUE_LOCK_STALE_MS: number = 1_800_000;

export const SHARED_QUEUE_WRITE_LOCK_STALE_MS: number = 60_000;

export const SHARED_QUEUE_WRITE_LOCK_MAX_WAIT_MS: number = 30_000;

export const SHARED_QUEUE_RETRY_DEFAULT_ATTEMPTS: number = 12;

export const SHARED_QUEUE_RETRY_BASE_MS: number = 35;

export const SHARED_QUEUE_RETRY_MAX_BASE_MS: number = 600;

export const SHARED_QUEUE_RETRY_MAX_JITTER_MS: number = 50;

/** Decides whether a merge-queue conductor should acquire a fresh advisory lock, reclaim a stale/dead-PID lock, or skip cleanly because a live conductor owns the lock. */
export const decideMergeLockAction = (lockExists: boolean, ownerPidAlive: boolean, lockAgeMs: number, staleThresholdMs: number): MergeLockDecision => {
  if (!(lockExists)) {
    return "acquire";
  }
  if (!(ownerPidAlive)) {
    return "reclaim_stale";
  }
  if ((staleThresholdMs > 0) && (lockAgeMs >= staleThresholdMs)) {
    return "reclaim_stale";
  }
  return "skip_busy";
};

/** Fail-closed mutual exclusion decision for callers waiting on the shared <storePath>.merge.lock (such as bun run merge-main coordinating with background merge-queue): acquires when free, reclaims when dead/expired, waits while within maxWaitMs, and fails closed with timeout_busy (NEVER proceeding concurrently while a live fresh holder owns the lock). */
export const decideSharedMergeLockWaitAction = (lockExists: boolean, ownerPidAlive: boolean, lockAgeMs: number, staleThresholdMs: number, waitedMs: number, maxWaitMs: number): SharedMergeLockWaitDecision => {
  if (!(lockExists)) {
    return "acquire";
  }
  if (!(ownerPidAlive)) {
    return "reclaim_stale";
  }
  if ((staleThresholdMs > 0) && (lockAgeMs >= staleThresholdMs)) {
    return "reclaim_stale";
  }
  if (waitedMs >= maxWaitMs) {
    return "timeout_busy";
  }
  return "wait";
};

/** Classifies a stranded [testing] merge-queue row once the advisory lock is held: missing branch -> mark_rejected, 0 commits ahead -> mark_merged, >0 commits ahead -> requeue. */
export const classifyStrandedTestingItem = (branchExists: boolean, commitsAhead: number): StrandedTestingDecision => {
  if (!(branchExists)) {
    return "mark_rejected";
  }
  if (commitsAhead <= 0) {
    return "mark_merged";
  }
  return "requeue";
};

/** Returns true iff process.env.LION_PROJECT_DB applies to repoRoot: honors repo-local overrides (e.g. proc-eval) and linked worktrees sharing hostCommonDir, while isolating unrelated temp git repos from leaking writes into the live Project DB. */
export const shouldUseEnvProjectDb = (repoCommonDir: string, hostCommonDir: string, envDbPath: string, repoRoot: string): boolean => {
  const normEnv = (envDbPath).trim();
  const normRoot = (repoRoot).trim();
  const normRepoGit = (repoCommonDir).trim();
  const normHostGit = (hostCommonDir).trim();
  if ((normEnv).length === 0) {
    return false;
  }
  if (((normRoot).length > 0) && ((normEnv === normRoot) || (normEnv).startsWith(`${normRoot}${"/"}`))) {
    return true;
  }
  if (((normRepoGit).length > 0) && ((normHostGit).length > 0)) {
    return normRepoGit === normHostGit;
  }
  if (((normRepoGit).length === 0) && ((normHostGit).length === 0)) {
    return true;
  }
  return false;
};

/** Returns true iff git config core.bare=true was set accidentally on a non-bare working checkout; always returns false for genuine bare repositories. */
export const shouldAutoHealBareWorktree = (coreBare: boolean, hasWorkingCheckout: boolean): boolean =>
  coreBare && hasWorkingCheckout;

/** Computes bounded jittered retry backoff in [35, 650] ms for transient SQLite WAL writer-epoch fencing contention. */
export const computeSharedQueueBackoffMs = (attempt: number, jitterMs: number): number => {
  const safeAttempt = attempt > 0 ? attempt : 0;
  const rawBase = 35 * (safeAttempt + 1);
  const clampedBase = rawBase > 600 ? 600 : rawBase;
  const clampedJitter = jitterMs < 0 ? 0 : (jitterMs > 50 ? 50 : jitterMs);
  return clampedBase + clampedJitter;
};

/** Decides whether a shared SQLite WAL writer should acquire .write.lock, reclaim a dead-PID/expired lock, wait briefly, or proceed after bounded maxWaitMs (preventing deadlock). */
export const decideWriteLockAction = (lockExists: boolean, ownerPidAlive: boolean, lockAgeMs: number, staleThresholdMs: number, waitedMs: number, maxWaitMs: number): WriteLockDecision => {
  if (!(lockExists)) {
    return "acquire";
  }
  if (!(ownerPidAlive)) {
    return "reclaim_stale";
  }
  if ((staleThresholdMs > 0) && (lockAgeMs >= staleThresholdMs)) {
    return "reclaim_stale";
  }
  if (waitedMs >= maxWaitMs) {
    return "timeout_proceed";
  }
  return "wait";
};

/** Computes bounded jittered wait slice in [25, 250] ms while spinning on cross-process .write.lock. */
export const computeWriteLockWaitMs = (attempt: number, jitterMs: number): number => {
  const safeAttempt = attempt > 0 ? attempt : 0;
  const rawBase = 25 * (safeAttempt + 1);
  const clampedBase = rawBase > 200 ? 200 : rawBase;
  const clampedJitter = jitterMs < 0 ? 0 : (jitterMs > 50 ? 50 : jitterMs);
  return clampedBase + clampedJitter;
};

/** Routes a failed onBatchMerged CAS-race commit either to single-item rejection (batchLength <= 1) or batch bisection (batchLength >= 2) so no item ever strands in [testing]. */
export const classifyMergeCommitFailure = (batchLength: number): MergeCommitFailureAction =>
  batchLength <= 1 ? "reject_single" : "bisect_batch";

/** Fail-closed guard preventing test runners (VITEST/BUN_TEST/NODE_ENV=test) from mutating the live repository's shared lion-project.sqlite unless readOnly is true or LION_ALLOW_PROD_DB_IN_TESTS=1 is explicitly set. */
export const isProdProjectDbWriteBlocked = (inTestRunner: boolean, readOnly: boolean, allowOverride: boolean, targetMatchesProd: boolean): boolean =>
  inTestRunner && !(readOnly) && !(allowOverride) && targetMatchesProd;
