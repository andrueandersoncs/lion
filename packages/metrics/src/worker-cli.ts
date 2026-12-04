// Generated from specs/metrics/worker-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Autonomous parallel worker pool CLI (bun run worker) spawning N isolated git branch worktrees, claiming tasks with OCC retries and TTL heartbeats, running agy/claude/cmd agents, enqueuing merge items, and optionally draining the speculative merge queue.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgentRunnerKind, clampHeartbeatMs, clampWorkerConcurrency, DEFAULT_AGENT_MODEL, runAgentPromptAsync } from "./agent-runner.ts";
import { cleanGitEnv } from "./git-env.ts";
import { gitExec as gitInDir, type GitMergeCycleReport, resolveGitSha, runGitSpeculativeMergeCycle } from "./merge-queue-cli.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { claimNextClaimableWork, clampLeaseTtlMs, openSharedQueueSession, parseScopeSpecs } from "./queue-cli.ts";
import { REPOSITORY } from "./sources.ts";
import { advanceWorkClock, completeWorkTask, DEFAULT_LEASE_TTL_MS, enqueueMergeItem, queryRows, recordWorkFriction, recordWorkTelemetry, releaseWorkLease, renewWorkLease, type WorkLeaseReceipt } from "./work-queue.ts";
import { collectMissingProcedureDeliverables, computeWorkerAfi, extractBlogSlugsFromPaths, formatBlogLiveUrl, isFeatureMagnitude } from "./worker-procedure-kernel.ts";

export interface WorkerTaskOutcome {
  readonly afi?: number | undefined;
  readonly agentId: string;
  readonly blogUrls?: readonly string[] | undefined;
  readonly branch: string;
  readonly costUsd?: number | undefined;
  readonly epoch: number;
  readonly error?: string | undefined;
  readonly headSha?: string | undefined;
  readonly mergedQueued: boolean;
  readonly missingDeliverables?: readonly string[] | undefined;
  readonly ok: boolean;
  readonly reportPath?: string | undefined;
  readonly taskId: string;
  readonly tokens?: number | undefined;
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
  readonly strictProcedure?: boolean | undefined;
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
  readonly strictProcedure?: boolean | undefined;
  readonly targetBranch: string;
  readonly ttlMs: number;
  readonly unknownFlags: readonly string[];
  readonly validateCmd?: string | undefined;
  readonly workerPrefix?: string | undefined;
}

export type WorkerTaskExecutor = (ctx: { readonly agentId: string; readonly branch: string; readonly epoch: number; readonly storePath: string; readonly taskId: string; readonly worktreeDir: string }) => Promise<{ readonly error?: string | undefined; readonly ok: boolean; readonly turns?: number | undefined }>;

export const DEFAULT_WORKER_PRINT_TIMEOUT: string = "600s";

const WORKER_CLI_USAGE: string = "Usage: bun run worker [options]\n\nOptions:\n  --concurrency <n>       Parallel worker count (1..16, default: 2)\n  --runner <agy|claude|cmd> Headless agent runner (default: agy)\n  --runner-bin <path>     Explicit path to agy or claude executable\n  --model <id>            Model id (default: gemini-4-neon-medium)\n  --print-timeout <dur>   Headless agy timeout (default: 600s)\n  --cmd <shell-cmd>       Custom shell executor when --runner cmd is used\n  --target <branch>       Target branch to fork from & merge into (default: main)\n  --scope <write:p,read:p> Optional scope lock(s) added alongside per-task [scope:...] tags\n  --ttl <ms>              Lease TTL in milliseconds (default: 300000)\n  --max-tasks <n>         Maximum tasks processed per worker slot\n  --max-turns <n>         Maximum turns for claude runner (default: 30)\n  --validate-cmd <cmd>    Verification command run before enqueuing merge item\n  --strict-procedure      Fail closed if M/L/P-N or research tasks miss history note, blog post, or property tests\n  --drain-merge-queue     Run speculative merge-queue cycle after workers finish\n  --once                  Each worker executes at most one claimed task\n  --store <path>          Override shared SQLite WAL path (default: <git-common-dir>/lion-project.sqlite)\n  --prefix <id>           Worker agent-id prefix (default: worker)\n  --json                  Emit structured JSON report\n  --help                  Show this help message\n";

const LOCAL_STORE_CHAINS: Map<string, Promise<unknown>> = new Map();

const sleepMs = (ms: number): Promise<void> =>
  new Promise(((resolve) => setTimeout(resolve, ms)));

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

const collectChangedRepoPaths = (wtDir: string, baseSha: string): readonly string[] => {
  const paths = new Set<string>();
  const diffRes = gitInDir(wtDir, ["diff", "--name-only", baseSha]);
  if (diffRes.ok) {
    for (const rawLine of diffRes.stdout.split("\n")) {
      {
        const trimmed = rawLine.trim();
        if (trimmed.length > 0) {
          paths.add(trimmed);
        }
      }
    }
  }
  const stRes = gitInDir(wtDir, ["status", "--porcelain", "-uall"]);
  if (stRes.ok) {
    for (const rawLine of stRes.stdout.split("\n")) {
      if (rawLine.length > 3) {
        {
          const entry = (rawLine.slice(3)).trim();
          if (entry.length > 0) {
            paths.add(entry);
          }
        }
      }
    }
  }
  return (Array.from(paths)).sort();
};

const lookupWorkTaskMeta = async (session: Awaited<ReturnType<typeof openSharedQueueSession>>["session"], taskId: string): Promise<{ readonly magnitude: string; readonly title: string | undefined }> => {
  const rows = await queryRows(session, ["query", ["work/task", ["quote", taskId], "?title", "?mag", "?_status", "?_ts"]]);
  const first = rows[0];
  if (first === undefined) {
    return { "magnitude": "S", "title": undefined };
  }
  return { "magnitude": String((first["mag"] ?? "S")), "title": String((first["title"] ?? "")) };
};

/** Builds the full Lion Procedure instruction prompt for an autonomous worker including DB-first preflight, reified plan, property tests, live docs-model/blog publishing, friction recording, and research probe verification. */
export const buildWorkerPrompt = (taskId: string, taskTitle: string | undefined, agentId: string, epoch: number, branch: string, magnitude: string = "M"): string => {
  const isResearch = taskId.startsWith("res-");
  const needsFullProcedure = isFeatureMagnitude(magnitude) || isResearch;
  const featureChecklist = needsFullProcedure ? `\nFull Lion Procedure (required for magnitude ${magnitude} / feature tasks per AGENTS.md):\n1. Reify your plan in Lion via \`bun run history new-note <topic>\`, confirm \`bun run history plan <topic>\` starts \`[TODO]\`, reach \`plan_complete\`, and run \`bun run history write && bun run history check\`.\n2. Edit declarative specs (\`specs/\`), never generated TS; write property-based tests (\`it.prop\`/\`it.effect.prop\`).\n3. Update \`docs-model/\` and publish a live website blog post at \`docs-model/blog/<slug>.json\` (with runnable examples, measured facts, and Twitter/X summary), then run \`bun run docs\` (generating \`docs/blog.html\` and \`docs/blog/<slug>.html\`).\n4. When you hit structural friction, record root-cause class lessons in \`policy/friction/<topic>.json\`.\n${isResearch ? "5. Because this is a research-promoted task (`res-*`), run `(cd research && node ../skills/lion-research/scripts/replay.mjs)` and confirm the candidate's live capability probe flips in `bun run research-runner roadmap`.\n" : ""}` : "";
  return `Autonomous Lion worker ${agentId} on branch ${branch} (epoch ${epoch}, magnitude ${magnitude}) executing queued work/task \`${taskId}\`.\nTask instruction: ${taskTitle ?? taskId}\nDB-first v2 procedure: First run \`bun run project:prime --fast\` (passing your target files with \`--files\`), act directly on its [spec_generated], [standing_rule], [friction_trap], [active_lock], Quick test cmd, and Spec DSL tip outputs. Never hand-edit generated TS files.${featureChecklist}Verify your changes (\`bun run extract --changed && bun run extract --check && bun run policy && bun run check\`) and leave your verified changes in the working tree without running \`git commit\` (the worker orchestrator validates, persists telemetry/run reports, and commits your branch to the speculative merge queue).\n`;
};

const cleanupWorkerWorktree = (repoRoot: string, wtDir: string): void => {
  gitInDir(repoRoot, ["worktree", "remove", "--force", wtDir]);
  rmSync(wtDir, { "force": true, "recursive": true });
  return;
};

const executeSingleClaimedTask = async (repoRoot: string, storePath: string, targetBranch: string, agentId: string, receipt: WorkLeaseReceipt, taskTitle: string | undefined, magnitude: string, ttlMs: number, options: WorkerPoolOptions): Promise<WorkerTaskOutcome> => {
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
  let tokens: number = 0;
  let costUsd: number = 0;
  let extractBounces: number = 0;
  let policyBounces: number = 0;
  let lintBounces: number = 0;
  let queriedBeforeFirstEdit: boolean = true;
  let finalText: string = "";
  let changedFiles: readonly string[] = [] as readonly string[];
  let blogUrls: readonly string[] = [] as readonly string[];
  let missingDeliverables: readonly string[] = [] as readonly string[];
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
        const runRes = await runAgentPromptAsync({ "customCmd": options.customCmd, "cwd": wtDir, "extraEnv": { "LION_PROJECT_DB": storePath, "LION_TASK_ID": receipt.taskId, "LION_TASK_TITLE": (taskTitle ?? receipt.taskId), "LION_WORKER_BRANCH": branch, "LION_WORKER_EPOCH": String(receipt.epoch), "LION_WORKER_ID": agentId }, "maxTurns": options.maxTurns, "model": (options.model ?? DEFAULT_AGENT_MODEL), "printTimeout": (options.printTimeout ?? DEFAULT_WORKER_PRINT_TIMEOUT), "prompt": buildWorkerPrompt(receipt.taskId, taskTitle, agentId, receipt.epoch, branch, magnitude), "rolloutId": `${receipt.taskId}#e${receipt.epoch}`, "runner": (options.runner ?? "agy"), "runnerBin": options.runnerBin });
        ok = runRes.exitCode === 0;
        turns = runRes.parsed.turns;
        tokens = runRes.parsed.totalTokens;
        costUsd = runRes.parsed.costUsd;
        extractBounces = runRes.parsed.extractBounces;
        policyBounces = runRes.parsed.policyBounces;
        lintBounces = runRes.parsed.lintBounces;
        queriedBeforeFirstEdit = runRes.parsed.queriedBeforeFirstEdit;
        finalText = runRes.parsed.finalText;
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
    {
      changedFiles = collectChangedRepoPaths(wtDir, baseSha);
      const blogSlugs = extractBlogSlugsFromPaths(changedFiles);
      blogUrls = blogSlugs.map(formatBlogLiveUrl);
      const hasHistoryNote = changedFiles.some(((p: string) => p.startsWith("history/notes/") && p.endsWith(".json")));
      const hasBlogPost = blogSlugs.length > 0;
      const hasTestFile = changedFiles.some(((p: string) => p.endsWith(".test.ts") || p.endsWith(".test.tsx")));
      missingDeliverables = collectMissingProcedureDeliverables(magnitude, receipt.taskId.startsWith("res-"), hasHistoryNote, hasBlogPost, hasTestFile);
      if (ok && (options.strictProcedure === true) && (missingDeliverables.length > 0)) {
        {
          ok = false;
          errMsg = `procedure-missing:${missingDeliverables.join(",")}`;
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
  const afi = computeWorkerAfi(extractBounces, policyBounces, lintBounces, queriedBeforeFirstEdit);
  const runId = `${receipt.taskId}-e${receipt.epoch}`;
  const reportDir = join(repoRoot, ".cache/worker-runs");
  const reportPath = join(reportDir, `${sanitizeBranchSegment(receipt.taskId)}-e${receipt.epoch}.json`);
  try {
    {
      mkdirSync(reportDir, { "recursive": true });
      writeFileSync(reportPath, `${JSON.stringify({ afi, agentId, blogUrls, branch, changedFiles, costUsd, "epoch": receipt.epoch, "error": errMsg, extractBounces, finalText, headSha, lintBounces, magnitude, missingDeliverables, ok, policyBounces, queriedBeforeFirstEdit, "taskId": receipt.taskId, taskTitle, tokens, turns }, null, 2)}\n`, "utf8");
    }
  } catch (reportErr) {
    undefined;
  }
  if (ok) {
    {
      const hasCommits = headSha !== baseSha;
      await withSharedQueueRetry(repoRoot, storePath, (async (s) => {
  if (hasCommits) {
    await enqueueMergeItem(s, { baseSha, branch, "epoch": receipt.epoch, headSha, "id": `mq-${receipt.taskId}-e${receipt.epoch}`, "status": "queued" });
  }
  await recordWorkTelemetry(s, { afi, agentId, costUsd, "hfi": 0, magnitude, "passed": true, runId, tokens, turns });
  if (afi > 0) {
    await recordWorkFriction(s, { agentId, "category": "worker-bounce", "id": `fr-bounce-${runId}`, "source": "agent", "summary": `extract=${extractBounces} policy=${policyBounces} lint=${lintBounces} qba=${queriedBeforeFirstEdit}`, "turn": turns });
  }
  if (missingDeliverables.length > 0) {
    await recordWorkFriction(s, { agentId, "category": "procedure-gap", "id": `fr-proc-${runId}`, "source": "agent", "summary": `missing deliverables: ${missingDeliverables.join(", ")}`, "turn": turns });
  }
  return await completeWorkTask(s, { agentId, "epoch": receipt.epoch, "taskId": receipt.taskId });
}));
      return { afi, agentId, blogUrls, branch, costUsd, "epoch": receipt.epoch, headSha, "mergedQueued": hasCommits, missingDeliverables, "ok": true, reportPath, "taskId": receipt.taskId, tokens, turns };
    }
  }
  await withSharedQueueRetry(repoRoot, storePath, (async (s) => {
  await releaseWorkLease(s, { agentId, "epoch": receipt.epoch, "taskId": receipt.taskId });
  await recordWorkTelemetry(s, { afi, agentId, costUsd, "hfi": 1, magnitude, "passed": false, runId, tokens, turns });
  return await recordWorkFriction(s, { agentId, "category": ((errMsg !== undefined) && errMsg.startsWith("procedure-missing:") ? "procedure-missing" : "worker-failure"), "id": `fr-${receipt.taskId}-e${receipt.epoch}`, "source": "agent", "summary": (errMsg ?? "worker task failed"), "turn": turns });
}));
  return { afi, agentId, blogUrls, branch, costUsd, "epoch": receipt.epoch, "error": errMsg, "mergedQueued": false, missingDeliverables, "ok": false, reportPath, "taskId": receipt.taskId, tokens, turns };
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
  const meta = await lookupWorkTaskMeta(s, rec.taskId);
  return { "magnitude": meta.magnitude, "receipt": rec, "title": meta.title };
}));
    if (claimed === undefined) {
      break;
    }
    const outcome = await executeSingleClaimedTask(repoRoot, storePath, targetBranch, agentId, claimed.receipt, claimed.title, claimed.magnitude, ttlMs, options);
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
  const report = await runWorkerPool({ "concurrency": args.concurrency, "customCmd": args.customCmd, "drainMergeQueue": args.drainMergeQueue, "maxTasks": args.maxTasks, "maxTurns": args.maxTurns, "model": args.model, "once": args.once, "printTimeout": args.printTimeout, "repoRoot": args.repoRoot, "runner": args.runner, "runnerBin": args.runnerBin, "scopes": args.scopes, "storePath": args.storePath, "strictProcedure": args.strictProcedure, "targetBranch": args.targetBranch, "ttlMs": args.ttlMs, "validateCmd": args.validateCmd, "workerPrefix": args.workerPrefix });
  if (args.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    {
      process.stdout.write(`Worker pool (${report.concurrency} slot(s), target=${report.targetBranch}): completed=${report.completed} failed=${report.failed}\n`);
      for (const o of report.outcomes) {
        {
          for (const url of o.blogUrls ?? []) {
            process.stdout.write(`  Blog (${o.taskId}): ${url}\n`);
          }
        }
      }
    }
  }
  return report;
};
