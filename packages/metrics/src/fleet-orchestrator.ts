/**
 * DuoDiscover Stage 2A bottom-up progress-driven fleet orchestrator: duplicate-target deduplication, stall and BudgetPool dollar-cap termination, progress-weighted compute-slot allocation, cross-fleet worker briefing, retested cross-worker state transfer, and true-eval-verified complementary patch combination.
 */

import {
  allocateProgressSlotShare,
  canAcceptTransferState,
  canPromoteCombinedPatch,
  computeProgressWeight,
  DEFAULT_MAX_STALL_ROUNDS,
  DEFAULT_MAX_WORKERS_PER_TARGET,
  shouldDeduplicateTarget,
  shouldTerminateStalledWorker,
} from "./fleet-orchestrator-kernel.ts";

export interface FleetWorkerSummary {
  readonly branch: string;
  readonly confirmedGainBps: number;
  readonly filesTouched?: readonly string[] | undefined;
  readonly recentTrueEvals: number;
  readonly roundsWithoutConfirmedGain: number;
  readonly spentUsd: number;
  readonly targetPath: string;
  readonly workerId: string;
}

export interface ProgressSlotAllocation {
  readonly allocatedSlots: number;
  readonly targetPath: string;
  readonly weight: number;
  readonly workerId: string;
}

export interface FleetWorkerBriefing {
  readonly avoidTargets: readonly string[];
  readonly summary: string;
  readonly transferSourceWorkerId: string | undefined;
  readonly winningTargets: readonly string[];
  readonly workerId: string;
}

export interface ConfirmedPatchInput {
  readonly branch: string;
  readonly confirmedGainBps: number;
  readonly filesTouched: readonly string[];
  readonly workerId: string;
}

export interface CombinePatchVerification {
  readonly bisectClean: boolean;
  readonly semanticConflictFree: boolean;
  readonly testsPassed: boolean;
  readonly trueEvalConfirmed: boolean;
}

export interface CombinedPatchVerdict {
  readonly combinedBranches: readonly string[];
  readonly combinedWorkerIds: readonly string[];
  readonly filesTouched: readonly string[];
  readonly promoted: boolean;
  readonly reason: string;
  readonly totalConfirmedGainBps: number;
}

export interface FleetTransferRecommendation {
  readonly fromWorkerId: string;
  readonly requireRetestOnArrival: true;
  readonly sourceConfirmedGainBps: number;
  readonly toWorkerId: string;
}

export interface BottomUpFleetOptions {
  readonly maxSpendUsdPerWorker?: number | undefined;
  readonly maxStallRounds?: number | undefined;
  readonly maxWorkersPerTarget?: number | undefined;
  readonly totalComputeSlots: number;
}

export interface BottomUpFleetPlan {
  readonly activeWorkerIds: readonly string[];
  readonly briefings: readonly FleetWorkerBriefing[];
  readonly combineCandidates: readonly ConfirmedPatchInput[];
  readonly deduplicatedWorkerIds: readonly string[];
  readonly slotAllocations: readonly ProgressSlotAllocation[];
  readonly terminatedWorkerIds: readonly string[];
  readonly transfers: readonly FleetTransferRecommendation[];
}

export type FleetActionKind =
  | "allocate"
  | "brief"
  | "combine"
  | "deduplicate"
  | "keep"
  | "terminate"
  | "transfer";

/** Allocates integer true-evaluation compute slots across workers proportional to verified progress weight, guaranteeing total allocated slots <= totalSlots and assigning extra remainder slots strictly to highest-progress workers. */
export const allocateSlotsByProgress = (
  workers: readonly FleetWorkerSummary[],
  totalSlots: number,
  maxStallRounds: number = DEFAULT_MAX_STALL_ROUNDS
): readonly ProgressSlotAllocation[] => {
  const slotCap = Math.max(0, Math.floor(totalSlots));
  const weighted = workers.map((w: FleetWorkerSummary) => {
    const stalled = shouldTerminateStalledWorker(
      w.roundsWithoutConfirmedGain,
      maxStallRounds,
      0,
      0
    );
    const weight = computeProgressWeight(
      w.confirmedGainBps,
      w.recentTrueEvals,
      stalled
    );
    return { targetPath: w.targetPath, weight, workerId: w.workerId };
  });
  const totalWeight = weighted.reduce(
    (acc: number, item: { readonly weight: number }) => acc + item.weight,
    0
  );
  let used = 0;
  const allocs = weighted.map(
    (item: {
      readonly targetPath: string;
      readonly weight: number;
      readonly workerId: string;
    }) => {
      const base = allocateProgressSlotShare(item.weight, totalWeight, slotCap);
      used += base;
      return {
        allocatedSlots: base,
        targetPath: item.targetPath,
        weight: item.weight,
        workerId: item.workerId,
      };
    }
  );
  let remaining = Math.max(0, slotCap - used);
  const order = allocs
    .map(
      (
        a: {
          readonly allocatedSlots: number;
          readonly weight: number;
          readonly workerId: string;
        },
        idx: number
      ) => ({ idx, weight: a.weight, workerId: a.workerId })
    )
    .sort(
      (
        a: {
          readonly idx: number;
          readonly weight: number;
          readonly workerId: string;
        },
        b: {
          readonly idx: number;
          readonly weight: number;
          readonly workerId: string;
        }
      ) =>
        b.weight === a.weight
          ? a.workerId.localeCompare(b.workerId)
          : b.weight - a.weight
    );
  for (const entry of order) {
    if (remaining <= 0) {
      break;
    }
    const cur = allocs[entry.idx];
    if (cur !== undefined) {
      allocs[entry.idx] = {
        allocatedSlots: cur.allocatedSlots + 1,
        targetPath: cur.targetPath,
        weight: cur.weight,
        workerId: cur.workerId,
      };
      remaining -= 1;
    }
  }
  return allocs;
};

/** Builds a concise cross-fleet progress briefing for a worker listing confirmed winning targets, stalled targets to avoid, and any higher-gain transfer source (always retested on arrival). */
export const buildWorkerBriefing = (
  workerId: string,
  fleet: readonly FleetWorkerSummary[],
  maxStallRounds: number = DEFAULT_MAX_STALL_ROUNDS
): FleetWorkerBriefing => {
  const selfWorker = fleet.find(
    (w: FleetWorkerSummary) => w.workerId === workerId
  );
  const selfGain = selfWorker === undefined ? 0 : selfWorker.confirmedGainBps;
  const winningTargets = [] as string[];
  const avoidTargets = [] as string[];
  let bestSourceId: string | undefined;
  let bestSourceGain = selfGain;
  for (const w of fleet) {
    const stalled = shouldTerminateStalledWorker(
      w.roundsWithoutConfirmedGain,
      maxStallRounds,
      0,
      0
    );
    if (
      w.confirmedGainBps > 0 &&
      !stalled &&
      !winningTargets.includes(w.targetPath)
    ) {
      winningTargets.push(w.targetPath);
    }
    if (
      stalled &&
      w.confirmedGainBps <= 0 &&
      !avoidTargets.includes(w.targetPath)
    ) {
      avoidTargets.push(w.targetPath);
    }
    if (
      w.workerId !== workerId &&
      canAcceptTransferState(w.confirmedGainBps, bestSourceGain, true)
    ) {
      bestSourceGain = w.confirmedGainBps;
      bestSourceId = w.workerId;
    }
  }
  const winText =
    winningTargets.length > 0 ? winningTargets.join(", ") : "none yet";
  const avoidText = avoidTargets.length > 0 ? avoidTargets.join(", ") : "none";
  const transferText =
    bestSourceId === undefined
      ? ""
      : `; transfer candidate=${bestSourceId} (retest on arrival)`;
  const summary = `Fleet briefing for ${workerId}: winning=[${winText}]; avoid-stalled=[${avoidText}]${transferText}`;
  return {
    avoidTargets,
    summary,
    transferSourceWorkerId: bestSourceId,
    winningTargets,
    workerId,
  };
};

/** Combines confirmed patches from multiple workers (only confirmedGainBps > 0) and gates promotion through canPromoteCombinedPatch (true-eval confirmation, full tests, merge-queue bisection, and zero semantic conflicts). */
export const combineConfirmedWorkerPatches = (
  patches: readonly ConfirmedPatchInput[],
  verification: CombinePatchVerification
): CombinedPatchVerdict => {
  const confirmed = patches.filter(
    (p: ConfirmedPatchInput) => p.confirmedGainBps > 0
  );
  if (confirmed.length === 0) {
    return {
      combinedBranches: [],
      combinedWorkerIds: [],
      filesTouched: [],
      promoted: false,
      reason: "no_confirmed_patches",
      totalConfirmedGainBps: 0,
    };
  }
  const fileSet = new Set<string>();
  let totalGain = 0;
  for (const p of confirmed) {
    totalGain += p.confirmedGainBps;
    for (const f of p.filesTouched) {
      fileSet.add(f);
    }
  }
  const promoted = canPromoteCombinedPatch(
    verification.trueEvalConfirmed,
    verification.testsPassed,
    verification.bisectClean,
    verification.semanticConflictFree
  );
  const reason = promoted
    ? "combined_patch_confirmed"
    : verification.trueEvalConfirmed
      ? verification.testsPassed
        ? verification.bisectClean
          ? "semantic_conflict_detected"
          : "merge_queue_bisect_failed"
        : "combined_tests_failed"
      : "missing_true_eval_confirmation";
  return {
    combinedBranches: confirmed.map((p: ConfirmedPatchInput) => p.branch),
    combinedWorkerIds: confirmed.map((p: ConfirmedPatchInput) => p.workerId),
    filesTouched: Array.from(fileSet).sort(),
    promoted,
    reason,
    totalConfirmedGainBps: totalGain,
  };
};

/** Runs one deterministic DuoDiscover Stage 2A bottom-up fleet orchestration round: terminates stalled/over-budget workers, deduplicates crowded targets, allocates compute slots by progress, builds worker briefings, schedules retested cross-worker transfers, and identifies confirmed patches ready to combine. */
export const planBottomUpFleetRound = (
  workers: readonly FleetWorkerSummary[],
  options: BottomUpFleetOptions
): BottomUpFleetPlan => {
  const maxStall = options.maxStallRounds ?? DEFAULT_MAX_STALL_ROUNDS;
  const maxSpend = options.maxSpendUsdPerWorker ?? 0;
  const maxPerTarget =
    options.maxWorkersPerTarget ?? DEFAULT_MAX_WORKERS_PER_TARGET;
  const terminatedWorkerIds = [] as string[];
  const survivors = [] as FleetWorkerSummary[];
  for (const w of workers) {
    if (
      shouldTerminateStalledWorker(
        w.roundsWithoutConfirmedGain,
        maxStall,
        w.spentUsd,
        maxSpend
      )
    ) {
      terminatedWorkerIds.push(w.workerId);
    } else {
      survivors.push(w);
    }
  }
  const sortedSurvivors = [...survivors].sort(
    (a: FleetWorkerSummary, b: FleetWorkerSummary) =>
      b.confirmedGainBps === a.confirmedGainBps
        ? a.workerId.localeCompare(b.workerId)
        : b.confirmedGainBps - a.confirmedGainBps
  );
  const targetCounts = new Map<string, number>();
  const activeWorkers = [] as FleetWorkerSummary[];
  const deduplicatedWorkerIds = [] as string[];
  for (const w of sortedSurvivors) {
    const curCount = targetCounts.get(w.targetPath) ?? 0;
    if (shouldDeduplicateTarget(curCount, maxPerTarget)) {
      deduplicatedWorkerIds.push(w.workerId);
    } else {
      targetCounts.set(w.targetPath, curCount + 1);
      activeWorkers.push(w);
    }
  }
  const slotAllocations = allocateSlotsByProgress(
    activeWorkers,
    options.totalComputeSlots,
    maxStall
  );
  const briefings = activeWorkers.map((w: FleetWorkerSummary) =>
    buildWorkerBriefing(w.workerId, workers, maxStall)
  );
  const transfers = [] as FleetTransferRecommendation[];
  const leader = activeWorkers[0];
  if (leader !== undefined && leader.confirmedGainBps > 0) {
    for (const w of activeWorkers.slice(1)) {
      if (
        canAcceptTransferState(
          leader.confirmedGainBps,
          w.confirmedGainBps,
          true
        )
      ) {
        transfers.push({
          fromWorkerId: leader.workerId,
          requireRetestOnArrival: true as const,
          sourceConfirmedGainBps: leader.confirmedGainBps,
          toWorkerId: w.workerId,
        });
      }
    }
  }
  const combineCandidates = activeWorkers
    .filter((w: FleetWorkerSummary) => w.confirmedGainBps > 0)
    .map((w: FleetWorkerSummary) => ({
      branch: w.branch,
      confirmedGainBps: w.confirmedGainBps,
      filesTouched: w.filesTouched ?? [w.targetPath],
      workerId: w.workerId,
    }));
  return {
    activeWorkerIds: activeWorkers.map((w: FleetWorkerSummary) => w.workerId),
    briefings,
    combineCandidates,
    deduplicatedWorkerIds,
    slotAllocations,
    terminatedWorkerIds,
    transfers,
  };
};
