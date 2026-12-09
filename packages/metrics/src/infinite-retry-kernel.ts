// Generated from specs/metrics/infinite-retry-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Unified formally verified continuous-retry kernel shared across Research, Workers, and Merge Queue: enforces zero terminal failed/quarantined sinks, continuous progress-aware in-run repair, bounded backoff, and starvation-free round-robin rotation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] classifyResearchWaveAction never emits a terminal failure status and always continues repairing while gate score strictly improves (proved: true, proof/valid?: true)
 * - [prove] classifyResearchReviewWaveAction never emits a terminal failure status and continues revising while progress is made (proved: true, proof/valid?: true)
 * - [prove] classifyWorkerRepairWaveAction never emits a terminal failure status and continues repairing while progress is made (proved: true, proof/valid?: true)
 * - [prove] computeRoundRobinRotatedTimestamp strictly exceeds originalCreatedAt, newestQueueCreatedAt, and nowMs for starvation-free tail rotation (proved: true, proof/valid?: true)
 * - [prove] comparePendingInboxLeads strictly prioritizes oldest or unattempted leads for starvation-free round-robin research scheduling (proved: true, proof/valid?: true)
 * - [prove] isTerminalFailureStatus, workerFailureStageRank, didWorkerRepairMakeProgress, and computeRetryBackoffMs verify exact bounds and classifications (proved: true, proof/valid?: true)
 */

/** Default consecutive non-improving repair or review passes per invocation before checkpointing WIP and rotating to the back of the queue for fair round-robin retry. */
export const DEFAULT_STALL_WAVE_LIMIT: number = 2;

/** Default base exponential backoff (ms) between consecutive zero-progress retry waves. */
export const DEFAULT_RETRY_BASE_COOLDOWN_MS: number = 15_000;

/** Default maximum exponential backoff (ms) capping consecutive zero-progress retry waves. */
export const DEFAULT_RETRY_MAX_COOLDOWN_MS: number = 300_000;

/** Internal predicate returning true iff status is a retired terminal failure sink (failed or quarantined), used by kernel theorems to prove zero autonomous transitions emit either state. */
const isTerminalFailureStatus = (status: string): boolean => {
  const norm = ((status).trim()).toLowerCase();
  return (norm === "failed") || (norm === "quarantined");
};

/** Progress-aware autonomous research repair wave transition: advances to review when all 12 gates pass, continues repairing indefinitely whenever gate score strictly improves, allows bounded non-improving exploration passes, and rotates WIP to retrying (never failed) when a wave stalls. */
export const classifyResearchWaveAction = (passedAll: boolean, currentScore: number, bestScore: number, nonImprovingPasses: number, maxNonImprovingPasses: number): "continue_repair" | "proceed_review" | "rotate_retrying" => {
  const cap = maxNonImprovingPasses > 0 ? maxNonImprovingPasses : 1;
  if (passedAll) {
    return "proceed_review";
  }
  if (currentScore > bestScore) {
    return "continue_repair";
  }
  if (nonImprovingPasses < cap) {
    return "continue_repair";
  }
  return "rotate_retrying";
};

/** Progress-aware autonomous research self-review wave transition: auto-lands iff all 12 gates and self-review pass, continues revising whenever blocking findings shrink or depth score rises, allows bounded non-improving exploration passes, and checkpoints WIP to retrying (never failed) on stall. */
export const classifyResearchReviewWaveAction = (gatesPassedAll: boolean, selfReviewApproved: boolean, madeProgress: boolean, nonImprovingPasses: number, maxNonImprovingPasses: number): "auto_land_and_queue" | "continue_revision" | "rotate_retrying" => {
  const cap = maxNonImprovingPasses > 0 ? maxNonImprovingPasses : 1;
  if (gatesPassedAll && selfReviewApproved) {
    return "auto_land_and_queue";
  }
  if (madeProgress) {
    return "continue_revision";
  }
  if (nonImprovingPasses < cap) {
    return "continue_revision";
  }
  return "rotate_retrying";
};

/** Progress-aware autonomous worker self-repair wave transition: completes iff verification passes, keeps repairing in-worktree whenever progress is made, allows bounded non-improving exploration passes, and checkpoints WIP + rotates to open (never quarantined) on stall. */
export const classifyWorkerRepairWaveAction = (ok: boolean, madeProgress: boolean, nonImprovingPasses: number, maxNonImprovingPasses: number): "complete" | "continue_repair" | "rotate_open" => {
  const cap = maxNonImprovingPasses > 0 ? maxNonImprovingPasses : 1;
  if (ok) {
    return "complete";
  }
  if (madeProgress) {
    return "continue_repair";
  }
  if (nonImprovingPasses < cap) {
    return "continue_repair";
  }
  return "rotate_open";
};

/** Maps a worker gate failure error string into an ordered verification pipeline stage rank in [0, 5] so self-repair progress across stages is measured deterministically. */
export const workerFailureStageRank = (errorText: string): number => {
  const s = ((errorText).trim()).toLowerCase();
  if ((s).includes("verification-gate")) {
    return 5;
  }
  if ((s).includes("validate-failed")) {
    return 4;
  }
  if ((s).includes("tests-failed")) {
    return 3;
  }
  if ((s).includes("history-plan-incomplete")) {
    return 2;
  }
  if ((s).includes("procedure-missing")) {
    return 1;
  }
  return 0;
};

/** Returns true iff a worker self-repair pass strictly reduced missing Lion Procedure deliverables or advanced further down the verification gate pipeline. */
export const didWorkerRepairMakeProgress = (prevMissingCount: number, nextMissingCount: number, prevStageRank: number, nextStageRank: number): boolean =>
  (nextMissingCount < prevMissingCount) || (nextStageRank > prevStageRank);

/** Computes a strictly greater FIFO tail timestamp for starvation-free round-robin rotation so a retrying task always yields behind every currently waiting peer before resuming from its WIP checkpoint. */
export const computeRoundRobinRotatedTimestamp = (originalCreatedAt: number, newestQueueCreatedAt: number, nowMs: number): number => {
  const m1 = originalCreatedAt > newestQueueCreatedAt ? originalCreatedAt : newestQueueCreatedAt;
  const anchor = m1 > nowMs ? m1 : nowMs;
  return anchor + 1;
};

/** Starvation-free round-robin comparator for eligible research inbox leads: orders never-attempted leads (lastAttemptMs = 0) ahead of previously rotated retrying leads, and oldest-attempted retrying leads ahead of recently rotated ones. */
export const comparePendingInboxLeads = (aLastAttemptMs: number, aIndex: number, bLastAttemptMs: number, bIndex: number): number => {
  if (aLastAttemptMs < bLastAttemptMs) {
    return -1;
  }
  if (aLastAttemptMs > bLastAttemptMs) {
    return 1;
  }
  if (aIndex < bIndex) {
    return -1;
  }
  if (aIndex > bIndex) {
    return 1;
  }
  return 0;
};

/** Computes bounded exponential retry backoff in [0, maxMs] for consecutive zero-progress waves (0 when consecutiveStalls <= 0, doubling up to 16x and clamped to maxMs). */
export const computeRetryBackoffMs = (consecutiveStalls: number, baseMs: number, maxMs: number): number => {
  if ((consecutiveStalls <= 0) || (baseMs <= 0) || (maxMs <= 0)) {
    return 0;
  }
  const mult = consecutiveStalls === 1 ? 1 : (consecutiveStalls === 2 ? 2 : (consecutiveStalls === 3 ? 4 : (consecutiveStalls === 4 ? 8 : 16)));
  const raw = baseMs * mult;
  if (raw > maxMs) {
    return maxMs;
  }
  return raw;
};
