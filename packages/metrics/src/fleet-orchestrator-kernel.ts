// Generated from specs/metrics/fleet-orchestrator-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for DuoDiscover Stage 2A bottom-up progress-driven fleet orchestration: stall and BudgetPool dollar-cap termination, duplicate-target crowding deduplication, monotonic progress-weighted compute-slot shares, fail-closed cross-worker transfer retesting, and true-eval + bisection verified patch combination.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldTerminateStalledWorker terminates on stall threshold or budget cap and keeps progressing in-budget workers alive (proved: true, proof/valid?: true)
 * - [prove] shouldDeduplicateTarget caps active workers per target >= 1 (proved: true, proof/valid?: true)
 * - [prove] computeProgressWeight stays >= 1, drops stalled workers to 1, and grows monotonically with confirmedGainBps (proved: true, proof/valid?: true)
 * - [prove] allocateProgressSlotShare stays within [0, totalSlots] and scales monotonically with weight (proved: true, proof/valid?: true)
 * - [prove] canAcceptTransferState fails closed without retest-on-arrival or strict confirmed gain improvement (proved: true, proof/valid?: true)
 * - [prove] canPromoteCombinedPatch fails closed if any of trueEvalConfirmed, testsPassed, bisectClean, or semanticConflictFree is false (proved: true, proof/valid?: true)
 */

export const DEFAULT_MAX_STALL_ROUNDS: number = 3;

export const DEFAULT_MAX_WORKERS_PER_TARGET: number = 1;

/** Returns true iff a worker has stalled for >= maxStallRounds without a confirmed gain OR has reached/exceeded its BudgetPool dollar cap. */
export const shouldTerminateStalledWorker = (roundsWithoutConfirmedGain: number, maxStallRounds: number, spentUsd: number, maxSpendUsd: number): boolean =>
  ((maxStallRounds > 0) && (roundsWithoutConfirmedGain >= maxStallRounds)) || ((maxSpendUsd > 0) && (spentUsd >= maxSpendUsd));

/** Prevents duplicate-target crowding: returns true when activeWorkersOnTarget >= maxWorkersPerTarget (with cap clamped >= 1). */
export const shouldDeduplicateTarget = (activeWorkersOnTarget: number, maxWorkersPerTarget: number): boolean => {
  const cap = maxWorkersPerTarget > 0 ? maxWorkersPerTarget : 1;
  return activeWorkersOnTarget >= cap;
};

/** Computes positive monotonic progress weight (>= 1) for compute-slot allocation: stalled workers drop to floor 1; progressing workers scale strictly with confirmedGainBps plus an active-confirmation bonus. */
export const computeProgressWeight = (confirmedGainBps: number, recentTrueEvals: number, stalled: boolean): number => {
  if (stalled) {
    return 1;
  }
  const posGain = confirmedGainBps > 0 ? confirmedGainBps : 0;
  const evalBonus = recentTrueEvals > 0 ? 10 : 0;
  return 1 + (posGain + evalBonus);
};

/** Computes floored proportional compute-slot share clamped to [0, totalSlots], returning 0 when totalSlots <= 0, totalWeight <= 0, or workerWeight <= 0. */
export const allocateProgressSlotShare = (workerWeight: number, totalWeight: number, totalSlots: number): number => {
  if ((workerWeight <= 0) || (totalWeight <= 0) || (totalSlots <= 0)) {
    return 0;
  }
  const raw = Math.floor(((workerWeight * totalSlots) / totalWeight));
  if (raw > totalSlots) {
    return totalSlots;
  }
  return raw;
};

/** Fail-closed cross-worker transfer guard: accepts a transferred confirmed state iff retestOnArrivalPassed is true and sourceConfirmedGainBps strictly exceeds targetCurrentGainBps. */
export const canAcceptTransferState = (sourceConfirmedGainBps: number, targetCurrentGainBps: number, retestOnArrivalPassed: boolean): boolean =>
  retestOnArrivalPassed && (sourceConfirmedGainBps > targetCurrentGainBps);

/** Fail-closed combined-patch guard mitigating semantic merge conflicts: requires full true-eval confirmation, passing tests, clean merge-queue bisection, and zero semantic conflicts. */
export const canPromoteCombinedPatch = (trueEvalConfirmed: boolean, testsPassed: boolean, bisectClean: boolean, semanticConflictFree: boolean): boolean =>
  trueEvalConfirmed && testsPassed && bisectClean && semanticConflictFree;
