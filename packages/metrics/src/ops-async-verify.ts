/**
 * Mission Control Asynchronous Continuous Verification engine: runs the full 7-check verification suite periodically against main in an isolated detached worktree, persists ring-buffered telemetry, records iteration speed metrics, and automatically enqueues deduplicated fix-main-<check> remediation tasks in work/task.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cleanGitEnv, gitExec, writeFileAtomic } from "./git-env.ts";
import { recordIterationTimingSafe } from "./iteration-speed-telemetry.ts";
import { cleanupDetachedWorktree } from "./merge-queue-cli-helpers.ts";
import {
  type AsyncVerifyStatus,
  clampAsyncVerifyIntervalMin,
  classifyAsyncVerifyStatus,
  computeAsyncVerifyBackoffMs,
  computeAsyncVerifyHealthPct,
  DEFAULT_ASYNC_VERIFY_INTERVAL_MIN,
  DEFAULT_ASYNC_VERIFY_MAX_BACKOFF_MS,
  MAX_ASYNC_VERIFY_FIX_TASKS_PER_CYCLE,
  shouldEnqueueAsyncVerifyFixTask,
  shouldLaunchAsyncVerify,
} from "./ops-async-verify-kernel.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import {
  type SharedQueueSessionHandle,
  withSharedQueueRetry,
} from "./queue-cli.ts";
import { enqueueWorkTask, queryRows } from "./work-queue.ts";
import { ensureWorktreeDepsInstalledAsync } from "./worktree-lifecycle.ts";

export interface OpsAsyncVerifyCheckResult {
  readonly command: string;
  readonly durationMs: number;
  readonly enqueuedTaskId?: string | undefined;
  readonly exitCode: number;
  readonly id: string;
  readonly label: string;
  readonly ok: boolean;
  readonly scopeHint: string;
  readonly summary: string;
}

export interface OpsAsyncVerifyCheckSpec {
  readonly args: readonly string[];
  readonly command: string;
  readonly id: string;
  readonly label: string;
  readonly scopeHint: string;
  readonly timeoutMs: number;
}

export interface OpsAsyncVerifyEntry {
  readonly checkedAt: string;
  readonly checks: readonly OpsAsyncVerifyCheckResult[];
  readonly durationMs: number;
  readonly enqueuedTaskIds: readonly string[];
  readonly failedCount: number;
  readonly finishedAtMs: number;
  readonly healthPct: number;
  readonly mainSha: string;
  readonly ok: boolean;
  readonly passedCount: number;
  readonly startedAtMs: number;
  readonly totalCount: number;
}

export interface OpsAsyncVerifyLaunchContext<S = unknown> {
  readonly broadcastUi: () => void;
  readonly buildCurrentSnapshot: () => Promise<S>;
  readonly intervalMin?: number | undefined;
  readonly isClosed: () => boolean;
  readonly pushToast: (message: string, tone: "error" | "ok" | "warn") => void;
  readonly repoRoot: string;
  readonly setLatestSnap: (snap: S) => void;
  readonly storePath?: string | undefined;
  readonly tickNowMs: number;
}

export interface OpsAsyncVerifySummary {
  readonly currentMainSha: string;
  readonly failedChecks: number;
  readonly failingRuns: number;
  readonly healthPct: number;
  readonly inFlight: boolean;
  readonly intervalMin: number;
  readonly lastGreenSha: string;
  readonly lastVerifiedSha: string;
  readonly latest: OpsAsyncVerifyEntry | undefined;
  readonly mainDrifted: boolean;
  readonly passedChecks: number;
  readonly passingRuns: number;
  readonly status: AsyncVerifyStatus;
  readonly totalChecks: number;
  readonly totalRuns: number;
}

export interface RunOpsAsyncVerifyOptions {
  readonly autoEnqueue?: boolean | undefined;
  readonly checksOverride?: readonly OpsAsyncVerifyCheckSpec[] | undefined;
  readonly targetBranch?: string | undefined;
  readonly useWorktree?: boolean | undefined;
}

export const ASYNC_VERIFY_BOOT_WARMUP_MS: number = 60_000;

export const ASYNC_VERIFY_MAIN_CHECKS: readonly OpsAsyncVerifyCheckSpec[] = [
  {
    args: ["run", "extract", "--check"],
    command: "bun",
    id: "extract",
    label: "Spec Extraction & Theorems",
    scopeHint: "specs",
    timeoutMs: 180_000,
  },
  {
    args: ["run", "typecheck"],
    command: "bun",
    id: "typecheck",
    label: "Workspace Typecheck",
    scopeHint: "packages",
    timeoutMs: 180_000,
  },
  {
    args: ["run", "check"],
    command: "bun",
    id: "lint",
    label: "Ultracite Lint & Format",
    scopeHint: "packages",
    timeoutMs: 120_000,
  },
  {
    args: ["run", "policy"],
    command: "bun",
    id: "policy",
    label: "Lion Repo Policy Invariants",
    scopeHint: "policy",
    timeoutMs: 180_000,
  },
  {
    args: ["run", "history", "check"],
    command: "bun",
    id: "history",
    label: "History Record & Probes",
    scopeHint: "history",
    timeoutMs: 240_000,
  },
  {
    args: ["run", "--cwd", "packages/site-runtime", "docs", "--check"],
    command: "bun",
    id: "docs",
    label: "Diataxis Docs & AGENTS Parity",
    scopeHint: "docs-model",
    timeoutMs: 180_000,
  },
  {
    args: ["run", "test"],
    command: "bun",
    id: "tests",
    label: "Workspace Test Suite",
    scopeHint: "packages",
    timeoutMs: 600_000,
  },
];

const ASYNC_VERIFY_HISTORY_MAX_ENTRIES: number = 30;

const IN_FLIGHT_ASYNC_VERIFY_BY_STORE: Set<string> = new Set<string>();

const FIRST_TICK_ASYNC_VERIFY_BY_STORE: Map<string, number> = new Map<
  string,
  number
>();

/** Resolves the shared cross-worktree asynchronous main-branch verification history path next to the shared Project DB. */
export const resolveOpsAsyncVerifyHistoryPath = (
  repoRoot: string,
  storePath: string | undefined = undefined
): string =>
  join(
    dirname(resolveSharedProjectDbPath(repoRoot, storePath)),
    "lion-async-verify-history.json"
  );

/** Loads recent main-branch asynchronous verification history entries from shared disk storage. */
export const loadOpsAsyncVerifyHistory = (
  repoRoot: string,
  storePath: string | undefined = undefined
): readonly OpsAsyncVerifyEntry[] => {
  const histPath = resolveOpsAsyncVerifyHistoryPath(repoRoot, storePath);
  try {
    if (!existsSync(histPath)) {
      return [];
    }
    const parsed = JSON.parse(readFileSync(histPath, "utf8"));
    if (Array.isArray(parsed)) {
      return parsed as readonly OpsAsyncVerifyEntry[];
    }
    return [];
  } catch (_readErr) {
    return [];
  }
};

/** Resolves the current local main commit SHA (falling back to HEAD in single-branch repos). */
export const resolveMainBranchSha = (repoRoot: string): string => {
  const mainRes = gitExec(repoRoot, [
    "rev-parse",
    "--verify",
    "refs/heads/main",
  ]);
  if (mainRes.ok && mainRes.stdout.length > 0) {
    return mainRes.stdout;
  }
  const headRes = gitExec(repoRoot, ["rev-parse", "HEAD"]);
  return headRes.ok ? headRes.stdout : "";
};

/** Returns true when an asynchronous main-branch verification sweep is currently in flight for the given shared store. */
export const isOpsAsyncVerifyInFlight = (
  repoRoot: string,
  storePath: string | undefined = undefined
): boolean =>
  IN_FLIGHT_ASYNC_VERIFY_BY_STORE.has(
    resolveOpsAsyncVerifyHistoryPath(repoRoot, storePath)
  );

/** Builds the live Mission Control Asynchronous Verification summary comparing current main HEAD against the latest persisted full verification sweep. */
export const loadOpsAsyncVerifySummary = (
  repoRoot: string,
  storePath: string | undefined = undefined,
  intervalMin: number = DEFAULT_ASYNC_VERIFY_INTERVAL_MIN,
  inFlight: boolean | undefined = undefined
): OpsAsyncVerifySummary => {
  const entries = loadOpsAsyncVerifyHistory(repoRoot, storePath);
  const running = inFlight ?? isOpsAsyncVerifyInFlight(repoRoot, storePath);
  const totalRuns = entries.length;
  const latest = totalRuns > 0 ? entries[totalRuns - 1] : undefined;
  const currentMainSha = resolveMainBranchSha(repoRoot);
  const passingRuns = entries.filter((e: OpsAsyncVerifyEntry) => e.ok).length;
  const failingRuns = totalRuns - passingRuns;
  let lastGreenSha = "";
  for (const e of entries) {
    if (e.ok) {
      lastGreenSha = e.mainSha;
    }
  }
  const lastVerifiedSha = latest === undefined ? "" : latest.mainSha;
  const failedChecks = latest === undefined ? 0 : latest.failedCount;
  const passedChecks = latest === undefined ? 0 : latest.passedCount;
  const totalChecks = latest === undefined ? 0 : latest.totalCount;
  const mainDrifted =
    currentMainSha.length > 0 && currentMainSha !== lastVerifiedSha;
  const status = classifyAsyncVerifyStatus(
    totalRuns,
    running,
    failedChecks,
    mainDrifted
  );
  const healthPct = computeAsyncVerifyHealthPct(passedChecks, totalChecks);
  return {
    currentMainSha,
    failedChecks,
    failingRuns,
    healthPct,
    inFlight: running,
    intervalMin: clampAsyncVerifyIntervalMin(intervalMin),
    lastGreenSha,
    lastVerifiedSha,
    latest,
    mainDrifted,
    passedChecks,
    passingRuns,
    status,
    totalChecks,
    totalRuns,
  };
};

/** Evaluates whether Mission Control's active Conductor should launch a periodic full verification cycle against main on the current tick. */
export const shouldLaunchOpsAsyncVerify = (
  repoRoot: string,
  storePath: string | undefined,
  intervalMin: number | undefined,
  inFlight: boolean,
  tickNowMs: number,
  bootAtMs = 0
): boolean => {
  if (inFlight || !existsSync(join(repoRoot, "package.json"))) {
    return false;
  }
  const clampedMin = clampAsyncVerifyIntervalMin(
    intervalMin ?? DEFAULT_ASYNC_VERIFY_INTERVAL_MIN
  );
  if (clampedMin <= 0) {
    return false;
  }
  const summary = loadOpsAsyncVerifySummary(
    repoRoot,
    storePath,
    clampedMin,
    false
  );
  const latest = summary.latest;
  const neverVerified = latest === undefined;
  if (
    neverVerified &&
    bootAtMs > 0 &&
    tickNowMs - bootAtMs < ASYNC_VERIFY_BOOT_WARMUP_MS
  ) {
    return false;
  }
  const entries = loadOpsAsyncVerifyHistory(repoRoot, storePath);
  let consecutiveFails = 0;
  for (const e of entries) {
    if (e.ok) {
      consecutiveFails = 0;
    } else {
      consecutiveFails += 1;
    }
  }
  const effectiveIntervalMs = computeAsyncVerifyBackoffMs(
    clampedMin * 60_000,
    consecutiveFails,
    DEFAULT_ASYNC_VERIFY_MAX_BACKOFF_MS
  );
  const effectiveIntervalMin = Math.max(
    clampedMin,
    Math.ceil(effectiveIntervalMs / 60_000)
  );
  const lastAtMs = latest === undefined ? 0 : latest.finishedAtMs;
  const elapsedMs =
    lastAtMs === 0
      ? effectiveIntervalMin * 60_000
      : Math.max(0, tickNowMs - lastAtMs);
  const lastCycleFailed = latest !== undefined && !latest.ok;
  return shouldLaunchAsyncVerify(
    effectiveIntervalMin,
    0,
    summary.mainDrifted,
    lastCycleFailed,
    neverVerified,
    elapsedMs
  );
};

/** Runs one non-blocking verification check command inside cwd with bounded timeout and captures concise failure tail diagnostics. */
const runSingleAsyncVerifyCommand = async (
  cwd: string,
  command: string,
  args: readonly string[],
  timeoutMs: number
): Promise<{
  readonly durationMs: number;
  readonly exitCode: number;
  readonly ok: boolean;
  readonly summary: string;
}> => {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let settled = false;
    const chunks = [] as string[];
    const child = spawn(command, [...args], {
      cwd,
      env: cleanGitEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const finish = (ok: boolean, code: number) => {
      if (!settled) {
        settled = true;
        const rawOut = chunks.join("").trim();
        const lines = rawOut.split("\n").filter((l) => l.trim().length > 0);
        const tail = lines.slice(-8).join(" | ");
        const summary = ok
          ? "passed"
          : tail.length > 0
            ? tail.slice(0, 280)
            : `exited with code ${code}`;
        resolve({
          durationMs: Math.max(0, Date.now() - t0),
          exitCode: code,
          ok,
          summary,
        });
      }
    };
    const timer = setTimeout(() => {
      try {
        child.kill("SIGTERM");
      } catch (_kErr) {
        undefined;
      }
      return finish(false, 124);
    }, timeoutMs);
    const onChunk = (buf: Buffer) => {
      if (chunks.length < 200) {
        chunks.push(buf.toString("utf8"));
      }
    };
    if (child.stdout !== null) {
      child.stdout.on("data", onChunk);
    }
    if (child.stderr !== null) {
      child.stderr.on("data", onChunk);
    }
    child.on("error", (err: Error) => {
      clearTimeout(timer);
      chunks.push(err.message);
      return finish(false, 1);
    });
    return child.on("close", (code: number | null) => {
      clearTimeout(timer);
      const rc = code ?? 1;
      return finish(rc === 0, rc);
    });
  });
};

/** Enqueues deduplicated goal-traced fix-main-<check> remediation tasks into work/task for every failing check (at most one active task per failing check, capped by MAX_ASYNC_VERIFY_FIX_TASKS_PER_CYCLE). */
export const enqueueAsyncVerifyFixTasks = async (
  repoRoot: string,
  storePath: string | undefined,
  mainSha: string,
  failedChecks: readonly OpsAsyncVerifyCheckResult[]
): Promise<
  readonly { readonly checkId: string; readonly taskId: string }[]
> => {
  const enqueued = [] as {
    readonly checkId: string;
    readonly taskId: string;
  }[];
  if (failedChecks.length === 0) {
    return enqueued;
  }
  const shortSha = (mainSha.length > 0 ? mainSha : "main").slice(0, 8);
  try {
    await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (h: SharedQueueSessionHandle) => {
        const rows = await queryRows(h.session, [
          "query",
          ["work/task", "?id", "?_t", "?_m", "?st", "?_ts"],
        ]);
        const activeIds = [] as string[];
        const allIds = new Set<string>();
        for (const r of rows) {
          const rid = String(r["id"] ?? "");
          const rst = String(r["st"] ?? "");
          allIds.add(rid);
          if (rst === "open" || rst === "claimed" || rst === "merging") {
            activeIds.push(rid);
          }
        }
        for (const fc of failedChecks) {
          const prefix = `fix-main-${fc.id}`;
          const hasActive = activeIds.some(
            (aid) => aid === prefix || aid.startsWith(`${prefix}-`)
          );
          if (
            !shouldEnqueueAsyncVerifyFixTask(
              false,
              hasActive,
              enqueued.length,
              MAX_ASYNC_VERIFY_FIX_TASKS_PER_CYCLE
            )
          ) {
            continue;
          }
          const taskId = allIds.has(prefix) ? `${prefix}-${shortSha}` : prefix;
          if (allIds.has(taskId)) {
            continue;
          }
          const cleanSummary = fc.summary.replace(/\s+/g, " ").slice(0, 180);
          const title = `Fix failing async main verification check (${fc.label} @ ${shortSha}): ${fc.command} — ${cleanSummary} [scope:write:${fc.scopeHint}]`;
          await enqueueWorkTask(h.session, {
            createdAtMs: Date.now(),
            id: taskId,
            magnitude: "M",
            provenance: {
              enqueuedBy: "ops-async-verify-conductor",
              goalId: "main-async-verify-100",
              originKind: "async_verify",
              originRef: shortSha,
              rationale: `Main-branch async verification check ${fc.id} failed at ${shortSha}: ${cleanSummary}`,
            },
            title,
          });
          allIds.add(taskId);
          activeIds.push(taskId);
          enqueued.push({ checkId: fc.id, taskId });
        }
      }
    );
  } catch (_enqErr) {
    undefined;
  }
  return enqueued;
};

/** Executes one full Asynchronous Continuous Verification cycle against main inside an isolated detached worktree, persists ring-buffered results, records iteration telemetry, and automatically enqueues deduplicated fix tasks for every failing check. */
export const runOpsAsyncVerifyCycle = async (
  repoRoot: string,
  storePath: string | undefined = undefined,
  options: RunOpsAsyncVerifyOptions = {}
): Promise<OpsAsyncVerifyEntry> => {
  const startedAtMs = Date.now();
  const targetBranch = options.targetBranch ?? "main";
  const refRes = gitExec(repoRoot, [
    "rev-parse",
    "--verify",
    `refs/heads/${targetBranch}`,
  ]);
  const mainSha = refRes.ok ? refRes.stdout : resolveMainBranchSha(repoRoot);
  const checks = options.checksOverride ?? ASYNC_VERIFY_MAIN_CHECKS;
  const useWorktree = options.useWorktree !== false;
  let runDir: string = repoRoot;
  let createdWt = false;
  const results = [] as OpsAsyncVerifyCheckResult[];
  try {
    if (useWorktree && mainSha.length > 0) {
      const wtDir = mkdtempSync(join(tmpdir(), "lion-async-verify-"));
      const addRes = gitExec(repoRoot, [
        "-c",
        "core.hooksPath=/dev/null",
        "worktree",
        "add",
        "--detach",
        wtDir,
        mainSha,
      ]);
      if (addRes.ok) {
        runDir = wtDir;
        createdWt = true;
        if (existsSync(join(wtDir, "bun.lock"))) {
          await ensureWorktreeDepsInstalledAsync(wtDir);
        }
      } else {
        rmSync(wtDir, { force: true, recursive: true });
      }
    }
    for (const chk of checks) {
      const cmdStr = `${chk.command} ${chk.args.join(" ")}`;
      const res = await runSingleAsyncVerifyCommand(
        runDir,
        chk.command,
        chk.args,
        chk.timeoutMs
      );
      results.push({
        command: cmdStr,
        durationMs: res.durationMs,
        exitCode: res.exitCode,
        id: chk.id,
        label: chk.label,
        ok: res.ok,
        scopeHint: chk.scopeHint,
        summary: res.summary,
      });
      recordIterationTimingSafe(
        {
          branch: targetBranch,
          detail: cmdStr,
          durationMs: res.durationMs,
          loopKind: "inner_loop",
          ok: res.ok,
          phase: `async_verify_${chk.id}`,
          source: "ops-async-verify",
        },
        { storePath }
      );
    }
  } catch (_runErr) {
    undefined;
  }
  if (createdWt) {
    cleanupDetachedWorktree(repoRoot, runDir);
  }
  const failed = results.filter((r: OpsAsyncVerifyCheckResult) => !r.ok);
  const autoEnqueue = options.autoEnqueue !== false;
  const enqueuedPairs = autoEnqueue
    ? await enqueueAsyncVerifyFixTasks(repoRoot, storePath, mainSha, failed)
    : [];
  const taskByCheck = new Map<string, string>();
  for (const ep of enqueuedPairs) {
    taskByCheck.set(ep.checkId, ep.taskId);
  }
  const enrichedChecks = results.map((r: OpsAsyncVerifyCheckResult) => ({
    ...r,
    enqueuedTaskId: taskByCheck.get(r.id),
  }));
  const finishedAtMs = Date.now();
  const durationMs = Math.max(0, finishedAtMs - startedAtMs);
  const totalCount = enrichedChecks.length;
  const failedCount = failed.length;
  const passedCount = totalCount - failedCount;
  const ok = failedCount === 0;
  const entry = {
    checkedAt: new Date(finishedAtMs).toISOString(),
    checks: enrichedChecks,
    durationMs,
    enqueuedTaskIds: enqueuedPairs.map((ep) => ep.taskId),
    failedCount,
    finishedAtMs,
    healthPct: computeAsyncVerifyHealthPct(passedCount, totalCount),
    mainSha,
    ok,
    passedCount,
    startedAtMs,
    totalCount,
  };
  recordIterationTimingSafe(
    {
      branch: targetBranch,
      detail: `${passedCount}/${totalCount} @ ${mainSha.slice(0, 8)}`,
      durationMs,
      loopKind: "inner_loop",
      ok,
      phase: "async_verify_total",
      source: "ops-async-verify",
    },
    { storePath }
  );
  try {
    const histPath = resolveOpsAsyncVerifyHistoryPath(repoRoot, storePath);
    const prev = [...loadOpsAsyncVerifyHistory(repoRoot, storePath)];
    prev.push(entry);
    const trimmed =
      prev.length > ASYNC_VERIFY_HISTORY_MAX_ENTRIES
        ? prev.slice(0 - ASYNC_VERIFY_HISTORY_MAX_ENTRIES)
        : prev;
    writeFileAtomic(histPath, `${JSON.stringify(trimmed, null, 2)}\n`);
  } catch (_saveErr) {
    undefined;
  }
  return entry;
};

/** Formats a concise Mission Control toast summarizing a completed asynchronous main-branch verification cycle. */
export const formatOpsAsyncVerifyToast = (
  entry: OpsAsyncVerifyEntry
): { readonly message: string; readonly tone: "ok" | "warn" } =>
  entry.ok
    ? {
        message: `Async main verification passed: ${entry.passedCount}/${entry.totalCount} checks @ ${entry.mainSha.slice(0, 8)}`,
        tone: "ok",
      }
    : {
        message: `Async main verification found ${entry.failedCount} failing check(s) @ ${entry.mainSha.slice(0, 8)} (queued ${entry.enqueuedTaskIds.length} fix task(s))`,
        tone: "warn",
      };

/** Single-flight non-blocking conductor hook: launches a periodic main-branch async verification sweep when due and updates Mission Control UI + toast upon completion. */
export const maybeLaunchOpsAsyncVerify = <S>(
  ctx: OpsAsyncVerifyLaunchContext<S>
): boolean => {
  const storeKey = resolveOpsAsyncVerifyHistoryPath(
    ctx.repoRoot,
    ctx.storePath
  );
  if (IN_FLIGHT_ASYNC_VERIFY_BY_STORE.has(storeKey)) {
    return false;
  }
  let bootAtMs: number = FIRST_TICK_ASYNC_VERIFY_BY_STORE.get(storeKey) ?? 0;
  if (bootAtMs === 0) {
    bootAtMs = ctx.tickNowMs;
    FIRST_TICK_ASYNC_VERIFY_BY_STORE.set(storeKey, bootAtMs);
  }
  if (
    !shouldLaunchOpsAsyncVerify(
      ctx.repoRoot,
      ctx.storePath,
      ctx.intervalMin,
      false,
      ctx.tickNowMs,
      bootAtMs
    )
  ) {
    return false;
  }
  IN_FLIGHT_ASYNC_VERIFY_BY_STORE.add(storeKey);
  runOpsAsyncVerifyCycle(ctx.repoRoot, ctx.storePath)
    .then(async (entry: OpsAsyncVerifyEntry) => {
      if (!ctx.isClosed()) {
        const toast = formatOpsAsyncVerifyToast(entry);
        ctx.pushToast(toast.message, toast.tone);
        const snap = await ctx.buildCurrentSnapshot();
        ctx.setLatestSnap(snap);
        ctx.broadcastUi();
      }
    })
    .catch(() => undefined)
    .finally(() => IN_FLIGHT_ASYNC_VERIFY_BY_STORE.delete(storeKey));
  return true;
};
