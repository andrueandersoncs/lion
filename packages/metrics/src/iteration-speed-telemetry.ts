/**
 * Fail-open sub-2ms iteration speed telemetry recorder and deterministic velocity/trend/bottleneck aggregator for Lion Mission Control across pre-commit, merge-queue, worker_task, and inner_loop workflows.
 */

import {
  appendCoordIterationTimingsBatch,
  type CoordIterationTimingInput,
  type CoordIterationTimingRecord,
  type CoordPolicyFireRecord,
  readCoordIterationTimings,
  readCoordPolicyFires,
  recordCoordPolicyRun,
  resolveFastCoordRepoContext,
} from "@lionlang/cli/runtime";
import {
  classifyIterationTrendCode,
  computeIterationSpeedIndexPct,
  computeIterationTrendDeltaPct,
  computePhaseSharePct,
  type IterationLoopKind,
  type IterationTrendStatus,
  scoreLatencyAgainstSlaPct,
  shouldTriggerSpeedRegressionTask,
  slaMsForIterationLoop,
  trendLabelFromCode,
} from "./iteration-speed-kernel.ts";

export interface IterationPhaseCatalogEntry {
  readonly label: string;
  readonly loopKind: IterationLoopKind;
  readonly phase: string;
}

export interface OpsIterationLoopStat {
  readonly label: string;
  readonly latestMs: number;
  readonly latestRecordedAtMs: number;
  readonly loopKind: IterationLoopKind;
  readonly p50Ms: number;
  readonly p90Ms: number;
  readonly passRatePct: number;
  readonly priorP50Ms: number;
  readonly sampleCount: number;
  readonly scorePct: number;
  readonly slaMs: number;
  readonly trendCode: number;
  readonly trendDeltaPct: number;
  readonly trendStatus: IterationTrendStatus;
}

export interface OpsIterationBottleneck {
  readonly id: string;
  readonly latestMs: number;
  readonly latestRecordedAtMs: number;
  readonly loopKind: string;
  readonly loopSharePct: number;
  readonly p50Ms: number;
  readonly p90Ms: number;
  readonly phase: string;
  readonly sampleCount: number;
}

export interface OpsIterationSpeedSummary {
  readonly bottlenecks: readonly OpsIterationBottleneck[];
  readonly loops: readonly OpsIterationLoopStat[];
  readonly measuredLoopCount: number;
  readonly overallTrend: IterationTrendStatus;
  readonly overallTrendDeltaPct: number;
  readonly recentRuns: readonly CoordIterationTimingRecord[];
  readonly regressionTriggered: boolean;
  readonly speedIndexPct: number;
  readonly topBottleneck?: OpsIterationBottleneck | undefined;
  readonly totalSamples: number;
}

export interface RecordIterationTimingOptions {
  readonly branch?: string | undefined;
  readonly cwd?: string | undefined;
  readonly storePath?: string | undefined;
}

export const ITERATION_LOOP_KINDS: readonly IterationLoopKind[] = [
  "pre_commit",
  "merge_queue",
  "worker_task",
  "inner_loop",
];

export const ITERATION_PHASE_CATALOG: readonly IterationPhaseCatalogEntry[] = [
  {
    label: "Pre-Commit Extract Check",
    loopKind: "pre_commit",
    phase: "extract_check",
  },
  { label: "Pre-Commit Format/Lint", loopKind: "pre_commit", phase: "format" },
  { label: "Pre-Commit Typecheck", loopKind: "pre_commit", phase: "typecheck" },
  { label: "Pre-Commit Build", loopKind: "pre_commit", phase: "build" },
  { label: "Pre-Commit Policy", loopKind: "pre_commit", phase: "policy" },
  {
    label: "Pre-Commit History At-Risk",
    loopKind: "pre_commit",
    phase: "history_at_risk",
  },
  {
    label: "Pre-Commit Docs Check",
    loopKind: "pre_commit",
    phase: "docs_check",
  },
  {
    label: "Pre-Commit Affected Tests",
    loopKind: "pre_commit",
    phase: "affected_tests",
  },
  { label: "Pre-Commit Total", loopKind: "pre_commit", phase: "total" },
  { label: "Merge-Queue Deps Install", loopKind: "merge_queue", phase: "deps" },
  {
    label: "Merge-Queue Regen Extract",
    loopKind: "merge_queue",
    phase: "regen_extract",
  },
  {
    label: "Merge-Queue Regen Docs",
    loopKind: "merge_queue",
    phase: "regen_docs",
  },
  {
    label: "Merge-Queue Regen Artifacts",
    loopKind: "merge_queue",
    phase: "regen_artifacts",
  },
  {
    label: "Merge-Queue Regen History Write",
    loopKind: "merge_queue",
    phase: "regen_history_write",
  },
  {
    label: "Merge-Queue Validate Extract",
    loopKind: "merge_queue",
    phase: "validate_extract_check",
  },
  {
    label: "Merge-Queue Validate Typecheck",
    loopKind: "merge_queue",
    phase: "validate_typecheck",
  },
  {
    label: "Merge-Queue Validate Policy",
    loopKind: "merge_queue",
    phase: "validate_policy",
  },
  {
    label: "Merge-Queue Validate Check",
    loopKind: "merge_queue",
    phase: "validate_check",
  },
  {
    label: "Merge-Queue Validate History",
    loopKind: "merge_queue",
    phase: "validate_history_check",
  },
  {
    label: "Merge-Queue Validate Affected",
    loopKind: "merge_queue",
    phase: "validate_affected",
  },
  { label: "Merge-Queue Batch Total", loopKind: "merge_queue", phase: "total" },
  {
    label: "Worker Deps Install",
    loopKind: "worker_task",
    phase: "deps_install",
  },
  { label: "Worker Agent Run", loopKind: "worker_task", phase: "agent" },
  { label: "Worker Verify Gate", loopKind: "worker_task", phase: "verify" },
  {
    label: "Worker Self-Repair",
    loopKind: "worker_task",
    phase: "self_repair",
  },
  { label: "Worker Task Total", loopKind: "worker_task", phase: "total" },
  { label: "Inner-Loop Extract", loopKind: "inner_loop", phase: "extract" },
  { label: "Inner-Loop Policy", loopKind: "inner_loop", phase: "policy" },
  {
    label: "Inner-Loop History Write",
    loopKind: "inner_loop",
    phase: "history_write",
  },
  {
    label: "Inner-Loop History Check",
    loopKind: "inner_loop",
    phase: "history_check",
  },
  { label: "Inner-Loop Docs", loopKind: "inner_loop", phase: "docs" },
  { label: "Inner-Loop Typecheck", loopKind: "inner_loop", phase: "typecheck" },
  { label: "Inner-Loop Check", loopKind: "inner_loop", phase: "check" },
  { label: "Inner-Loop Total", loopKind: "inner_loop", phase: "total" },
];

/** Maps a merge-queue or worker gate command label into a canonical iteration phase identifier. */
export const normalizeIterationGatePhase = (
  prefix: string,
  gateLabel: string
): string => {
  const low = gateLabel.trim().toLowerCase();
  const slug = low.includes("extract --check")
    ? "extract_check"
    : low.includes("extract")
      ? "extract"
      : low.includes("history write")
        ? "history_write"
        : low.includes("history check")
          ? "history_check"
          : low.includes("history at-risk")
            ? "history_at_risk"
            : low.includes("artifacts")
              ? "artifacts"
              : low.includes("docs")
                ? "docs"
                : low.includes("typecheck")
                  ? "typecheck"
                  : low.includes("policy")
                    ? "policy"
                    : low.includes("affected")
                      ? "affected"
                      : low.includes("check")
                        ? "check"
                        : low
                            .replace(/[^a-z0-9]+/g, "_")
                            .replace(/^_+|_+$/g, "")
                            .slice(0, 40);
  const cleanSlug = slug.length > 0 ? slug : "step";
  if (prefix.length === 0) {
    return cleanSlug;
  }
  return `${prefix}_${cleanSlug}`;
};

const LOOP_LABEL_FOR_KIND_TABLE: Readonly<Record<string, string>> = {
  merge_queue: "Merge-Queue Landing",
  pre_commit: "Pre-Commit Hook",
  worker_task: "Worker Turnaround",
};

const loopLabelForKind = (loopKind: IterationLoopKind): string =>
  LOOP_LABEL_FOR_KIND_TABLE[loopKind] ?? "Inner-Loop Commands";

/** Computes the integer nearest-rank percentile (0..100) from a non-empty list of durations in milliseconds, returning -1 when empty. */
export const computePercentileMs = (
  values: readonly number[],
  pct: number
): number => {
  if (values.length === 0) {
    return -1;
  }
  const sorted = values.slice().sort((a, b) => a - b);
  const clampedPct = Math.max(0, Math.min(100, pct));
  const rawIdx = Math.floor(((sorted.length - 1) * clampedPct) / 100);
  return Math.round(sorted[rawIdx] ?? 0);
};

/** Fail-open sub-2ms batch recorder into <git-common-dir>/lion-project.sqlite (skips ambient Vitest runs unless storePath is explicitly supplied). */
export const recordIterationTimingsBatchSafe = (
  inputs: readonly CoordIterationTimingInput[],
  opts: RecordIterationTimingOptions | undefined = undefined
): boolean => {
  if (inputs.length === 0) {
    return false;
  }
  const explicitStore =
    opts !== undefined &&
    opts.storePath !== undefined &&
    opts.storePath.trim().length > 0
      ? opts.storePath.trim()
      : undefined;
  const env = process.env;
  if (env.LION_DISABLE_ITERATION_TELEMETRY === "1") {
    return false;
  }
  if (
    explicitStore === undefined &&
    (env.VITEST !== undefined || env.NODE_ENV === "test")
  ) {
    return false;
  }
  try {
    const ctx = resolveFastCoordRepoContext(opts?.cwd ?? process.cwd(), false);
    const targetStore = explicitStore ?? ctx?.storePath;
    if (targetStore === undefined) {
      return false;
    }
    const fallbackBranch = opts?.branch ?? ctx?.branch ?? "";
    const enriched = inputs.map((it) => ({
      branch:
        it.branch !== undefined && it.branch.length > 0
          ? it.branch
          : fallbackBranch,
      detail: it.detail,
      durationMs: it.durationMs,
      loopKind: it.loopKind,
      ok: it.ok,
      phase: it.phase,
      recordedAtMs: it.recordedAtMs,
      source: it.source,
      timingId: it.timingId,
    }));
    appendCoordIterationTimingsBatch(targetStore, enriched);
    return true;
  } catch (_recErr) {
    return false;
  }
};

/** Fail-open sub-2ms recorder for a single iteration timing sample into <git-common-dir>/lion-project.sqlite. */
export const recordIterationTimingSafe = (
  input: CoordIterationTimingInput,
  opts: RecordIterationTimingOptions | undefined = undefined
): boolean => recordIterationTimingsBatchSafe([input], opts);

/** Computes Mission Control's formally grounded Iteration Speed summary: composite speed index, per-loop SLA scores and rolling-window velocity trends, top phase bottlenecks, and regression trigger status. */
export const summarizeIterationSpeed = (
  records: readonly CoordIterationTimingRecord[]
): OpsIterationSpeedSummary => {
  const loops = [] as OpsIterationLoopStat[];
  const loopP50Map = new Map<string, number>();
  let preCommitScore = -1;
  let mergeQueueScore = -1;
  let workerScore = -1;
  let innerLoopScore = -1;
  let measuredLoopCount = 0;
  let regressionTriggered = false;
  let trendSum = 0;
  let trendLoopCount = 0;
  for (const lk of ITERATION_LOOP_KINDS) {
    const slaMs = slaMsForIterationLoop(lk);
    const loopTotalRows = records
      .filter((r) => r.loopKind === lk && r.phase === "total")
      .sort((a, b) => a.recordedAtMs - b.recordedAtMs);
    const effectiveRows =
      loopTotalRows.length > 0
        ? loopTotalRows
        : records
            .filter((r) => r.loopKind === lk)
            .sort((a, b) => a.recordedAtMs - b.recordedAtMs);
    const n = effectiveRows.length;
    const allDurs = effectiveRows.map((r) => r.durationMs);
    const p50Ms = computePercentileMs(allDurs, 50);
    const p90Ms = computePercentileMs(allDurs, 90);
    const winSize = Math.min(10, Math.floor(n / 2));
    const recentSlice = winSize >= 2 ? allDurs.slice(n - winSize) : allDurs;
    const priorSlice =
      winSize >= 2 ? allDurs.slice(n - winSize * 2, n - winSize) : [];
    const recentP50 = computePercentileMs(recentSlice, 50);
    const priorP50 = computePercentileMs(priorSlice, 50);
    const trendDeltaPct =
      n >= 4 && priorP50 > 0
        ? computeIterationTrendDeltaPct(recentP50, priorP50)
        : 0;
    const trendCode = classifyIterationTrendCode(n, trendDeltaPct);
    const trendStatus = trendLabelFromCode(trendCode);
    const scorePct = scoreLatencyAgainstSlaPct(
      recentP50 >= 0 ? recentP50 : p50Ms,
      slaMs
    );
    const okCount = effectiveRows.filter((r) => r.ok).length;
    const passRatePct = n > 0 ? Math.round((okCount * 100) / n) : 100;
    const lastRow = n > 0 ? effectiveRows[n - 1] : undefined;
    const latestMs = lastRow === undefined ? -1 : lastRow.durationMs;
    const latestRecordedAtMs = lastRow === undefined ? 0 : lastRow.recordedAtMs;
    if (scorePct >= 0) {
      measuredLoopCount += 1;
      loopP50Map.set(lk, recentP50 > 0 ? recentP50 : p50Ms);
      if (lk === "pre_commit") {
        preCommitScore = scorePct;
      }
      if (lk === "merge_queue") {
        mergeQueueScore = scorePct;
      }
      if (lk === "worker_task") {
        workerScore = scorePct;
      }
      if (lk === "inner_loop") {
        innerLoopScore = scorePct;
      }
      if (
        shouldTriggerSpeedRegressionTask(
          trendCode,
          recentP50 >= 0 ? recentP50 : p50Ms,
          slaMs,
          false
        )
      ) {
        regressionTriggered = true;
      }
    }
    if (n >= 4) {
      trendSum += trendDeltaPct;
      trendLoopCount += 1;
    }
    loops.push({
      label: loopLabelForKind(lk),
      latestMs,
      latestRecordedAtMs,
      loopKind: lk,
      p50Ms: recentP50 >= 0 ? recentP50 : p50Ms,
      p90Ms,
      passRatePct,
      priorP50Ms: priorP50,
      sampleCount: n,
      scorePct,
      slaMs,
      trendCode,
      trendDeltaPct,
      trendStatus,
    });
  }
  const speedIndexPct = computeIterationSpeedIndexPct(
    preCommitScore,
    mergeQueueScore,
    workerScore,
    innerLoopScore
  );
  const overallTrendDeltaPct =
    trendLoopCount > 0 ? Math.round(trendSum / trendLoopCount) : 0;
  const overallTrend = trendLabelFromCode(
    classifyIterationTrendCode(trendLoopCount > 0 ? 4 : 0, overallTrendDeltaPct)
  );
  const phaseGroups = new Map<string, CoordIterationTimingRecord[]>();
  for (const rec of records) {
    if (rec.phase === "total") {
      continue;
    }
    const key = `${rec.loopKind}:${rec.phase}`;
    const bucket = phaseGroups.get(key) as
      | CoordIterationTimingRecord[]
      | undefined;
    if (bucket === undefined) {
      phaseGroups.set(key, [rec]);
    } else {
      bucket.push(rec);
    }
  }
  const bottlenecks = [] as OpsIterationBottleneck[];
  for (const entry of Array.from(phaseGroups.entries())) {
    const key = entry[0] as string;
    const rows = entry[1] as CoordIterationTimingRecord[];
    const first = rows[0];
    if (first === undefined) {
      continue;
    }
    const durs = rows.map((r) => r.durationMs);
    const p50Ms = computePercentileMs(durs, 50);
    const p90Ms = computePercentileMs(durs, 90);
    const loopTotal = (loopP50Map.get(first.loopKind) ?? p50Ms) as number;
    const sharePct = computePhaseSharePct(p50Ms, loopTotal);
    const newest = rows.slice().sort((a, b) => b.recordedAtMs - a.recordedAtMs);
    const latestRow = newest[0];
    bottlenecks.push({
      id: key,
      latestMs: latestRow?.durationMs ?? p50Ms,
      latestRecordedAtMs: latestRow?.recordedAtMs ?? 0,
      loopKind: first.loopKind,
      loopSharePct: sharePct,
      p50Ms,
      p90Ms,
      phase: first.phase,
      sampleCount: rows.length,
    });
  }
  bottlenecks.sort((a, b) =>
    b.p50Ms === a.p50Ms ? a.id.localeCompare(b.id) : b.p50Ms - a.p50Ms
  );
  const recentRuns = records
    .filter((r) => r.phase === "total" || r.loopKind === "inner_loop")
    .sort((a, b) => b.recordedAtMs - a.recordedAtMs)
    .slice(0, 100);
  return {
    bottlenecks,
    loops,
    measuredLoopCount,
    overallTrend,
    overallTrendDeltaPct,
    recentRuns,
    regressionTriggered,
    speedIndexPct,
    topBottleneck: bottlenecks[0],
    totalSamples: records.length,
  };
};

/** Reads recent iteration timing records from lion-project.sqlite and returns Mission Control's computed Iteration Speed summary. */
export const readIterationSpeedSummary = (
  storePath: string,
  limit = 1000
): OpsIterationSpeedSummary =>
  summarizeIterationSpeed(readCoordIterationTimings(storePath, limit));

/** Fail-open: counts one policy run and the violation kinds it caught in the durable lion_policy_fires ledger of <git-common-dir>/lion-project.sqlite (skips ambient Vitest runs unless storePath is supplied). */
export const recordPolicyFiresSafe = (
  kinds: readonly string[],
  opts: RecordIterationTimingOptions | undefined = undefined
): boolean => {
  const explicitStore =
    opts !== undefined &&
    opts.storePath !== undefined &&
    opts.storePath.trim().length > 0
      ? opts.storePath.trim()
      : undefined;
  const env = process.env;
  if (env.LION_DISABLE_ITERATION_TELEMETRY === "1") {
    return false;
  }
  if (
    explicitStore === undefined &&
    (env.VITEST !== undefined || env.NODE_ENV === "test")
  ) {
    return false;
  }
  try {
    const ctx = resolveFastCoordRepoContext(opts?.cwd ?? process.cwd(), false);
    const targetStore = explicitStore ?? ctx?.storePath;
    if (targetStore === undefined) {
      return false;
    }
    recordCoordPolicyRun(targetStore, kinds, Date.now());
    return true;
  } catch (_recErr) {
    return false;
  }
};

/** Reads the lion_policy_fires ledger of the shared project DB, or [] when unavailable. */
export const readPolicyFiresSafe = (
  cwd: string
): readonly CoordPolicyFireRecord[] => {
  try {
    const ctx = resolveFastCoordRepoContext(cwd, false);
    if (ctx === undefined) {
      return [];
    }
    return readCoordPolicyFires(ctx.storePath);
  } catch (_readErr) {
    return [];
  }
};
