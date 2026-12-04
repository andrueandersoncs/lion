// Generated from specs/metrics/worker-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Autonomous parallel worker pool CLI (bun run worker) spawning N isolated git branch worktrees, claiming tasks with OCC retries and TTL heartbeats, running agy/claude/cmd agents, enqueuing merge items, and optionally draining the speculative merge queue.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgentRunnerKind, clampHeartbeatMs, clampWorkerConcurrency, DEFAULT_AGENT_MODEL, DEFAULT_PRINT_TIMEOUT, runAgentPromptAsync } from "./agent-runner.ts";
import { cleanGitEnv } from "./git-env.ts";
import { type GitMergeCycleReport, resolveGitSha, runGitSpeculativeMergeCycle } from "./merge-queue-cli.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { claimNextClaimableWork, clampLeaseTtlMs, lookupWorkTaskTitle, openSharedQueueSession, parseScopeSpecs } from "./queue-cli.ts";
import { REPOSITORY } from "./sources.ts";
import { advanceWorkClock, completeWorkTask, DEFAULT_LEASE_TTL_MS, enqueueMergeItem, recordWorkFriction, releaseWorkLease, renewWorkLease, type WorkLeaseReceipt } from "./work-queue.ts";

export interface WorkerTaskOutcome {
  readonly agentId: string;
  readonly branch: string;
  readonly epoch: number;
  readonly error?: string | undefined;
  readonly headSha?: string | undefined;
  readonly mergedQueued: boolean;
  readonly ok: boolean;
  readonly taskId: string;
  readonly turns: number;
}

export interface WorkerPoolOptions {
  readonly advanceClock?: boolean | undefined;
  readonly clockNowMs?: number | undefined;
  readonly concurrency?: number | undefined;
  readonly customCmd?: string | undefined;
  readonly drainMergeQueue?: boolean | undefined;
  readonly executeTask?: WorkerTaskExecutor | undefined;
  readonly maxTasks?: number | undefined;
  readonly maxTurns?: number | undefined;
  readonly model?: string | undefined;
  readonly once?: boolean | undefined;
  readonly printTimeout?: string | undefined;
  readonly repoRoot?: string | undefined;
  readonly runner?: AgentRunnerKind | undefined;
  readonly runnerBin?: string | undefined;
  readonly scopes?: readonly string[] | undefined;
  readonly storePath?: string | undefined;
  readonly targetBranch?: string | undefined;
  readonly ttlMs?: number | undefined;
  readonly validateCmd?: string | undefined;
  readonly workerPrefix?: string | undefined;
}

export interface WorkerPoolReport {
  readonly completed: number;
  readonly concurrency: number;
  readonly failed: number;
  readonly mergeReport?: GitMergeCycleReport | undefined;
  readonly outcomes: readonly WorkerTaskOutcome[];
  readonly storePath: string;
  readonly targetBranch: string;
}

export interface WorkerCliOptions {
  readonly concurrency: number;
  readonly customCmd?: string | undefined;
  readonly drainMergeQueue: boolean;
  readonly help: boolean;
  readonly json: boolean;
  readonly maxTasks?: number | undefined;
  readonly maxTurns?: number | undefined;
  readonly model: string;
  readonly once: boolean;
  readonly printTimeout: string;
  readonly repoRoot?: string | undefined;
  readonly runner: AgentRunnerKind;
  readonly runnerBin?: string | undefined;
  readonly scopes?: readonly string[] | undefined;
  readonly storePath?: string | undefined;
  readonly targetBranch: string;
  readonly ttlMs: number;
  readonly unknownFlags: readonly string[];
  readonly validateCmd?: string | undefined;
  readonly workerPrefix?: string | undefined;
}

export type WorkerTaskExecutor = (ctx: { readonly agentId: string; readonly branch: string; readonly epoch: number; readonly storePath: string; readonly taskId: string; readonly worktreeDir: string }) => Promise<{ readonly error?: string | undefined; readonly ok: boolean; readonly turns?: number | undefined }>;

const WORKER_CLI_USAGE: string = "Usage: bun run worker [options]\n\nOptions:\n  --concurrency <n>       Parallel worker count (1..16, default: 2)\n  --runner <agy|claude|cmd> Headless agent runner (default: agy)\n  --runner-bin <path>     Explicit path to agy or claude executable\n  --model <id>            Model id (default: gemini-4-neon-medium)\n  --print-timeout <dur>   Headless agy timeout (default: 180s)\n  --cmd <shell-cmd>       Custom shell executor when --runner cmd is used\n  --target <branch>       Target branch to fork from & merge into (default: main)\n  --scope <write:p,read:p> Optional scope lock(s) added alongside per-task [scope:...] tags\n  --ttl <ms>              Lease TTL in milliseconds (default: 300000)\n  --max-tasks <n>         Maximum tasks processed per worker slot\n  --max-turns <n>         Maximum turns for claude runner (default: 30)\n  --validate-cmd <cmd>    Verification command run before enqueuing merge item\n  --drain-merge-queue     Run speculative merge-queue cycle after workers finish\n  --once                  Each worker executes at most one claimed task\n  --store <path>          Override shared SQLite WAL path (default: <git-common-dir>/lion-project.sqlite)\n  --prefix <id>           Worker agent-id prefix (default: worker)\n  --json                  Emit structured JSON report\n  --help                  Show this help message\n";

const LOCAL_STORE_CHAINS: Map<string, Promise<unknown>> = new Map();

const sleepMs = (ms: number): Promise<void> =>
  new Promise(((resolve) => setTimeout(resolve, ms)));

const gitInDir = (cwd: string, args: readonly string[]): { readonly ok: boolean; readonly stderr: string; readonly stdout: string } => {
  const res = spawnSync("git", [...(args)], { cwd, "encoding": "utf8", "env": cleanGitEnv() });
  return { "ok": (res.status === 0), "stderr": ((res.stderr ?? "")).trim(), "stdout": ((res.stdout ?? "")).trim() };
};

/** Normalizes a task ID into a safe git branch name segment. */
export const sanitizeBranchSegment = (raw: string): string => {
  let out: string = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charAt(i);
    const code = raw.charCodeAt(i);
    const safe = ((code >= 97) && (code <= 122)) || ((code >= 65) && (code <= 90)) || ((code >= 48) && (code <= 57)) || (ch === "-") || (ch === "_");
    out = `${out}${safe ? ch : "-"}`;
  }
  return out.length > 0 ? out : "task";
};

const withSharedQueueRetry = async <T>(repoRoot: string, storePath: string, fn: (session: Awaited<ReturnType<typeof openSharedQueueSession>>["session"]) => Promise<T>, maxAttempts = 8): Promise<T> => {
  const prev = LOCAL_STORE_CHAINS.get(storePath) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const gate = new Promise(((r) => {
  release = () => r(undefined);
}));
  LOCAL_STORE_CHAINS.set(storePath, prev.then((() => gate)));
  await prev;
  try {
    let lastErr: unknown = undefined;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const handle = await openSharedQueueSession(repoRoot, storePath);
      try {
        const out = await fn(handle.session);
        handle.close();
        release();
        return out;
      } catch (err) {
        {
          handle.close();
          lastErr = err;
          const jitter = Math.floor((Math.random() * 45));
          await sleepMs((20 + jitter + (attempt * 35)));
        }
      }
    }
    release();
    throw lastErr;
  } catch (outerErr) {
    {
      release();
      throw outerErr;
    }
  }
};

const buildWorkerPrompt = (taskId: string, taskTitle: string | undefined, agentId: string, epoch: number, branch: string): string =>
  `Autonomous Lion worker ${agentId} on branch ${branch} (epoch ${epoch}) executing queued work/task \`${taskId}\`.\nTask instruction: ${taskTitle ?? taskId}\nDB-first v2 procedure: First run \`bun run project:prime --fast\` (passing your target files with \`--files\`), act directly on its [spec_generated], [standing_rule], [friction_trap], [active_lock], Quick test cmd, and Spec DSL tip outputs. Never hand-edit generated TS files; verify your changes (\`bun run extract --changed && bun run extract --check && bun run policy && bun run check\`) and leave your verified changes in the working tree without running \`git commit\` (the worker orchestrator validates and commits your branch to the speculative merge queue).\n`;

const cleanupWorkerWorktree = (repoRoot: string, wtDir: string): void => {
  gitInDir(repoRoot, ["worktree", "remove", "--force", wtDir]);
  rmSync(wtDir, { "force": true, "recursive": true });
  return;
};

const executeSingleClaimedTask = async (repoRoot: string, storePath: string, targetBranch: string, agentId: string, receipt: WorkLeaseReceipt, taskTitle: string | undefined, ttlMs: number, options: WorkerPoolOptions): Promise<WorkerTaskOutcome> => {
  const baseSha = resolveGitSha(repoRoot, targetBranch);
  const branch = `worker/${sanitizeBranchSegment(receipt.taskId)}-e${receipt.epoch}`;
  const wtDir = mkdtempSync(join(tmpdir(), "lion-worker-wt-"));
  const addRes = gitInDir(repoRoot, ["worktree", "add", "-B", branch, wtDir, baseSha]);
  if (!(addRes.ok)) {
    {
      rmSync(wtDir, { "force": true, "recursive": true });
      await withSharedQueueRetry(repoRoot, storePath, (async (s) => await releaseWorkLease(s, { agentId, "epoch": receipt.epoch, "taskId": receipt.taskId })));
      return { agentId, branch, "epoch": receipt.epoch, "error": `worktree-add-failed:${addRes.stderr}`, "mergedQueued": false, "ok": false, "taskId": receipt.taskId, "turns": 0 };
    }
  }
  const hbMs = clampHeartbeatMs(ttlMs);
  let inFlightHb: Promise<unknown> | undefined = undefined;
  const hbTimer = setInterval((() => {
  inFlightHb = (withSharedQueueRetry(repoRoot, storePath, (async (s) => await renewWorkLease(s, { agentId, "epoch": receipt.epoch, "nowMs": Date.now(), "taskId": receipt.taskId, ttlMs })), 3)).catch((() => undefined));
}), hbMs);
  let ok: boolean = false;
  let turns: number = 1;
  let errMsg: string | undefined = undefined;
  try {
    if (options.executeTask !== undefined) {
      {
        const execRes = await options.executeTask({ agentId, branch, "epoch": receipt.epoch, storePath, "taskId": receipt.taskId, "worktreeDir": wtDir });
        ok = execRes.ok;
        turns = execRes.turns ?? 1;
        errMsg = execRes.error;
      }
    } else {
      {
        if (existsSync(join(wtDir, "bun.lock"))) {
          {
            const inst = spawnSync("bun", ["install", "--frozen-lockfile", "--offline"], { "cwd": wtDir, "encoding": "utf8", "env": cleanGitEnv() });
            if (inst.status !== 0) {
              spawnSync("bun", ["install", "--frozen-lockfile"], { "cwd": wtDir, "encoding": "utf8", "env": cleanGitEnv() });
            }
          }
        }
        const runRes = await runAgentPromptAsync({ "customCmd": options.customCmd, "cwd": wtDir, "extraEnv": { "LION_PROJECT_DB": storePath, "LION_TASK_ID": receipt.taskId, "LION_TASK_TITLE": (taskTitle ?? receipt.taskId), "LION_WORKER_BRANCH": branch, "LION_WORKER_EPOCH": String(receipt.epoch), "LION_WORKER_ID": agentId }, "maxTurns": options.maxTurns, "model": (options.model ?? DEFAULT_AGENT_MODEL), "printTimeout": (options.printTimeout ?? DEFAULT_PRINT_TIMEOUT), "prompt": buildWorkerPrompt(receipt.taskId, taskTitle, agentId, receipt.epoch, branch), "rolloutId": `${receipt.taskId}#e${receipt.epoch}`, "runner": (options.runner ?? "agy"), "runnerBin": options.runnerBin });
        ok = runRes.exitCode === 0;
        turns = runRes.parsed.turns;
        if (!(ok)) {
          errMsg = `agent-exit-${runRes.exitCode}:${runRes.rawStderr.slice(0, 180)}`;
        }
      }
    }
    if (ok && (options.validateCmd !== undefined)) {
      {
        const vRes = spawnSync("sh", ["-c", options.validateCmd], { "cwd": wtDir, "encoding": "utf8", "env": cleanGitEnv() });
        if (vRes.status !== 0) {
          {
            ok = false;
            errMsg = `validate-failed:${((vRes.stderr ?? "")).slice(0, 180)}`;
          }
        }
      }
    }
    if (ok) {
      {
        const stRes = gitInDir(wtDir, ["status", "--porcelain"]);
        if (stRes.ok && (stRes.stdout.length > 0)) {
          {
            gitInDir(wtDir, ["add", "-A"]);
            const cRes = gitInDir(wtDir, ["commit", "--no-verify", "-m", `chore(worker): ${receipt.taskId} (epoch ${receipt.epoch})`]);
            if (!(cRes.ok)) {
              {
                ok = false;
                errMsg = `worker-commit-failed:${cRes.stderr.slice(0, 180)}`;
              }
            }
          }
        }
      }
    }
  } catch (execErr) {
    {
      ok = false;
      errMsg = String(execErr);
    }
  }
  clearInterval(hbTimer);
  if (inFlightHb !== undefined) {
    await inFlightHb;
  }
  let headSha: string = baseSha;
  try {
    headSha = resolveGitSha(wtDir, "HEAD");
  } catch (shaErr) {
    headSha = baseSha;
  }
  cleanupWorkerWorktree(repoRoot, wtDir);
  if (ok) {
    {
      const hasCommits = headSha !== baseSha;
      await withSharedQueueRetry(repoRoot, storePath, (async (s) => {
  if (hasCommits) {
    await enqueueMergeItem(s, { baseSha, branch, "epoch": receipt.epoch, headSha, "id": `mq-${receipt.taskId}-e${receipt.epoch}`, "status": "queued" });
  }
  return await completeWorkTask(s, { agentId, "epoch": receipt.epoch, "taskId": receipt.taskId });
}));
      return { agentId, branch, "epoch": receipt.epoch, headSha, "mergedQueued": hasCommits, "ok": true, "taskId": receipt.taskId, turns };
    }
  }
  await withSharedQueueRetry(repoRoot, storePath, (async (s) => {
  await releaseWorkLease(s, { agentId, "epoch": receipt.epoch, "taskId": receipt.taskId });
  return await recordWorkFriction(s, { agentId, "category": "worker-failure", "id": `fr-${receipt.taskId}-e${receipt.epoch}`, "source": "agent", "summary": (errMsg ?? "worker task failed"), "turn": turns });
}));
  return { agentId, branch, "epoch": receipt.epoch, "error": errMsg, "mergedQueued": false, "ok": false, "taskId": receipt.taskId, turns };
};

/** Runs N parallel autonomous worker loops over isolated git worktrees backed by the shared SQLite Project DB, optionally draining the speculative merge queue afterward. */
export const runWorkerPool = async (options: WorkerPoolOptions = {  }): Promise<WorkerPoolReport> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  const targetBranch = options.targetBranch ?? "main";
  const storePath = resolveSharedProjectDbPath(repoRoot, options.storePath);
  const concurrency = clampWorkerConcurrency((options.concurrency ?? 2));
  const ttlMs = clampLeaseTtlMs((options.ttlMs ?? DEFAULT_LEASE_TTL_MS));
  const prefix = options.workerPrefix ?? "worker";
  const limitPerWorker = options.once === true ? 1 : (options.maxTasks ?? 100);
  if (options.advanceClock !== false) {
    await withSharedQueueRetry(repoRoot, storePath, (async (s) => await advanceWorkClock(s, (options.clockNowMs ?? Date.now()))));
  }
  const cliScopeLocks = parseScopeSpecs((options.scopes ?? []));
  const outcomes: WorkerTaskOutcome[] = [];
  const slotIndices: number[] = [];
  for (let slot = 1; slot < concurrency + 1; slot += 1) {
    slotIndices.push(slot);
  }
  await Promise.all(slotIndices.map((async (slot) => {
  const agentId = `${prefix}-${slot}`;
  for (let handled = 0; handled < limitPerWorker; handled += 1) {
    const nowMs = options.clockNowMs ?? Date.now();
    const claimed = await withSharedQueueRetry(repoRoot, storePath, (async (s) => {
  const rec = await claimNextClaimableWork(s, { agentId, "maxRetries": 8, nowMs, "scopeLocks": cliScopeLocks, ttlMs });
  if (rec === undefined) {
    return undefined;
  }
  const title = await lookupWorkTaskTitle(s, rec.taskId);
  return { "receipt": rec, title };
}));
    if (claimed === undefined) {
      break;
    }
    const outcome = await executeSingleClaimedTask(repoRoot, storePath, targetBranch, agentId, claimed.receipt, claimed.title, ttlMs, options);
    outcomes.push(outcome);
  }
})));
  let mergeReport: GitMergeCycleReport | undefined = undefined;
  if (options.drainMergeQueue === true) {
    mergeReport = await runGitSpeculativeMergeCycle({ "dryRun": false, repoRoot, storePath, targetBranch, "validateCmd": options.validateCmd });
  }
  const completed = (outcomes.filter(((o) => o.ok))).length;
  return { completed, concurrency, "failed": (outcomes.length - completed), mergeReport, outcomes, storePath, targetBranch };
};

/** Executes bun run worker CLI with strict unknown-flag validation. */
export const runWorkerCli = async (args: WorkerCliOptions): Promise<WorkerPoolReport | undefined> => {
  if (args.unknownFlags.length > 0) {
    {
      console.error(`Unknown option(s): ${args.unknownFlags.join(", ")}`);
      console.error(WORKER_CLI_USAGE);
      process.exit(2);
    }
  }
  if (args.help) {
    {
      process.stdout.write(WORKER_CLI_USAGE);
      return undefined;
    }
  }
  const report = await runWorkerPool({ "concurrency": args.concurrency, "customCmd": args.customCmd, "drainMergeQueue": args.drainMergeQueue, "maxTasks": args.maxTasks, "maxTurns": args.maxTurns, "model": args.model, "once": args.once, "printTimeout": args.printTimeout, "repoRoot": args.repoRoot, "runner": args.runner, "runnerBin": args.runnerBin, "scopes": args.scopes, "storePath": args.storePath, "targetBranch": args.targetBranch, "ttlMs": args.ttlMs, "validateCmd": args.validateCmd, "workerPrefix": args.workerPrefix });
  if (args.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`Worker pool (${report.concurrency} slot(s), target=${report.targetBranch}): completed=${report.completed} failed=${report.failed}\n`);
  }
  return report;
};
