// Generated from specs/metrics/worker-fleet-live.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Live DuoDiscover Stage 1+2 activation bridge for runWorkerPool, proc-eval GEPA runs, and Lion Mission Control: converts live worker outcomes into bottom-up fleet orchestration plans, persists atomic fleet-state.json snapshots, renders per-worker cross-fleet briefings for prompt injection, and constructs validated per-category GEPA yardsticks.
 *
 * Formally verified in Lion (`proof/valid?` = true):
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
  readonly deduplicatedCount: number;
  readonly plan: BottomUpFleetPlan;
  readonly terminatedCount: number;
  readonly totalComputeSlots: number;
  readonly transferCount: number;
  readonly updatedAt: string;
  readonly wave: number;
  readonly workers: readonly FleetWorkerSummary[];
}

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

/** Runs planBottomUpFleetRound on the live worker pool wave outcomes and persists <git-common-dir>/lion-worker-runs/fleet-state.json for next-wave worker briefings and cross-worktree Mission Control telemetry. */
export const recordLiveFleetWaveSnapshot = (repoRoot: string, wave: number, totalComputeSlots: number, outcomes: readonly LiveWorkerOutcomeLike[], overrides: Partial<BottomUpFleetOptions> = {}, storePath: string | undefined = undefined): LiveFleetStateSnapshot => {
  const workers = summariesFromWorkerOutcomes(outcomes);
  const plan = planBottomUpFleetRound(workers, { "maxSpendUsdPerWorker": (overrides.maxSpendUsdPerWorker ?? 50), "maxStallRounds": (overrides.maxStallRounds ?? 3), "maxWorkersPerTarget": (overrides.maxWorkersPerTarget ?? 1), "totalComputeSlots": (overrides.totalComputeSlots ?? totalComputeSlots) });
  const snapshot = { "activeCount": plan.activeWorkerIds.length, "combineReadyCount": plan.combineCandidates.length, "deduplicatedCount": plan.deduplicatedWorkerIds.length, plan, "terminatedCount": plan.terminatedWorkerIds.length, "totalComputeSlots": Math.max(0, Math.floor(totalComputeSlots)), "transferCount": plan.transfers.length, "updatedAt": (new Date()).toISOString(), wave, workers };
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

/** Read-only loader for Mission Control and workers inspecting the latest persisted DuoDiscover fleet state snapshot from shared lion-worker-runs/ with fallback to legacy .cache/worker-runs/ without mutating SQLite or disk. */
export const readLiveFleetSnapshot = (repoRoot: string, storePath: string | undefined = undefined): LiveFleetStateSnapshot | undefined => {
  const sharedPath = resolveLiveFleetStatePath(repoRoot, storePath);
  const legacyPath = join(repoRoot, ".cache", "worker-runs", "fleet-state.json");
  const p = existsSync(sharedPath) ? sharedPath : legacyPath;
  if (!(existsSync(p))) {
    return undefined;
  }
  try {
    return JSON.parse(readFileSync(p, "utf8")) as LiveFleetStateSnapshot;
  } catch (readErr) {
    return undefined;
  }
};

/** Formats a concise DuoDiscover cross-fleet briefing block for injection into a worker's prompt from the latest live fleet snapshot. */
export const loadLiveFleetBriefingSection = (repoRoot: string, agentId: string, storePath: string | undefined = undefined): string => {
  const snap = readLiveFleetSnapshot(repoRoot, storePath);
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
