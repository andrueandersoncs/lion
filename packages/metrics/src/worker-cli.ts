// Generated from specs/metrics/worker-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Autonomous parallel worker pool CLI (bun run worker) spawning N isolated git branch worktrees, claiming tasks with OCC retries and TTL heartbeats, running agy/claude/cmd agents, enqueuing merge items, and optionally draining the speculative merge queue.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createOsc7501Reporter, createRexShellAdapter, findRexBinary, type OscStreamWriter, type RexClient, shouldEnableRexSupervision } from "@lionlang/rex";
import { Effect } from "effect";
import type { ModelAdapter } from "../../agent/src/runtime.ts";
import type { LionRuntimeSession } from "../../cli/src/mcp.ts";
import { ingestTraceText, TRACE_SCHEMA_FORMS } from "../../cli/src/trace-ingest.ts";
import { type AgentRunnerKind, clampHeartbeatMs, clampWorkerConcurrency, DEFAULT_AGENT_MODEL, DEFAULT_WORKER_MODEL, runAgentPromptAsync } from "./agent-runner.ts";
import { cleanGitEnv } from "./git-env.ts";
import { queryStaleObservations, recordFileObservation } from "./mcp-repo.ts";
import { DEFAULT_MERGE_REGEN_CMD, gitExec as gitInDir, type GitMergeCycleReport, resolveGitSha, runGitSpeculativeMergeCycle } from "./merge-queue-cli.ts";
import { hashRepoFile, resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { claimNextClaimableWork, clampLeaseTtlMs, clampWatchIntervalMs, extractTaskScopeSpecs, parseScopeSpecs, type SharedQueueSessionHandle, sleepWatchMs, withSharedQueueRetry as runWithSharedQueueRetry } from "./queue-cli.ts";
import { REPOSITORY } from "./sources.ts";
import { advanceWorkClock, claimWorkTask, completeWorkTask, DEFAULT_LEASE_TTL_MS, enqueueMergeItem, markWorkTaskMerging, queryRows, recordWorkerHeartbeat, recordWorkFriction, recordWorkTelemetry, releaseWorkLease, renewWorkLease, reopenOrQuarantineWorkTask, type WorkLeaseReceipt } from "./work-queue.ts";
import { enqueueDiscoveredFollowups } from "./worker-followups.ts";
import { buildAutoDistilledWorkerMemoryProgram, buildSeedMemoryFormsForLionAgent, formatPromptGuardrailsSection, type PromptMemoryGuardrailItem, selectPromptGuardrailsForTask } from "./worker-memory-loop.ts";
import { collectMissingProcedureDeliverablesForKind, computeWorkerAfi, extractBlogSlugsFromPaths, formatBlogLiveUrl, inferTaskKind, isFeatureMagnitude, shouldAllowWorkerCompletion, shouldRunSelfRepair } from "./worker-procedure-kernel.ts";
import { type BottomUpFleetOptions, type BottomUpFleetPlan, buildWorkerBriefing, combineConfirmedWorkerPatches, type CombinedPatchVerdict, type CombinePatchVerification, type ConfirmedPatchInput, type FleetWorkerBriefing, type FleetWorkerSummary, planBottomUpFleetRound } from "./fleet-orchestrator.ts";
import { loadLiveFleetBriefingSection, recordLiveFleetWaveSnapshot } from "./worker-fleet-live.ts";

export interface WorkerTraceRunInput {
  readonly afi: number;
  readonly agentId: string;
  readonly atifTrajectory?: unknown | undefined;
  readonly branch: string;
  readonly changedFiles: readonly string[];
  readonly epoch: number;
  readonly error?: string | undefined;
  readonly extractBounces?: number | undefined;
  readonly finalText: string;
  readonly lintBounces?: number | undefined;
  readonly missingDeliverables: readonly string[];
  readonly ok: boolean;
  readonly policyBounces?: number | undefined;
  readonly runId: string;
  readonly taskId: string;
  readonly taskTitle?: string | undefined;
  readonly tokens: number;
  readonly turns: number;
}

export interface WorkerResumeContext {
  readonly branch: string;
  readonly changedFiles: readonly string[];
  readonly mergedCleanly: boolean;
  readonly missingDeliverables: readonly string[];
}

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
  readonly wipSaved?: boolean | undefined;
}

export interface WorkerPoolOptions {
  readonly advanceClock?: boolean | undefined;
  readonly clockNowMs?: number | undefined;
  readonly concurrency?: number | undefined;
  readonly customCmd?: string | undefined;
  readonly drainMergeQueue?: boolean | undefined;
  readonly effort?: string | undefined;
  readonly executeTask?: WorkerTaskExecutor | undefined;
  readonly json?: boolean | undefined;
  readonly lionModelAdapter?: ModelAdapter | undefined;
  readonly matchPattern?: string | undefined;
  readonly maxAttempts?: number | undefined;
  readonly maxIdlePolls?: number | undefined;
  readonly maxRepairs?: number | undefined;
  readonly maxTasks?: number | undefined;
  readonly maxTurns?: number | undefined;
  readonly model?: string | undefined;
  readonly noDefaultValidate?: boolean | undefined;
  readonly once?: boolean | undefined;
  readonly pollMs?: number | undefined;
  readonly printTimeout?: string | undefined;
  readonly regenCmd?: string | undefined;
  readonly repoRoot?: string | undefined;
  readonly rex?: boolean | undefined;
  readonly rexClient?: RexClient | undefined;
  readonly rexOscStream?: OscStreamWriter | undefined;
  readonly runFilter?: string | undefined;
  readonly runner?: AgentRunnerKind | undefined;
  readonly runnerBin?: string | undefined;
  readonly scopes?: readonly string[] | undefined;
  readonly storePath?: string | undefined;
  readonly strictProcedure?: boolean | undefined;
  readonly targetBranch?: string | undefined;
  readonly taskFilter?: string | undefined;
  readonly taskId?: string | undefined;
  readonly taskIds?: readonly string[] | undefined;
  readonly ttlMs?: number | undefined;
  readonly validateCmd?: string | undefined;
  readonly watch?: boolean | undefined;
  readonly workerPrefix?: string | undefined;
}

export interface WorkerPoolReport {
  readonly completed: number;
  readonly concurrency: number;
  readonly failed: number;
  readonly mergeReport?: GitMergeCycleReport | undefined;
  readonly outcomes: readonly WorkerTaskOutcome[];
  readonly staleCount?: number | undefined;
  readonly storePath: string;
  readonly targetBranch: string;
  readonly totalTokens?: number | undefined;
  readonly watchWaves?: number | undefined;
}

export interface WorkerCliOptions {
  readonly concurrency: number;
  readonly customCmd?: string | undefined;
  readonly drainMergeQueue: boolean;
  readonly effort?: string | undefined;
  readonly help: boolean;
  readonly json: boolean;
  readonly matchPattern?: string | undefined;
  readonly maxAttempts?: number | undefined;
  readonly maxIdlePolls?: number | undefined;
  readonly maxRepairs?: number | undefined;
  readonly maxTasks?: number | undefined;
  readonly maxTurns?: number | undefined;
  readonly model: string;
  readonly noDefaultValidate?: boolean | undefined;
  readonly once: boolean;
  readonly pollMs?: number | undefined;
  readonly printTimeout: string;
  readonly regenCmd?: string | undefined;
  readonly repoRoot?: string | undefined;
  readonly rex?: boolean | undefined;
  readonly runFilter?: string | undefined;
  readonly runner: AgentRunnerKind;
  readonly runnerBin?: string | undefined;
  readonly scopes?: readonly string[] | undefined;
  readonly storePath?: string | undefined;
  readonly strictProcedure?: boolean | undefined;
  readonly targetBranch: string;
  readonly taskFilter?: string | undefined;
  readonly taskId?: string | undefined;
  readonly taskIds?: readonly string[] | undefined;
  readonly ttlMs: number;
  readonly unknownFlags: readonly string[];
  readonly validateCmd?: string | undefined;
  readonly watch: boolean;
  readonly workerPrefix?: string | undefined;
}

export type WorkerTaskExecutor = (ctx: { readonly agentId: string; readonly branch: string; readonly epoch: number; readonly storePath: string; readonly taskId: string; readonly worktreeDir: string }) => Promise<{ readonly error?: string | undefined; readonly finalText?: string | undefined; readonly ok: boolean; readonly turns?: number | undefined }>;

export const DEFAULT_WORKER_PRINT_TIMEOUT: string = "0s";

export const DEFAULT_WORKER_MAX_ATTEMPTS: number = 3;

export const DEFAULT_WORKER_VALIDATE_CMD: string = "bun run extract --check && bun run policy && bun run check && bun run history check && bun run affected --run";

const WORKER_CLI_USAGE: string = "Usage: bun run worker [options]\n\nOptions:\n  --concurrency <n>       Parallel worker count (1..16, default: 2)\n  --runner <agy|claude|cmd|lion> Headless agent runner (default: agy; lion dogfoods @lionlang/agent)\n  --runner-bin <path>     Explicit path to agy or claude executable\n  --model <id>            Model id (default: gemini-4-neon-high)\n  --effort <level>        Reasoning effort for agy (low|medium|high|xhigh|max, default: high)\n  --print-timeout <dur>   Headless agy timeout (default: 0s = no timeout)\n  --max-repairs <n>       Automatic self-repair continuation passes on gate failure (0..3, default: 1)\n  --cmd <shell-cmd>       Custom shell executor when --runner cmd is used\n  --target <branch>       Target branch to fork from & merge into (default: main)\n  --run <slug>            Only claim tasks belonging to research run [<slug>]\n  --task <id-or-prefix>   Only claim open tasks matching this ID, prefix, or comma-separated IDs\n  --match <substr>        Only claim tasks whose ID or title contains <substr>\n  --max-attempts <n>      Quarantine persistently failing tasks after N attempts (default: 3)\n  --scope <write:p,read:p> Optional scope lock(s) added alongside per-task [scope:...] tags\n  --ttl <ms>              Lease TTL in milliseconds (default: 300000)\n  --watch                 Keep polling for arriving tasks as a continuous swarm daemon\n  --poll <ms>             Daemon poll interval in ms (100..60000, default: 2000)\n  --max-idle <n>          Stop --watch daemon after N consecutive idle polls (default: 0 = forever)\n  --max-tasks <n>         Maximum tasks processed per worker slot per wave\n  --max-turns <n>         Maximum turns for claude or lion runner (default: 30)\n  --validate-cmd <cmd>    Verification command run before enqueuing merge item\n  --regen-cmd <cmd>       Single-batch regen command run before validation during --drain-merge-queue\n  --no-default-validate   Disable default repo verification gate (extract/policy/check/history/affected)\n  --strict-procedure      Fail closed if M/L/P-N or research tasks miss required procedure deliverables\n  --drain-merge-queue     Run speculative merge-queue cycle after each active wave\n  --once                  Each worker executes at most one claimed task per wave\n  --rex                   Enable Superlogical Rex OSC 7501 progress & watchable panes (auto-detected under $REX_BLOCK)\n  --store <path>          Override shared SQLite WAL path (default: <git-common-dir>/lion-project.sqlite)\n  --prefix <id>           Worker agent-id prefix (default: worker)\n  --json                  Emit structured JSON report\n  --help                  Show this help message\n";

const LOCAL_STORE_CHAINS: Map<string, Promise<unknown>> = new Map();

/** Converts a completed or failed worker run into a redacted canonical ATIF-v1.6 Lion trace ingestion program (trace_run, trace_step, trace_screening, stage1_trace_memory) with any missing trace schema declarations prepended. */
export const buildWorkerRunTraceIngestProgram = (input: WorkerTraceRunInput, existingRelations: ReadonlySet<string> | undefined = undefined): { readonly contentHash: string; readonly program: readonly unknown[]; readonly runId: string; readonly screening: unknown; readonly stepCount: number } => {
  const steps = [] as Record<string, unknown>[];
  steps.push({ "content": ((input.taskTitle !== undefined) && (input.taskTitle.length > 0) ? `Task ${input.taskId}: ${input.taskTitle}` : `Task ${input.taskId}`), "role": "user", "status": "ok" });
  steps.push({ "content": `branch=${input.branch} turns=${input.turns} tokens=${input.tokens} afi=${input.afi} changedFiles=${input.changedFiles.join(",")}`, "role": "tool", "status": "ok", "tool_name": "worker_git_diff" });
  if (((input.error !== undefined) && (input.error.length > 0)) || (input.missingDeliverables.length > 0)) {
    steps.push({ "content": `error=${input.error ?? "none"} missingDeliverables=${input.missingDeliverables.join(",")}`, "role": "tool", "status": "error", "tool_name": "worker_verifier" });
  }
  steps.push({ "content": input.finalText.slice(0, 2000), "role": "assistant", "status": (input.ok ? "ok" : "error") });
  const atifPayload = input.atifTrajectory !== undefined ? input.atifTrajectory : { "agent": { "name": input.agentId, "version": "worker-cli" }, "schema_version": "ATIF-v1.6", "session_id": input.runId, "status": (input.ok ? "ok" : "error"), steps };
  const ingested = ingestTraceText(JSON.stringify(atifPayload), { "format": "atif", "includeSchema": false, "keepText": true, "redact": true, "runId": input.runId, "sourceUri": `worker://${input.branch}`, "trustTier": "host_attested" });
  const forms = [] as unknown[];
  for (const decl of TRACE_SCHEMA_FORMS) {
    if (Array.isArray(decl)) {
      const relName = decl[1];
      if (((typeof relName) === "string") && ((existingRelations === undefined) || !(existingRelations.has(relName)))) {
        forms.push(decl);
      }
    }
  }
  forms.push(ingested.lionProgram);
  return { "contentHash": ingested.contentHash, "program": ["begin", ...(forms)], "runId": ingested.runId, "screening": ingested.screening, "stepCount": ingested.stepCount };
};

/** Non-fatally ingests a worker run execution trace into the shared SQLite Unified Project Database so Mission Control and memory distillation can inspect it. */
export const recordWorkerRunTrace = async (session: LionRuntimeSession, input: WorkerTraceRunInput): Promise<boolean> => {
  try {
    {
      const existing = new Set<string>(session.database.relations.keys());
      const built = buildWorkerRunTraceIngestProgram(input, existing);
      await Effect.runPromise(session.commit(built.program));
      const existingAfter = new Set<string>(session.database.relations.keys());
      const distilled = buildAutoDistilledWorkerMemoryProgram(input, existingAfter);
      if (distilled.wroteFacts) {
        await Effect.runPromise(session.commit(distilled.program));
      }
      return true;
    }
  } catch (traceErr) {
    return false;
  }
};

/** Appends one timestamped progress line to .cache/worker-runs/<task>-e<epoch>.log so Mission Control can stream live logs for external workers. */
export const appendWorkerLogLine = (logPath: string, line: string): void => {
  try {
    {
      const clean = line.trim();
      if (clean.length === 0) {
        return;
      }
      mkdirSync(dirname(logPath), { "recursive": true });
      const ts = ((new Date()).toISOString()).slice(11, 19);
      appendFileSync(logPath, `[${ts}] ${clean.slice(0, 280)}\n`, "utf8");
    }
  } catch (logErr) {
    undefined;
  }
};

/** Extracts compact human-readable progress lines from raw agy/claude stream-json or stderr chunks for live external log tailing. */
export const formatAgentStreamLogLines = (stream: "stderr" | "stdout", chunk: string): readonly string[] => {
  const out = [] as string[];
  for (const raw of chunk.split("\n")) {
    {
      const line = raw.trim();
      if (line.length === 0) {
        continue;
      }
      if (line.startsWith("{")) {
        try {
          {
            const obj = JSON.parse(line) as Record<string, unknown>;
            const typ = String((obj["type"] ?? ""));
            if ((typ === "tool_use") || (typ === "tool_call")) {
              out.push(`tool: ${String((obj["name"] ?? obj["tool"]))}`);
            }
            if (typ === "result") {
              out.push(`result: ${String((obj["subtype"] ?? "done"))}`);
            }
            if (typ === "error") {
              out.push(`error: ${String((obj["message"] ?? obj["error"]))}`);
            }
          }
        } catch (jsonErr) {
          if (stream === "stderr") {
            out.push(line);
          }
        }
      } else if (stream === "stderr") {
        out.push(line);
      }
    }
  }
  return out;
};

/** Clamps continuous worker daemon poll interval into [100, 60_000] ms via the SMT-proved clampWatchIntervalMs helper. */
export const clampWorkerPollMs = (pollMs: number): number =>
  clampWatchIntervalMs(pollMs);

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

const withSharedQueueRetry = async <T>(repoRoot: string, storePath: string, fn: (session: SharedQueueSessionHandle["session"]) => Promise<T>, maxAttempts = 8): Promise<T> => {
  const prev = LOCAL_STORE_CHAINS.get(storePath) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const gate = new Promise(((r) => {
  release = () => r(undefined);
}));
  LOCAL_STORE_CHAINS.set(storePath, prev.then((() => gate)));
  await prev;
  try {
    const out = await runWithSharedQueueRetry(repoRoot, storePath, (async (handle) => await fn(handle.session)), maxAttempts);
    release();
    return out;
  } catch (outerErr) {
    {
      release();
      throw outerErr;
    }
  }
};

/** Parses NUL-delimited `git status --porcelain -z -uall` output without trimming leading status spaces, preserving leading dots on dotfiles and skipping rename source tokens. */
export const parsePorcelainZPaths = (rawStdout: string): readonly string[] => {
  const out = [] as string[];
  const tokens = rawStdout.split("\u0000");
  let i: number = 0;
  while (i < tokens.length) {
    {
      const tok = tokens[i] ?? "";
      if (tok.length > 3) {
        {
          const xy = tok.slice(0, 2);
          const filePath = tok.slice(3);
          if (filePath.length > 0) {
            out.push(filePath);
          }
          const isRename = (xy.charAt(0) === "R") || (xy.charAt(0) === "C") || (xy.charAt(1) === "R") || (xy.charAt(1) === "C");
          i += (isRename ? 2 : 1);
        }
      } else {
        i += 1;
      }
    }
  }
  return out;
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
  const stRes = spawnSync("git", ["status", "--porcelain", "-z", "-uall"], { "cwd": wtDir, "encoding": "utf8", "env": cleanGitEnv() });
  if (stRes.status === 0) {
    for (const entry of parsePorcelainZPaths((stRes.stdout ?? ""))) {
      paths.add(entry);
    }
  }
  return (Array.from(paths)).sort();
};

/** Resolves the cross-worktree shared worker run report directory alongside the shared SQLite Project DB so Mission Control and resuming workers share reports across every git worktree. */
export const resolveSharedWorkerRunsDir = (repoRoot: string, storePath: string | undefined = undefined): string =>
  join(dirname(resolveSharedProjectDbPath(repoRoot, storePath)), "lion-worker-runs");

const findPriorWipContext = (repoRoot: string, storePath: string, taskId: string, currentEpoch: number, baseSha: string): { readonly branch: string; readonly changedFiles: readonly string[]; readonly missingDeliverables: readonly string[] } | undefined => {
  const seg = sanitizeBranchSegment(taskId);
  const sharedDir = resolveSharedWorkerRunsDir(repoRoot, storePath);
  let prev: number = currentEpoch - 1;
  while (prev >= 1) {
    {
      const cand = `worker/${seg}-e${prev}`;
      const refRes = gitInDir(repoRoot, ["rev-parse", "--verify", "--quiet", `refs/heads/${cand}`]);
      if (refRes.ok) {
        {
          const cntRes = gitInDir(repoRoot, ["rev-list", "--count", `${baseSha}..${cand}`]);
          const ahead = cntRes.ok ? Number.parseInt(cntRes.stdout.trim(), 10) : 0;
          if (Number.isFinite(ahead) && (ahead > 0)) {
            {
              let priorFiles: readonly string[] = [] as readonly string[];
              let priorMissing: readonly string[] = [] as readonly string[];
              const reportFile = `${seg}-e${prev}.json`;
              const sharedReport = join(sharedDir, reportFile);
              const legacyReport = join(repoRoot, ".cache/worker-runs", reportFile);
              const priorReport = existsSync(sharedReport) ? sharedReport : legacyReport;
              if (existsSync(priorReport)) {
                try {
                  {
                    const raw = JSON.parse(readFileSync(priorReport, "utf8")) as Record<string, unknown>;
                    if (Array.isArray(raw["changedFiles"])) {
                      priorFiles = ((raw["changedFiles"] as unknown[])).map(((x: unknown) => String(x)));
                    }
                    if (Array.isArray(raw["missingDeliverables"])) {
                      priorMissing = ((raw["missingDeliverables"] as unknown[])).map(((x: unknown) => String(x)));
                    }
                  }
                } catch (readErr) {
                  undefined;
                }
              }
              if (priorFiles.length === 0) {
                {
                  const dRes = gitInDir(repoRoot, ["diff", "--name-only", `${baseSha}...${cand}`]);
                  if (dRes.ok) {
                    priorFiles = ((dRes.stdout.split("\n")).map(((l: string) => l.trim()))).filter(((l: string) => l.length > 0));
                  }
                }
              }
              return { "branch": cand, "changedFiles": priorFiles, "missingDeliverables": priorMissing };
            }
          }
        }
      }
      prev -= 1;
    }
  }
  return undefined;
};

const lookupWorkTaskMeta = async (session: SharedQueueSessionHandle["session"], taskId: string): Promise<{ readonly magnitude: string; readonly title: string | undefined }> => {
  const rows = await queryRows(session, ["query", ["work/task", ["quote", taskId], "?title", "?mag", "?_status", "?_ts"]]);
  const first = rows[0];
  if (first === undefined) {
    return { "magnitude": "S", "title": undefined };
  }
  return { "magnitude": String((first["mag"] ?? "S")), "title": String((first["title"] ?? "")) };
};

/** Builds the full Lion Procedure instruction prompt for an autonomous worker including DB-first preflight, reified plan, property tests, live docs-model/blog publishing, friction recording, optional prior-WIP resume context, and research probe verification. */
export const buildWorkerPrompt = (taskId: string, taskTitle: string | undefined, agentId: string, epoch: number, branch: string, magnitude: string = "M", resumeContext: WorkerResumeContext | undefined = undefined, guardrails: readonly PromptMemoryGuardrailItem[] | undefined = undefined): string => {
  const isResearch = taskId.startsWith("res-");
  const taskKind = inferTaskKind(taskId, (taskTitle ?? taskId));
  const needsFullProcedure = isFeatureMagnitude(magnitude) || isResearch;
  const guardrailSection = guardrails !== undefined ? formatPromptGuardrailsSection(guardrails) : "";
  const resumeSection = resumeContext === undefined ? "" : (resumeContext.mergedCleanly ? `\nResume context: Prior partial WIP from branch \`${resumeContext.branch}\` has already been merged into this worktree (${resumeContext.changedFiles.length > 0 ? resumeContext.changedFiles.join(", ") : "existing checkpoint commit"}). Inspect and build upon the existing files instead of rewriting from scratch${resumeContext.missingDeliverables.length > 0 ? `, and complete remaining missing deliverables: ${resumeContext.missingDeliverables.join(", ")}` : ""}.\n` : `\nResume context: Prior partial WIP branch \`${resumeContext.branch}\` conflicted with latest base; this worktree starts clean. You may inspect \`git show ${resumeContext.branch}\` to reuse prior work.\n`);
  const featureChecklist = needsFullProcedure ? `\nFull Lion Procedure (required for magnitude ${magnitude} / ${taskKind} tasks per AGENTS.md):\n1. Implement apps and features IN LION directly (generate TypeScript from declarative \`specs/\` ONLY at an unavoidable host boundary, never hand-edit generated TS). Include (a) formal specifications using Lion's proof features (\`proof/prove\`, \`proof/smt\`, \`proof/bounds\`, \`proof/valid?\`) and (b) a TLA+ behavioral model (\`proof/invariant\`, \`proof/bmc\` with injected-bug counterexample, \`proof/liveness\` with fairness \`wf\`/\`sf\`, \`proof/refines\`) when introducing stateful protocols or new capabilities.\n2. Reify your plan in Lion via \`bun run history new-note <topic>\`, confirm \`bun run history plan <topic>\` starts \`[TODO]\`, reach \`plan_complete\` (verified independently by the orchestrator!), and run \`bun run history write && bun run history check\`.\n3. Write property-based tests (\`it.prop\`/\`it.effect.prop\` — example-only tests fail the procedure gate) verifying your changes and run \`bunx vitest run <your-test-files>\`; if touching \`@lionlang/core\`, run \`bun run measure --against main\`, \`bun run bench --against main\`, and \`bun run scale --against main\`.\n${taskKind === "refactor" ? "4. Update `docs-model/` if user-facing behavior changed and run `bun run docs` (a marketing blog post is optional for internal refactors).\n" : "4. Update `docs-model/` and publish a live website blog post at `docs-model/blog/<slug>.json` (with runnable examples, measured facts, and Twitter/X summary), run `bun run docs`, and confirm `bun run compare main --docs`.\n"}5. When you hit structural friction, record root-cause class lessons in \`policy/friction/<topic>.json\`.\n${isResearch ? "6. Because this is a research-promoted task (`res-*`), read the referenced `research/runs/<run>/report.md` and `research/probes/capabilities/<run>.json` first, honor every recorded caveat/mitigation, run `(cd research && node ../skills/lion-research/scripts/replay.mjs)`, and confirm the candidate's live capability probe(s) flip in `bun run research-runner roadmap`.\n" : ""}` : "";
  return `Autonomous Lion worker ${agentId} on branch ${branch} (epoch ${epoch}, magnitude ${magnitude}) executing queued work/task \`${taskId}\`.\nTask instruction: ${taskTitle ?? taskId}${resumeSection}${guardrailSection}\nDB-first v3 procedure: First run \`bun run project:prime --fast\` (passing your target files with \`--files\`), act directly on its [spec_generated], [standing_rule], [friction_trap], [active_lock], Quick test cmd, Spec outline (jump directly to constants@L / insertFnBefore=L / fns@L instead of scanning the full spec), and Spec DSL tip outputs. Never hand-edit generated TS files.${featureChecklist}If you discover out-of-scope follow-up bugs, tech debt, or enhancements while working, emit up to 3 lines in your final summary formatted as \`FOLLOWUP: <short-slug> | <S|M> | <clear actionable task title>\` so the worker orchestrator automatically enqueues them into \`work/task\`.\nIndependent quality bar (enforced before merge): run \`bun run extract --changed && bun run extract --check && bun run policy && bun run check && bun run history check && bun run affected --run && bun run build\` and verify every new test and history plan passes. Leave your verified changes in the working tree without running \`git commit\` (the orchestrator independently re-verifies your worktree, runs self-repair if anything fails, persists shared run telemetry, and lands cleanly via the generated-file-aware speculative merge queue).\n`;
};

const execCmdAsync = (cmd: string, args: readonly string[], cwd: string): Promise<{ readonly ok: boolean; readonly stderr: string; readonly stdout: string }> => {
  return new Promise<{ readonly ok: boolean; readonly stderr: string; readonly stdout: string }>(((resolvePromise) => {
  const child = spawn(cmd, [...(args)], { cwd, "env": cleanGitEnv(), "stdio": ["ignore", "pipe", "pipe"] });
  const outChunks: string[] = [];
  const errChunks: string[] = [];
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", ((c) => outChunks.push(String(c))));
  child.stderr.on("data", ((c) => errChunks.push(String(c))));
  let done: boolean = false;
  const finish: (ok: boolean, extraErr: string | undefined) => void = (ok, extraErr) => {
  if (done) {
    return;
  }
  done = true;
  const stderr = (errChunks.join("")).trim();
  return resolvePromise({ ok, "stderr": (extraErr === undefined ? stderr : `${stderr} ${extraErr}`), "stdout": (outChunks.join("")).trim() });
};
  child.on("error", ((e) => finish(false, String(e))));
  return child.on("close", ((code) => finish((code === 0), undefined)));
}));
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
  const addRes = await execCmdAsync("git", ["worktree", "add", "-B", branch, wtDir, baseSha], repoRoot);
  if (!(addRes.ok)) {
    {
      rmSync(wtDir, { "force": true, "recursive": true });
      await withSharedQueueRetry(repoRoot, storePath, (async (s) => await releaseWorkLease(s, { agentId, "epoch": receipt.epoch, "taskId": receipt.taskId })));
      return { agentId, branch, "epoch": receipt.epoch, "error": `worktree-add-failed:${addRes.stderr}`, "mergedQueued": false, "ok": false, "taskId": receipt.taskId, "turns": 0 };
    }
  }
  const hbMs = clampHeartbeatMs(ttlMs);
  let hbInFlight: boolean = false;
  let workerStopped: boolean = false;
  const workerPid = process.pid;
  const workerLogPath = join(repoRoot, ".cache/worker-runs", `${sanitizeBranchSegment(receipt.taskId)}-e${receipt.epoch}.log`);
  appendWorkerLogLine(workerLogPath, `[${agentId}] claimed ${receipt.taskId} (epoch ${receipt.epoch}, pid ${workerPid}, branch ${branch})`);
  try {
    await withSharedQueueRetry(repoRoot, storePath, (async (s) => await recordWorkerHeartbeat(s, { agentId, branch, "epoch": receipt.epoch, "phase": "running", "pid": workerPid, "taskId": receipt.taskId, "updatedAtMs": Date.now() })), 3);
  } catch (initHbErr) {
    undefined;
  }
  const hbTimer = setInterval((() => {
  if (hbInFlight || workerStopped) {
    return;
  }
  hbInFlight = true;
  return (((withSharedQueueRetry(repoRoot, storePath, (async (s) => {
  const hbNow = Date.now();
  await renewWorkLease(s, { agentId, "epoch": receipt.epoch, "nowMs": hbNow, "taskId": receipt.taskId, ttlMs });
  return await recordWorkerHeartbeat(s, { agentId, branch, "epoch": receipt.epoch, "phase": "running", "pid": workerPid, "taskId": receipt.taskId, "updatedAtMs": hbNow });
}), 3)).then((() => {
  appendWorkerLogLine(workerLogPath, `[${agentId}] heartbeat ${receipt.taskId} (running, lease renewed)`);
  return process.stderr.write(`[${agentId}] heartbeat ${receipt.taskId} (running, lease renewed)\n`);
}))).catch((() => undefined))).finally((() => {
  hbInFlight = false;
}));
}), hbMs);
  process.stderr.write(`[${agentId}] claimed ${receipt.taskId} (epoch ${receipt.epoch}, branch ${branch})\n`);
  let resumeContext: WorkerResumeContext | undefined = undefined;
  let resumedFromBranch: string | undefined = undefined;
  let wipSaved: boolean = false;
  {
    const priorWip = findPriorWipContext(repoRoot, storePath, receipt.taskId, receipt.epoch, baseSha);
    if (priorWip !== undefined) {
      const mRes = gitInDir(wtDir, ["merge", "--no-edit", priorWip.branch]);
      if (mRes.ok) {
        resumedFromBranch = priorWip.branch;
        resumeContext = { "branch": priorWip.branch, "changedFiles": priorWip.changedFiles, "mergedCleanly": true, "missingDeliverables": priorWip.missingDeliverables };
        process.stderr.write(`[${agentId}] resumed prior WIP from ${priorWip.branch} onto ${targetBranch}\n`);
      } else {
        gitInDir(wtDir, ["merge", "--abort"]);
        resumeContext = { "branch": priorWip.branch, "changedFiles": priorWip.changedFiles, "mergedCleanly": false, "missingDeliverables": priorWip.missingDeliverables };
        process.stderr.write(`[${agentId}] prior WIP ${priorWip.branch} conflicted with ${targetBranch}; starting clean\n`);
      }
    }
  }
  let ok: boolean = false;
  let turns: number = 1;
  let tokens: number = 0;
  let costUsd: number = 0;
  let extractBounces: number = 0;
  let policyBounces: number = 0;
  let lintBounces: number = 0;
  let queriedBeforeFirstEdit: boolean = true;
  let finalText: string = "";
  let atifTrajectory: unknown = undefined;
  let preloadedGuardrails: readonly PromptMemoryGuardrailItem[] = [] as readonly PromptMemoryGuardrailItem[];
  let changedFiles: readonly string[] = [] as readonly string[];
  let blogUrls: readonly string[] = [] as readonly string[];
  let missingDeliverables: readonly string[] = [] as readonly string[];
  let selfRepairs: number = 0;
  let errMsg: string | undefined = undefined;
  const isRealAgent = (options.executeTask === undefined) && ((options.runner ?? "agy") !== "cmd");
  const isLionRepo = existsSync(join(wtDir, "policy/spec-targets.json"));
  const effectiveValidateCmd = options.validateCmd !== undefined ? options.validateCmd : (isRealAgent && (options.noDefaultValidate !== true) && isLionRepo ? DEFAULT_WORKER_VALIDATE_CMD : undefined);
  const maxRepairs = isRealAgent ? Math.min(3, Math.max(0, (options.maxRepairs ?? 1))) : 0;
  const runWorktreeGate = async () => {
  const files = collectChangedRepoPaths(wtDir, baseSha);
  const slugs = extractBlogSlugsFromPaths(files);
  const urls = slugs.map(formatBlogLiveUrl);
  const noteFiles = files.filter(((p: string) => p.startsWith("history/notes/") && p.endsWith(".json")));
  const hasNote = noteFiles.length > 0;
  const hasBlog = slugs.length > 0;
  const testFiles = files.filter(((p: string) => p.endsWith(".test.ts") || p.endsWith(".test.tsx")));
  const hasTest = testFiles.length > 0;
  const taskKind = inferTaskKind(receipt.taskId, (taskTitle ?? receipt.taskId));
  const missing = collectMissingProcedureDeliverablesForKind(magnitude, receipt.taskId.startsWith("res-"), taskKind, hasNote, hasBlog, hasTest);
  if (isRealAgent && (files.length === 0)) {
    return { "blogUrls": urls, "changedFiles": files, "diagnostic": "No files were created or modified in the worktree.", "error": "empty-diff:no-changes-produced", "missingDeliverables": missing, "ok": false };
  }
  if ((options.strictProcedure === true) && (missing.length > 0)) {
    return { "blogUrls": urls, "changedFiles": files, "diagnostic": `Missing Lion Procedure deliverables: ${missing.join(", ")}. Add missing deliverables (history/notes/<topic>.json, property-based *.test.ts, and docs-model/blog/<slug>.json for feature tasks).`, "error": `procedure-missing:${missing.join(",")}`, "missingDeliverables": missing, "ok": false };
  }
  if (isRealAgent && (options.strictProcedure === true) && hasTest) {
    const hasProp = testFiles.some(((tp: string) => {
  const abs = join(wtDir, tp);
  if (!(existsSync(abs))) {
    return false;
  }
  const src = readFileSync(abs, "utf8");
  return src.includes("it.prop(") || src.includes("it.effect.prop(");
}));
    if (!(hasProp)) {
      return { "blogUrls": urls, "changedFiles": files, "diagnostic": "Strict procedure requires property-based tests using it.prop(...) or it.effect.prop(...), not example-only tests.", "error": "procedure-missing:property-test-assertion", "missingDeliverables": missing, "ok": false };
    }
  }
  if (isRealAgent && isLionRepo && (options.noDefaultValidate !== true) && hasNote) {
    for (const nf of noteFiles) {
      if (!(existsSync(join(wtDir, nf)))) {
        continue;
      }
      const topic = nf.slice(14, (nf.length - 5));
      const pRes = await execCmdAsync("bun", ["run", "history", "plan", topic], wtDir);
      if (!(pRes.ok)) {
        return { "blogUrls": urls, "changedFiles": files, "diagnostic": `\`bun run history plan ${topic}\` did not reach plan_complete:\n${(`${pRes.stdout}\n${pRes.stderr}`).slice(-1200)}`, "error": `history-plan-incomplete:${topic}`, "missingDeliverables": missing, "ok": false };
      }
    }
  }
  if (isRealAgent && isLionRepo && (options.noDefaultValidate !== true) && hasTest) {
    const tRes = await execCmdAsync("bunx", ["vitest", "run", ...(testFiles)], wtDir);
    if (!(tRes.ok)) {
      const tComb = (`${tRes.stdout}\n${tRes.stderr}`).trim();
      return { "blogUrls": urls, "changedFiles": files, "diagnostic": tComb.slice(-1600), "error": `tests-failed:${tComb.slice(0, 180)}`, "missingDeliverables": missing, "ok": false };
    }
  }
  if (effectiveValidateCmd !== undefined) {
    process.stderr.write(`[${agentId}] running verification gate: ${effectiveValidateCmd}\n`);
    const vRes = await execCmdAsync("sh", ["-c", effectiveValidateCmd], wtDir);
    if (!(vRes.ok)) {
      const comb = (`${vRes.stdout}\n${vRes.stderr}`).trim();
      return { "blogUrls": urls, "changedFiles": files, "diagnostic": comb.slice(-1600), "error": `validate-failed:${comb.slice(0, 180)}`, "missingDeliverables": missing, "ok": false };
    }
  }
  return { "blogUrls": urls, "changedFiles": files, "diagnostic": "", "error": undefined, "missingDeliverables": missing, "ok": true };
};
  try {
    if (options.executeTask !== undefined) {
      {
        const execRes = await options.executeTask({ agentId, branch, "epoch": receipt.epoch, storePath, "taskId": receipt.taskId, "worktreeDir": wtDir });
        ok = execRes.ok;
        turns = execRes.turns ?? 1;
        errMsg = execRes.error;
        if (execRes.finalText !== undefined) {
          finalText = execRes.finalText;
        }
      }
    } else {
      {
        if (existsSync(join(wtDir, "bun.lock"))) {
          {
            const inst = await execCmdAsync("bun", ["install", "--frozen-lockfile", "--offline"], wtDir);
            if (!(inst.ok)) {
              await execCmdAsync("bun", ["install", "--frozen-lockfile"], wtDir);
            }
          }
        }
        const liveLogDir = join(repoRoot, ".cache/worker-runs");
        const liveLogPath = join(liveLogDir, `${sanitizeBranchSegment(receipt.taskId)}-e${receipt.epoch}.live.ndjson`);
        try {
          preloadedGuardrails = await withSharedQueueRetry(repoRoot, storePath, (async (s) => await selectPromptGuardrailsForTask(s.database, `${receipt.taskId} ${taskTitle ?? ""}`, 4)), 2);
        } catch (memLoadErr) {
          undefined;
        }
        const seedMemoryForms = buildSeedMemoryFormsForLionAgent(preloadedGuardrails);
        process.stderr.write(`[${agentId}] invoking ${options.runner ?? "agy"} model=${options.model ?? DEFAULT_WORKER_MODEL} effort=${options.effort ?? "high"} (timeout ${options.printTimeout ?? DEFAULT_WORKER_PRINT_TIMEOUT}, live log: ${liveLogPath})...\n`);
        if ((options.rex === true) && (options.runner === "cmd") && (options.customCmd !== undefined) && ((options.rexClient !== undefined) || (findRexBinary() !== null))) {
          const rexShell = createRexShellAdapter({ "cwd": wtDir, "env": { ...(cleanGitEnv()), "LION_PROJECT_DB": storePath, "LION_TASK_ID": receipt.taskId, "LION_TASK_TITLE": taskTitle ?? receipt.taskId, "LION_WORKER_BRANCH": branch, "LION_WORKER_EPOCH": String(receipt.epoch), "LION_WORKER_ID": agentId }, "sessionLabel": "lion-worker", ...((options.rexClient === undefined ? {  } : { "client": options.rexClient })) });
          const rexRes = await Effect.runPromise(rexShell.exec(options.customCmd, 600));
          ok = rexRes.exitCode === 0;
          turns = 1;
          finalText = rexRes.output;
          if (!(ok)) {
            errMsg = `rex-pane-exit-${rexRes.exitCode}:${rexRes.output.slice(0, 180)}`;
          }
        } else {
          const runRes = await runAgentPromptAsync({ "customCmd": options.customCmd, "cwd": wtDir, "effort": (options.effort ?? "high"), "extraEnv": { "LION_PROJECT_DB": storePath, "LION_TASK_ID": receipt.taskId, "LION_TASK_TITLE": (taskTitle ?? receipt.taskId), "LION_WORKER_BRANCH": branch, "LION_WORKER_EPOCH": String(receipt.epoch), "LION_WORKER_ID": agentId }, "lionModelAdapter": options.lionModelAdapter, liveLogPath, "maxTurns": options.maxTurns, "model": (options.model ?? DEFAULT_WORKER_MODEL), "onLogChunk": ((stream: "stderr" | "stdout", chunk: string) => {
  for (const ln of formatAgentStreamLogLines(stream, chunk)) {
    appendWorkerLogLine(workerLogPath, ln);
  }
}), "onProgress": ((line: string) => {
  const formatted = `[${agentId}] ${line}`;
  process.stderr.write(`${formatted}\n`);
  appendWorkerLogLine(workerLogPath, formatted);
}), "printTimeout": (options.printTimeout ?? DEFAULT_WORKER_PRINT_TIMEOUT), "prompt": `${buildWorkerPrompt(receipt.taskId, taskTitle, agentId, receipt.epoch, branch, magnitude, resumeContext, preloadedGuardrails)}${loadLiveFleetBriefingSection(repoRoot, agentId)}`, "rolloutId": `${receipt.taskId}#e${receipt.epoch}`, "runner": (options.runner ?? "agy"), "runnerBin": options.runnerBin, seedMemoryForms });
          if (runRes.atifTrajectory !== undefined) {
            atifTrajectory = runRes.atifTrajectory;
          }
          ok = runRes.exitCode === 0;
          turns = runRes.parsed.turns;
          tokens = runRes.parsed.totalTokens;
          costUsd = runRes.parsed.costUsd;
          extractBounces = runRes.parsed.extractBounces;
          policyBounces = runRes.parsed.policyBounces;
          lintBounces = runRes.parsed.lintBounces;
          queriedBeforeFirstEdit = runRes.parsed.queriedBeforeFirstEdit;
          finalText = runRes.parsed.finalText;
          process.stderr.write(`[${agentId}] finished ${receipt.taskId}: ok=${ok} turns=${turns} tokens=${tokens}\n`);
          appendWorkerLogLine(workerLogPath, `[${agentId}] finished ${receipt.taskId}: ok=${ok} turns=${turns} tokens=${tokens}`);
          if (!(ok)) {
            errMsg = `agent-exit-${runRes.exitCode}:${runRes.rawStderr.slice(0, 180)}`;
          }
        }
      }
    }
    {
      let gate = await runWorktreeGate();
      changedFiles = gate.changedFiles;
      blogUrls = gate.blogUrls;
      missingDeliverables = gate.missingDeliverables;
      if (ok && !(gate.ok)) {
        {
          ok = false;
          errMsg = gate.error;
        }
      }
      while (isRealAgent && shouldRunSelfRepair(ok, selfRepairs, maxRepairs)) {
        {
          selfRepairs += 1;
          const repairDiag = gate.diagnostic.length > 0 ? gate.diagnostic : (errMsg ?? "verification failed");
          process.stderr.write(`[${agentId}] starting self-repair pass ${selfRepairs}/${maxRepairs} after ${errMsg ?? "failure"}\n`);
          const repairPrompt = `Self-repair continuation pass ${selfRepairs}/${maxRepairs} for queued task \`${receipt.taskId}\` (${taskTitle ?? receipt.taskId}).\nYour previous attempt in this worktree failed the independent verification / Lion Procedure gate with:\n${repairDiag}\nInspect the existing modified files in this worktree, fix EVERY root cause above (never hand-edit generated TS; edit specs/ and run \`bun run extract --changed\`), verify \`bun run extract --check && bun run policy && bun run check && bun run history check && bun run affected --run\`, and leave clean changes without running \`git commit\`.\n`;
          const repRes = await runAgentPromptAsync({ "customCmd": options.customCmd, "cwd": wtDir, "effort": (options.effort ?? "high"), "extraEnv": { "LION_PROJECT_DB": storePath, "LION_TASK_ID": receipt.taskId, "LION_TASK_TITLE": (taskTitle ?? receipt.taskId), "LION_WORKER_BRANCH": branch, "LION_WORKER_EPOCH": String(receipt.epoch), "LION_WORKER_ID": agentId }, "lionModelAdapter": options.lionModelAdapter, "liveLogPath": join(join(repoRoot, ".cache/worker-runs"), `${sanitizeBranchSegment(receipt.taskId)}-e${receipt.epoch}-r${selfRepairs}.live.ndjson`), "maxTurns": options.maxTurns, "model": (options.model ?? DEFAULT_WORKER_MODEL), "onProgress": ((line: string) => process.stderr.write(`[${agentId}:repair] ${line}\n`)), "printTimeout": (options.printTimeout ?? DEFAULT_WORKER_PRINT_TIMEOUT), "prompt": repairPrompt, "rolloutId": `${receipt.taskId}#e${receipt.epoch}#r${selfRepairs}`, "runner": (options.runner ?? "agy"), "runnerBin": options.runnerBin, "seedMemoryForms": buildSeedMemoryFormsForLionAgent(preloadedGuardrails) });
          if (repRes.atifTrajectory !== undefined) {
            atifTrajectory = repRes.atifTrajectory;
          }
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
          ok = (repRes.exitCode === 0) && gate.ok;
          errMsg = ok ? undefined : (!(gate.ok) ? gate.error : `repair-exit-${repRes.exitCode}:${repRes.rawStderr.slice(0, 180)}`);
          process.stderr.write(`[${agentId}] self-repair pass ${selfRepairs} finished: ok=${ok} turns=${turns}\n`);
        }
      }
    }
  } catch (execErr) {
    {
      ok = false;
      errMsg = String(execErr);
    }
  }
  try {
    {
      if (changedFiles.length === 0) {
        changedFiles = collectChangedRepoPaths(wtDir, baseSha);
      }
      const stDirtyRes = spawnSync("git", ["status", "--porcelain", "-uall"], { "cwd": wtDir, "encoding": "utf8", "env": cleanGitEnv() });
      if ((stDirtyRes.status === 0) && (((stDirtyRes.stdout ?? "")).length > 0)) {
        {
          gitInDir(wtDir, ["add", "-A"]);
          const commitMsg = ok ? `chore(worker): ${receipt.taskId} (epoch ${receipt.epoch})` : `wip(worker): ${receipt.taskId} (epoch ${receipt.epoch}, partial)`;
          const cRes = gitInDir(wtDir, ["commit", "--no-verify", "-m", commitMsg]);
          if (ok) {
            if (!(cRes.ok)) {
              {
                ok = false;
                errMsg = `worker-commit-failed:${cRes.stderr.slice(0, 180)}`;
              }
            }
          } else if (cRes.ok) {
            {
              wipSaved = true;
              process.stderr.write(`[${agentId}] saved partial WIP checkpoint on branch ${branch} (${changedFiles.length} file(s))\n`);
            }
          }
        }
      }
    }
  } catch (wipErr) {
    undefined;
  }
  workerStopped = true;
  clearInterval(hbTimer);
  try {
    await withSharedQueueRetry(repoRoot, storePath, (async (s) => await recordWorkerHeartbeat(s, { agentId, branch, "epoch": receipt.epoch, "phase": "stopped", "pid": workerPid, "taskId": receipt.taskId, "updatedAtMs": Date.now() })), 3);
  } catch (stopHbErr) {
    undefined;
  }
  let headSha: string = baseSha;
  try {
    headSha = resolveGitSha(wtDir, "HEAD");
  } catch (shaErr) {
    headSha = baseSha;
  }
  cleanupWorkerWorktree(repoRoot, wtDir);
  const hasCommits = headSha !== baseSha;
  if (ok && !(shouldAllowWorkerCompletion(ok, hasCommits))) {
    ok = false;
    errMsg = "empty-diff:no-changes-produced";
  }
  const afi = computeWorkerAfi(extractBounces, policyBounces, lintBounces, queriedBeforeFirstEdit);
  const runId = `${receipt.taskId}-e${receipt.epoch}`;
  const reportDir = resolveSharedWorkerRunsDir(repoRoot, storePath);
  const reportPath = join(reportDir, `${sanitizeBranchSegment(receipt.taskId)}-e${receipt.epoch}.json`);
  try {
    mkdirSync(reportDir, { "recursive": true });
    writeFileSync(reportPath, `${JSON.stringify({ afi, agentId, blogUrls, branch, changedFiles, costUsd, "epoch": receipt.epoch, "error": errMsg, extractBounces, finalText, headSha, lintBounces, magnitude, missingDeliverables, ok, policyBounces, queriedBeforeFirstEdit, resumedFromBranch, selfRepairs, "taskId": receipt.taskId, taskTitle, tokens, turns, wipSaved }, null, 2)}\n`, "utf8");
  } catch (reportErr) {
    undefined;
  }
  if (ok) {
    const completionInfo = await withSharedQueueRetry(repoRoot, storePath, (async (s) => {
  const staleAll = await Effect.runPromise(queryStaleObservations(s, repoRoot));
  const staleMine = (staleAll.filter(((st) => st.agentId === agentId))).map(((st) => st.path));
  if (staleMine.length > 0) {
    await recordWorkFriction(s, { agentId, "category": "stale-observation", "id": `stale-${runId}`, "source": "agent", "summary": `Observed file(s) changed mid-flight: ${staleMine.join(", ")}`, "turn": turns });
  }
  if (hasCommits) {
    await enqueueMergeItem(s, { baseSha, branch, "epoch": receipt.epoch, headSha, "id": `mq-${receipt.taskId}-e${receipt.epoch}`, "status": "queued" });
  }
  const enqueuedFollowups = await enqueueDiscoveredFollowups(s, finalText, receipt.taskId, 3);
  await recordWorkTelemetry(s, { afi, agentId, costUsd, "hfi": 0, magnitude, "passed": true, runId, tokens, turns });
  await recordWorkerRunTrace(s, { afi, agentId, atifTrajectory, branch, changedFiles, "epoch": receipt.epoch, extractBounces, finalText, lintBounces, missingDeliverables, "ok": true, policyBounces, runId, "taskId": receipt.taskId, taskTitle, tokens, turns });
  if (afi > 0) {
    await recordWorkFriction(s, { agentId, "category": "worker-bounce", "id": `fr-bounce-${runId}`, "source": "agent", "summary": `extract=${extractBounces} policy=${policyBounces} lint=${lintBounces} qba=${queriedBeforeFirstEdit}`, "turn": turns });
  }
  if (missingDeliverables.length > 0) {
    await recordWorkFriction(s, { agentId, "category": "procedure-gap", "id": `fr-proc-${runId}`, "source": "agent", "summary": `missing deliverables: ${missingDeliverables.join(", ")}`, "turn": turns });
  }
  if (hasCommits) {
    await markWorkTaskMerging(s, { agentId, "epoch": receipt.epoch, "taskId": receipt.taskId });
  } else {
    await completeWorkTask(s, { agentId, "epoch": receipt.epoch, "taskId": receipt.taskId });
  }
  return { enqueuedFollowups, "stalePaths": staleMine };
}));
    if (completionInfo.enqueuedFollowups.length > 0) {
      {
        appendWorkerLogLine(workerLogPath, `[${agentId}] auto-enqueued follow-ups: ${completionInfo.enqueuedFollowups.join(", ")}`);
        process.stderr.write(`[${agentId}] auto-enqueued follow-ups: ${completionInfo.enqueuedFollowups.join(", ")}\n`);
      }
    }
    return { afi, agentId, blogUrls, branch, costUsd, "enqueuedFollowups": completionInfo.enqueuedFollowups, "epoch": receipt.epoch, headSha, "mergedQueued": hasCommits, missingDeliverables, "ok": true, reportPath, resumedFromBranch, selfRepairs, "stalePaths": completionInfo.stalePaths, "taskId": receipt.taskId, tokens, turns, wipSaved };
  }
  await withSharedQueueRetry(repoRoot, storePath, (async (s) => {
  await reopenOrQuarantineWorkTask(s, { agentId, "epoch": receipt.epoch, "maxAttempts": (options.maxAttempts ?? DEFAULT_WORKER_MAX_ATTEMPTS), "reason": (errMsg ?? "worker task failed"), "taskId": receipt.taskId });
  await recordWorkTelemetry(s, { afi, agentId, costUsd, "hfi": 1, magnitude, "passed": false, runId, tokens, turns });
  await recordWorkerRunTrace(s, { afi, agentId, atifTrajectory, branch, changedFiles, "epoch": receipt.epoch, "error": errMsg, extractBounces, finalText, lintBounces, missingDeliverables, "ok": false, policyBounces, runId, "taskId": receipt.taskId, taskTitle, tokens, turns });
  return await recordWorkFriction(s, { agentId, "category": ((errMsg !== undefined) && errMsg.startsWith("procedure-missing:") ? "procedure-missing" : "worker-failure"), "id": `fr-${receipt.taskId}-e${receipt.epoch}`, "source": "agent", "summary": (errMsg ?? "worker task failed"), "turn": turns });
}));
  return { afi, agentId, blogUrls, branch, costUsd, "epoch": receipt.epoch, "error": errMsg, headSha, "mergedQueued": false, missingDeliverables, "ok": false, reportPath, resumedFromBranch, selfRepairs, "taskId": receipt.taskId, tokens, turns, wipSaved };
};

/** Runs N parallel autonomous worker loops over isolated git worktrees backed by the shared SQLite Project DB, optionally draining the speculative merge queue afterward. */
export const runWorkerPool = async (options: WorkerPoolOptions = {  }): Promise<WorkerPoolReport> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  const targetBranch = options.targetBranch ?? "main";
  const storePath = resolveSharedProjectDbPath(repoRoot, options.storePath);
  const concurrency = clampWorkerConcurrency((options.concurrency ?? 2));
  const ttlMs = clampLeaseTtlMs((options.ttlMs ?? DEFAULT_LEASE_TTL_MS));
  const prefix = options.workerPrefix ?? "worker";
  const watchMode = options.watch === true;
  const limitPerWorker = options.once === true ? 1 : (watchMode || (options.drainMergeQueue === true) ? (options.maxTasks ?? 1) : (options.maxTasks ?? 100));
  const taskFilter = { "matchPattern": options.matchPattern, "runFilter": options.runFilter, "taskIds": options.taskIds };
  if (options.advanceClock !== false) {
    await withSharedQueueRetry(repoRoot, storePath, (async (s) => await advanceWorkClock(s, (options.clockNowMs ?? Date.now()))));
  }
  const cliScopeLocks = parseScopeSpecs((options.scopes ?? []));
  const outcomes: WorkerTaskOutcome[] = [];
  const slotIndices: number[] = [];
  for (let slot = 1; slot < concurrency + 1; slot += 1) {
    slotIndices.push(slot);
  }
  const pollMs = clampWorkerPollMs((options.pollMs ?? 2000));
  const maxIdle = (options.maxIdlePolls !== undefined) && (options.maxIdlePolls > 0) ? Math.floor(options.maxIdlePolls) : 0;
  let mergeReport: GitMergeCycleReport | undefined = undefined;
  let idlePolls: number = 0;
  let watchWaves: number = 0;
  const rexEnabled = shouldEnableRexSupervision((options.rex === true), (process.env.REX_BLOCK ?? ""), (process.env.REX_SERVER ?? ""));
  const osc7501 = createOsc7501Reporter({ "app": "lion-worker", "disabled": !(rexEnabled), "jsonMode": options.json === true, ...((options.rexOscStream === undefined ? {  } : { "stream": options.rexOscStream })) });
  osc7501.reportAgentPhase("inferring", `Worker pool (${concurrency} slot(s))`);
  while (true) {
    watchWaves += 1;
    const beforeWave = outcomes.length;
    await Promise.all(slotIndices.map((async (slot) => {
  const agentId = `${prefix}-${slot}`;
  for (let handled = 0; handled < limitPerWorker; handled += 1) {
    const nowMs = options.clockNowMs ?? Date.now();
    const claimed = await withSharedQueueRetry(repoRoot, storePath, (async (s) => {
  const rawTarget = options.taskFilter ?? options.taskId;
  const targetTaskId = (rawTarget !== undefined) && ((rawTarget.trim()).length > 0) ? rawTarget.trim() : undefined;
  if ((targetTaskId !== undefined) && ((slot !== 1) || (handled > 0))) {
    return undefined;
  }
  let rec: WorkLeaseReceipt | undefined = undefined;
  if (targetTaskId !== undefined) {
    try {
      {
        const tMeta = await lookupWorkTaskMeta(s, targetTaskId);
        const tLocks = [...(cliScopeLocks), ...(parseScopeSpecs(extractTaskScopeSpecs((tMeta.title ?? ""))))];
        rec = await claimWorkTask(s, { agentId, nowMs, "scopeLocks": tLocks, "taskId": targetTaskId, ttlMs });
      }
    } catch (claimTargetErr) {
      rec = await claimNextClaimableWork(s, { agentId, "maxRetries": 8, nowMs, "scopeLocks": cliScopeLocks, "taskFilter": targetTaskId, ttlMs });
    }
  } else {
    rec = await claimNextClaimableWork(s, { agentId, "filter": taskFilter, "maxRetries": 8, nowMs, "scopeLocks": cliScopeLocks, ttlMs });
  }
  if (rec === undefined) {
    return undefined;
  }
  const meta = await lookupWorkTaskMeta(s, rec.taskId);
  const obsLocks = [...(cliScopeLocks), ...(parseScopeSpecs(extractTaskScopeSpecs((meta.title ?? ""))))];
  for (const ol of obsLocks) {
    if ((hashRepoFile(repoRoot, ol.pathPrefix)).length > 0) {
      await Effect.runPromise(recordFileObservation(s, agentId, ol.pathPrefix, repoRoot, rec.epoch));
    }
  }
  return { "magnitude": meta.magnitude, "receipt": rec, "title": meta.title };
}));
    if (claimed === undefined) {
      break;
    }
    osc7501.reportSubagent(agentId, "inferring", `${claimed.receipt.taskId}#e${claimed.receipt.epoch}`);
    const outcome = await executeSingleClaimedTask(repoRoot, storePath, targetBranch, agentId, claimed.receipt, claimed.title, claimed.magnitude, ttlMs, options);
    osc7501.reportSubagent(agentId, (outcome.ok ? "completed" : "error"), claimed.receipt.taskId);
    outcomes.push(outcome);
  }
})));
    const waveAdded = outcomes.length - beforeWave;
    if (waveAdded > 0) {
      recordLiveFleetWaveSnapshot(repoRoot, watchWaves, concurrency, outcomes);
    }
    if ((options.drainMergeQueue === true) && ((waveAdded > 0) || ((watchWaves === 1) && !(watchMode)))) {
      {
        const waveMerge = await runGitSpeculativeMergeCycle({ "autoResolveConflicts": ((options.executeTask === undefined) && ((options.runner ?? "agy") !== "cmd")), "conflictEffort": options.effort, "conflictModel": options.model, "conflictRunner": options.runner, "drainAll": true, "dryRun": false, "maxAttempts": (options.maxAttempts ?? DEFAULT_WORKER_MAX_ATTEMPTS), "noDefaultValidate": options.noDefaultValidate, "regenCmd": (options.regenCmd !== undefined ? options.regenCmd : ((options.executeTask === undefined) && ((options.runner ?? "agy") !== "cmd") && existsSync(join(repoRoot, "policy/spec-targets.json")) ? DEFAULT_MERGE_REGEN_CMD : undefined)), repoRoot, storePath, targetBranch, "validateCmd": (options.validateCmd !== undefined ? options.validateCmd : ((options.executeTask === undefined) && ((options.runner ?? "agy") !== "cmd") && (options.noDefaultValidate !== true) && existsSync(join(repoRoot, "policy/spec-targets.json")) ? DEFAULT_WORKER_VALIDATE_CMD : undefined)) });
        if (mergeReport === undefined) {
          mergeReport = waveMerge;
        } else {
          mergeReport = { "cycle": { "batchSize": (mergeReport.cycle.batchSize + waveMerge.cycle.batchSize), "bisectionSteps": (mergeReport.cycle.bisectionSteps + waveMerge.cycle.bisectionSteps), "deferred": waveMerge.cycle.deferred, "merged": [...(mergeReport.cycle.merged), ...(waveMerge.cycle.merged)], "nextWindow": waveMerge.cycle.nextWindow, "rejected": [...(mergeReport.cycle.rejected), ...(waveMerge.cycle.rejected)], "validationsRun": (mergeReport.cycle.validationsRun + waveMerge.cycle.validationsRun) }, "dryRun": waveMerge.dryRun, "finalTargetSha": waveMerge.finalTargetSha, "initialTargetSha": mergeReport.initialTargetSha, "targetBranch": waveMerge.targetBranch };
        }
      }
    }
    if (!(watchMode) && ((options.once === true) || (waveAdded === 0) || (options.drainMergeQueue !== true))) {
      break;
    }
    if (!(watchMode)) {
      continue;
    }
    if (waveAdded === 0) {
      {
        idlePolls += 1;
        if ((maxIdle > 0) && (idlePolls >= maxIdle)) {
          break;
        }
        await sleepWatchMs(pollMs);
      }
    } else {
      idlePolls = 0;
    }
  }
  const completed = (outcomes.filter(((o) => o.ok))).length;
  let totalTokens: number = 0;
  let staleCount: number = 0;
  for (const o of outcomes) {
    {
      totalTokens += o.tokens ?? 0;
      staleCount += ((o.stalePaths ?? [])).length;
    }
  }
  osc7501.clearAll();
  return { completed, concurrency, "failed": (outcomes.length - completed), mergeReport, outcomes, staleCount, storePath, targetBranch, totalTokens, watchWaves };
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
  const report = await runWorkerPool({ "concurrency": args.concurrency, "customCmd": args.customCmd, "drainMergeQueue": args.drainMergeQueue, "effort": args.effort, "json": args.json, "matchPattern": args.matchPattern, "maxAttempts": args.maxAttempts, "maxIdlePolls": args.maxIdlePolls, "maxRepairs": args.maxRepairs, "maxTasks": args.maxTasks, "maxTurns": args.maxTurns, "model": args.model, "noDefaultValidate": args.noDefaultValidate, "once": args.once, "pollMs": args.pollMs, "printTimeout": args.printTimeout, "regenCmd": args.regenCmd, "repoRoot": args.repoRoot, "rex": args.rex, "runFilter": args.runFilter, "runner": args.runner, "runnerBin": args.runnerBin, "scopes": args.scopes, "storePath": args.storePath, "strictProcedure": args.strictProcedure, "targetBranch": args.targetBranch, "taskFilter": args.taskFilter, "taskId": args.taskId, "taskIds": args.taskIds, "ttlMs": args.ttlMs, "validateCmd": args.validateCmd, "watch": args.watch, "workerPrefix": args.workerPrefix });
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
  if (report.failed > 0) {
    process.exitCode = 1;
  }
  return report;
};

/** DuoDiscover Stage 2A bottom-up fleet briefing helper: summarizes winning targets, stalled dead-ends to avoid, and higher-gain transfer candidates for a worker. */
export const briefWorker = (workerId: string, fleet: readonly FleetWorkerSummary[]): FleetWorkerBriefing =>
  buildWorkerBriefing(workerId, fleet);

/** DuoDiscover Stage 2A bottom-up patch combination gate: merges confirmed worker patches only when true-eval confirmation, full tests, merge-queue bisection, and semantic conflict checks all pass. */
export const combineConfirmed = (patches: readonly ConfirmedPatchInput[], verification: CombinePatchVerification): CombinedPatchVerdict =>
  combineConfirmedWorkerPatches(patches, verification);

/** Runs one bottom-up progress-driven fleet orchestration round (stall termination, target deduplication, progress-weighted slot allocation, briefing, transfer, and combine selection). */
export const orchestrateFleetRound = (workers: readonly FleetWorkerSummary[], options: BottomUpFleetOptions): BottomUpFleetPlan =>
  planBottomUpFleetRound(workers, options);
