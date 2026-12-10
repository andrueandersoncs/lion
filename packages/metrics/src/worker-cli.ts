/**
 * Autonomous parallel worker pool CLI (bun run worker) spawning N isolated git branch worktrees, claiming tasks with OCC retries and TTL heartbeats, running agy/lion/cmd agents, enqueuing merge items, and optionally draining the speculative merge queue.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
  appendCoordAgentEvent,
  releaseCoordSessionLocks,
  upsertCoordSession,
} from "@lionlang/cli/runtime";
import {
  createOsc7501Reporter,
  createRexShellAdapter,
  findRexBinary,
  type OscStreamWriter,
  type RexClient,
  shouldEnableRexSupervision,
} from "@lionlang/rex";
import { Effect } from "effect";
import { shouldDistillContrastiveBounce } from "../../agent/src/guardrail-utility-kernel.ts";
import type {
  AgentPhaseLatency,
  ModelAdapter,
} from "../../agent/src/runtime.ts";
import {
  type AgentRunnerKind,
  capWorkerConcurrencyForModel,
  clampHeartbeatMs,
  clampWorkerConcurrency,
  DEFAULT_WORKER_MODEL,
  MAX_WORKER_CONCURRENCY,
  runAgentPromptAsync,
} from "./agent-runner.ts";
import { loadBoardBriefingForWorker } from "./board-cli.ts";
import {
  shouldRunIsolatedSlotProcesses,
  tryFetchRemotePromptGuardrails,
} from "./datalog-rpc.ts";
import {
  type BottomUpFleetOptions,
  type BottomUpFleetPlan,
  buildWorkerBriefing,
  type CombinedPatchVerdict,
  type CombinePatchVerification,
  type ConfirmedPatchInput,
  combineConfirmedWorkerPatches,
  type FleetWorkerBriefing,
  type FleetWorkerSummary,
  planBottomUpFleetRound,
} from "./fleet-orchestrator.ts";
import { cleanGitEnv } from "./git-env.ts";
import {
  computeCodeFingerprint,
  tryAutoFastForwardCheckout,
  WORKER_WATCHED_PATHS,
} from "./hot-reload.ts";
import {
  classifyWorkerRepairWaveAction,
  DEFAULT_STALL_WAVE_LIMIT,
  didWorkerRepairMakeProgress,
  workerFailureStageRank,
} from "./infinite-retry-kernel.ts";
import { recordIterationTimingSafe } from "./iteration-speed-telemetry.ts";
import {
  formatAutofixSummary,
  remediateLionJsonFiles,
} from "./lion-autofix.ts";
import {
  clearAgentObservations,
  queryStaleObservations,
  recordFileObservation,
} from "./mcp-repo.ts";
import {
  type GitMergeCycleReport,
  gitExec as gitInDir,
  resolveGitSha,
  runGitSpeculativeMergeCycle,
} from "./merge-queue-cli.ts";
import {
  type OpsUserPrincipleItem,
  queryUserPrinciples,
} from "./ops-alignment.ts";
import { HOT_RELOAD_EXIT_CODE, shouldTriggerHotReload } from "./ops-kernel.ts";
import {
  hashRepoFile,
  resolveSharedProjectDbPath,
} from "./project-db-collectors.ts";
import {
  claimNextClaimableWork,
  clampLeaseTtlMs,
  clampWatchIntervalMs,
  extractTaskScopeSpecs,
  parseScopeSpecs,
  queryWallClockExpiredLeaseTaskIds,
  withSharedQueueRetry as runWithSharedQueueRetry,
  type SharedQueueSessionHandle,
  sleepWatchMs,
} from "./queue-cli.ts";
import { REPOSITORY } from "./sources.ts";
import {
  advanceWorkClock,
  completeWorkTask,
  DEFAULT_LEASE_TTL_MS,
  DEFAULT_WORKER_PROGRESS_POST_INTERVAL_MS,
  enqueueMergeItem,
  MAX_WORKER_PROGRESS_POSTS_PER_EPOCH,
  markWorkTaskMerging,
  postBoardMessage,
  queryRows,
  queryWorkGoalFeedback,
  queryWorkGoals,
  recordVerificationGate,
  recordWorkerHeartbeat,
  recordWorkFriction,
  recordWorkMilestone,
  recordWorkTelemetry,
  releaseWorkLease,
  renewWorkLease,
  reopenWorkTaskForContinuousRetry,
  resolveWorkerHeartbeatTimestampMs,
  shouldEmitWorkerProgressPost,
  type WorkGoalFeedbackRow,
  type WorkGoalRow,
  type WorkLeaseReceipt,
} from "./work-queue.ts";
import {
  appendWorkerLogLine,
  buildWorkerPrompt,
  collectChangedRepoPaths,
  DEFAULT_FAST_WORKER_VALIDATE_CMD,
  DEFAULT_HEARTBEAT_SUMMARY_EVERY,
  emitDedupedWorkerHeartbeat,
  execCmdAsync,
  findPriorWipContextAndMerge,
  formatWorkerSelfRepairPrompt,
  nextHeartbeatSuppressedCount,
  persistWorkerRunReport,
  resolveSharedWorkerRunsDir,
  runIsolatedWorkerSlotWave,
  runWorktreeFastPrep,
  runWorktreeVerifyTail,
  sanitizeBranchSegment,
  shouldEmitWorkerHeartbeatLog,
  type WorkerResumeContext,
} from "./worker-cli-helpers.ts";
import {
  loadLiveFleetBriefingSection,
  pruneLiveFleetStateOnExit,
  recordLiveFleetWaveSnapshot,
} from "./worker-fleet-live.ts";
import {
  enqueueDiscoveredFollowups,
  mergeWorkerMergeReports,
} from "./worker-followups.ts";
import {
  buildGuardrailOutcomeProgram,
  buildSeedMemoryFormsForLionAgent,
  type PromptMemoryGuardrailItem,
  selectPromptGuardrailsForTask,
} from "./worker-memory-loop.ts";
import {
  collectMissingProcedureDeliverablesForKind,
  computeWorkerAfi,
  extractBlogSlugsFromPaths,
  formatBlogLiveUrl,
  inferTaskKind,
  shouldAllowWorkerCompletion,
} from "./worker-procedure-kernel.ts";
import {
  type ActiveWorkerWorktreeEntry,
  finalizeWorkerWorktreeCommit,
  installWorkerSignalTraps,
  type WorkerSignalShutdownInfo,
} from "./worker-signal-checkpoint.ts";
import {
  formatAgentStreamLogLines,
  normalizeIntegrityMode,
  recordWorkerRunTrace,
  runIndependentVerificationGate,
  type WorkerIntegrityMode,
  type WorkerVerificationGateResult,
  type WorkerVerifierExecutor,
} from "./worker-verifier.ts";
import {
  ensureWorkerWorktreeExists,
  ensureWorktreeDepsInstalledAsync,
  removeWorktreeCleanly,
  writeWorktreeOwnerPid,
} from "./worktree-lifecycle.ts";

export { screenCheating } from "./failure-analysis.ts";
export {
  appendWorkerLogLine,
  buildWorkerPrompt,
  DEFAULT_HEARTBEAT_SUMMARY_EVERY,
  formatWorkerHeartbeatLogLine,
  nextHeartbeatSuppressedCount,
  normalizeWorkerGateLabel,
  parsePorcelainZPaths,
  resolveSharedWorkerRunsDir,
  sanitizeBranchSegment,
  shouldEmitWorkerHeartbeatLog,
  type WorkerResumeContext,
} from "./worker-cli-helpers.ts";
export { buildAutoDistilledWorkerMemoryProgram } from "./worker-memory-loop.ts";
export {
  type ActiveWorkerWorktreeEntry,
  classifySignalKillTarget,
  collectDescendantProcesses,
  commitWorkerWipCheckpoint,
  forwardTerminationToChildGroups,
  parsePsProcessTable,
  resolveSignalExitCode,
  selectSignalForwardTargets,
  shouldTrapWorkerSignal,
  type WorkerSignalShutdownInfo,
} from "./worker-signal-checkpoint.ts";
export {
  buildWorkerRunTraceIngestProgram,
  formatAgentStreamLogLines,
  normalizeIntegrityMode,
  recordWorkerRunTrace,
  runIndependentVerificationGate,
  type WorkerIntegrityMode,
  type WorkerTraceRunInput,
  type WorkerVerificationGateResult,
  type WorkerVerifierExecutor,
} from "./worker-verifier.ts";

export interface WorkerTaskOutcome {
  readonly afi?: number | undefined;
  readonly agentId: string;
  readonly blogUrls?: readonly string[] | undefined;
  readonly branch: string;
  readonly costUsd?: number | undefined;
  readonly enqueuedFollowups?: readonly string[] | undefined;
  readonly epoch: number;
  readonly error?: string | undefined;
  readonly headSha?: string | undefined;
  readonly mergedQueued: boolean;
  readonly missingDeliverables?: readonly string[] | undefined;
  readonly ok: boolean;
  readonly reportPath?: string | undefined;
  readonly resumedFromBranch?: string | undefined;
  readonly selfRepairs?: number | undefined;
  readonly stalePaths?: readonly string[] | undefined;
  readonly taskId: string;
  readonly tokens?: number | undefined;
  readonly turns: number;
  readonly verificationGate?: WorkerVerificationGateResult | undefined;
  readonly wipSaved?: boolean | undefined;
}

export interface WorkerPoolOptions {
  readonly advanceClock?: boolean | undefined;
  readonly autoPush?: boolean | undefined;
  readonly clockNowMs?: number | undefined;
  readonly concurrency?: number | undefined;
  readonly customCmd?: string | undefined;
  readonly drainMergeQueue?: boolean | undefined;
  readonly effort?: string | undefined;
  readonly executeTask?: WorkerTaskExecutor | undefined;
  readonly exitOnHotReload?: boolean | undefined;
  readonly exitOnSignal?: boolean | undefined;
  readonly integrityMode?: WorkerIntegrityMode | undefined;
  readonly json?: boolean | undefined;
  readonly lionModelAdapter?: ModelAdapter | undefined;
  readonly maxIdlePolls?: number | undefined;
  readonly maxRepairs?: number | undefined;
  readonly maxTasks?: number | undefined;
  readonly maxTurns?: number | undefined;
  readonly maxVerifierRounds?: number | undefined;
  readonly model?: string | undefined;
  readonly noDefaultValidate?: boolean | undefined;
  readonly once?: boolean | undefined;
  readonly onSignalShutdown?:
    | ((info: WorkerSignalShutdownInfo) => void)
    | undefined;
  readonly pollMs?: number | undefined;
  readonly printTimeout?: string | undefined;
  readonly regenCmd?: string | undefined;
  readonly repoRoot?: string | undefined;
  readonly rex?: boolean | undefined;
  readonly rexClient?: RexClient | undefined;
  readonly rexOscStream?: OscStreamWriter | undefined;
  readonly runner?: AgentRunnerKind | undefined;
  readonly runnerBin?: string | undefined;
  readonly scopes?: readonly string[] | undefined;
  readonly slotChild?: boolean | undefined;
  readonly storePath?: string | undefined;
  readonly strictProcedure?: boolean | undefined;
  readonly targetBranch?: string | undefined;
  readonly ttlMs?: number | undefined;
  readonly validateCmd?: string | undefined;
  readonly verifierModel?: string | undefined;
  readonly verifyTask?: WorkerVerifierExecutor | undefined;
  readonly watch?: boolean | undefined;
  readonly workerPrefix?: string | undefined;
}

export interface WorkerPoolReport {
  readonly completed: number;
  readonly concurrency: number;
  readonly failed: number;
  readonly hotReloadRequested?: boolean | undefined;
  readonly mergeReport?: GitMergeCycleReport | undefined;
  readonly outcomes: readonly WorkerTaskOutcome[];
  readonly staleCount?: number | undefined;
  readonly storePath: string;
  readonly targetBranch: string;
  readonly terminatedBySignal?: "SIGINT" | "SIGTERM" | undefined;
  readonly totalTokens?: number | undefined;
  readonly watchWaves?: number | undefined;
}

export interface WorkerCliOptions {
  readonly autoPush?: boolean | undefined;
  readonly concurrency: number;
  readonly customCmd?: string | undefined;
  readonly drainMergeQueue: boolean;
  readonly effort?: string | undefined;
  readonly exitOnHotReload?: boolean | undefined;
  readonly help: boolean;
  readonly integrityMode?: WorkerIntegrityMode | undefined;
  readonly json: boolean;
  readonly maxIdlePolls?: number | undefined;
  readonly maxRepairs?: number | undefined;
  readonly maxTasks?: number | undefined;
  readonly maxTurns?: number | undefined;
  readonly maxVerifierRounds?: number | undefined;
  readonly model: string;
  readonly noDefaultValidate?: boolean | undefined;
  readonly noHotReload?: boolean | undefined;
  readonly once: boolean;
  readonly pollMs?: number | undefined;
  readonly printTimeout: string;
  readonly regenCmd?: string | undefined;
  readonly repoRoot?: string | undefined;
  readonly rex?: boolean | undefined;
  readonly runner: AgentRunnerKind;
  readonly runnerBin?: string | undefined;
  readonly scopes?: readonly string[] | undefined;
  readonly slotChild?: boolean | undefined;
  readonly storePath?: string | undefined;
  readonly strictProcedure?: boolean | undefined;
  readonly targetBranch: string;
  readonly ttlMs: number;
  readonly unknownFlags: readonly string[];
  readonly validateCmd?: string | undefined;
  readonly verifierModel?: string | undefined;
  readonly watch: boolean;
  readonly workerPrefix?: string | undefined;
}

export type WorkerTaskExecutor = (ctx: {
  readonly agentId: string;
  readonly branch: string;
  readonly epoch: number;
  readonly storePath: string;
  readonly taskId: string;
  readonly worktreeDir: string;
}) => Promise<{
  readonly error?: string | undefined;
  readonly finalText?: string | undefined;
  readonly ok: boolean;
  readonly turns?: number | undefined;
}>;

export const DEFAULT_WORKER_PRINT_TIMEOUT: string = "0s";

export const DEFAULT_WORKER_VALIDATE_CMD: string =
  DEFAULT_FAST_WORKER_VALIDATE_CMD;

const WORKER_CLI_USAGE: string =
  "Usage: bun run worker [options]\n\nGeneric oldest-first FIFO worker pool over Lion's shared CALM work queue.\n\nOptions:\n  --concurrency <n>       Parallel worker count (1..16, default: 16 max parallelism)\n  --runner <lion|agy|cmd> Headless agent runner (default: lion; dogfoods @lionlang/agent)\n  --runner-bin <path>     Explicit path to agy executable\n  --model <id>            Model id (default: qwen/qwen4-35b-a3b on LM Studio; claude-* ids such as claude-opus-high run on Claude Code)\n  --effort <level>        Reasoning effort for agy/Claude Code (low|medium|high|xhigh|max, default: high)\n  --print-timeout <dur>   Headless agy timeout (default: 0s = no timeout)\n  --max-repairs <n>       Consecutive non-improving self-repair stall limit per wave (default: 2; unbounded while progressing)\n  --cmd <shell-cmd>       Custom shell executor when --runner cmd is used\n  --target <branch>       Target branch to fork from & merge into (default: main)\n  --scope <write:p,read:p> Optional scope lock(s) added alongside per-task [scope:...] tags\n  --ttl <ms>              Lease TTL in milliseconds (default: 300000)\n  --watch                 Keep polling for arriving tasks as a continuous swarm daemon\n  --no-hot-reload         Disable zero-downtime wave-boundary hot-reload in --watch mode\n  --poll <ms>             Daemon poll interval in ms (100..60000, default: 2000)\n  --max-idle <n>          Stop --watch daemon after N consecutive idle polls (default: 0 = forever)\n  --max-tasks <n>         Maximum tasks processed per worker slot per wave\n  --max-turns <n>         Maximum turns for lion runner (default: 30)\n  --validate-cmd <cmd>    Verification command run before enqueuing merge item\n  --verifier-model <id>   Independent verifier model for M/L/P-N gate (default: --model)\n  --integrity-mode <mode> Verifier integrity mode: strict|standard|benchmark (default: strict)\n  --max-verifier-rounds <n> Bounded verifier critique rounds (0..3, default: 2)\n  --regen-cmd <cmd>       Single-batch regen command run before validation during merge landing\n  --no-default-validate   Disable default fast worker validation gate (bun run extract --check && bun run typecheck, targeted tests)\n  --strict-procedure      Opt in to full procedure deliverables (history-note, blog-post, property-tests; default: fast code-and-tests)\n  --slot-child            Internal single-slot isolated OS worker process mode\n  --no-drain-merge-queue  Leave completed worker branches queued without immediate merge-queue landing (default: drain ON)\n  --no-auto-push          Skip automatic git push after worker-drained landings (default: push ON)\n  --once                  Each worker executes at most one claimed task per wave\n  --rex                   Enable Superlogical Rex OSC 7501 progress & watchable panes (auto-detected under $REX_BLOCK)\n  --store <path>          Override shared SQLite WAL path (default: <git-common-dir>/lion-project.sqlite)\n  --prefix <id>           Worker agent-id prefix (default: worker)\n  --json                  Emit structured JSON report\n  --help                  Show this help message\n";

/** Clamps continuous worker daemon poll interval into [100, 60_000] ms via the SMT-proved clampWatchIntervalMs helper. */
export const clampWorkerPollMs = (pollMs: number): number =>
  clampWatchIntervalMs(pollMs);

const withSharedQueueRetry = async <T>(
  repoRoot: string,
  storePath: string,
  fn: (session: SharedQueueSessionHandle["session"]) => Promise<T>,
  maxAttempts = 8
): Promise<T> =>
  runWithSharedQueueRetry(
    repoRoot,
    storePath,
    async (handle) => await fn(handle.session),
    maxAttempts
  );

const lookupWorkTaskMeta = async (
  session: SharedQueueSessionHandle["session"],
  taskId: string
): Promise<{
  readonly magnitude: string;
  readonly title: string | undefined;
}> => {
  const rows = await queryRows(session, [
    "query",
    ["work/task", ["quote", taskId], "?title", "?mag", "?_status", "?_ts"],
  ]);
  const first = rows[0];
  if (first === undefined) {
    return { magnitude: "S", title: undefined };
  }
  return {
    magnitude: String(first["mag"] ?? "S"),
    title: String(first["title"] ?? ""),
  };
};

const cleanupWorkerWorktree = (repoRoot: string, wtDir: string): void =>
  removeWorktreeCleanly(repoRoot, wtDir);

/** Builds a self-repair continuation prompt preserving a bounded excerpt of the prior attempt's finalText handoff and tailoring guidance for empty-diff vs already-modified worktrees. */
export const buildWorkerSelfRepairPrompt = (
  taskId: string,
  taskTitle: string | undefined,
  passNum: number,
  maxRepairs: number,
  repairDiag: string,
  priorFinalText: string,
  changedFiles: readonly string[],
  validateCmd: string
): string =>
  formatWorkerSelfRepairPrompt(
    taskId,
    taskTitle,
    passNum,
    maxRepairs,
    repairDiag,
    priorFinalText,
    changedFiles,
    validateCmd
  );

const executeSingleClaimedTask = async (
  repoRoot: string,
  storePath: string,
  targetBranch: string,
  agentId: string,
  receipt: WorkLeaseReceipt,
  taskTitle: string | undefined,
  magnitude: string,
  ttlMs: number,
  options: WorkerPoolOptions,
  activeWorktrees:
    | Map<string, ActiveWorkerWorktreeEntry>
    | undefined = undefined
): Promise<WorkerTaskOutcome> => {
  const baseSha = resolveGitSha(repoRoot, targetBranch);
  const branch = `worker/${sanitizeBranchSegment(receipt.taskId)}-e${receipt.epoch}`;
  const wtDir = mkdtempSync(join(tmpdir(), "lion-worker-wt-"));
  const addRes = await execCmdAsync(
    "git",
    ["worktree", "add", "-B", branch, wtDir, baseSha],
    repoRoot
  );
  if (!addRes.ok) {
    rmSync(wtDir, { force: true, recursive: true });
    await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (s) =>
        await releaseWorkLease(s, {
          agentId,
          epoch: receipt.epoch,
          taskId: receipt.taskId,
        })
    );
    return {
      agentId,
      branch,
      epoch: receipt.epoch,
      error: `worktree-add-failed:${addRes.stderr}`,
      mergedQueued: false,
      ok: false,
      taskId: receipt.taskId,
      turns: 0,
    };
  }
  writeWorktreeOwnerPid(wtDir);
  const wtEntry = {
    agentId,
    branch,
    checkpointed: false,
    epoch: receipt.epoch,
    taskId: receipt.taskId,
    workerLogPath: join(
      resolveSharedWorkerRunsDir(repoRoot, storePath),
      `${sanitizeBranchSegment(receipt.taskId)}-e${receipt.epoch}.log`
    ),
    wtDir,
  };
  if (activeWorktrees !== undefined) {
    activeWorktrees.set(branch, wtEntry);
  }
  const hbMs = clampHeartbeatMs(ttlMs);
  let hbInFlight = false;
  let workerStopped = false;
  const taskStartMs = Date.now();
  let depsInstallMs = -1;
  let verifyGateMs = -1;
  let activeGate = "setup";
  const hbState = { lastGate: "", suppressed: 0 };
  let lastProgressMs: number = taskStartMs;
  let lastProgressPostMs = 0;
  let progressSteps = 0;
  let progressPostsEmitted = 0;
  let lastProgressSummary = "claimed";
  const noteProgress = (summary: string) => {
    lastProgressMs = Date.now();
    progressSteps += 1;
    lastProgressSummary = summary.slice(0, 140);
  };
  const workerPid = process.pid;
  const workerLogPath = join(
    resolveSharedWorkerRunsDir(repoRoot, storePath),
    `${sanitizeBranchSegment(receipt.taskId)}-e${receipt.epoch}.log`
  );
  appendWorkerLogLine(
    workerLogPath,
    `[${agentId}] claimed ${receipt.taskId} (epoch ${receipt.epoch}, pid ${workerPid}, branch ${branch})`
  );
  try {
    await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (s) =>
        await recordWorkerHeartbeat(s, {
          agentId,
          branch,
          epoch: receipt.epoch,
          phase: "running",
          pid: workerPid,
          taskId: receipt.taskId,
          updatedAtMs: Date.now(),
        }),
      3
    );
  } catch (initHbErr) {
    undefined;
  }
  try {
    upsertCoordSession(storePath, {
      agentId: `worker:${agentId}`,
      branch,
      host: "worker",
      intent: taskTitle ?? receipt.taskId,
      pid: workerPid,
      status: "active",
      taskId: receipt.taskId,
      ttlMs,
      worktree: basename(wtDir),
    });
  } catch (_coordInitErr) {}
  try {
    appendCoordAgentEvent(storePath, {
      agentId: `worker:${agentId}`,
      branch,
      detail: taskTitle ?? receipt.taskId,
      eventKind: "worker_claimed",
      host: "worker",
      pathOrTool: "worker-pool",
      taskId: receipt.taskId,
    });
  } catch (_coordEvErr) {}
  const hbTimer = setInterval(() => {
    if (hbInFlight || workerStopped) {
      return;
    }
    hbInFlight = true;
    return withSharedQueueRetry(
      repoRoot,
      storePath,
      async (s) => {
        const hbNow = Date.now();
        await renewWorkLease(s, {
          agentId,
          epoch: receipt.epoch,
          nowMs: hbNow,
          taskId: receipt.taskId,
          ttlMs,
        });
        const hbPhase =
          activeGate.startsWith("verify:") || activeGate.startsWith("validate:")
            ? "validating"
            : "running";
        const hbProgressMs = resolveWorkerHeartbeatTimestampMs(
          hbNow,
          lastProgressMs,
          options.executeTask === undefined && activeGate === "agent"
        );
        await recordWorkerHeartbeat(s, {
          agentId,
          branch,
          epoch: receipt.epoch,
          phase: hbPhase,
          pid: workerPid,
          taskId: receipt.taskId,
          updatedAtMs: hbProgressMs,
        });
        if (
          shouldEmitWorkerProgressPost(
            hbNow,
            lastProgressMs,
            lastProgressPostMs,
            progressPostsEmitted,
            DEFAULT_WORKER_PROGRESS_POST_INTERVAL_MS,
            MAX_WORKER_PROGRESS_POSTS_PER_EPOCH
          )
        ) {
          const nextPostIdx = progressPostsEmitted + 1;
          await postBoardMessage(s, {
            author: agentId,
            body: `[progress] step=${progressSteps} gate=${activeGate} ${lastProgressSummary}`,
            createdMs: hbNow,
            kind: "status",
            postId: `prog-${receipt.taskId}-e${receipt.epoch}-${nextPostIdx}`,
            taskId: receipt.taskId,
          });
          lastProgressPostMs = hbNow;
          progressPostsEmitted = nextPostIdx;
        }
        try {
          upsertCoordSession(storePath, {
            agentId: `worker:${agentId}`,
            branch,
            host: "worker",
            intent: taskTitle ?? receipt.taskId,
            nowMs: hbNow,
            pid: workerPid,
            status: "active",
            taskId: receipt.taskId,
            ttlMs,
            worktree: basename(wtDir),
          });
        } catch (_coordHbErr) {}
      },
      3
    )
      .then(() =>
        emitDedupedWorkerHeartbeat(
          hbState,
          agentId,
          receipt.taskId,
          activeGate,
          workerLogPath,
          DEFAULT_HEARTBEAT_SUMMARY_EVERY
        )
      )
      .catch(() => undefined)
      .finally(() => {
        hbInFlight = false;
      });
  }, hbMs);
  process.stderr.write(
    `[${agentId}] claimed ${receipt.taskId} (epoch ${receipt.epoch}, branch ${branch})\n`
  );
  let resumeContext: WorkerResumeContext | undefined;
  let resumedFromBranch: string | undefined;
  let wipSaved = false;
  {
    const wipPrep = findPriorWipContextAndMerge(
      repoRoot,
      storePath,
      wtDir,
      agentId,
      targetBranch,
      receipt.taskId,
      receipt.epoch,
      baseSha
    );
    resumeContext = wipPrep.resumeContext;
    resumedFromBranch = wipPrep.resumedFromBranch;
  }
  let ok = false;
  let turns = 1;
  let tokens = 0;
  let costUsd = 0;
  let extractBounces = 0;
  let policyBounces = 0;
  let lintBounces = 0;
  let queriedBeforeFirstEdit = true;
  let finalText = "";
  let atifTrajectory: unknown;
  let agentLatency = undefined as AgentPhaseLatency | undefined;
  let cacheReadTokens = 0;
  let inputTokens = 0;
  let preloadedGuardrails: readonly PromptMemoryGuardrailItem[] =
    [] as readonly PromptMemoryGuardrailItem[];
  let preloadedPrinciples: readonly OpsUserPrincipleItem[] | undefined;
  let preloadedGoals: readonly WorkGoalRow[] | undefined;
  let preloadedGoalFeedback: readonly WorkGoalFeedbackRow[] | undefined;
  let changedFiles: readonly string[] = [] as readonly string[];
  let blogUrls: readonly string[] = [] as readonly string[];
  let missingDeliverables: readonly string[] = [] as readonly string[];
  let selfRepairs = 0;
  let errMsg: string | undefined;
  const isRealAgent =
    options.executeTask === undefined && (options.runner ?? "lion") !== "cmd";
  const isLionRepo = existsSync(join(wtDir, "policy/spec-targets.json"));
  const effectiveValidateCmd =
    options.validateCmd === undefined
      ? isRealAgent && options.noDefaultValidate !== true && isLionRepo
        ? DEFAULT_WORKER_VALIDATE_CMD
        : undefined
      : options.validateCmd;
  const maxRepairs = isRealAgent
    ? Math.max(0, Math.floor(options.maxRepairs ?? DEFAULT_STALL_WAVE_LIMIT))
    : 0;
  const runWorktreeGate = async () => {
    const files = collectChangedRepoPaths(wtDir, baseSha).filter(
      (p: string) => !p.endsWith(".building.json")
    );
    await runWorktreeFastPrep(
      wtDir,
      files,
      isLionRepo,
      options.noDefaultValidate === true,
      (g: string) => {
        activeGate = g;
      }
    );
    const slugs = extractBlogSlugsFromPaths(files);
    const urls = slugs.map(formatBlogLiveUrl);
    const noteFiles = files.filter(
      (p: string) => p.startsWith("history/notes/") && p.endsWith(".json")
    );
    const hasNote = noteFiles.length > 0;
    const hasBlog = slugs.length > 0;
    const testFiles = files.filter(
      (p: string) => p.endsWith(".test.ts") || p.endsWith(".test.tsx")
    );
    const hasTest = testFiles.length > 0;
    const taskKind = inferTaskKind(receipt.taskId, taskTitle ?? receipt.taskId);
    const missing = collectMissingProcedureDeliverablesForKind(
      magnitude,
      receipt.taskId.startsWith("res-"),
      taskKind,
      hasNote,
      hasBlog,
      hasTest
    );
    if (isRealAgent && files.length === 0) {
      return {
        blogUrls: urls,
        changedFiles: files,
        diagnostic: "No files were created or modified in the worktree.",
        error: "empty-diff:no-changes-produced",
        missingDeliverables: missing,
        ok: false,
      };
    }
    if (options.strictProcedure === true && missing.length > 0) {
      return {
        blogUrls: urls,
        changedFiles: files,
        diagnostic: `Missing Lion Procedure deliverables: ${missing.join(", ")}. Add missing deliverables (history/notes/<topic>.json, property-based *.test.ts, and docs-model/blog/<slug>.json for feature tasks).`,
        error: `procedure-missing:${missing.join(",")}`,
        missingDeliverables: missing,
        ok: false,
      };
    }
    if (isRealAgent && options.strictProcedure === true && hasTest) {
      const hasProp = testFiles.some((tp: string) => {
        const abs = join(wtDir, tp);
        if (!existsSync(abs)) {
          return false;
        }
        const src = readFileSync(abs, "utf8");
        return src.includes("it.prop(") || src.includes("it.effect.prop(");
      });
      if (!hasProp) {
        return {
          blogUrls: urls,
          changedFiles: files,
          diagnostic:
            "Strict procedure requires property-based tests using it.prop(...) or it.effect.prop(...), not example-only tests.",
          error: "procedure-missing:property-test-assertion",
          missingDeliverables: missing,
          ok: false,
        };
      }
    }
    const tailRes = await runWorktreeVerifyTail(
      {
        agentId,
        effectiveValidateCmd,
        isLionRepo,
        isRealAgent,
        noDefaultValidate: options.noDefaultValidate === true,
        noteFiles,
        testFiles,
        workerLogPath,
        wtDir,
      },
      (g: string) => {
        activeGate = g;
      }
    );
    if (!tailRes.ok) {
      return {
        blogUrls: urls,
        changedFiles: files,
        diagnostic: tailRes.diagnostic,
        error: tailRes.error,
        missingDeliverables: missing,
        ok: false,
      };
    }
    return {
      blogUrls: urls,
      changedFiles: files,
      diagnostic: "",
      error: undefined,
      missingDeliverables: missing,
      ok: true,
    };
  };
  try {
    if (options.executeTask === undefined) {
      activeGate = "deps-install";
      if (existsSync(join(wtDir, "bun.lock"))) {
        const depsT0 = Date.now();
        await ensureWorktreeDepsInstalledAsync(wtDir);
        depsInstallMs = Date.now() - depsT0;
      }
      activeGate = "agent";
      const liveLogDir = resolveSharedWorkerRunsDir(repoRoot, storePath);
      const liveLogPath = join(
        liveLogDir,
        `${sanitizeBranchSegment(receipt.taskId)}-e${receipt.epoch}.live.ndjson`
      );
      try {
        preloadedGuardrails = await withSharedQueueRetry(
          repoRoot,
          storePath,
          async (s) => {
            const qStr = `${receipt.taskId} ${taskTitle ?? ""}`;
            const remoteG = await tryFetchRemotePromptGuardrails(s, qStr, 4);
            if (remoteG !== undefined) {
              return remoteG as readonly PromptMemoryGuardrailItem[];
            }
            return await selectPromptGuardrailsForTask(s.database, qStr, 4);
          },
          2
        );
      } catch (memLoadErr) {
        undefined;
      }
      try {
        preloadedPrinciples = await withSharedQueueRetry(
          repoRoot,
          storePath,
          async (s) => await queryUserPrinciples(s),
          2
        );
      } catch (princLoadErr) {
        undefined;
      }
      try {
        const gf = await withSharedQueueRetry(
          repoRoot,
          storePath,
          async (s) => ({
            feedback: await queryWorkGoalFeedback(s),
            goals: await queryWorkGoals(s),
          }),
          2
        );
        preloadedGoals = gf.goals;
        preloadedGoalFeedback = gf.feedback;
      } catch (goalLoadErr) {
        undefined;
      }
      const seedMemoryForms =
        buildSeedMemoryFormsForLionAgent(preloadedGuardrails);
      process.stderr.write(
        `[${agentId}] invoking ${options.runner ?? "lion"} model=${options.model ?? DEFAULT_WORKER_MODEL} effort=${options.effort ?? "high"} (timeout ${options.printTimeout ?? DEFAULT_WORKER_PRINT_TIMEOUT}, live log: ${liveLogPath})...\n`
      );
      if (
        options.rex === true &&
        options.runner === "cmd" &&
        options.customCmd !== undefined &&
        (options.rexClient !== undefined || findRexBinary() !== null)
      ) {
        const rexShell = createRexShellAdapter({
          cwd: wtDir,
          env: {
            ...cleanGitEnv(),
            LION_PROJECT_DB: storePath,
            LION_TASK_ID: receipt.taskId,
            LION_TASK_TITLE: taskTitle ?? receipt.taskId,
            LION_WORKER_BRANCH: branch,
            LION_WORKER_EPOCH: String(receipt.epoch),
            LION_WORKER_ID: agentId,
          },
          sessionLabel: "lion-worker",
          ...(options.rexClient === undefined
            ? {}
            : { client: options.rexClient }),
        });
        const rexRes = await Effect.runPromise(
          rexShell.exec(options.customCmd, 600)
        );
        ok = rexRes.exitCode === 0;
        turns = 1;
        finalText = rexRes.output;
        if (!ok) {
          errMsg = `rex-pane-exit-${rexRes.exitCode}:${rexRes.output.slice(0, 180)}`;
        }
      } else {
        const runRes = await runAgentPromptAsync({
          customCmd: options.customCmd,
          cwd: wtDir,
          effort: options.effort ?? "high",
          extraEnv: {
            LION_PROJECT_DB: storePath,
            LION_TASK_ID: receipt.taskId,
            LION_TASK_TITLE: taskTitle ?? receipt.taskId,
            LION_WORKER_BRANCH: branch,
            LION_WORKER_EPOCH: String(receipt.epoch),
            LION_WORKER_ID: agentId,
          },
          lionModelAdapter: options.lionModelAdapter,
          liveLogPath,
          maxTurns: options.maxTurns,
          model: options.model ?? DEFAULT_WORKER_MODEL,
          onLogChunk: (stream: "stderr" | "stdout", chunk: string) => {
            const lines = formatAgentStreamLogLines(stream, chunk);
            for (const ln of lines) {
              appendWorkerLogLine(workerLogPath, ln);
            }
            if (lines.length > 0) {
              noteProgress(lines[lines.length - 1] ?? activeGate);
            }
          },
          onProgress: (line: string) => {
            noteProgress(line);
            const formatted = `[${agentId}] ${line}`;
            process.stderr.write(`${formatted}\n`);
            appendWorkerLogLine(workerLogPath, formatted);
          },
          printTimeout: options.printTimeout ?? DEFAULT_WORKER_PRINT_TIMEOUT,
          prompt: `${buildWorkerPrompt(receipt.taskId, taskTitle, agentId, receipt.epoch, branch, magnitude, resumeContext, preloadedGuardrails, preloadedPrinciples, preloadedGoals, preloadedGoalFeedback, options.strictProcedure === true)}${loadLiveFleetBriefingSection(repoRoot, agentId, storePath)}${await loadBoardBriefingForWorker(repoRoot, storePath, agentId, receipt.taskId)}`,
          rolloutId: `${receipt.taskId}#e${receipt.epoch}`,
          runner: options.runner ?? "lion",
          runnerBin: options.runnerBin,
          seedMemoryForms,
          agentId,
          boardStorePath: storePath,
        });
        if (runRes.atifTrajectory !== undefined) {
          atifTrajectory = runRes.atifTrajectory;
        }
        if (runRes.latency !== undefined) {
          agentLatency = runRes.latency;
        }
        cacheReadTokens = runRes.parsed.cacheReadTokens;
        inputTokens = runRes.parsed.inputTokens;
        ok = runRes.exitCode === 0;
        turns = runRes.parsed.turns;
        tokens = runRes.parsed.totalTokens;
        costUsd = runRes.parsed.costUsd;
        extractBounces = runRes.parsed.extractBounces;
        policyBounces = runRes.parsed.policyBounces;
        lintBounces = runRes.parsed.lintBounces;
        queriedBeforeFirstEdit = runRes.parsed.queriedBeforeFirstEdit;
        finalText = runRes.parsed.finalText;
        process.stderr.write(
          `[${agentId}] finished ${receipt.taskId}: ok=${ok} turns=${turns} tokens=${tokens}\n`
        );
        appendWorkerLogLine(
          workerLogPath,
          `[${agentId}] finished ${receipt.taskId}: ok=${ok} turns=${turns} tokens=${tokens}`
        );
        if (!ok) {
          errMsg = `agent-exit-${runRes.exitCode}:${runRes.rawStderr.slice(0, 180)}`;
        }
      }
    } else {
      const execRes = await options.executeTask({
        agentId,
        branch,
        epoch: receipt.epoch,
        storePath,
        taskId: receipt.taskId,
        worktreeDir: wtDir,
      });
      ok = execRes.ok;
      turns = execRes.turns ?? 1;
      errMsg = execRes.error;
      if (execRes.finalText !== undefined) {
        finalText = execRes.finalText;
      }
    }
    {
      const verifyT0 = Date.now();
      let gate = await runWorktreeGate();
      verifyGateMs = Date.now() - verifyT0;
      changedFiles = gate.changedFiles;
      blogUrls = gate.blogUrls;
      missingDeliverables = gate.missingDeliverables;
      if (ok && !gate.ok) {
        ok = false;
        errMsg = gate.error;
      }
      let bestMissingCount: number = missingDeliverables.length;
      let bestStageRank: number = workerFailureStageRank(errMsg ?? "");
      let nonImprovingRepairs = 0;
      while (
        isRealAgent &&
        maxRepairs > 0 &&
        classifyWorkerRepairWaveAction(
          ok,
          false,
          nonImprovingRepairs,
          maxRepairs
        ) === "continue_repair"
      ) {
        selfRepairs += 1;
        activeGate = `self-repair:${selfRepairs}`;
        const repairDiag =
          gate.diagnostic.length > 0
            ? gate.diagnostic
            : (errMsg ?? "verification failed");
        process.stderr.write(
          `[${agentId}] starting self-repair pass ${selfRepairs}/${maxRepairs} after ${errMsg ?? "failure"}\n`
        );
        await ensureWorkerWorktreeExists(repoRoot, wtDir, branch, baseSha);
        const changedJsonFiles = changedFiles.filter((p) =>
          p.endsWith(".json")
        );
        const autofixSummary =
          changedJsonFiles.length > 0
            ? remediateLionJsonFiles(wtDir, changedJsonFiles, {
                dryRun: false,
                write: true,
              })
            : undefined;
        const repairDiagWithAutofix =
          autofixSummary !== undefined && autofixSummary.totalPatches > 0
            ? `${repairDiag}\n\nAutomated RFC 6902 suggestFixes pre-pass:\n${formatAutofixSummary(autofixSummary)}`
            : repairDiag;
        const repairPrompt = buildWorkerSelfRepairPrompt(
          receipt.taskId,
          taskTitle,
          selfRepairs,
          maxRepairs,
          repairDiagWithAutofix,
          finalText,
          changedFiles,
          DEFAULT_WORKER_VALIDATE_CMD
        );
        const repRes = await runAgentPromptAsync({
          customCmd: options.customCmd,
          cwd: wtDir,
          effort: options.effort ?? "high",
          extraEnv: {
            LION_PROJECT_DB: storePath,
            LION_TASK_ID: receipt.taskId,
            LION_TASK_TITLE: taskTitle ?? receipt.taskId,
            LION_WORKER_BRANCH: branch,
            LION_WORKER_EPOCH: String(receipt.epoch),
            LION_WORKER_ID: agentId,
          },
          lionModelAdapter: options.lionModelAdapter,
          liveLogPath: join(
            resolveSharedWorkerRunsDir(repoRoot, storePath),
            `${sanitizeBranchSegment(receipt.taskId)}-e${receipt.epoch}-r${selfRepairs}.live.ndjson`
          ),
          maxTurns: options.maxTurns,
          model: options.model ?? DEFAULT_WORKER_MODEL,
          onProgress: (line: string) => {
            noteProgress(line);
            process.stderr.write(`[${agentId}:repair] ${line}\n`);
          },
          printTimeout: options.printTimeout ?? DEFAULT_WORKER_PRINT_TIMEOUT,
          prompt: repairPrompt,
          rolloutId: `${receipt.taskId}#e${receipt.epoch}#r${selfRepairs}`,
          runner: options.runner ?? "lion",
          runnerBin: options.runnerBin,
          seedMemoryForms:
            buildSeedMemoryFormsForLionAgent(preloadedGuardrails),
          agentId,
          boardStorePath: storePath,
          onLogChunk: (stream: "stderr" | "stdout", chunk: string) => {
            const lines = formatAgentStreamLogLines(stream, chunk);
            for (const ln of lines) {
              appendWorkerLogLine(workerLogPath, ln);
            }
            if (lines.length > 0) {
              noteProgress(lines[lines.length - 1] ?? activeGate);
            }
          },
        });
        if (repRes.atifTrajectory !== undefined) {
          atifTrajectory = repRes.atifTrajectory;
        }
        if (repRes.latency !== undefined) {
          agentLatency = repRes.latency;
        }
        cacheReadTokens += repRes.parsed.cacheReadTokens;
        inputTokens += repRes.parsed.inputTokens;
        turns += repRes.parsed.turns;
        tokens += repRes.parsed.totalTokens;
        costUsd += repRes.parsed.costUsd;
        extractBounces += repRes.parsed.extractBounces;
        policyBounces += repRes.parsed.policyBounces;
        lintBounces += repRes.parsed.lintBounces;
        if (repRes.parsed.finalText.length > 0) {
          finalText = repRes.parsed.finalText;
        }
        gate = await runWorktreeGate();
        changedFiles = gate.changedFiles;
        blogUrls = gate.blogUrls;
        missingDeliverables = gate.missingDeliverables;
        ok = repRes.exitCode === 0 && gate.ok;
        errMsg = ok
          ? undefined
          : gate.ok
            ? `repair-exit-${repRes.exitCode}:${repRes.rawStderr.slice(0, 180)}`
            : gate.error;
        process.stderr.write(
          `[${agentId}] self-repair pass ${selfRepairs} finished: ok=${ok} turns=${turns}\n`
        );
        const nextMissingCount = missingDeliverables.length;
        const nextStageRank = workerFailureStageRank(errMsg ?? "");
        const madeProgress =
          ok ||
          didWorkerRepairMakeProgress(
            bestMissingCount,
            nextMissingCount,
            bestStageRank,
            nextStageRank
          );
        bestMissingCount = Math.min(bestMissingCount, nextMissingCount);
        bestStageRank = Math.max(bestStageRank, nextStageRank);
        nonImprovingRepairs = madeProgress ? 0 : nonImprovingRepairs + 1;
        if (
          classifyWorkerRepairWaveAction(
            ok,
            madeProgress,
            nonImprovingRepairs,
            maxRepairs
          ) !== "continue_repair"
        ) {
          break;
        }
      }
    }
  } catch (execErr) {
    ok = false;
    errMsg = String(execErr);
  }
  try {
    if (changedFiles.length === 0) {
      changedFiles = collectChangedRepoPaths(wtDir, baseSha).filter(
        (p: string) => !p.endsWith(".building.json")
      );
    }
    const finCommit = finalizeWorkerWorktreeCommit(wtEntry, ok);
    ok = finCommit.ok;
    wipSaved = finCommit.wipSaved;
    if (finCommit.errMsg !== undefined) {
      errMsg = finCommit.errMsg;
    }
  } catch (wipErr) {
    undefined;
  }
  if (activeWorktrees !== undefined) {
    activeWorktrees.delete(branch);
  }
  workerStopped = true;
  const workerTotalMs = Date.now() - taskStartMs;
  recordIterationTimingSafe(
    {
      branch,
      detail: receipt.taskId,
      durationMs: workerTotalMs,
      loopKind: "worker_task",
      ok,
      phase: "total",
      source: agentId,
    },
    { branch, storePath }
  );
  if (depsInstallMs >= 0) {
    recordIterationTimingSafe(
      {
        branch,
        detail: receipt.taskId,
        durationMs: depsInstallMs,
        loopKind: "worker_task",
        ok,
        phase: "deps_install",
        source: agentId,
      },
      { branch, storePath }
    );
  }
  if (verifyGateMs >= 0) {
    recordIterationTimingSafe(
      {
        branch,
        detail: receipt.taskId,
        durationMs: verifyGateMs,
        loopKind: "worker_task",
        ok,
        phase: "verify",
        source: agentId,
      },
      { branch, storePath }
    );
  }
  const agentEstMs =
    workerTotalMs -
    ((depsInstallMs > 0 ? depsInstallMs : 0) +
      (verifyGateMs > 0 ? verifyGateMs : 0));
  if (agentEstMs > 0) {
    recordIterationTimingSafe(
      {
        branch,
        detail: receipt.taskId,
        durationMs: agentEstMs,
        loopKind: "worker_task",
        ok,
        phase: "agent",
        source: agentId,
      },
      { branch, storePath }
    );
  }
  clearInterval(hbTimer);
  try {
    await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (s) =>
        await recordWorkerHeartbeat(s, {
          agentId,
          branch,
          epoch: receipt.epoch,
          phase: "stopped",
          pid: workerPid,
          taskId: receipt.taskId,
          updatedAtMs: Date.now(),
        }),
      3
    );
  } catch (stopHbErr) {
    undefined;
  }
  try {
    releaseCoordSessionLocks(storePath, `worker:${agentId}`, "offline");
  } catch (_coordStopErr) {}
  let headSha: string = baseSha;
  try {
    headSha = resolveGitSha(wtDir, "HEAD");
  } catch (shaErr) {
    headSha = baseSha;
  }
  cleanupWorkerWorktree(repoRoot, wtDir);
  const hasCommits = headSha !== baseSha;
  if (ok && !shouldAllowWorkerCompletion(ok, hasCommits)) {
    ok = false;
    errMsg = "empty-diff:no-changes-produced";
  }
  let verificationGate: WorkerVerificationGateResult | undefined;
  if (ok && hasCommits) {
    const diffRes = gitInDir(repoRoot, ["diff", baseSha, headSha]);
    const diffText = diffRes.ok ? diffRes.stdout : "";
    verificationGate = await runIndependentVerificationGate({
      agentId,
      branch,
      changedFiles,
      diffText,
      epoch: receipt.epoch,
      headSha,
      integrityMode: normalizeIntegrityMode(options.integrityMode),
      logText: finalText,
      magnitude,
      maxVerifierRounds: options.maxVerifierRounds,
      taskId: receipt.taskId,
      taskTitle,
      validateOutput: finalText,
      verifierModel: options.verifierModel,
      verifyTask: options.verifyTask,
      workerModel: options.model ?? DEFAULT_WORKER_MODEL,
    });
    if (!verificationGate.ok) {
      ok = false;
      errMsg = verificationGate.reason ?? "verification-gate-failed";
    }
  }
  const afi = computeWorkerAfi(
    extractBounces,
    policyBounces,
    lintBounces,
    queriedBeforeFirstEdit
  );
  const runId = `${receipt.taskId}-e${receipt.epoch}`;
  const totalBounces = extractBounces + policyBounces + lintBounces;
  const cacheHitPct =
    inputTokens + cacheReadTokens > 0
      ? Math.round((cacheReadTokens / (inputTokens + cacheReadTokens)) * 1000) /
        10
      : 0;
  const contrastiveDistillEligible = shouldDistillContrastiveBounce(
    totalBounces,
    ok,
    changedFiles.length > 0
  );
  const reportPath = persistWorkerRunReport(
    repoRoot,
    storePath,
    receipt.taskId,
    receipt.epoch,
    {
      afi,
      agentId,
      blogUrls,
      branch,
      changedFiles,
      costUsd,
      epoch: receipt.epoch,
      error: errMsg,
      extractBounces,
      finalText,
      headSha,
      lintBounces,
      magnitude,
      missingDeliverables,
      ok,
      policyBounces,
      queriedBeforeFirstEdit,
      resumedFromBranch,
      selfRepairs,
      taskId: receipt.taskId,
      taskTitle,
      tokens,
      turns,
      wipSaved,
      agentLatency,
      cacheHitPct,
      contrastiveDistillEligible,
      finishedAt: new Date().toISOString(),
    }
  );
  if (ok) {
    const completionInfo = await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (s) => {
        const staleAll = await Effect.runPromise(
          queryStaleObservations(s, repoRoot)
        );
        const staleMine = staleAll
          .filter((st) => st.agentId === agentId)
          .map((st) => st.path);
        if (staleMine.length > 0) {
          await recordWorkFriction(s, {
            agentId,
            category: "stale-observation",
            id: `stale-${runId}`,
            source: "agent",
            summary: `Observed file(s) changed mid-flight: ${staleMine.join(", ")}`,
            turn: turns,
          });
        }
        await Effect.runPromise(clearAgentObservations(s, agentId));
        if (verificationGate !== undefined) {
          await recordVerificationGate(s, {
            cheatingFlags: verificationGate.cheatingFlags,
            epoch: receipt.epoch,
            evidenceHash: verificationGate.evidenceHash,
            integrityMode: verificationGate.integrityMode,
            taskId: receipt.taskId,
            verdict: verificationGate.verdict,
            verifierId: verificationGate.verifierId,
            verifierModel: verificationGate.verifierModel,
          });
          await postBoardMessage(s, {
            author: verificationGate.verifierId,
            body: `verification_gate=${verificationGate.verdict} mode=${verificationGate.integrityMode} model=${verificationGate.verifierModel} sha=${verificationGate.evidenceHash.slice(0, 12)}`,
            kind: "verifier",
            postId: `vg-${runId}`,
            taskId: receipt.taskId,
          });
        }
        if (hasCommits) {
          await enqueueMergeItem(s, {
            baseSha,
            branch,
            epoch: receipt.epoch,
            headSha,
            id: `mq-${receipt.taskId}-e${receipt.epoch}`,
            status: "queued",
          });
        }
        const enqueuedFollowups = await enqueueDiscoveredFollowups(
          s,
          finalText,
          receipt.taskId,
          3
        );
        await recordWorkMilestone(s, {
          epoch: receipt.epoch,
          gitSha: headSha,
          milestoneId: `ms-${runId}`,
          openObligations: missingDeliverables.join(", "),
          summary: `Completed ${changedFiles.length} file(s) on ${branch}`,
          taskId: receipt.taskId,
        });
        await recordWorkTelemetry(s, {
          afi,
          agentId,
          costUsd,
          hfi: 0,
          magnitude,
          passed: true,
          runId,
          tokens,
          turns,
        });
        await recordWorkerRunTrace(s, {
          afi,
          agentId,
          atifTrajectory,
          branch,
          changedFiles,
          epoch: receipt.epoch,
          extractBounces,
          finalText,
          lintBounces,
          missingDeliverables,
          ok: true,
          policyBounces,
          runId,
          taskId: receipt.taskId,
          taskTitle,
          tokens,
          turns,
        });
        if (preloadedGuardrails.length > 0) {
          const gIds = preloadedGuardrails.map((g) => g.id);
          const gExisting = new Set<string>(s.database.relations.keys());
          const gProg = buildGuardrailOutcomeProgram(
            gIds,
            runId,
            ok,
            totalBounces,
            gExisting
          );
          await Effect.runPromise(s.commit(gProg));
          appendWorkerLogLine(
            workerLogPath,
            `proc/guardrail_outcome recorded for ${gIds.length} injected guardrail(s)`
          );
        }
        if (afi > 0) {
          await recordWorkFriction(s, {
            agentId,
            category: "worker-bounce",
            id: `fr-bounce-${runId}`,
            source: "agent",
            summary: `extract=${extractBounces} policy=${policyBounces} lint=${lintBounces} qba=${queriedBeforeFirstEdit}`,
            turn: turns,
          });
        }
        if (missingDeliverables.length > 0) {
          await recordWorkFriction(s, {
            agentId,
            category: "procedure-gap",
            id: `fr-proc-${runId}`,
            source: "agent",
            summary: `missing deliverables: ${missingDeliverables.join(", ")}`,
            turn: turns,
          });
        }
        if (hasCommits) {
          await markWorkTaskMerging(s, {
            agentId,
            epoch: receipt.epoch,
            taskId: receipt.taskId,
          });
        } else {
          await completeWorkTask(s, {
            agentId,
            epoch: receipt.epoch,
            taskId: receipt.taskId,
          });
        }
        return { enqueuedFollowups, stalePaths: staleMine };
      }
    );
    if (completionInfo.enqueuedFollowups.length > 0) {
      appendWorkerLogLine(
        workerLogPath,
        `[${agentId}] auto-enqueued follow-ups: ${completionInfo.enqueuedFollowups.join(", ")}`
      );
      process.stderr.write(
        `[${agentId}] auto-enqueued follow-ups: ${completionInfo.enqueuedFollowups.join(", ")}\n`
      );
    }
    return {
      afi,
      agentId,
      blogUrls,
      branch,
      costUsd,
      enqueuedFollowups: completionInfo.enqueuedFollowups,
      epoch: receipt.epoch,
      headSha,
      mergedQueued: hasCommits,
      missingDeliverables,
      ok: true,
      reportPath,
      resumedFromBranch,
      selfRepairs,
      stalePaths: completionInfo.stalePaths,
      taskId: receipt.taskId,
      tokens,
      turns,
      verificationGate,
      wipSaved,
    };
  }
  await withSharedQueueRetry(repoRoot, storePath, async (s) => {
    if (verificationGate !== undefined) {
      await recordVerificationGate(s, {
        cheatingFlags: verificationGate.cheatingFlags,
        epoch: receipt.epoch,
        evidenceHash: verificationGate.evidenceHash,
        integrityMode: verificationGate.integrityMode,
        taskId: receipt.taskId,
        verdict: verificationGate.verdict,
        verifierId: verificationGate.verifierId,
        verifierModel: verificationGate.verifierModel,
      });
      await postBoardMessage(s, {
        author: verificationGate.verifierId,
        body: `verification_gate=${verificationGate.verdict} reason=${verificationGate.reason ?? "rejected"}`,
        kind: "verifier",
        postId: `vg-fail-${runId}`,
        taskId: receipt.taskId,
      });
    }
    await Effect.runPromise(clearAgentObservations(s, agentId));
    await reopenWorkTaskForContinuousRetry(s, {
      agentId,
      epoch: receipt.epoch,
      reason: errMsg ?? "worker task stalled — checkpointed WIP for retry",
      recordFriction: false,
      taskId: receipt.taskId,
    });
    await recordWorkTelemetry(s, {
      afi,
      agentId,
      costUsd,
      hfi: 1,
      magnitude,
      passed: false,
      runId,
      tokens,
      turns,
    });
    await recordWorkerRunTrace(s, {
      afi,
      agentId,
      atifTrajectory,
      branch,
      changedFiles,
      epoch: receipt.epoch,
      error: errMsg,
      extractBounces,
      finalText,
      lintBounces,
      missingDeliverables,
      ok: false,
      policyBounces,
      runId,
      taskId: receipt.taskId,
      taskTitle,
      tokens,
      turns,
    });
    if (preloadedGuardrails.length > 0) {
      const gIds = preloadedGuardrails.map((g) => g.id);
      const gExisting = new Set<string>(s.database.relations.keys());
      const gProg = buildGuardrailOutcomeProgram(
        gIds,
        runId,
        ok,
        totalBounces,
        gExisting
      );
      await Effect.runPromise(s.commit(gProg));
    }
    return await recordWorkFriction(s, {
      agentId,
      category:
        errMsg !== undefined && errMsg.startsWith("procedure-missing:")
          ? "procedure-missing"
          : "worker-failure",
      id: `fr-${receipt.taskId}-e${receipt.epoch}`,
      source: "agent",
      summary: errMsg ?? "worker task failed",
      turn: turns,
    });
  });
  return {
    afi,
    agentId,
    blogUrls,
    branch,
    costUsd,
    epoch: receipt.epoch,
    error: errMsg,
    headSha,
    mergedQueued: false,
    missingDeliverables,
    ok: false,
    reportPath,
    resumedFromBranch,
    selfRepairs,
    taskId: receipt.taskId,
    tokens,
    turns,
    verificationGate,
    wipSaved,
  };
};

/** Runs N parallel autonomous worker loops over isolated git worktrees backed by the shared SQLite Project DB, committing chore(worker): deliverables or trapping SIGTERM/SIGINT to forward child agy process groups and commit wip(worker): checkpoints before exiting, and optionally draining the speculative merge queue afterward. */
export const runWorkerPool = async (
  options: WorkerPoolOptions = {}
): Promise<WorkerPoolReport> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  const targetBranch = options.targetBranch ?? "main";
  const storePath = resolveSharedProjectDbPath(repoRoot, options.storePath);
  const concurrency = clampWorkerConcurrency(
    capWorkerConcurrencyForModel(
      options.model ?? DEFAULT_WORKER_MODEL,
      options.concurrency ?? MAX_WORKER_CONCURRENCY,
      process.env.LMSTUDIO_PARALLEL
    )
  );
  const ttlMs = clampLeaseTtlMs(options.ttlMs ?? DEFAULT_LEASE_TTL_MS);
  const prefix = options.workerPrefix ?? "worker";
  const watchMode = options.watch === true;
  const limitPerWorker =
    options.once === true
      ? 1
      : watchMode || options.drainMergeQueue === true
        ? (options.maxTasks ?? 1)
        : (options.maxTasks ?? 100);
  if (options.advanceClock !== false && options.slotChild !== true) {
    const bootNowMs = options.clockNowMs ?? Date.now();
    await withSharedQueueRetry(repoRoot, storePath, async (s) => {
      if (
        options.clockNowMs !== undefined ||
        (await queryWallClockExpiredLeaseTaskIds(s, bootNowMs)).size > 0
      ) {
        await advanceWorkClock(s, bootNowMs);
      }
    });
  }
  const cliScopeLocks = parseScopeSpecs(options.scopes ?? []);
  const outcomes: WorkerTaskOutcome[] = [];
  const slotIndices: number[] = [];
  for (let slot = 1; slot < concurrency + 1; slot += 1) {
    slotIndices.push(slot);
  }
  const pollMs = clampWorkerPollMs(options.pollMs ?? 2000);
  const maxIdle =
    options.maxIdlePolls !== undefined && options.maxIdlePolls > 0
      ? Math.floor(options.maxIdlePolls)
      : 0;
  let mergeReport: GitMergeCycleReport | undefined;
  let idlePolls = 0;
  let watchWaves = 0;
  const rexEnabled = shouldEnableRexSupervision(
    options.rex === true,
    process.env.REX_BLOCK ?? "",
    process.env.REX_SERVER ?? ""
  );
  const osc7501 = createOsc7501Reporter({
    app: "lion-worker",
    disabled: !rexEnabled,
    jsonMode: options.json === true,
    ...(options.rexOscStream === undefined
      ? {}
      : { stream: options.rexOscStream }),
  });
  const shouldDrainMerge = options.drainMergeQueue !== false;
  let mergeDrainChain: Promise<void> = Promise.resolve();
  const drainMergeNow = async () => {
    const prev = mergeDrainChain;
    let release: () => void = () => undefined;
    mergeDrainChain = new Promise((r: () => void) => {
      release = r;
    });
    await prev;
    try {
      const waveMerge = await runGitSpeculativeMergeCycle({
        autoPush:
          options.autoPush === undefined
            ? options.executeTask === undefined &&
              (options.runner ?? "lion") !== "cmd"
            : options.autoPush,
        autoResolveConflicts:
          options.executeTask === undefined &&
          (options.runner ?? "lion") !== "cmd",
        conflictEffort: options.effort,
        conflictModel: options.model,
        conflictRunner: options.runner,
        drainAll: true,
        dryRun: false,
        maxConflictResolves: 3,
        noDefaultValidate: options.noDefaultValidate,
        regenCmd: options.regenCmd,
        repoRoot,
        storePath,
        targetBranch,
        validateCmd:
          options.validateCmd === undefined
            ? options.executeTask === undefined &&
              (options.runner ?? "lion") !== "cmd" &&
              options.noDefaultValidate !== true &&
              existsSync(join(repoRoot, "policy/spec-targets.json"))
              ? DEFAULT_WORKER_VALIDATE_CMD
              : undefined
            : options.validateCmd,
      });
      mergeReport = mergeWorkerMergeReports(mergeReport, waveMerge);
      release();
    } catch (drainErr) {
      release();
      if (options.json !== true) {
        process.stderr.write(
          `[worker] merge-queue drain failed (non-fatal): ${String(drainErr)}\n`
        );
      }
    }
  };
  const bootFingerprint = computeCodeFingerprint(
    repoRoot,
    WORKER_WATCHED_PATHS
  );
  const bootHeadRes = gitInDir(repoRoot, ["rev-parse", "HEAD"]);
  const bootHeadSha = bootHeadRes.ok ? bootHeadRes.stdout : "";
  let hotReloadRequested = false;
  const activeWorktrees = new Map<string, ActiveWorkerWorktreeEntry>();
  let signalHandled = false;
  let terminatedBySignal: "SIGINT" | "SIGTERM" | undefined;
  const uninstallSignals = installWorkerSignalTraps(
    activeWorktrees,
    options.exitOnSignal,
    options.onSignalShutdown,
    (sig: "SIGINT" | "SIGTERM") => {
      signalHandled = true;
      terminatedBySignal = sig;
    }
  );
  osc7501.reportAgentPhase("inferring", `Worker pool (${concurrency} slot(s))`);
  try {
    while (!signalHandled) {
      watchWaves += 1;
      const beforeWave = outcomes.length;
      const slotSettlements = shouldRunIsolatedSlotProcesses(
        concurrency,
        options.slotChild === true,
        options.executeTask !== undefined,
        options.lionModelAdapter !== undefined
      )
        ? await runIsolatedWorkerSlotWave(
            slotIndices,
            prefix,
            {
              customCmd: options.customCmd,
              defaultModel: DEFAULT_WORKER_MODEL,
              defaultPrintTimeout: DEFAULT_WORKER_PRINT_TIMEOUT,
              effort: options.effort,
              integrityMode: options.integrityMode,
              maxRepairs: options.maxRepairs,
              maxTurns: options.maxTurns,
              model: options.model,
              noDefaultValidate: options.noDefaultValidate,
              printTimeout: options.printTimeout,
              repoRoot,
              runner: options.runner,
              runnerBin: options.runnerBin,
              scopes: options.scopes,
              storePath,
              strictProcedure: options.strictProcedure,
              targetBranch,
              ttlMs,
              validateCmd: options.validateCmd,
            },
            (co) => outcomes.push(co as WorkerTaskOutcome)
          )
        : await Promise.allSettled(
            slotIndices.map(async (slot) => {
              const agentId =
                options.slotChild === true ? prefix : `${prefix}-${slot}`;
              for (let handled = 0; handled < limitPerWorker; handled += 1) {
                if (signalHandled) {
                  break;
                }
                const nowMs = options.clockNowMs ?? Date.now();
                const claimed = await withSharedQueueRetry(
                  repoRoot,
                  storePath,
                  async (s) => {
                    const rec = await claimNextClaimableWork(s, {
                      agentId,
                      maxRetries: 8,
                      nowMs,
                      scopeLocks: cliScopeLocks,
                      ttlMs,
                    });
                    if (rec === undefined) {
                      return undefined;
                    }
                    const meta = await lookupWorkTaskMeta(s, rec.taskId);
                    const obsLocks = [
                      ...cliScopeLocks,
                      ...parseScopeSpecs(
                        extractTaskScopeSpecs(meta.title ?? "")
                      ),
                    ];
                    await Effect.runPromise(clearAgentObservations(s, agentId));
                    for (const ol of obsLocks) {
                      if (hashRepoFile(repoRoot, ol.pathPrefix).length > 0) {
                        await Effect.runPromise(
                          recordFileObservation(
                            s,
                            agentId,
                            ol.pathPrefix,
                            repoRoot,
                            rec.epoch
                          )
                        );
                      }
                    }
                    return {
                      magnitude: meta.magnitude,
                      receipt: rec,
                      title: meta.title,
                    };
                  }
                );
                if (claimed === undefined) {
                  break;
                }
                osc7501.reportSubagent(
                  agentId,
                  "inferring",
                  `${claimed.receipt.taskId}#e${claimed.receipt.epoch}`
                );
                const outcome = await executeSingleClaimedTask(
                  repoRoot,
                  storePath,
                  targetBranch,
                  agentId,
                  claimed.receipt,
                  claimed.title,
                  claimed.magnitude,
                  ttlMs,
                  options,
                  activeWorktrees
                );
                osc7501.reportSubagent(
                  agentId,
                  outcome.ok ? "completed" : "error",
                  claimed.receipt.taskId
                );
                outcomes.push(outcome);
                pruneLiveFleetStateOnExit(
                  repoRoot,
                  outcome.ok ? [outcome.taskId] : [],
                  [agentId],
                  storePath
                );
                if (shouldDrainMerge && outcome.ok && outcome.mergedQueued) {
                  await drainMergeNow();
                }
              }
            })
          );
      for (const settled of slotSettlements) {
        if (settled.status === "rejected" && options.json !== true) {
          process.stderr.write(
            `[worker] slot failed (isolated): ${String(settled.reason)}\n`
          );
        }
      }
      const waveAdded = outcomes.length - beforeWave;
      if (waveAdded > 0) {
        recordLiveFleetWaveSnapshot(
          repoRoot,
          watchWaves,
          concurrency,
          outcomes,
          {},
          storePath
        );
      }
      if (
        shouldDrainMerge &&
        (waveAdded > 0 || (watchWaves === 1 && !watchMode))
      ) {
        await drainMergeNow();
      }
      if (
        !watchMode &&
        (options.once === true || waveAdded === 0 || !shouldDrainMerge)
      ) {
        break;
      }
      if (!watchMode) {
        continue;
      }
      if (options.exitOnHotReload === true) {
        const ffUpgrade = tryAutoFastForwardCheckout(
          repoRoot,
          targetBranch,
          0,
          true,
          bootHeadSha
        );
        if (
          shouldTriggerHotReload(
            true,
            ffUpgrade.upgraded ||
              computeCodeFingerprint(repoRoot, WORKER_WATCHED_PATHS) !==
                bootFingerprint,
            0,
            0,
            3
          )
        ) {
          hotReloadRequested = true;
          process.stderr.write(
            "[worker] Host code upgrade detected at wave boundary — hot-reloading cleanly...\n"
          );
          break;
        }
      }
      if (waveAdded === 0) {
        idlePolls += 1;
        if (maxIdle > 0 && idlePolls >= maxIdle) {
          break;
        }
        await sleepWatchMs(pollMs);
      } else {
        idlePolls = 0;
      }
    }
  } finally {
    uninstallSignals();
  }
  const completed = outcomes.filter((o) => o.ok).length;
  let totalTokens = 0;
  let staleCount = 0;
  for (const o of outcomes) {
    totalTokens += o.tokens ?? 0;
    staleCount += (o.stalePaths ?? []).length;
  }
  pruneLiveFleetStateOnExit(
    repoRoot,
    outcomes.filter((o) => o.ok).map((o) => o.taskId),
    slotIndices.map((slot) => `${prefix}-${slot}`),
    storePath
  );
  osc7501.clearAll();
  return {
    completed,
    concurrency,
    failed: outcomes.length - completed,
    hotReloadRequested,
    mergeReport,
    outcomes,
    staleCount,
    storePath,
    targetBranch,
    terminatedBySignal,
    totalTokens,
    watchWaves,
  };
};

/** Executes bun run worker CLI with strict unknown-flag validation. */
export const runWorkerCli = async (
  args: WorkerCliOptions
): Promise<WorkerPoolReport | undefined> => {
  if (args.unknownFlags.length > 0) {
    console.error(`Unknown option(s): ${args.unknownFlags.join(", ")}`);
    console.error(WORKER_CLI_USAGE);
    process.exit(2);
  }
  if (args.help) {
    process.stdout.write(WORKER_CLI_USAGE);
    return undefined;
  }
  const report = await runWorkerPool({
    autoPush: args.autoPush,
    concurrency: args.concurrency,
    customCmd: args.customCmd,
    drainMergeQueue: args.drainMergeQueue,
    effort: args.effort,
    exitOnHotReload: args.exitOnHotReload,
    exitOnSignal: true,
    integrityMode: args.integrityMode,
    json: args.json,
    maxIdlePolls: args.maxIdlePolls,
    maxRepairs: args.maxRepairs,
    maxTasks: args.maxTasks,
    maxTurns: args.maxTurns,
    maxVerifierRounds: args.maxVerifierRounds,
    model: args.model,
    noDefaultValidate: args.noDefaultValidate,
    once: args.once,
    pollMs: args.pollMs,
    printTimeout: args.printTimeout,
    regenCmd: args.regenCmd,
    repoRoot: args.repoRoot,
    rex: args.rex,
    runner: args.runner,
    runnerBin: args.runnerBin,
    scopes: args.scopes,
    storePath: args.storePath,
    strictProcedure: args.strictProcedure,
    targetBranch: args.targetBranch,
    ttlMs: args.ttlMs,
    validateCmd: args.validateCmd,
    verifierModel: args.verifierModel,
    watch: args.watch,
    workerPrefix: args.workerPrefix,
    slotChild: args.slotChild,
  });
  if (args.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(
      `Worker pool (${report.concurrency} slot(s), target=${report.targetBranch}): completed=${report.completed} failed=${report.failed}\n`
    );
    for (const o of report.outcomes) {
      for (const url of o.blogUrls ?? []) {
        process.stdout.write(`  Blog (${o.taskId}): ${url}\n`);
      }
    }
  }
  if (report.hotReloadRequested === true) {
    process.exit(HOT_RELOAD_EXIT_CODE);
  }
  if (report.failed > 0) {
    process.exitCode = 1;
  }
  return report;
};

/** DuoDiscover Stage 2A bottom-up fleet briefing helper: summarizes winning targets, stalled dead-ends to avoid, and higher-gain transfer candidates for a worker. */
export const briefWorker = (
  workerId: string,
  fleet: readonly FleetWorkerSummary[]
): FleetWorkerBriefing => buildWorkerBriefing(workerId, fleet);

/** DuoDiscover Stage 2A bottom-up patch combination gate: merges confirmed worker patches only when true-eval confirmation, full tests, merge-queue bisection, and semantic conflict checks all pass. */
export const combineConfirmed = (
  patches: readonly ConfirmedPatchInput[],
  verification: CombinePatchVerification
): CombinedPatchVerdict => combineConfirmedWorkerPatches(patches, verification);

/** Checks whether a worker heartbeat log line should be emitted for the current gate under the default summary cadence. */
export const isWorkerHeartbeatDue = (
  lastGate: string,
  currentGate: string,
  suppressed: number
): boolean =>
  shouldEmitWorkerHeartbeatLog(
    lastGate,
    currentGate,
    suppressed,
    DEFAULT_HEARTBEAT_SUMMARY_EVERY
  );

/** Computes the next suppressed duplicate heartbeat count after an emit or suppress decision. */
export const advanceWorkerHeartbeatSuppressed = (
  emitted: boolean,
  suppressed: number
): number => nextHeartbeatSuppressedCount(emitted, suppressed);

/** Runs one bottom-up progress-driven fleet orchestration round (stall termination, target deduplication, progress-weighted slot allocation, briefing, transfer, and combine selection). */
export const orchestrateFleetRound = (
  workers: readonly FleetWorkerSummary[],
  options: BottomUpFleetOptions
): BottomUpFleetPlan => planBottomUpFleetRound(workers, options);
