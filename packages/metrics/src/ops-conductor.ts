// Generated from specs/metrics/ops-conductor.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Single-active-conductor PID+TTL lease manager (with passive mirror mode and Take Control handover) and change-gated self-improvement evaluation loop with automatic regression task enqueueing for Lion Mission Control.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { cleanGitEnv } from "./git-env.ts";
import { gitExec, isLocalPidAlive } from "./hot-reload.ts";
import { canAcquireConductorLease, detectEvalRegression, shouldRunScheduledSelfEval } from "./ops-kernel.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { type SharedQueueSessionHandle, withSharedQueueRetry } from "./queue-cli.ts";
import { enqueueWorkTask, queryRows } from "./work-queue.ts";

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
  readonly checkedAt: string;
  readonly enqueuedTaskId: string | undefined;
  readonly headSha: string;
  readonly healthBps: number;
  readonly healthPct: number;
  readonly procPassBps: number;
  readonly procPassPct: number;
  readonly procTaskCount: number;
  readonly regressionDetected: boolean;
  readonly regressionSummary: string;
}

export interface OpsSelfEvalStatus {
  readonly latest: OpsSelfEvalEntry | undefined;
  readonly previous: OpsSelfEvalEntry | undefined;
  readonly regressionsDetected: number;
  readonly totalRuns: number;
}

export const DEFAULT_CONDUCTOR_TTL_MS: number = 30_000;

export const DEFAULT_SELF_EVAL_TOLERANCE_BPS: number = 50;

/** Resolves the shared cross-worktree PID+TTL Mission Control conductor lease path next to the shared Project DB. */
export const resolveOpsConductorLeasePath = (repoRoot: string, storePath: string | undefined = undefined): string =>
  `${resolveSharedProjectDbPath(repoRoot, storePath)}.ops-conductor.json`;

const readRawConductorLease = (leasePath: string): OpsConductorLeaseRecord | undefined => {
  try {
    {
      if (!(existsSync(leasePath))) {
        return undefined;
      }
      const raw = JSON.parse(readFileSync(leasePath, "utf8")) as Record<string, unknown>;
      const pid = Number((raw["pid"] ?? 0));
      const port = Number((raw["port"] ?? 0));
      const acquiredAtMs = Number((raw["acquiredAtMs"] ?? 0));
      const renewedAtMs = Number((raw["renewedAtMs"] ?? 0));
      const expiresAtMs = Number((raw["expiresAtMs"] ?? 0));
      const worktree = String((raw["worktree"] ?? ""));
      if (!(Number.isInteger(pid)) || (pid <= 0)) {
        return undefined;
      }
      return { acquiredAtMs, expiresAtMs, pid, port, renewedAtMs, worktree };
    }
  } catch (readErr) {
    return undefined;
  }
};

/** Reads the current Mission Control active-conductor lease status without mutating it. */
export const readOpsConductorStatus = (repoRoot: string, storePath: string | undefined = undefined, selfPid: number = process.pid, nowMs: number = Date.now()): OpsConductorStatus => {
  const leasePath = resolveOpsConductorLeasePath(repoRoot, storePath);
  const rec = readRawConductorLease(leasePath);
  if (rec === undefined) {
    return { "expiresAtMs": 0, "isConductor": false, leasePath, "ownerAlive": false, "ownerPid": 0, "ownerPort": 0, "ownerWorktree": "", "tookOver": false };
  }
  const alive = isLocalPidAlive(rec.pid);
  const unexpired = nowMs < rec.expiresAtMs;
  return { "expiresAtMs": rec.expiresAtMs, "isConductor": ((rec.pid === selfPid) && unexpired), leasePath, "ownerAlive": alive, "ownerPid": rec.pid, "ownerPort": rec.port, "ownerWorktree": rec.worktree, "tookOver": false };
};

/** Attempts to acquire or renew the single-active-conductor PID+TTL lease using canAcquireConductorLease; falls back cleanly to passive mirror status when another live Mission Control holds an unexpired lease. */
export const tryAcquireOrRenewOpsConductor = (repoRoot: string, storePath: string | undefined = undefined, selfPid: number = process.pid, port = 3040, forceTake = false, nowMs: number = Date.now(), ttlMs: number = DEFAULT_CONDUCTOR_TTL_MS): OpsConductorStatus => {
  const leasePath = resolveOpsConductorLeasePath(repoRoot, storePath);
  const existing = readRawConductorLease(leasePath);
  const ownerPid = existing !== undefined ? existing.pid : 0;
  const ownerAlive = (ownerPid > 0) && isLocalPidAlive(ownerPid);
  const expiresAtMs = existing !== undefined ? existing.expiresAtMs : 0;
  if (!(canAcquireConductorLease(ownerPid, ownerAlive, nowMs, expiresAtMs, selfPid, forceTake))) {
    return { expiresAtMs, "isConductor": false, leasePath, ownerAlive, ownerPid, "ownerPort": (existing !== undefined ? existing.port : 0), "ownerWorktree": (existing !== undefined ? existing.worktree : ""), "tookOver": false };
  }
  const nextExp = nowMs + (ttlMs > 1000 ? ttlMs : DEFAULT_CONDUCTOR_TTL_MS);
  const worktreeName = basename(repoRoot);
  const tookOver = (ownerPid > 0) && (ownerPid !== selfPid);
  const nextRec = { "acquiredAtMs": ((existing !== undefined) && (ownerPid === selfPid) ? existing.acquiredAtMs : nowMs), "expiresAtMs": nextExp, "pid": selfPid, port, "renewedAtMs": nowMs, "worktree": worktreeName };
  try {
    {
      mkdirSync(dirname(leasePath), { "recursive": true });
      const tmp = `${leasePath}.tmp-${selfPid}`;
      writeFileSync(tmp, `${JSON.stringify(nextRec, null, 2)}\n`, "utf8");
      renameSync(tmp, leasePath);
    }
  } catch (wrErr) {
    return { expiresAtMs, "isConductor": false, leasePath, ownerAlive, ownerPid, "ownerPort": (existing !== undefined ? existing.port : 0), "ownerWorktree": (existing !== undefined ? existing.worktree : ""), "tookOver": false };
  }
  return { "expiresAtMs": nextExp, "isConductor": true, leasePath, "ownerAlive": true, "ownerPid": selfPid, "ownerPort": port, "ownerWorktree": worktreeName, tookOver };
};

/** Releases the Mission Control active-conductor lease file iff it is still owned by selfPid. */
export const releaseOpsConductorLease = (repoRoot: string, storePath: string | undefined = undefined, selfPid: number = process.pid): boolean => {
  try {
    {
      const leasePath = resolveOpsConductorLeasePath(repoRoot, storePath);
      const rec = readRawConductorLease(leasePath);
      if ((rec === undefined) || (rec.pid !== selfPid)) {
        return false;
      }
      unlinkSync(leasePath);
      return true;
    }
  } catch (relErr) {
    return false;
  }
};

/** Resolves the shared cross-worktree self-improvement evaluation history JSON path next to the shared Project DB. */
export const resolveOpsEvalHistoryPath = (repoRoot: string, storePath: string | undefined = undefined): string =>
  join(dirname(resolveSharedProjectDbPath(repoRoot, storePath)), "lion-self-eval-history.json");

const readOpsEvalEntries = (histPath: string): readonly OpsSelfEvalEntry[] => {
  try {
    {
      if (!(existsSync(histPath))) {
        return [];
      }
      const parsed = JSON.parse(readFileSync(histPath, "utf8"));
      if (Array.isArray(parsed)) {
        return parsed as readonly OpsSelfEvalEntry[];
      }
      return [];
    }
  } catch (eErr) {
    return [];
  }
};

/** Loads recent self-improvement evaluation runs and regression counts for Mission Control telemetry. */
export const loadOpsEvalStatus = (repoRoot: string, storePath: string | undefined = undefined): OpsSelfEvalStatus => {
  const entries = readOpsEvalEntries(resolveOpsEvalHistoryPath(repoRoot, storePath));
  const len = entries.length;
  const latest = len > 0 ? entries[(len - 1)] : undefined;
  const previous = len > 1 ? entries[(len - 2)] : undefined;
  const regCount = (entries.filter(((e: OpsSelfEvalEntry) => e.regressionDetected))).length;
  return { latest, previous, "regressionsDetected": regCount, "totalRuns": len };
};

/** Records one self-eval measurement, checks basis-point regressions via detectEvalRegression against the previous run, and auto-enqueues a deduplicated fix-eval-regression-<shortSha> task on regression. */
export const recordAndCheckOpsSelfEval = async (repoRoot: string, storePath: string | undefined, headSha: string, healthPct: number, procPassPct: number, procTaskCount = 0, toleranceBps: number = DEFAULT_SELF_EVAL_TOLERANCE_BPS, enqueueFix = true): Promise<OpsSelfEvalEntry> => {
  const histPath = resolveOpsEvalHistoryPath(repoRoot, storePath);
  const entries = [...(readOpsEvalEntries(histPath))];
  const prev = entries.length > 0 ? entries[(entries.length - 1)] : undefined;
  const healthBps = Math.round((healthPct * 100));
  const procPassBps = Math.round((procPassPct * 100));
  const prevHealthBps = prev !== undefined ? prev.healthBps : 0;
  const prevProcBps = (prev !== undefined) && (prev.procTaskCount > 0) && (procTaskCount > 0) ? prev.procPassBps : 0;
  const healthReg = detectEvalRegression(prevHealthBps, healthBps, toleranceBps);
  const procReg = (procTaskCount > 0) && detectEvalRegression(prevProcBps, procPassBps, toleranceBps);
  const regressionDetected = healthReg || procReg;
  const reasons = [] as string[];
  if (healthReg) {
    reasons.push(`Pareto health dropped ${((prev !== undefined ? prev.healthPct : 0)).toFixed(2)}% -> ${healthPct.toFixed(2)}%`);
  }
  if (procReg) {
    reasons.push(`proc-eval pass rate dropped ${((prev !== undefined ? prev.procPassPct : 0)).toFixed(1)}% -> ${procPassPct.toFixed(1)}%`);
  }
  const regressionSummary = regressionDetected ? reasons.join("; ") : "No regression detected";
  let enqueuedTaskId: string | undefined = undefined;
  if (regressionDetected && enqueueFix) {
    try {
      {
        const shortSha = ((headSha.length > 0 ? headSha : "head")).slice(0, 8);
        const taskId = `fix-eval-regression-${shortSha}`;
        const title = `Investigate and fix self-eval regression at ${shortSha}: ${regressionSummary} [scope:write:packages/metrics]`;
        await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => {
  const existing = await queryRows(h.session, ["query", ["work/task", ["quote", taskId], "?_t", "?_m", "?_s", "?_ts"]]);
  if (existing.length === 0) {
    {
      await enqueueWorkTask(h.session, { "id": taskId, "magnitude": "M", title });
      enqueuedTaskId = taskId;
    }
  }
}));
      }
    } catch (enqErr) {
      undefined;
    }
  }
  const entry = { "checkedAt": (new Date()).toISOString(), enqueuedTaskId, headSha, healthBps, healthPct, procPassBps, procPassPct, procTaskCount, regressionDetected, regressionSummary };
  entries.push(entry);
  const trimmed = entries.length > 30 ? entries.slice(-30) : entries;
  try {
    {
      mkdirSync(dirname(histPath), { "recursive": true });
      const tmp = `${histPath}.tmp-${process.pid}`;
      writeFileSync(tmp, `${JSON.stringify(trimmed, null, 2)}\n`, "utf8");
      renameSync(tmp, histPath);
    }
  } catch (saveErr) {
    undefined;
  }
  return entry;
};

const runJsonSubprocess = async (repoRoot: string, args: readonly string[], timeoutMs: number = 120_000): Promise<Record<string, unknown> | undefined> => {
  return new Promise<Record<string, unknown> | undefined>(((resolve) => {
  let settled: boolean = false;
  let stdout: string = "";
  const child = spawn("bun", [...(args)], { "cwd": repoRoot, "env": cleanGitEnv(), "stdio": ["ignore", "pipe", "ignore"] });
  const finish = (val: Record<string, unknown> | undefined) => {
  if (!(settled)) {
    {
      settled = true;
      resolve(val);
    }
  }
};
  const timer = setTimeout((() => {
  try {
    child.kill("SIGTERM");
  } catch (kErr) {
    undefined;
  }
  finish(undefined);
}), timeoutMs);
  if (child.stdout !== null) {
    child.stdout.on("data", ((c: Buffer) => {
  stdout = `${stdout}${c.toString("utf8")}`;
}));
  }
  child.on("error", (() => {
  clearTimeout(timer);
  finish(undefined);
}));
  return child.on("close", ((code: number | null) => {
  clearTimeout(timer);
  if (code !== 0) {
    {
      finish(undefined);
      return;
    }
  }
  try {
    {
      const idx = stdout.indexOf("{");
      if (idx < 0) {
        {
          finish(undefined);
          return;
        }
      }
      finish((JSON.parse(stdout.slice(idx)) as Record<string, unknown>));
    }
  } catch (pErr) {
    finish(undefined);
  }
}));
}));
};

/** Runs deterministic zero-API quality and proc-eval --from-db checks in non-blocking subprocesses, records the history entry, and auto-enqueues a regression fix task when metrics drop beyond tolerance. */
export const runOpsSelfEvalCycle = async (repoRoot: string, storePath: string | undefined = undefined, toleranceBps: number = DEFAULT_SELF_EVAL_TOLERANCE_BPS): Promise<OpsSelfEvalEntry> => {
  const headRes = gitExec(repoRoot, ["rev-parse", "HEAD"]);
  const headSha = headRes.ok ? headRes.stdout : "unknown";
  const qJson = await runJsonSubprocess(repoRoot, ["run", "quality", "--json"], 180_000);
  const rawHealth = qJson !== undefined ? Number((qJson["unifiedHealth"] ?? 0)) : 0;
  const healthPct = Number.isFinite(rawHealth) ? (rawHealth <= 1 ? (rawHealth * 100) : rawHealth) : 0;
  const peArgs = ["run", "proc-eval", "--from-db", "--json"];
  if (storePath !== undefined) {
    peArgs.push("--store", storePath);
  }
  const peJson = await runJsonSubprocess(repoRoot, peArgs, 90_000);
  const peSum = (peJson !== undefined) && ((typeof peJson["summary"]) === "object") && (peJson["summary"] !== null) ? (peJson["summary"] as Record<string, unknown>) : peJson;
  const rawPass = peSum !== undefined ? Number((peSum["passRate"] ?? 0)) : 0;
  const procTaskCount = peSum !== undefined ? Number((peSum["taskCount"] ?? 0)) : 0;
  const procPassPct = Number.isFinite(rawPass) ? (rawPass <= 1 ? (rawPass * 100) : rawPass) : 0;
  return await recordAndCheckOpsSelfEval(repoRoot, storePath, headSha, healthPct, procPassPct, procTaskCount, toleranceBps, true);
};

/** Evaluates whether Mission Control should launch a change-gated self-improvement eval cycle on the current tick. */
export const shouldLaunchOpsScheduledSelfEval = (repoRoot: string, selfEvalIntervalMin: number | undefined, lastSelfEvalAtMs: number | undefined, lastSelfEvalHeadSha: string | undefined, tickNowMs: number, inFlight: boolean): boolean => {
  if (inFlight || !(existsSync(join(repoRoot, "package.json")))) {
    return false;
  }
  const ivMin = selfEvalIntervalMin ?? 60;
  const curHead = (gitExec(repoRoot, ["rev-parse", "HEAD"])).stdout;
  const lastAt = lastSelfEvalAtMs ?? 0;
  const elapsedMs = lastAt === 0 ? 0 : (tickNowMs - lastAt);
  return shouldRunScheduledSelfEval(ivMin, 0, ((curHead.length > 0) && (curHead !== (lastSelfEvalHeadSha ?? ""))), elapsedMs);
};

/** Formats a concise operator toast notification for a completed self-improvement evaluation entry. */
export const formatOpsSelfEvalToast = (ev: OpsSelfEvalEntry): { readonly message: string; readonly tone: "ok" | "warn" } => {
  return { "message": (ev.regressionDetected ? `Self-eval regression detected: ${ev.regressionSummary}` : `Self-eval healthy: quality=${ev.healthPct.toFixed(1)}% proc=${ev.procPassPct.toFixed(1)}%`), "tone": (ev.regressionDetected ? "warn" : "ok") };
};
