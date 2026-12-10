/**
 * Single-active-conductor PID+TTL lease manager (with passive mirror mode and Take Control handover) and change-gated self-improvement evaluation loop with automatic regression task enqueueing for Lion Mission Control.
 */

import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { cleanGitEnv } from "./git-env.ts";
import { gitExec, isLocalPidAlive } from "./hot-reload.ts";
import { collectOpsAlignmentSnapshot } from "./ops-alignment.ts";
import {
  canAcquireConductorLease,
  computeRollingBaselineBps,
  detectAlignmentEvalRegression,
  detectEvalRegression,
  detectProcEvalRegression,
  frontierCellTone,
  type OpsTone,
  shouldAutoCompactSharedDb,
  shouldAutoHarvestResearchInbox,
  shouldEnqueueCeilingSplitTask,
  shouldRunScheduledSelfEval,
} from "./ops-kernel.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import {
  compactSharedQueue,
  type SharedQueueSessionHandle,
  withSharedQueueRetry,
} from "./queue-cli.ts";
import {
  DEFAULT_HARVEST_FRESHNESS_MS,
  isResearchHarvestStale,
} from "./research-autonomy-kernel.ts";
import {
  enqueueWorkTask,
  queryChildApprovalDecisions,
  queryRows,
  queryWorkBriefs,
} from "./work-queue.ts";

export interface OpsConductorLeaseRecord {
  readonly acquiredAtMs: number;
  readonly expiresAtMs: number;
  readonly pid: number;
  readonly port: number;
  readonly renewedAtMs: number;
  readonly worktree: string;
}

export interface OpsConductorStatus {
  readonly expiresAtMs: number;
  readonly isConductor: boolean;
  readonly leasePath: string;
  readonly ownerAlive: boolean;
  readonly ownerPid: number;
  readonly ownerPort: number;
  readonly ownerWorktree: string;
  readonly tookOver: boolean;
}

export interface OpsSelfEvalEntry {
  readonly alignmentRegressed?: boolean | undefined;
  readonly alignmentScorePct?: number | null | undefined;
  readonly alignmentVerdicts?: number | undefined;
  readonly ceilingWarningCount?: number | undefined;
  readonly checkedAt: string;
  readonly enqueuedAlignmentTaskId?: string | undefined;
  readonly enqueuedCeilingTaskId?: string | undefined;
  readonly enqueuedTaskId: string | undefined;
  readonly firstPassQaPct?: number | null | undefined;
  readonly headSha: string;
  readonly healthBps: number;
  readonly healthPct: number;
  readonly procConsecutiveDrops?: number | undefined;
  readonly procFailedCount?: number | undefined;
  readonly procNewFailures?: number | undefined;
  readonly procPassBps: number;
  readonly procPassPct: number;
  readonly procRollingBaselineBps?: number | undefined;
  readonly procTaskCount: number;
  readonly proposedPrinciplesCount?: number | undefined;
  readonly regressionDetected: boolean;
  readonly regressionSummary: string;
  readonly tightestCeilingSubject?: string | undefined;
  readonly tightestCeilingUsedPct?: number | undefined;
}

export interface OpsSelfEvalStatus {
  readonly latest: OpsSelfEvalEntry | undefined;
  readonly previous: OpsSelfEvalEntry | undefined;
  readonly regressionsDetected: number;
  readonly totalRuns: number;
}

export interface OpsDbHealth {
  readonly currentRevision: number;
  readonly dbBytes: number;
  readonly lastCompactedAt?: string | undefined;
  readonly lastCompactedAtMs: number;
  readonly lastCompactedRevision: number;
  readonly lastSavedBytes: number;
  readonly needsCompact: boolean;
  readonly storePath: string;
  readonly uncompactedRevisions: number;
  readonly walBytes: number;
}

export interface OpsCeilingBudgetEntry {
  readonly actual: number;
  readonly ceiling: number;
  readonly kind: string;
  readonly subject: string;
  readonly usedPctBps: number;
}

export interface OpsCeilingCheckResult {
  readonly enqueuedTaskId?: string | undefined;
  readonly tightestSubject?: string | undefined;
  readonly tightestUsedPctBps: number;
  readonly warningCount: number;
}

export interface OpsFrontierMatrixRow {
  readonly counts: Readonly<Record<string, number>>;
  readonly domain: string;
  readonly tones?: Readonly<Record<string, OpsTone>> | undefined;
  readonly total: number;
}

export interface OpsFrontierSummary {
  readonly coveredNiches: number;
  readonly domains: readonly string[];
  readonly levels: readonly string[];
  readonly rows: readonly OpsFrontierMatrixRow[];
  readonly totalNiches: number;
  readonly uncoveredNiches: number;
}

export const DEFAULT_CONDUCTOR_TTL_MS: number = 30_000;

export const DEFAULT_SELF_EVAL_TOLERANCE_BPS: number = 50;

export const DEFAULT_PROC_EVAL_WINDOW_SIZE: number = 3;

export const DEFAULT_PROC_EVAL_MIN_NEW_FAILURES: number = 2;

export const DEFAULT_PROC_EVAL_MIN_CONSECUTIVE_DROPS: number = 2;

export const DEFAULT_DB_COMPACT_THRESHOLD_BYTES: number = 67_108_864;

export const DEFAULT_DB_COMPACT_REV_THRESHOLD: number = 200;

export const DEFAULT_DB_COMPACT_COOLDOWN_MS: number = 1_800_000;

export const DEFAULT_CEILING_SPLIT_THRESHOLD_BPS: number = 9800;

export const DEFAULT_ALIGNMENT_EVAL_MIN_VERDICTS: number = 3;

export const DEFAULT_ALIGNMENT_EVAL_THRESHOLD_PCT: number = 80;

/** Resolves the shared cross-worktree PID+TTL Mission Control conductor lease path next to the shared Project DB. */
export const resolveOpsConductorLeasePath = (
  repoRoot: string,
  storePath: string | undefined = undefined
): string =>
  `${resolveSharedProjectDbPath(repoRoot, storePath)}.ops-conductor.json`;

const readRawConductorLease = (
  leasePath: string
): OpsConductorLeaseRecord | undefined => {
  try {
    if (!existsSync(leasePath)) {
      return undefined;
    }
    const raw = JSON.parse(readFileSync(leasePath, "utf8")) as Record<
      string,
      unknown
    >;
    const pid = Number(raw["pid"] ?? 0);
    const port = Number(raw["port"] ?? 0);
    const acquiredAtMs = Number(raw["acquiredAtMs"] ?? 0);
    const renewedAtMs = Number(raw["renewedAtMs"] ?? 0);
    const expiresAtMs = Number(raw["expiresAtMs"] ?? 0);
    const worktree = String(raw["worktree"] ?? "");
    if (!Number.isInteger(pid) || pid <= 0) {
      return undefined;
    }
    return { acquiredAtMs, expiresAtMs, pid, port, renewedAtMs, worktree };
  } catch (readErr) {
    return undefined;
  }
};

/** Reads the current Mission Control active-conductor lease status without mutating it. */
export const readOpsConductorStatus = (
  repoRoot: string,
  storePath: string | undefined = undefined,
  selfPid: number = process.pid,
  nowMs: number = Date.now()
): OpsConductorStatus => {
  const leasePath = resolveOpsConductorLeasePath(repoRoot, storePath);
  const rec = readRawConductorLease(leasePath);
  if (rec === undefined) {
    return {
      expiresAtMs: 0,
      isConductor: false,
      leasePath,
      ownerAlive: false,
      ownerPid: 0,
      ownerPort: 0,
      ownerWorktree: "",
      tookOver: false,
    };
  }
  const alive = isLocalPidAlive(rec.pid);
  const unexpired = nowMs < rec.expiresAtMs;
  return {
    expiresAtMs: rec.expiresAtMs,
    isConductor: rec.pid === selfPid && unexpired,
    leasePath,
    ownerAlive: alive,
    ownerPid: rec.pid,
    ownerPort: rec.port,
    ownerWorktree: rec.worktree,
    tookOver: false,
  };
};

/** Attempts to acquire or renew the single-active-conductor PID+TTL lease using canAcquireConductorLease; falls back cleanly to passive mirror status when another live Mission Control holds an unexpired lease. */
export const tryAcquireOrRenewOpsConductor = (
  repoRoot: string,
  storePath: string | undefined = undefined,
  selfPid: number = process.pid,
  port = 3040,
  forceTake = false,
  nowMs: number = Date.now(),
  ttlMs: number = DEFAULT_CONDUCTOR_TTL_MS
): OpsConductorStatus => {
  const leasePath = resolveOpsConductorLeasePath(repoRoot, storePath);
  const existing = readRawConductorLease(leasePath);
  const ownerPid = existing === undefined ? 0 : existing.pid;
  const ownerAlive = ownerPid > 0 && isLocalPidAlive(ownerPid);
  const expiresAtMs = existing === undefined ? 0 : existing.expiresAtMs;
  if (
    !canAcquireConductorLease(
      ownerPid,
      ownerAlive,
      nowMs,
      expiresAtMs,
      selfPid,
      forceTake
    )
  ) {
    return {
      expiresAtMs,
      isConductor: false,
      leasePath,
      ownerAlive,
      ownerPid,
      ownerPort: existing === undefined ? 0 : existing.port,
      ownerWorktree: existing === undefined ? "" : existing.worktree,
      tookOver: false,
    };
  }
  const nextExp = nowMs + (ttlMs > 1000 ? ttlMs : DEFAULT_CONDUCTOR_TTL_MS);
  const worktreeName = basename(repoRoot);
  const tookOver = ownerPid > 0 && ownerPid !== selfPid;
  const nextRec = {
    acquiredAtMs:
      existing !== undefined && ownerPid === selfPid
        ? existing.acquiredAtMs
        : nowMs,
    expiresAtMs: nextExp,
    pid: selfPid,
    port,
    renewedAtMs: nowMs,
    worktree: worktreeName,
  };
  try {
    mkdirSync(dirname(leasePath), { recursive: true });
    const tmp = `${leasePath}.tmp-${selfPid}`;
    writeFileSync(tmp, `${JSON.stringify(nextRec, null, 2)}\n`, "utf8");
    renameSync(tmp, leasePath);
  } catch (wrErr) {
    return {
      expiresAtMs,
      isConductor: false,
      leasePath,
      ownerAlive,
      ownerPid,
      ownerPort: existing === undefined ? 0 : existing.port,
      ownerWorktree: existing === undefined ? "" : existing.worktree,
      tookOver: false,
    };
  }
  return {
    expiresAtMs: nextExp,
    isConductor: true,
    leasePath,
    ownerAlive: true,
    ownerPid: selfPid,
    ownerPort: port,
    ownerWorktree: worktreeName,
    tookOver,
  };
};

/** Releases the Mission Control active-conductor lease file iff it is still owned by selfPid. */
export const releaseOpsConductorLease = (
  repoRoot: string,
  storePath: string | undefined = undefined,
  selfPid: number = process.pid
): boolean => {
  try {
    const leasePath = resolveOpsConductorLeasePath(repoRoot, storePath);
    const rec = readRawConductorLease(leasePath);
    if (rec === undefined || rec.pid !== selfPid) {
      return false;
    }
    unlinkSync(leasePath);
    return true;
  } catch (relErr) {
    return false;
  }
};

/** Resolves the shared cross-worktree self-improvement evaluation history JSON path next to the shared Project DB. */
export const resolveOpsEvalHistoryPath = (
  repoRoot: string,
  storePath: string | undefined = undefined
): string =>
  join(
    dirname(resolveSharedProjectDbPath(repoRoot, storePath)),
    "lion-self-eval-history.json"
  );

const readOpsEvalEntries = (histPath: string): readonly OpsSelfEvalEntry[] => {
  try {
    if (!existsSync(histPath)) {
      return [];
    }
    const parsed = JSON.parse(readFileSync(histPath, "utf8"));
    if (Array.isArray(parsed)) {
      return parsed as readonly OpsSelfEvalEntry[];
    }
    return [];
  } catch (eErr) {
    return [];
  }
};

/** Loads recent self-improvement evaluation runs and regression counts for Mission Control telemetry. */
export const loadOpsEvalStatus = (
  repoRoot: string,
  storePath: string | undefined = undefined
): OpsSelfEvalStatus => {
  const entries = readOpsEvalEntries(
    resolveOpsEvalHistoryPath(repoRoot, storePath)
  );
  const len = entries.length;
  const latest = len > 0 ? entries[len - 1] : undefined;
  const previous = len > 1 ? entries[len - 2] : undefined;
  const regCount = entries.filter(
    (e: OpsSelfEvalEntry) => e.regressionDetected
  ).length;
  return { latest, previous, regressionsDetected: regCount, totalRuns: len };
};

/** Derives a non-negative integer failed-task count from an explicit count or from taskCount and passRate in basis points. */
const inferEntryFailedCount = (
  taskCount: number,
  passBps: number,
  explicitFailed: number | undefined
): number => {
  if (explicitFailed !== undefined && Number.isFinite(explicitFailed)) {
    return Math.max(0, Math.round(explicitFailed));
  }
  if (taskCount <= 0) {
    return 0;
  }
  const clampedPass = Math.min(10_000, Math.max(0, passBps));
  return Math.max(0, Math.round((taskCount * (10_000 - clampedPass)) / 10_000));
};

/** Filters positive-sample self-eval entries and collapses adjacent stagnant runs with identical procTaskCount so unchanged eval ticks never dilute the rolling baseline window. */
const dedupeProcEntriesByTaskCount = (
  entries: readonly OpsSelfEvalEntry[]
): readonly OpsSelfEvalEntry[] => {
  const out = [] as OpsSelfEvalEntry[];
  for (const e of entries) {
    if (e.procTaskCount > 0 && e.procPassBps > 0) {
      const len = out.length;
      const last = len > 0 ? out[len - 1] : undefined;
      if (last !== undefined && last.procTaskCount === e.procTaskCount) {
        out[len - 1] = e;
      } else {
        out.push(e);
      }
    }
  }
  return out;
};

/** Computes rolling-window proc-eval baseline bps, new-failure delta, and consecutive degraded check streak across recent distinct positive-sample history entries. */
const summarizeProcEvalWindow = (
  entries: readonly OpsSelfEvalEntry[],
  procTaskCount: number,
  procPassBps: number,
  toleranceBps: number,
  explicitFailedCount: number | undefined
): {
  readonly consecutiveDrops: number;
  readonly currFailedCount: number;
  readonly droppedFromPrev: boolean;
  readonly newFailures: number;
  readonly rollingBaselineBps: number;
} => {
  const currFailedCount = inferEntryFailedCount(
    procTaskCount,
    procPassBps,
    explicitFailedCount
  );
  const priorProc = dedupeProcEntriesByTaskCount(entries);
  if (procTaskCount <= 0 || priorProc.length === 0) {
    return {
      consecutiveDrops: 0,
      currFailedCount,
      droppedFromPrev: false,
      newFailures: 0,
      rollingBaselineBps: 0,
    };
  }
  const prevProc = priorProc[priorProc.length - 1];
  if (prevProc === undefined || procTaskCount < prevProc.procTaskCount) {
    return {
      consecutiveDrops: 0,
      currFailedCount,
      droppedFromPrev: false,
      newFailures: 0,
      rollingBaselineBps: 0,
    };
  }
  const win = priorProc.slice(0 - DEFAULT_PROC_EVAL_WINDOW_SIZE);
  let sumBps = 0;
  for (const w of win) {
    sumBps += w.procPassBps;
  }
  const rollingBaselineBps = computeRollingBaselineBps(sumBps, win.length);
  const prevFailedCount = inferEntryFailedCount(
    prevProc.procTaskCount,
    prevProc.procPassBps,
    prevProc.procFailedCount
  );
  const newFailures = Math.max(0, currFailedCount - prevFailedCount);
  const prevDrops = prevProc.procConsecutiveDrops ?? 0;
  if (procTaskCount === prevProc.procTaskCount && newFailures === 0) {
    return {
      consecutiveDrops: prevDrops,
      currFailedCount,
      droppedFromPrev: false,
      newFailures: 0,
      rollingBaselineBps,
    };
  }
  const droppedFromPrev = procPassBps < prevProc.procPassBps;
  const droppedNow =
    droppedFromPrev &&
    detectEvalRegression(rollingBaselineBps, procPassBps, toleranceBps);
  const consecutiveDrops = droppedNow
    ? newFailures > 0
      ? prevDrops + 1
      : prevDrops
    : 0;
  return {
    consecutiveDrops,
    currFailedCount,
    droppedFromPrev,
    newFailures,
    rollingBaselineBps,
  };
};

/** Records one self-eval measurement, checks single-run Pareto quality regressions via detectEvalRegression and rolling-window/multi-failure proc-eval regressions via detectProcEvalRegression, and auto-enqueues a deduplicated fix-eval-regression-<shortSha> task on regression. */
export const recordAndCheckOpsSelfEval = async (
  repoRoot: string,
  storePath: string | undefined,
  headSha: string,
  healthPct: number,
  procPassPct: number,
  procTaskCount = 0,
  toleranceBps: number = DEFAULT_SELF_EVAL_TOLERANCE_BPS,
  enqueueFix = true,
  procFailedCount: number | undefined = undefined
): Promise<OpsSelfEvalEntry> => {
  const histPath = resolveOpsEvalHistoryPath(repoRoot, storePath);
  const entries = [...readOpsEvalEntries(histPath)];
  const healthBps = Math.round(healthPct * 100);
  const procPassBps = Math.round(procPassPct * 100);
  const positiveHealthEntries = entries.filter(
    (e: OpsSelfEvalEntry) => e.healthBps > 0
  );
  const prevHealthEntry =
    positiveHealthEntries.length > 0
      ? positiveHealthEntries[positiveHealthEntries.length - 1]
      : undefined;
  const prevHealthBps =
    prevHealthEntry === undefined ? 0 : prevHealthEntry.healthBps;
  const procWindow = summarizeProcEvalWindow(
    entries,
    procTaskCount,
    procPassBps,
    toleranceBps,
    procFailedCount
  );
  const healthReg =
    healthBps > 0 &&
    detectEvalRegression(prevHealthBps, healthBps, toleranceBps);
  const procReg =
    procTaskCount > 0 &&
    procWindow.droppedFromPrev &&
    detectProcEvalRegression(
      procWindow.rollingBaselineBps,
      procPassBps,
      toleranceBps,
      procWindow.newFailures,
      DEFAULT_PROC_EVAL_MIN_NEW_FAILURES,
      procWindow.consecutiveDrops,
      DEFAULT_PROC_EVAL_MIN_CONSECUTIVE_DROPS
    );
  const regressionDetected = healthReg || procReg;
  const reasons = [] as string[];
  if (healthReg) {
    reasons.push(
      `Pareto health dropped ${(prevHealthEntry === undefined ? 0 : prevHealthEntry.healthPct).toFixed(2)}% -> ${healthPct.toFixed(2)}%`
    );
  }
  if (procReg) {
    reasons.push(
      `proc-eval pass rate dropped ${(procWindow.rollingBaselineBps / 100).toFixed(1)}% -> ${procPassPct.toFixed(1)}% (+${procWindow.newFailures} failures, streak=${procWindow.consecutiveDrops})`
    );
  }
  const regressionSummary = regressionDetected
    ? reasons.join("; ")
    : "No regression detected";
  let enqueuedTaskId: string | undefined;
  if (regressionDetected && enqueueFix) {
    try {
      const shortSha = (headSha.length > 0 ? headSha : "head").slice(0, 8);
      const taskId = `fix-eval-regression-${shortSha}`;
      const title = `Investigate and fix self-eval regression at ${shortSha}: ${regressionSummary} [scope:write:packages/metrics]`;
      await withSharedQueueRetry(
        repoRoot,
        storePath,
        async (h: SharedQueueSessionHandle) => {
          const allTasks = await queryRows(h.session, [
            "query",
            ["work/task", "?id", "?_t", "?_m", "?st", "?_ts"],
          ]);
          const existing = allTasks.filter((r: Record<string, unknown>) => {
            const rid = String(r["id"] ?? "");
            const rst = String(r["st"] ?? "");
            return (
              rid === taskId ||
              (rid.startsWith("fix-eval-regression-") && rst !== "done")
            );
          });
          if (existing.length === 0) {
            await enqueueWorkTask(h.session, {
              id: taskId,
              magnitude: "M",
              provenance: {
                enqueuedBy: "ops-self-eval-conductor",
                goalId: "aligned-autonomy-100",
                originKind: "self_eval",
                originRef: headSha,
                rationale: title,
              },
              title,
            });
            enqueuedTaskId = taskId;
          }
        }
      );
    } catch (enqErr) {
      undefined;
    }
  }
  const entry = {
    checkedAt: new Date().toISOString(),
    enqueuedTaskId,
    headSha,
    healthBps,
    healthPct,
    procConsecutiveDrops: procWindow.consecutiveDrops,
    procFailedCount: procWindow.currFailedCount,
    procNewFailures: procWindow.newFailures,
    procPassBps,
    procPassPct,
    procRollingBaselineBps: procWindow.rollingBaselineBps,
    procTaskCount,
    regressionDetected,
    regressionSummary,
  };
  entries.push(entry);
  const trimmed = entries.length > 30 ? entries.slice(-30) : entries;
  try {
    mkdirSync(dirname(histPath), { recursive: true });
    const tmp = `${histPath}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(trimmed, null, 2)}\n`, "utf8");
    renameSync(tmp, histPath);
  } catch (saveErr) {
    undefined;
  }
  return entry;
};

const runJsonSubprocess = async (
  repoRoot: string,
  args: readonly string[],
  timeoutMs = 120_000
): Promise<Record<string, unknown> | undefined> => {
  return new Promise<Record<string, unknown> | undefined>((resolve) => {
    let settled = false;
    let stdout = "";
    const child = spawn("bun", [...args], {
      cwd: repoRoot,
      env: cleanGitEnv(),
      stdio: ["ignore", "pipe", "ignore"],
    });
    const finish = (val: Record<string, unknown> | undefined) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    const timer = setTimeout(() => {
      try {
        child.kill("SIGTERM");
      } catch (kErr) {
        undefined;
      }
      finish(undefined);
    }, timeoutMs);
    if (child.stdout !== null) {
      child.stdout.on("data", (c: Buffer) => {
        stdout = `${stdout}${c.toString("utf8")}`;
      });
    }
    child.on("error", () => {
      clearTimeout(timer);
      finish(undefined);
    });
    return child.on("close", (code: number | null) => {
      clearTimeout(timer);
      if (code !== 0) {
        finish(undefined);
        return;
      }
      try {
        const idx = stdout.indexOf("{");
        if (idx < 0) {
          finish(undefined);
          return;
        }
        finish(JSON.parse(stdout.slice(idx)) as Record<string, unknown>);
      } catch (pErr) {
        finish(undefined);
      }
    });
  });
};

/** Runs deterministic zero-API quality and proc-eval --from-db checks in non-blocking subprocesses, records the history entry, and auto-enqueues a regression fix task when metrics drop beyond tolerance. */
export const runOpsSelfEvalCycle = async (
  repoRoot: string,
  storePath: string | undefined = undefined,
  toleranceBps: number = DEFAULT_SELF_EVAL_TOLERANCE_BPS
): Promise<OpsSelfEvalEntry> => {
  const headRes = gitExec(repoRoot, ["rev-parse", "HEAD"]);
  const headSha = headRes.ok ? headRes.stdout : "unknown";
  const qJson = await runJsonSubprocess(
    repoRoot,
    ["run", "packages/metrics/quality.ts", "--json"],
    180_000
  );
  const rawHealth =
    qJson === undefined ? 0 : Number(qJson["unifiedHealth"] ?? 0);
  const healthPct = Number.isFinite(rawHealth)
    ? rawHealth <= 1
      ? rawHealth * 100
      : rawHealth
    : 0;
  const peArgs = buildOpsSelfEvalProcEvalArgs(storePath);
  const peJson = await runJsonSubprocess(repoRoot, peArgs, 90_000);
  const peSum =
    peJson !== undefined &&
    typeof peJson["summary"] === "object" &&
    peJson["summary"] !== null
      ? (peJson["summary"] as Record<string, unknown>)
      : peJson;
  const rawPass = peSum === undefined ? 0 : Number(peSum["passRate"] ?? 0);
  const procTaskCount =
    peSum === undefined ? 0 : Number(peSum["taskCount"] ?? 0);
  const procPassPct = Number.isFinite(rawPass)
    ? rawPass <= 1
      ? rawPass * 100
      : rawPass
    : 0;
  const rawTasks =
    peSum !== undefined && Array.isArray(peSum["tasks"])
      ? (peSum["tasks"] as readonly Record<string, unknown>[])
      : undefined;
  const procFailedCount =
    rawTasks === undefined
      ? undefined
      : rawTasks.filter((t: Record<string, unknown>) => t["passed"] !== true)
          .length;
  const entry = await recordAndCheckOpsSelfEval(
    repoRoot,
    storePath,
    headSha,
    healthPct,
    procPassPct,
    procTaskCount,
    toleranceBps,
    true,
    procFailedCount
  );
  const ceilRes = await checkPolicyCeilingHeadroom(
    repoRoot,
    storePath,
    DEFAULT_CEILING_SPLIT_THRESHOLD_BPS,
    true
  );
  const alignRes = await checkAlignmentEvalHealth(
    repoRoot,
    storePath,
    headSha,
    DEFAULT_ALIGNMENT_EVAL_MIN_VERDICTS,
    DEFAULT_ALIGNMENT_EVAL_THRESHOLD_PCT,
    true
  );
  const enriched = {
    ...entry,
    alignmentRegressed: alignRes.alignmentRegressed,
    alignmentScorePct: alignRes.alignmentScorePct,
    alignmentVerdicts: alignRes.alignmentVerdicts,
    ceilingWarningCount: ceilRes.warningCount,
    enqueuedAlignmentTaskId: alignRes.enqueuedAlignmentTaskId,
    enqueuedCeilingTaskId: ceilRes.enqueuedTaskId,
    firstPassQaPct: alignRes.firstPassQaPct,
    proposedPrinciplesCount: alignRes.proposedPrinciplesCount,
    regressionDetected: entry.regressionDetected || alignRes.alignmentRegressed,
    regressionSummary:
      !entry.regressionDetected && alignRes.alignmentRegressed
        ? `Intent Alignment / First-Pass QA regression (alignment=${alignRes.alignmentScorePct ?? -1}%, firstPassQa=${alignRes.firstPassQaPct ?? -1}%)`
        : entry.regressionSummary,
    tightestCeilingSubject: ceilRes.tightestSubject,
    tightestCeilingUsedPct:
      ceilRes.tightestUsedPctBps > 0
        ? ceilRes.tightestUsedPctBps / 100
        : undefined,
  };
  try {
    const histPath = resolveOpsEvalHistoryPath(repoRoot, storePath);
    const prevEntries = [...readOpsEvalEntries(histPath)];
    if (prevEntries.length > 0) {
      prevEntries[prevEntries.length - 1] = enriched;
      const tmp = `${histPath}.tmp-${process.pid}`;
      writeFileSync(tmp, `${JSON.stringify(prevEntries, null, 2)}\n`, "utf8");
      renameSync(tmp, histPath);
    }
  } catch (_pErr) {
    undefined;
  }
  return enriched;
};

/** Evaluates whether Mission Control should launch a change-gated self-improvement eval cycle on the current tick. */
export const shouldLaunchOpsScheduledSelfEval = (
  repoRoot: string,
  selfEvalIntervalMin: number | undefined,
  lastSelfEvalAtMs: number | undefined,
  lastSelfEvalHeadSha: string | undefined,
  tickNowMs: number,
  inFlight: boolean
): boolean => {
  if (inFlight || !existsSync(join(repoRoot, "package.json"))) {
    return false;
  }
  const ivMin = selfEvalIntervalMin ?? 60;
  const curHead = gitExec(repoRoot, ["rev-parse", "HEAD"]).stdout;
  const lastAt = lastSelfEvalAtMs ?? 0;
  const elapsedMs = lastAt === 0 ? 0 : tickNowMs - lastAt;
  return shouldRunScheduledSelfEval(
    ivMin,
    0,
    curHead.length > 0 && curHead !== (lastSelfEvalHeadSha ?? ""),
    elapsedMs
  );
};

/** Formats a concise operator toast notification for a completed self-improvement evaluation entry. */
export const formatOpsSelfEvalToast = (
  ev: OpsSelfEvalEntry
): { readonly message: string; readonly tone: "ok" | "warn" } => {
  return {
    message: ev.regressionDetected
      ? `Self-eval regression detected: ${ev.regressionSummary}`
      : `Self-eval healthy: quality=${ev.healthPct.toFixed(1)}% proc=${ev.procPassPct.toFixed(1)}%`,
    tone: ev.regressionDetected ? "warn" : "ok",
  };
};

/** Resolves the sibling compaction telemetry metadata file path for the shared Project DB. */
export const resolveOpsCompactMetaPath = (
  repoRoot: string,
  storePath: string | undefined = undefined
): string => {
  return `${resolveSharedProjectDbPath(repoRoot, storePath)}.compact.json`;
};

/** Reads lightweight on-disk SQLite size, WAL size, compaction history, and uncompacted revision delta for Mission Control DB health monitoring. */
export const readOpsDbHealth = (
  repoRoot: string,
  storePath: string | undefined = undefined,
  currentRevision = 0
): OpsDbHealth => {
  const targetPath = resolveSharedProjectDbPath(repoRoot, storePath);
  const walPath = `${targetPath}-wal`;
  const dbBytes = existsSync(targetPath) ? statSync(targetPath).size : 0;
  const walBytes = existsSync(walPath) ? statSync(walPath).size : 0;
  const metaPath = resolveOpsCompactMetaPath(repoRoot, storePath);
  let lastCompactedAt: string | undefined;
  let lastCompactedAtMs = 0;
  let lastCompactedRevision = 0;
  let lastSavedBytes = 0;
  if (existsSync(metaPath)) {
    try {
      const parsed = JSON.parse(readFileSync(metaPath, "utf8")) as Record<
        string,
        unknown
      >;
      if (typeof parsed["lastCompactedAt"] === "string") {
        lastCompactedAt = String(parsed["lastCompactedAt"]);
      }
      lastCompactedAtMs = Number(parsed["lastCompactedAtMs"] ?? 0);
      lastCompactedRevision = Number(parsed["lastCompactedRevision"] ?? 0);
      lastSavedBytes = Number(parsed["lastSavedBytes"] ?? 0);
    } catch (_mErr) {
      undefined;
    }
  }
  const uncompactedRevisions =
    currentRevision > lastCompactedRevision
      ? currentRevision - lastCompactedRevision
      : 0;
  const needsCompact = shouldAutoCompactSharedDb(
    dbBytes + walBytes,
    DEFAULT_DB_COMPACT_THRESHOLD_BYTES,
    uncompactedRevisions,
    DEFAULT_DB_COMPACT_REV_THRESHOLD,
    0,
    DEFAULT_DB_COMPACT_COOLDOWN_MS,
    DEFAULT_DB_COMPACT_COOLDOWN_MS
  );
  return {
    currentRevision,
    dbBytes,
    lastCompactedAt,
    lastCompactedAtMs,
    lastCompactedRevision,
    lastSavedBytes,
    needsCompact,
    storePath: targetPath,
    uncompactedRevisions,
    walBytes,
  };
};

/** Evaluates whether the active Mission Control Conductor should launch lock-coordinated SQLite compaction + VACUUM on the current tick. */
export const shouldLaunchOpsAutoCompaction = (
  repoRoot: string,
  storePath: string | undefined,
  currentRevision: number,
  runningWrites: number,
  tickNowMs: number,
  inFlight: boolean
): boolean => {
  if (inFlight) {
    return false;
  }
  const health = readOpsDbHealth(repoRoot, storePath, currentRevision);
  const elapsedMs =
    health.lastCompactedAtMs === 0
      ? DEFAULT_DB_COMPACT_COOLDOWN_MS
      : tickNowMs - health.lastCompactedAtMs;
  return shouldAutoCompactSharedDb(
    health.dbBytes + health.walBytes,
    DEFAULT_DB_COMPACT_THRESHOLD_BYTES,
    health.uncompactedRevisions,
    DEFAULT_DB_COMPACT_REV_THRESHOLD,
    runningWrites,
    elapsedMs,
    DEFAULT_DB_COMPACT_COOLDOWN_MS
  );
};

/** Runs lock-coordinated compactSharedQueue + VACUUM and persists compaction savings telemetry atomically for Mission Control. */
export const runOpsScheduledCompaction = async (
  repoRoot: string,
  storePath: string | undefined = undefined
): Promise<{
  readonly afterBytes: number;
  readonly beforeBytes: number;
  readonly checkpointRevision: number;
  readonly deletedObjects: number;
  readonly savedBytes: number;
  readonly storePath: string;
}> => {
  const res = await compactSharedQueue(repoRoot, storePath);
  const savedBytes =
    res.beforeBytes > res.afterBytes ? res.beforeBytes - res.afterBytes : 0;
  const deletedObjects =
    res.deletedBlocks + res.deletedManifests + res.deletedWalObjects;
  const metaPath = resolveOpsCompactMetaPath(repoRoot, storePath);
  const tmpPath = `${metaPath}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(
      tmpPath,
      `${JSON.stringify({ afterBytes: res.afterBytes, beforeBytes: res.beforeBytes, lastCompactedAt: new Date().toISOString(), lastCompactedAtMs: Date.now(), lastCompactedRevision: res.checkpointRevision, lastSavedBytes: savedBytes }, null, 2)}\n`,
      "utf8"
    );
    renameSync(tmpPath, metaPath);
  } catch (_wErr) {
    undefined;
  }
  return {
    afterBytes: res.afterBytes,
    beforeBytes: res.beforeBytes,
    checkpointRevision: res.checkpointRevision,
    deletedObjects,
    savedBytes,
    storePath: res.storePath,
  };
};

/** Parses bun run policy --budget table lines and extracts actionable tooling-file and legacy-file entries with integer usedPctBps (e.g. 98.7% -> 9870). */
export const parsePolicyBudgetTightFiles = (
  budgetOutput: string
): readonly OpsCeilingBudgetEntry[] => {
  const out = [] as OpsCeilingBudgetEntry[];
  for (const line of budgetOutput.split("\n")) {
    const m =
      /^(\S+)\s+(tooling-file|legacy-file)\s+(\d+)\s*\/\s*(\d+)\s+(\d+)\s+(\d+(?:\.\d+)?)%$/.exec(
        line.trim()
      );
    if (m !== null && m[1] !== undefined) {
      out.push({
        actual: Number(m[3]),
        ceiling: Number(m[4]),
        kind: String(m[2]),
        subject: String(m[1]),
        usedPctBps: Math.round(Number(m[6]) * 100),
      });
    }
  }
  out.sort((a, b) => b.usedPctBps - a.usedPctBps);
  return out;
};

/** Runs a non-blocking bun CLI command and resolves its stdout text (or empty string on failure/timeout). */
const runTextSubprocess = async (
  repoRoot: string,
  args: readonly string[],
  timeoutMs: number
): Promise<string> => {
  return new Promise((resolve) => {
    const child = spawn("bun", [...args], {
      cwd: repoRoot,
      env: cleanGitEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks = [] as string[];
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (txt: string) => {
      if (!settled) {
        settled = true;
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        resolve(txt);
      }
    };
    timer = setTimeout(() => {
      child.kill("SIGTERM");
      return finish("");
    }, timeoutMs);
    if (child.stdout !== null) {
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (ch: string) => chunks.push(ch));
    }
    child.on("error", () => finish(""));
    return child.on("close", (code: number | null) =>
      finish(code === 0 ? chunks.join("") : "")
    );
  });
};

/** Inspects bun run policy --budget for tooling/legacy files at or above thresholdBps (default 98.0%) and proactively enqueues at most one deduplicated fix-ceiling-* modularization work/task. */
export const checkPolicyCeilingHeadroom = async (
  repoRoot: string,
  storePath: string | undefined = undefined,
  thresholdBps: number = DEFAULT_CEILING_SPLIT_THRESHOLD_BPS,
  autoEnqueue = true,
  budgetOutputOverride: string | undefined = undefined
): Promise<OpsCeilingCheckResult> => {
  const rawOut =
    budgetOutputOverride === undefined
      ? await runTextSubprocess(repoRoot, ["run", "policy", "--budget"], 60_000)
      : budgetOutputOverride;
  const entries = parsePolicyBudgetTightFiles(rawOut);
  const hot = entries.filter((e) => e.usedPctBps >= thresholdBps);
  const top = hot[0];
  let enqueuedTaskId: string | undefined;
  if (autoEnqueue && top !== undefined) {
    try {
      await withSharedQueueRetry(
        repoRoot,
        storePath,
        async (h: SharedQueueSessionHandle) => {
          const existing = await queryRows(h.session, [
            "query",
            ["work/task", "?id", "?_t", "?_m", "?st", "?_ts"],
          ]);
          const openIds = new Set() as Set<string>;
          for (const r of existing) {
            const rst = String(r["st"] ?? "");
            if (rst === "open" || rst === "claimed" || rst === "merging") {
              openIds.add(String(r["id"] ?? ""));
            }
          }
          for (const item of hot) {
            const base = item.subject
              .toLowerCase()
              .replace(/^packages\/[^/]+\/src\/(?:tests\/)?/, "")
              .replace(/[^a-z0-9]+/g, "-");
            const slug = base.replace(/^-+|-+$/g, "").slice(0, 36);
            const tid = `fix-ceiling-${slug}`;
            const hasOpen = openIds.has(tid);
            if (
              shouldEnqueueCeilingSplitTask(
                item.usedPctBps,
                thresholdBps,
                hasOpen
              )
            ) {
              const pctStr = (item.usedPctBps / 100).toFixed(1);
              await enqueueWorkTask(h.session, {
                createdAtMs: Date.now(),
                id: tid,
                magnitude: "M",
                provenance: {
                  enqueuedBy: "ops-ceiling-conductor",
                  goalId: "zero-agent-friction",
                  originKind: "policy_ceiling",
                  originRef: item.subject,
                  rationale: `Proactive modular split before ceiling breach: ${item.subject} at ${pctStr}%`,
                },
                title: `Proactively split ${item.subject} (${item.actual}/${item.ceiling} lines, ${pctStr}% ceiling) into cohesive helper module`,
              });
              enqueuedTaskId = tid;
              break;
            }
          }
        }
      );
    } catch (_cqErr) {
      undefined;
    }
  }
  return {
    enqueuedTaskId,
    tightestSubject: top === undefined ? undefined : top.subject,
    tightestUsedPctBps: top === undefined ? 0 : top.usedPctBps,
    warningCount: hot.length,
  };
};

/** Formats a concise operator notice summarizing shared SQLite compaction byte savings and GCd objects. */
export const formatOpsCompactDbMessage = (res: {
  readonly afterBytes: number;
  readonly beforeBytes: number;
  readonly deletedObjects: number;
}): string => {
  return `Compacted shared DB: ${(res.beforeBytes / 1_048_576).toFixed(1)} MB -> ${(res.afterBytes / 1_048_576).toFixed(1)} MB (GCd ${res.deletedObjects} objects)`;
};

/** Chooses whether scheduled research should run research-scout harvest (when inbox is empty and uncovered frontier niches remain under charter budget caps) or research-runner execute. */
export const decideOpsScheduledResearchSpawn = (
  queuedInbox: number,
  uncoveredNiches: number,
  runningResearch: number,
  spentTodayCents: number,
  dailyCapCents: number,
  spentWeekCents: number,
  weeklyCapCents: number,
  researchRunner: string,
  researchModel: string,
  harvestAgeMs = -1,
  pendingInboxLeadId: string | undefined = undefined
): {
  readonly args: readonly string[];
  readonly kind: "research" | "scout";
} => {
  if (
    shouldAutoHarvestResearchInbox(
      queuedInbox,
      uncoveredNiches,
      runningResearch,
      spentTodayCents,
      dailyCapCents,
      spentWeekCents,
      weeklyCapCents
    ) &&
    isResearchHarvestStale(harvestAgeMs, DEFAULT_HARVEST_FRESHNESS_MS)
  ) {
    return {
      args: [
        "run",
        "packages/metrics/research-scout.ts",
        "harvest",
        "--limit",
        "5",
      ],
      kind: "scout",
    };
  }
  const execArgs = [
    "run",
    "packages/metrics/research-runner.ts",
    "execute",
    "--runner",
    researchRunner,
    "--model",
    researchModel,
  ];
  if (pendingInboxLeadId !== undefined && pendingInboxLeadId.length > 0) {
    execArgs.push("--lead-id", pendingInboxLeadId);
  }
  return { args: execArgs, kind: "research" };
};

/** Reads the 9x6 MAP-Elites research frontier taxonomy matrix from research/frontier/taxonomy.json. */
export const readFrontierMatrix = (repoRoot: string): OpsFrontierSummary => {
  const taxPath = join(repoRoot, "research/frontier/taxonomy.json");
  const domains = [] as string[];
  const levels = [] as string[];
  const countsMap = new Map<string, number>();
  if (existsSync(taxPath)) {
    try {
      const tax = JSON.parse(readFileSync(taxPath, "utf8")) as unknown[];
      for (const form of tax) {
        if (!Array.isArray(form) || form[0] !== "fact") {
          continue;
        }
        for (const atom of form.slice(1)) {
          if (!Array.isArray(atom)) {
            continue;
          }
          const rel = atom[0];
          if (rel === "research_domain") {
            const d = String(atom[1]);
            if (!domains.includes(d)) {
              domains.push(d);
            }
          }
          if (rel === "abstraction_level") {
            const lv = String(atom[1]);
            if (!levels.includes(lv)) {
              levels.push(lv);
            }
          }
          if (rel === "explored_run") {
            const k = `${String(atom[2])}::${String(atom[3])}`;
            countsMap.set(k, (countsMap.get(k) ?? 0) + 1);
          }
        }
      }
    } catch (taxErr) {
      undefined;
    }
  }
  const rows = [] as OpsFrontierMatrixRow[];
  let coveredNiches = 0;
  for (const d of domains) {
    const counts = {} as Record<string, number>;
    const tones = {} as Record<string, OpsTone>;
    let total = 0;
    for (const lv of levels) {
      const c = countsMap.get(`${d}::${lv}`) ?? 0;
      counts[lv] = c;
      tones[lv] = frontierCellTone(c);
      total += c;
      if (c > 0) {
        coveredNiches += 1;
      }
    }
    rows.push({ counts, domain: d, tones, total });
  }
  const totalNiches = domains.length * levels.length;
  return {
    coveredNiches,
    domains,
    levels,
    rows,
    totalNiches,
    uncoveredNiches: totalNiches - coveredNiches,
  };
};

/** Evaluates real Project DB Intent Alignment and First-Pass Live QA trends using detectAlignmentEvalRegression (strictly gated on minVerdicts so unmeasured states never alarm) and enqueues at most one deduplicated fix-alignment-regression-<shortSha> task on regression. */
export const checkAlignmentEvalHealth = async (
  repoRoot: string,
  storePath: string | undefined = undefined,
  headSha = "",
  minVerdicts: number = DEFAULT_ALIGNMENT_EVAL_MIN_VERDICTS,
  thresholdPct: number = DEFAULT_ALIGNMENT_EVAL_THRESHOLD_PCT,
  autoEnqueue = true
): Promise<{
  readonly alignmentRegressed: boolean;
  readonly alignmentScorePct: number | null;
  readonly alignmentVerdicts: number;
  readonly enqueuedAlignmentTaskId?: string | undefined;
  readonly firstPassQaPct: number | null;
  readonly proposedPrinciplesCount: number;
}> => {
  let alignmentScorePct: number | null = null;
  let firstPassQaPct: number | null = null;
  let alignmentVerdicts = 0;
  let qaReviewCount = 0;
  let proposedPrinciplesCount = 0;
  let alignmentRegressed = false;
  let enqueuedAlignmentTaskId: string | undefined;
  try {
    await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (h: SharedQueueSessionHandle) => {
        const tRows = await queryRows(h.session, [
          "query",
          ["work/task", "?id", "?title", "?_m", "?st", "?_ts"],
        ]);
        const tasks = tRows.map((r: Record<string, unknown>) => ({
          id: String(r["id"] ?? ""),
          status: String(r["st"] ?? "open"),
          title: String(r["title"] ?? ""),
        }));
        const briefs = h.session.database.relations.has("work/brief")
          ? await queryWorkBriefs(h.session)
          : [];
        const cDecs = h.session.database.relations.has(
          "work/child_approval_decision"
        )
          ? await queryChildApprovalDecisions(h.session)
          : [];
        const snap = await collectOpsAlignmentSnapshot(
          h.session,
          tasks,
          briefs,
          cDecs,
          repoRoot
        );
        alignmentScorePct = snap.intentAlignmentPct;
        firstPassQaPct = snap.firstPassQaPct;
        alignmentVerdicts = snap.ratedDecisions;
        qaReviewCount = snap.qaReviewCount ?? snap.recentReviews.length;
        proposedPrinciplesCount = snap.proposedPrinciplesCount;
        const alignNum = alignmentScorePct === null ? -1 : alignmentScorePct;
        const fpNum = firstPassQaPct === null ? -1 : firstPassQaPct;
        alignmentRegressed = detectAlignmentEvalRegression(
          alignNum,
          fpNum,
          alignmentVerdicts,
          qaReviewCount,
          minVerdicts,
          thresholdPct
        );
        if (alignmentRegressed && autoEnqueue) {
          const shortSha = (headSha.length > 0 ? headSha : "head").slice(0, 8);
          const tid = `fix-alignment-regression-${shortSha}`;
          const ex = tasks.filter(
            (t: { readonly id: string; readonly status: string }) =>
              t.id === tid ||
              (t.id.startsWith("fix-alignment-regression-") &&
                t.status !== "done")
          );
          if (ex.length === 0) {
            await enqueueWorkTask(h.session, {
              id: tid,
              magnitude: "M",
              provenance: {
                enqueuedBy: "ops-alignment-conductor",
                goalId: "intent-alignment-100",
                originKind: "alignment_eval",
                originRef: shortSha,
                rationale: `Intent alignment / First-Pass QA regression at ${shortSha} (alignment=${alignmentScorePct ?? -1}%, firstPassQa=${firstPassQaPct ?? -1}%)`,
              },
              title: `Investigate and fix Intent Alignment / First-Pass QA regression at ${shortSha} (alignment=${alignmentScorePct ?? -1}%, firstPassQa=${firstPassQaPct ?? -1}%, verdicts=${alignmentVerdicts})`,
            });
            enqueuedAlignmentTaskId = tid;
          }
        }
      }
    );
  } catch (_alErr) {
    undefined;
  }
  return {
    alignmentRegressed,
    alignmentScorePct,
    alignmentVerdicts,
    enqueuedAlignmentTaskId,
    firstPassQaPct,
    proposedPrinciplesCount,
  };
};

/** Builds canonical bun CLI arguments for self-eval proc-eval --from-db --json subprocesses, using --record-db when an explicit store path is supplied. */
export const buildOpsSelfEvalProcEvalArgs = (
  storePath: string | undefined = undefined
): readonly string[] => {
  const peArgs = [
    "run",
    "packages/metrics/proc-eval.ts",
    "--from-db",
    "--json",
  ];
  if (storePath !== undefined && storePath.length > 0) {
    peArgs.push("--record-db", storePath);
  }
  return peArgs;
};
