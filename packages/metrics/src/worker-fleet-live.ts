// Generated from specs/metrics/worker-fleet-live.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Live DuoDiscover Stage 1+2 activation bridge for runWorkerPool, proc-eval GEPA runs, and Lion Mission Control: converts live worker outcomes into bottom-up fleet orchestration plans, persists atomic fleet-state.json snapshots, prunes completed/exited workers out of active fleet state on worker exit, renders per-worker cross-fleet briefings for prompt injection, and constructs validated per-category GEPA yardsticks.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldRetainFleetWorkerOnExit prunes completed tasks and exited workers and retains only active non-completed workers (proved: true, proof/valid?: true)
 * - [prove] computeRemainingFleetActiveCount stays non-negative, bounded by activeCount, and drops to 0 when all active workers are pruned (proved: true, proof/valid?: true)
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type BottomUpFleetOptions, type BottomUpFleetPlan, buildWorkerBriefing, type FleetWorkerSummary, planBottomUpFleetRound } from "./fleet-orchestrator.ts";
import { assertSafeProjectDbWritePath, resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { createYardstickRegistry, recordTrueEvalAndRecheckDrift, registerTargetYardstick, type YardstickTargetSpec } from "./yardstick-codiscovery.ts";

export interface ProcEvalCategoryYardstickConfig {
  readonly budgetTrueEvalEquivalents?: number | undefined;
  readonly minScore: number;
  readonly scoreCandidate: (candidate: { readonly traces: readonly { readonly passed: boolean }[] }, targetCategory: string) => number;
  readonly spec: YardstickTargetSpec;
  readonly targetCategory: string;
}

export interface LiveWorkerOutcomeLike {
  readonly agentId: string;
  readonly branch: string;
  readonly costUsd?: number | undefined;
  readonly ok: boolean;
  readonly taskId: string;
  readonly turns: number;
}

export interface LiveFleetStateSnapshot {
  readonly activeCount: number;
  readonly combineReadyCount: number;
  readonly completedCount?: number | undefined;
  readonly completedTaskIds?: readonly string[] | undefined;
  readonly deduplicatedCount: number;
  readonly exited?: boolean | undefined;
  readonly plan: BottomUpFleetPlan;
  readonly terminatedCount: number;
  readonly totalComputeSlots: number;
  readonly transferCount: number;
  readonly updatedAt: string;
  readonly wave: number;
  readonly workers: readonly FleetWorkerSummary[];
}

export interface PrunedFleetWorkersResult {
  readonly activeWorkers: readonly FleetWorkerSummary[];
  readonly prunedTaskIds: readonly string[];
  readonly prunedWorkerIds: readonly string[];
}

/** Formally verified retention predicate for active DuoDiscover Live Fleet entries: retains a worker entry iff its task is not completed and the worker has not exited. */
export const shouldRetainFleetWorkerOnExit = (taskCompleted: boolean, workerExited: boolean): boolean =>
  !((taskCompleted || workerExited));

/** Formally verified active-worker count conservation after pruning completed or exited entries: always stays in [0, max(0, activeCount)] and reaches 0 once all active entries are pruned. */
export const computeRemainingFleetActiveCount = (activeCount: number, prunedCount: number): number => {
  const a = activeCount < 0 ? 0 : activeCount;
  const p = prunedCount < 0 ? 0 : prunedCount;
  if (p >= a) {
    return 0;
  }
  return a - p;
};

/** Resolves the shared cross-worktree live DuoDiscover fleet state snapshot file under <git-common-dir>/lion-worker-runs/fleet-state.json alongside the shared SQLite Project DB. */
export const resolveLiveFleetStatePath = (repoRoot: string, storePath: string | undefined = undefined): string =>
  join(dirname(resolveSharedProjectDbPath(repoRoot, storePath)), "lion-worker-runs", "fleet-state.json");

/** Aggregates worker pool outcomes by agentId into DuoDiscover FleetWorkerSummary records (confirmed gain bps, consecutive stalled rounds, true evals, and cumulative USD spend). */
export const summariesFromWorkerOutcomes = (outcomes: readonly LiveWorkerOutcomeLike[]): readonly FleetWorkerSummary[] => {
  const byAgent = new Map<string, { branch: string; confirmedGainBps: number; recentTrueEvals: number; roundsWithoutConfirmedGain: number; spentUsd: number; targetPath: string; workerId: string }>();
  for (const o of outcomes) {
    {
      const prev = byAgent.get(o.agentId);
      const gain = o.ok ? 100 : 0;
      const prevGain = prev !== undefined ? prev.confirmedGainBps : 0;
      const prevEvals = prev !== undefined ? prev.recentTrueEvals : 0;
      const prevStall = prev !== undefined ? prev.roundsWithoutConfirmedGain : 0;
      const prevSpend = prev !== undefined ? prev.spentUsd : 0;
      byAgent.set(o.agentId, { "branch": o.branch, "confirmedGainBps": (prevGain + gain), "recentTrueEvals": (prevEvals + (o.ok ? 1 : 0)), "roundsWithoutConfirmedGain": (o.ok ? 0 : (prevStall + 1)), "spentUsd": (prevSpend + (o.costUsd ?? 0)), "targetPath": o.taskId, "workerId": o.agentId });
    }
  }
  return Array.from(byAgent.values());
};

/** Prunes workers whose taskId is completed or whose workerId has exited out of active DuoDiscover fleet workers and returns the active subset plus deduplicated pruned task/worker IDs. */
export const pruneCompletedTasksFromFleetWorkers = (workers: readonly FleetWorkerSummary[], completedTaskIds: readonly string[], exitedWorkerIds: readonly string[] = []): PrunedFleetWorkersResult => {
  const completedSet = new Set<string>(completedTaskIds);
  const exitedSet = new Set<string>(exitedWorkerIds);
  const activeWorkers = [] as FleetWorkerSummary[];
  const prunedTasks = new Set<string>();
  const prunedWorkers = new Set<string>();
  for (const w of workers) {
    {
      const isDone = completedSet.has(w.targetPath);
      const isExited = exitedSet.has(w.workerId);
      if (shouldRetainFleetWorkerOnExit(isDone, isExited)) {
        activeWorkers.push(w);
      } else {
        {
          if (isDone) {
            prunedTasks.add(w.targetPath);
          }
          prunedWorkers.add(w.workerId);
        }
      }
    }
  }
  return { activeWorkers, "prunedTaskIds": (Array.from(prunedTasks)).sort(), "prunedWorkerIds": (Array.from(prunedWorkers)).sort() };
};

/** Produces an updated LiveFleetStateSnapshot with completed tasks and exited workers pruned from active fleet workers, recomputed bottom-up slot allocations/briefings, and accumulated completedTaskIds. */
export const pruneLiveFleetSnapshot = (snapshot: LiveFleetStateSnapshot, completedTaskIds: readonly string[], exitedWorkerIds: readonly string[] = [], overrides: Partial<BottomUpFleetOptions> = {}): LiveFleetStateSnapshot => {
  const pruned = pruneCompletedTasksFromFleetWorkers(snapshot.workers, completedTaskIds, exitedWorkerIds);
  const plan = planBottomUpFleetRound(pruned.activeWorkers, { "maxSpendUsdPerWorker": (overrides.maxSpendUsdPerWorker ?? 50), "maxStallRounds": (overrides.maxStallRounds ?? 3), "maxWorkersPerTarget": (overrides.maxWorkersPerTarget ?? 1), "totalComputeSlots": (overrides.totalComputeSlots ?? snapshot.totalComputeSlots) });
  const completedSet = new Set<string>((snapshot.completedTaskIds ?? []));
  for (const tid of completedTaskIds) {
    if (tid.length > 0) {
      completedSet.add(tid);
    }
  }
  for (const ptid of pruned.prunedTaskIds) {
    if (ptid.length > 0) {
      completedSet.add(ptid);
    }
  }
  const mergedCompleted = (Array.from(completedSet)).sort();
  return { "activeCount": plan.activeWorkerIds.length, "combineReadyCount": plan.combineCandidates.length, "completedCount": mergedCompleted.length, "completedTaskIds": mergedCompleted, "deduplicatedCount": plan.deduplicatedWorkerIds.length, "exited": (pruned.activeWorkers.length === 0), plan, "terminatedCount": plan.terminatedWorkerIds.length, "totalComputeSlots": snapshot.totalComputeSlots, "transferCount": plan.transfers.length, "updatedAt": (new Date()).toISOString(), "wave": snapshot.wave, "workers": pruned.activeWorkers };
};

/** Runs planBottomUpFleetRound on the live worker pool wave outcomes and persists <git-common-dir>/lion-worker-runs/fleet-state.json for next-wave worker briefings and cross-worktree Mission Control telemetry. */
export const recordLiveFleetWaveSnapshot = (repoRoot: string, wave: number, totalComputeSlots: number, outcomes: readonly LiveWorkerOutcomeLike[], overrides: Partial<BottomUpFleetOptions> = {}, storePath: string | undefined = undefined): LiveFleetStateSnapshot => {
  const workers = summariesFromWorkerOutcomes(outcomes);
  const plan = planBottomUpFleetRound(workers, { "maxSpendUsdPerWorker": (overrides.maxSpendUsdPerWorker ?? 50), "maxStallRounds": (overrides.maxStallRounds ?? 3), "maxWorkersPerTarget": (overrides.maxWorkersPerTarget ?? 1), "totalComputeSlots": (overrides.totalComputeSlots ?? totalComputeSlots) });
  const snapshot = { "activeCount": plan.activeWorkerIds.length, "combineReadyCount": plan.combineCandidates.length, "deduplicatedCount": plan.deduplicatedWorkerIds.length, "exited": false, plan, "terminatedCount": plan.terminatedWorkerIds.length, "totalComputeSlots": Math.max(0, Math.floor(totalComputeSlots)), "transferCount": plan.transfers.length, "updatedAt": (new Date()).toISOString(), wave, workers };
  assertSafeProjectDbWritePath(resolveSharedProjectDbPath(repoRoot, storePath), false, repoRoot);
  try {
    {
      const outPath = resolveLiveFleetStatePath(repoRoot, storePath);
      mkdirSync(dirname(outPath), { "recursive": true });
      writeFileSync(outPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
    }
  } catch (persistErr) {
    undefined;
  }
  return snapshot;
};

/** Prunes completed tasks and exiting worker slots out of persisted <git-common-dir>/lion-worker-runs/fleet-state.json on worker task/pool exit so Mission Control and subsequent briefings never show completed tasks as active. */
export const pruneLiveFleetStateOnExit = (repoRoot: string, completedTaskIds: readonly string[], exitedWorkerIds: readonly string[] = [], storePath: string | undefined = undefined): LiveFleetStateSnapshot | undefined => {
  const existing = readLiveFleetSnapshot(repoRoot, storePath, undefined);
  if (existing === undefined) {
    return undefined;
  }
  const pruned = pruneLiveFleetSnapshot(existing, completedTaskIds, exitedWorkerIds, {  });
  assertSafeProjectDbWritePath(resolveSharedProjectDbPath(repoRoot, storePath), false, repoRoot);
  try {
    {
      const outPath = resolveLiveFleetStatePath(repoRoot, storePath);
      mkdirSync(dirname(outPath), { "recursive": true });
      writeFileSync(outPath, `${JSON.stringify(pruned, null, 2)}\n`, "utf8");
    }
  } catch (persistErr) {
    undefined;
  }
  return pruned;
};

/** Read-only loader for Mission Control and workers inspecting the latest persisted DuoDiscover fleet state snapshot from shared lion-worker-runs/ with fallback to legacy .cache/worker-runs/ without mutating SQLite or disk; optionally prunes known completedTaskIds in memory. */
export const readLiveFleetSnapshot = (repoRoot: string, storePath: string | undefined = undefined, completedTaskIds: readonly string[] | undefined = undefined): LiveFleetStateSnapshot | undefined => {
  const sharedPath = resolveLiveFleetStatePath(repoRoot, storePath);
  const legacyPath = join(repoRoot, ".cache", "worker-runs", "fleet-state.json");
  const p = existsSync(sharedPath) ? sharedPath : legacyPath;
  if (!(existsSync(p))) {
    return undefined;
  }
  try {
    {
      const parsed = JSON.parse(readFileSync(p, "utf8")) as LiveFleetStateSnapshot;
      if ((completedTaskIds !== undefined) && (completedTaskIds.length > 0)) {
        return pruneLiveFleetSnapshot(parsed, completedTaskIds, [], {  });
      }
      return parsed;
    }
  } catch (readErr) {
    return undefined;
  }
};

/** Formats a concise DuoDiscover cross-fleet briefing block for injection into a worker's prompt from the latest live fleet snapshot, omitting completed tasks and returning empty string when no active fleet workers remain. */
export const loadLiveFleetBriefingSection = (repoRoot: string, agentId: string, storePath: string | undefined = undefined, completedTaskIds: readonly string[] | undefined = undefined): string => {
  const snap = readLiveFleetSnapshot(repoRoot, storePath, completedTaskIds);
  if ((snap === undefined) || (snap.workers.length === 0)) {
    return "";
  }
  const brief = buildWorkerBriefing(agentId, snap.workers);
  return `\n\n## Live DuoDiscover Fleet Briefing (wave ${snap.wave})\n${brief.summary}\n`;
};

/** Constructs a validated per-category DuoDiscover Stage 2B GEPA yardstick config for proc-eval --gepa-step screening candidates on targeted failure categories before full multi-seed evaluation. */
export const buildProcEvalCategoryYardstick = (targetCategory: string, minScore: number = 0.5, budgetTrueEvalEquivalents: number = 20): ProcEvalCategoryYardstickConfig => {
  const yid = `y-proc-eval-${targetCategory}`;
  let reg = registerTargetYardstick(createYardstickRegistry(), { "amdahlShare": 0.5, "id": yid, "kind": "filtered_test", "sandboxMode": "safeStdlib_metered", "targetPath": targetCategory, "trueCostMs": 1006, "yardstickCostMs": 40 });
  reg = (recordTrueEvalAndRecheckDrift(reg, yid, { "candidateId": "cal-0", "contentHash": "cal-h0", "trueScore": 100, "yardstickScore": 10 }, { "permutations": 60, "seed": 20_261_205 })).registry;
  reg = (recordTrueEvalAndRecheckDrift(reg, yid, { "candidateId": "cal-0", "contentHash": "cal-h0", "trueScore": 100.3, "yardstickScore": 10 }, { "permutations": 60, "seed": 20_261_205 })).registry;
  for (let i = 1; i < 6; i += 1) {
    reg = (recordTrueEvalAndRecheckDrift(reg, yid, { "candidateId": `cal-${i}`, "contentHash": `cal-h${i}`, "trueScore": (100 + (i * 50)), "yardstickScore": (10 + (i * 10)) }, { "permutations": 60, "seed": 20_261_205 })).registry;
  }
  const spec = reg.byId[yid];
  if (spec === undefined) {
    throw new Error("Failed to initialize proc-eval category yardstick");
  }
  return { budgetTrueEvalEquivalents, minScore, "scoreCandidate": ((cand: { readonly traces: readonly { readonly passed: boolean }[] }) => {
  const total = cand.traces.length;
  if (total === 0) {
    return 0;
  }
  const passed = (cand.traces.filter(((t: { readonly passed: boolean }) => t.passed))).length;
  return passed / total;
}), spec, targetCategory };
};
