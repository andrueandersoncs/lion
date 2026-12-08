// Generated from specs/metrics/worker-cli-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Leaf helpers extracted from worker-cli for log tailing, git porcelain parsing, prior-WIP resume discovery, autonomous worker prompt construction, and async subprocess execution.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] normalizeWorkerGateLabel defaults blank gates to running and preserves explicit gate names (proved: true, proof/valid?: true)
 * - [prove] shouldEmitWorkerHeartbeatLog emits on gate changes, suppresses intermediate duplicate ticks, and emits on cadence boundary (proved: true, proof/valid?: true)
 * - [prove] formatWorkerHeartbeatLogLine annotates active gate and appends suppressed count iff positive (proved: true, proof/valid?: true)
 * - [prove] shouldEmitWorkerHeartbeatLog universally suppresses below cadence on unchanged gate for all integers (proved: true, proof/valid?: true)
 * - [prove] shouldEmitWorkerHeartbeatLog universally emits at or above cadence on unchanged gate for all integers (proved: true, proof/valid?: true)
 * - [invariant] worker heartbeat deduplication state machine preserves bounded suppression, no log amplification, and tick conservation (proved: true, proof/valid?: true)
 */

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { cleanGitEnv } from "./git-env.ts";
import { DEFAULT_MERGE_VALIDATE_CMD, gitExec as gitInDir, labelGateCommand, splitShellGateSteps } from "./merge-queue-cli.ts";
import { DEFAULT_USER_PRINCIPLES, formatActivePrinciplesPromptBlock, type OpsUserPrincipleItem } from "./ops-alignment.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { formatPromptGuardrailsSection, type PromptMemoryGuardrailItem } from "./worker-memory-loop.ts";
import { inferTaskKind, isFeatureMagnitude } from "./worker-procedure-kernel.ts";
import type { WorkGoalFeedbackRow, WorkGoalRow } from "./work-provenance.ts";
import { REPOSITORY } from "./sources.ts";
import { claimNextSqliteWorkTask, renewSqliteWorkLease } from "./work-queue-sqlite.ts";
import { resolveWorkerHeartbeatTimestampMs, type WorkLeaseReceipt } from "./work-queue.ts";
import { upsertCoordSession } from "@lionlang/cli/runtime";

export interface WorkerResumeContext {
  readonly branch: string;
  readonly changedFiles: readonly string[];
  readonly mergedCleanly: boolean;
  readonly missingDeliverables: readonly string[];
  readonly priorError?: string | undefined;
}

export const DEFAULT_HEARTBEAT_SUMMARY_EVERY: number = 4;

export const DEFAULT_FAST_WORKER_VALIDATE_CMD: string = "bun run extract --check && bun run typecheck";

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

/** Normalizes a task ID into a safe git branch name segment. */
export const sanitizeBranchSegment = (raw: string): string => {
  let out: string = "";
  for (let i = 0; i < raw.length; i += 1) {
    {
      const ch = raw.charAt(i);
      const code = raw.charCodeAt(i);
      const safe = ((code >= 97) && (code <= 122)) || ((code >= 65) && (code <= 90)) || ((code >= 48) && (code <= 57)) || (ch === "-") || (ch === "_");
      out = `${out}${safe ? ch : "-"}`;
    }
  }
  return out.length > 0 ? out : "task";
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

/** Collects sorted repo-relative paths modified since baseSha or untracked in a worker worktree. */
export const collectChangedRepoPaths = (wtDir: string, baseSha: string): readonly string[] => {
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

/** Finds the most recent prior epoch branch with ahead commits for WIP resumption across worker retries. */
export const findPriorWipContext = (repoRoot: string, storePath: string, taskId: string, currentEpoch: number, baseSha: string): { readonly branch: string; readonly changedFiles: readonly string[]; readonly missingDeliverables: readonly string[]; readonly priorError?: string | undefined } | undefined => {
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
              let priorError: string | undefined = undefined;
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
                    if (((typeof raw["error"]) === "string") && (((raw["error"] as string)).length > 0)) {
                      priorError = ((raw["error"] as string)).slice(0, 260);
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
              return { "branch": cand, "changedFiles": priorFiles, "missingDeliverables": priorMissing, priorError };
            }
          }
        }
      }
      prev -= 1;
    }
  }
  return undefined;
};

/** Builds a concise code-and-tests worker prompt by default (fast path: specs + targeted tests + typecheck only, deferring docs/changelogs/full-repo gates to the batch merge train) or the full Lion Procedure checklist when strictProcedure is explicitly enabled. */
export const buildWorkerPrompt = (taskId: string, taskTitle: string | undefined, agentId: string, epoch: number, branch: string, magnitude: string = "M", resumeContext: WorkerResumeContext | undefined = undefined, guardrails: readonly PromptMemoryGuardrailItem[] | undefined = undefined, userPrinciples: readonly OpsUserPrincipleItem[] | undefined = undefined, activeGoals: readonly WorkGoalRow[] | undefined = undefined, goalFeedback: readonly WorkGoalFeedbackRow[] | undefined = undefined, strictProcedure: boolean = false): string => {
  const isResearch = taskId.startsWith("res-");
  const taskKind = inferTaskKind(taskId, (taskTitle ?? taskId));
  const needsFullProcedure = strictProcedure && (isFeatureMagnitude(magnitude) || isResearch);
  const guardrailSection = guardrails !== undefined ? formatPromptGuardrailsSection(guardrails) : "";
  const resumeSection = resumeContext === undefined ? "" : (resumeContext.mergedCleanly ? `\nResume context: Prior WIP from branch \`${resumeContext.branch}\` is already merged here (${resumeContext.changedFiles.length > 0 ? resumeContext.changedFiles.join(", ") : "existing checkpoint"}${(resumeContext.priorError !== undefined) && (resumeContext.priorError.length > 0) ? `. Previous epoch stopped on: ${resumeContext.priorError} — diagnose the root cause directly instead of repeating the same edit` : ""}). Build directly on those files instead of starting over.\n` : `\nResume context: Prior WIP branch \`${resumeContext.branch}\` conflicted with base; inspect \`git show ${resumeContext.branch}\` if useful.\n`);
  const structuralToolsLine = "Structural Lion AST & CLI tools: prefer `lion-view`, `lion-edit`, `lion-rename`, `lion-refs`, `lion-find`, `lion-holes`, `lion-move`, and `lion-doc` (or CLI `lion view|holes|edit|done|abort|rename|move|find|refs|merge-file|doc|skill`) for Lion JSON AST inspection, atomic checked edits, offline stdlib Big-O docs (`lion doc <topic>`), and skill sync (`lion skill install`), while keeping text `edit-file`/`multi-edit` for TypeScript and Markdown.\n";
  const fastPrinciplesSection = userPrinciples !== undefined ? formatActivePrinciplesPromptBlock(userPrinciples) : "";
  const goalsSection = formatActiveGoalsPromptBlock(activeGoals, goalFeedback);
  if (!(strictProcedure)) {
    return `Autonomous Lion worker ${agentId} on branch ${branch} (epoch ${epoch}, magnitude ${magnitude}) executing queued task \`${taskId}\`.\nTask: ${taskTitle ?? taskId}${resumeSection}${fastPrinciplesSection}${goalsSection}${guardrailSection}\nFast code-and-tests workflow:\n1. Stay strictly scoped to this task. Never hand-edit generated TS files — if a file has \`// Generated from specs/...\`, edit its \`specs/*.lion.json\` and run \`bun run extract --changed\`.\n2. Add or update focused tests covering your change (prefer \`it.prop\` / \`it.effect.prop\` for new logic) and run ONLY your targeted test file(s) (\`bunx vitest run <your-test>\`) plus \`${DEFAULT_FAST_WORKER_VALIDATE_CMD}\`.\n3. Do NOT spend turns creating blog posts, \`history/notes\` plans, \`docs/\` rebuilds, \`AGENTS.md\` edits, or unrelated refactors — cross-cutting docs, changelogs, policy, and full affected tests run once per batch in the asynchronous merge train.\n4. Leave your verified changes in the working tree without running \`git commit\` (the orchestrator runs \`bun run extract --changed\`, \`bun run fix\`, targeted tests, and \`${DEFAULT_FAST_WORKER_VALIDATE_CMD}\`, commits your branch, and hands it cleanly to the batch merge train).\n${structuralToolsLine}`;
  }
  const principlesSection = formatActivePrinciplesPromptBlock((userPrinciples ?? DEFAULT_USER_PRINCIPLES));
  const featureChecklist = needsFullProcedure ? `\nStrict Procedure deliverables (explicitly enabled): reified \`history/notes/<topic>.json\` reaching \`plan_complete\`, property-based tests (\`it.prop\`/\`it.effect.prop\`), and ${taskKind === "refactor" ? "`docs-model/` updates if user-facing.\n" : "`docs-model/blog/<slug>.json` + `bun run docs`.\n"}` : "";
  return `Autonomous Lion worker ${agentId} on branch ${branch} (epoch ${epoch}, magnitude ${magnitude}) executing queued task \`${taskId}\`.\nTask instruction: ${taskTitle ?? taskId}${resumeSection}${principlesSection}${goalsSection}${guardrailSection}${featureChecklist}${structuralToolsLine}Independent quality bar: run \`bun run fix && bun run extract --changed && ${DEFAULT_MERGE_VALIDATE_CMD} && bun run build\` and leave verified changes uncommitted in the working tree.\nIf you find out-of-scope follow-up bugs, emit up to 3 \`FOLLOWUP: <slug> | <S|M> | <title>\` lines.\n`;
};

/** Runs a subprocess asynchronously with sanitized git environment and collects stdout/stderr. */
export const execCmdAsync = (cmd: string, args: readonly string[], cwd: string): Promise<{ readonly ok: boolean; readonly stderr: string; readonly stdout: string }> => {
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

/** Formats active Mission Control goals and recent human alignment feedback into a concise worker prompt section. */
export const formatActiveGoalsPromptBlock = (goals: readonly WorkGoalRow[] | undefined, feedback: readonly WorkGoalFeedbackRow[] | undefined): string => {
  const activeGoals = ((goals ?? [])).filter(((g) => g.status === "active"));
  const recentFb = ((feedback ?? [])).slice(0, 5);
  if ((activeGoals.length === 0) && (recentFb.length === 0)) {
    return "";
  }
  const lines = ["\nActive Mission Control Goals & Operator Feedback (hill-climb these targets):"] as string[];
  for (const g of activeGoals.slice(0, 6)) {
    lines.push(`- [${g.goalId}] ${g.title} (metric=${g.metricName}, target=${g.targetValue}, dir=${g.direction})`);
  }
  for (const fb of recentFb) {
    lines.push(`- Feedback on ${fb.goalId} (${fb.action}): ${fb.note}`);
  }
  return `${lines.join("\n")}\n`;
};

/** Normalizes the active worker phase/gate label for heartbeat annotations, defaulting blank values to running and capping length at 64 chars. */
export const normalizeWorkerGateLabel = (gate: string): string => {
  const trimmed = (gate).trim();
  if ((trimmed).length === 0) {
    return "running";
  }
  if ((trimmed).length > 64) {
    return (trimmed).slice(0, 64);
  }
  return trimmed;
};

/** Deduplication guard for worker heartbeat log lines: always emits immediately when the active gate changes and otherwise only once every summaryEvery ticks (clamped >= 1) so Managed Process Logs stay informative without flooding. */
export const shouldEmitWorkerHeartbeatLog = (lastEmittedGate: string, currentGate: string, suppressedSinceEmit: number, summaryEvery: number): boolean => {
  const cadence = summaryEvery < 1 ? 1 : summaryEvery;
  const sup = suppressedSinceEmit < 0 ? 0 : suppressedSinceEmit;
  return (lastEmittedGate !== currentGate) || ((sup + 1) >= cadence);
};

/** Advances the consecutive suppressed-heartbeat counter: resets to 0 when a heartbeat log line is emitted and increments by 1 when suppressed. */
export const nextHeartbeatSuppressedCount = (emitted: boolean, suppressedSinceEmit: number): number =>
  emitted ? 0 : ((suppressedSinceEmit < 0 ? 0 : suppressedSinceEmit) + 1);

/** Formats a worker heartbeat log line annotated with the active gate name and optional suppressed duplicate count. */
export const formatWorkerHeartbeatLogLine = (agentId: string, taskId: string, activeGate: string, suppressedCount: number): string => {
  const gate = normalizeWorkerGateLabel(activeGate);
  if (suppressedCount > 0) {
    return `${"["}${agentId}${"] heartbeat "}${taskId}${" [gate="}${gate}${"] (lease renewed, +"}${String(suppressedCount)}${" suppressed)"}`;
  }
  return `${"["}${agentId}${"] heartbeat "}${taskId}${" [gate="}${gate}${"] (lease renewed)"}`;
};

/** Updates deduplication state and writes an active-gate-annotated worker heartbeat line to stderr and the worker log file only on gate transitions or cadence boundaries. */
export const emitDedupedWorkerHeartbeat = (state: { lastGate: string; suppressed: number }, agentId: string, taskId: string, activeGate: string, workerLogPath: string, summaryEvery: number = DEFAULT_HEARTBEAT_SUMMARY_EVERY): boolean => {
  const gateLabel = normalizeWorkerGateLabel(activeGate);
  const emitHb = shouldEmitWorkerHeartbeatLog(state.lastGate, gateLabel, state.suppressed, summaryEvery);
  if (emitHb) {
    {
      const supReport = state.lastGate === gateLabel ? state.suppressed : 0;
      const hbLine = formatWorkerHeartbeatLogLine(agentId, taskId, gateLabel, supReport);
      state.lastGate = gateLabel;
      state.suppressed = nextHeartbeatSuppressedCount(true, state.suppressed);
      appendWorkerLogLine(workerLogPath, hbLine);
      process.stderr.write(`${hbLine}\n`);
      return true;
    }
  }
  state.suppressed = nextHeartbeatSuppressedCount(false, state.suppressed);
  return false;
};

/** Executes a worker validation command gate-by-gate while updating the active gate name for heartbeats and streaming explicit per-gate progress lines to stderr and the worker log. */
export const runWorkerValidateGatePipeline = async (wtDir: string, validateCmd: string, agentId: string, workerLogPath: string, setActiveGate: (gate: string) => void): Promise<{ readonly failedGate?: string | undefined; readonly ok: boolean; readonly output: string }> => {
  const steps = splitShellGateSteps(validateCmd);
  const total = steps.length;
  for (let i = 0; i < total; i += 1) {
    {
      const step = steps[i] ?? "";
      const gateName = labelGateCommand(step);
      const stepNum = i + 1;
      setActiveGate(`verify:${gateName}`);
      const startLine = `[${agentId}] verify [${stepNum}/${total}] ${gateName} (running)`;
      process.stderr.write(`${startLine}\n`);
      appendWorkerLogLine(workerLogPath, startLine);
      const t0 = Date.now();
      const vRes = await execCmdAsync("sh", ["-c", step], wtDir);
      const sec = Math.round(((Date.now() - t0) / 100)) / 10;
      if (!(vRes.ok)) {
        {
          const failLine = `[${agentId}] verify [${stepNum}/${total}] ${gateName} (failed, ${sec}s)`;
          process.stderr.write(`${failLine}\n`);
          appendWorkerLogLine(workerLogPath, failLine);
          return { "failedGate": gateName, "ok": false, "output": (`${vRes.stdout}\n${vRes.stderr}`).trim() };
        }
      }
      const okLine = `[${agentId}] verify [${stepNum}/${total}] ${gateName} (ok, ${sec}s)`;
      process.stderr.write(`${okLine}\n`);
      appendWorkerLogLine(workerLogPath, okLine);
    }
  }
  return { "ok": true, "output": "" };
};

/** Auto-extracts modified Lion specs and runs Biome auto-fix before fast worktree validation so agents never bounce on stale generated TS or formatting. */
export const runWorktreeFastPrep = async (wtDir: string, files: readonly string[], isLionRepo: boolean, skip: boolean, setActiveGate: (gate: string) => void): Promise<void> => {
  if (!(isLionRepo) || skip || (files.length === 0)) {
    return;
  }
  if (files.some(((p: string) => p.startsWith("specs/") && p.endsWith(".lion.json")))) {
    setActiveGate("verify:extract");
    await execCmdAsync("bun", ["run", "extract", "--changed"], wtDir);
  }
  setActiveGate("verify:fix");
  await execCmdAsync("bun", ["run", "fix"], wtDir);
  return;
};

/** Claims the next eligible task directly from lion_work_tasks in <0.5ms SQLite WAL. */
export const claimSqliteWorkForPool = (storePath: string, agentId: string, nowMs: number, scopeLocks: readonly { readonly mode: "read" | "write"; readonly pathPrefix: string }[], ttlMs: number): { readonly magnitude: string; readonly receipt: WorkLeaseReceipt; readonly title: string } | undefined => {
  const sqRec = claimNextSqliteWorkTask(storePath, { agentId, nowMs, "pid": process.pid, scopeLocks, ttlMs });
  if (sqRec === undefined) {
    return undefined;
  }
  return { "magnitude": sqRec.magnitude, "receipt": { "agentId": sqRec.agentId, "epoch": sqRec.epoch, "expiresAtMs": sqRec.expiresAtMs, "revision": sqRec.revision, "taskId": sqRec.taskId }, "title": sqRec.title };
};

/** Spawns one isolated OS child process (1 process = 1 worktree = 1 event loop) for a worker slot, streaming stderr live and parsing its JSON outcomes. */
export const spawnIsolatedWorkerSlotChild = async (slotAgentId: string, cfg: { readonly customCmd?: string | undefined; readonly defaultModel: string; readonly defaultPrintTimeout: string; readonly effort?: string | undefined; readonly integrityMode?: string | undefined; readonly maxRepairs?: number | undefined; readonly maxTurns?: number | undefined; readonly model?: string | undefined; readonly noDefaultValidate?: boolean | undefined; readonly printTimeout?: string | undefined; readonly repoRoot: string; readonly runner?: string | undefined; readonly runnerBin?: string | undefined; readonly scopes?: readonly string[] | undefined; readonly storePath: string; readonly strictProcedure?: boolean | undefined; readonly targetBranch: string; readonly ttlMs: number; readonly validateCmd?: string | undefined }, liveChildren: Set<ChildProcess>): Promise<readonly unknown[]> => {
  const args = ["run", join(REPOSITORY, "packages/metrics/worker.ts"), "--concurrency", "1", "--once", "--slot-child", "--no-drain-merge-queue", "--json", "--prefix", slotAgentId, "--store", cfg.storePath, "--target", cfg.targetBranch, "--ttl", String(cfg.ttlMs), "--runner", (cfg.runner ?? "lion"), "--model", (cfg.model ?? cfg.defaultModel), "--effort", (cfg.effort ?? "high"), "--print-timeout", (cfg.printTimeout ?? cfg.defaultPrintTimeout), "--repo", cfg.repoRoot];
  if (cfg.runnerBin !== undefined) {
    args.push("--runner-bin", cfg.runnerBin);
  }
  if (cfg.customCmd !== undefined) {
    args.push("--cmd", cfg.customCmd);
  }
  if (cfg.maxRepairs !== undefined) {
    args.push("--max-repairs", String(cfg.maxRepairs));
  }
  if (cfg.maxTurns !== undefined) {
    args.push("--max-turns", String(cfg.maxTurns));
  }
  if (cfg.validateCmd !== undefined) {
    args.push("--validate-cmd", cfg.validateCmd);
  }
  if (cfg.integrityMode !== undefined) {
    args.push("--integrity-mode", cfg.integrityMode);
  }
  if (cfg.noDefaultValidate === true) {
    args.push("--no-default-validate");
  }
  if (cfg.strictProcedure === true) {
    args.push("--strict-procedure");
  }
  for (const sc of cfg.scopes ?? []) {
    args.push("--scope", sc);
  }
  return new Promise(((resolvePromise: (v: readonly unknown[]) => void) => {
  const child = spawn("bun", args, { "cwd": REPOSITORY, "env": cleanGitEnv(), "stdio": ["ignore", "pipe", "pipe"] });
  liveChildren.add(child);
  const outChunks = [] as string[];
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", ((c) => outChunks.push(String(c))));
  child.stderr.on("data", ((c) => process.stderr.write(String(c))));
  const finish = () => {
  liveChildren.delete(child);
  const rawOut = (outChunks.join("")).trim();
  try {
    const firstBrace = rawOut.indexOf("{");
    if (firstBrace >= 0) {
      const parsed = JSON.parse(rawOut.slice(firstBrace)) as { readonly outcomes?: readonly unknown[] };
      if (Array.isArray(parsed.outcomes)) {
        return resolvePromise(parsed.outcomes);
      }
    }
  } catch (_parseErr) {
    undefined;
  }
  return resolvePromise([]);
};
  child.on("error", ((_e) => finish()));
  return child.on("close", ((_code) => finish()));
}));
};

/** Fans out N worker slots across isolated OS child processes (1 process = 1 worktree = 1 event loop) with clean SIGINT/SIGTERM forwarding. */
export const runIsolatedWorkerSlotWave = async (slotIndices: readonly number[], prefix: string, baseCfg: { readonly customCmd?: string | undefined; readonly defaultModel: string; readonly defaultPrintTimeout: string; readonly effort?: string | undefined; readonly integrityMode?: string | undefined; readonly maxRepairs?: number | undefined; readonly maxTurns?: number | undefined; readonly model?: string | undefined; readonly noDefaultValidate?: boolean | undefined; readonly printTimeout?: string | undefined; readonly repoRoot: string; readonly runner?: string | undefined; readonly runnerBin?: string | undefined; readonly scopes?: readonly string[] | undefined; readonly storePath: string; readonly strictProcedure?: boolean | undefined; readonly targetBranch: string; readonly ttlMs: number; readonly validateCmd?: string | undefined }, onOutcome: (outcome: unknown) => void): Promise<PromiseSettledResult<void>[]> => {
  const liveChildren = new Set() as Set<ChildProcess>;
  const forwardStop = () => {
  for (const ch of liveChildren) {
    try {
      ch.kill("SIGTERM");
    } catch (_kErr) {
      undefined;
    }
  }
};
  process.once("SIGINT", forwardStop);
  process.once("SIGTERM", forwardStop);
  try {
    return await Promise.allSettled(slotIndices.map((async (slot) => {
  const slotAgent = `${prefix}-${slot}`;
  const childOutcomes = await spawnIsolatedWorkerSlotChild(slotAgent, baseCfg, liveChildren);
  for (const co of childOutcomes) {
    onOutcome(co);
  }
  return;
})));
  } finally {
    process.off("SIGINT", forwardStop);
    process.off("SIGTERM", forwardStop);
  }
};

/** Executes one <0.2ms SQLite WAL lease renewal, coord-session heartbeat upsert, and deduplicated worker heartbeat log line. */
export const runSqliteFastHeartbeatTick = (cfg: { readonly activeGate: string; readonly agentId: string; readonly branch: string; readonly epoch: number; readonly hbState: { lastGate: string; suppressed: number }; readonly isAgentPhase: boolean; readonly lastProgressMs: number; readonly storePath: string; readonly taskId: string; readonly taskTitle?: string | undefined; readonly ttlMs: number; readonly workerLogPath: string; readonly workerPid: number; readonly wtDir: string }): void => {
  const hbNow = Date.now();
  const hbPhase = cfg.activeGate.startsWith("verify:") || cfg.activeGate.startsWith("validate:") ? "validating" : "running";
  const hbProgressMs = resolveWorkerHeartbeatTimestampMs(hbNow, cfg.lastProgressMs, cfg.isAgentPhase);
  renewSqliteWorkLease(cfg.storePath, { "agentId": cfg.agentId, "branch": cfg.branch, "epoch": cfg.epoch, "heartbeatAtMs": hbProgressMs, "nowMs": hbNow, "phase": hbPhase, "pid": cfg.workerPid, "taskId": cfg.taskId, "ttlMs": cfg.ttlMs });
  try {
    upsertCoordSession(cfg.storePath, { "agentId": `worker:${cfg.agentId}`, "branch": cfg.branch, "host": "worker", "intent": (cfg.taskTitle ?? cfg.taskId), "nowMs": hbNow, "pid": cfg.workerPid, "status": "active", "taskId": cfg.taskId, "ttlMs": cfg.ttlMs, "worktree": basename(cfg.wtDir) });
  } catch (_sqCoordErr) {
    undefined;
  }
  emitDedupedWorkerHeartbeat(cfg.hbState, cfg.agentId, cfg.taskId, cfg.activeGate, cfg.workerLogPath, DEFAULT_HEARTBEAT_SUMMARY_EVERY);
  return;
};

/** Discovers any prior WIP epoch branch and merges it cleanly into the worker worktree, returning resumeContext and resumedFromBranch. */
export const findPriorWipContextAndMerge = (repoRoot: string, storePath: string, wtDir: string, agentId: string, targetBranch: string, taskId: string, epoch: number, baseSha: string): { readonly resumeContext?: WorkerResumeContext | undefined; readonly resumedFromBranch?: string | undefined } => {
  const priorWip = findPriorWipContext(repoRoot, storePath, taskId, epoch, baseSha);
  if (priorWip === undefined) {
    return {  };
  }
  const mRes = gitInDir(wtDir, ["merge", "--no-edit", priorWip.branch]);
  if (mRes.ok) {
    process.stderr.write(`[${agentId}] resumed prior WIP from ${priorWip.branch} onto ${targetBranch}\n`);
    return { "resumeContext": { "branch": priorWip.branch, "changedFiles": priorWip.changedFiles, "mergedCleanly": true, "missingDeliverables": priorWip.missingDeliverables, "priorError": priorWip.priorError }, "resumedFromBranch": priorWip.branch };
  }
  gitInDir(wtDir, ["merge", "--abort"]);
  process.stderr.write(`[${agentId}] prior WIP ${priorWip.branch} conflicted with ${targetBranch}; starting clean\n`);
  return { "resumeContext": { "branch": priorWip.branch, "changedFiles": priorWip.changedFiles, "mergedCleanly": false, "missingDeliverables": priorWip.missingDeliverables, "priorError": priorWip.priorError } };
};

/** Runs history-plan checks (if notes changed), targeted vitest on changed test files, and the worker validation pipeline. */
export const runWorktreeVerifyTail = async (cfg: { readonly agentId: string; readonly effectiveValidateCmd?: string | undefined; readonly isLionRepo: boolean; readonly isRealAgent: boolean; readonly noDefaultValidate: boolean; readonly noteFiles: readonly string[]; readonly testFiles: readonly string[]; readonly workerLogPath: string; readonly wtDir: string }, setActiveGate: (gate: string) => void): Promise<{ readonly diagnostic: string; readonly error?: string | undefined; readonly ok: boolean }> => {
  if (cfg.isRealAgent && cfg.isLionRepo && !(cfg.noDefaultValidate) && (cfg.noteFiles.length > 0)) {
    for (const nf of cfg.noteFiles) {
      {
        if (!(existsSync(join(cfg.wtDir, nf)))) {
          continue;
        }
        const topic = nf.slice(14, (nf.length - 5));
        setActiveGate(`verify:history-plan:${topic}`);
        const pRes = await execCmdAsync("bun", ["run", "history", "plan", topic], cfg.wtDir);
        if (!(pRes.ok)) {
          return { "diagnostic": `\`bun run history plan ${topic}\` did not reach plan_complete:\n${(`${pRes.stdout}\n${pRes.stderr}`).slice(-1200)}`, "error": `history-plan-incomplete:${topic}`, "ok": false };
        }
      }
    }
  }
  if (cfg.isRealAgent && cfg.isLionRepo && !(cfg.noDefaultValidate) && (cfg.testFiles.length > 0)) {
    setActiveGate("verify:vitest");
    const tRes = await execCmdAsync("bunx", ["vitest", "run", ...(cfg.testFiles)], cfg.wtDir);
    if (!(tRes.ok)) {
      const tComb = (`${tRes.stdout}\n${tRes.stderr}`).trim();
      return { "diagnostic": tComb.slice(-1600), "error": `tests-failed:${tComb.slice(0, 180)}`, "ok": false };
    }
  }
  if (cfg.effectiveValidateCmd !== undefined) {
    const vRes = await runWorkerValidateGatePipeline(cfg.wtDir, cfg.effectiveValidateCmd, cfg.agentId, cfg.workerLogPath, setActiveGate);
    if (!(vRes.ok)) {
      return { "diagnostic": vRes.output.slice(-1600), "error": `validate-failed:${vRes.output.slice(0, 180)}`, "ok": false };
    }
  }
  return { "diagnostic": "", "error": undefined, "ok": true };
};

/** Builds a self-repair continuation prompt preserving a bounded excerpt of the prior attempt finalText handoff. */
export const formatWorkerSelfRepairPrompt = (taskId: string, taskTitle: string | undefined, passNum: number, maxRepairs: number, repairDiag: string, priorFinalText: string, changedFiles: readonly string[], validateCmd: string): string => {
  const trimmedHandoff = priorFinalText.trim();
  const handoffSection = trimmedHandoff.length > 0 ? `\nPrior attempt summary / handoff (reuse these findings directly instead of re-reading the codebase from scratch):\n${trimmedHandoff.slice(0, 3000)}\n` : "";
  const actionGuidance = changedFiles.length === 0 ? `No files have been modified yet in this worktree. Do NOT repeat broad codebase discovery; use the prior findings above to start implementing the required spec/code edits immediately (never hand-edit generated TS; edit specs/ and run \`bun run extract --changed\`), verify \`bun run fix && bun run extract --changed && ${validateCmd}\`, and leave clean changes without running \`git commit\`.\n` : `Modified files currently in this worktree (${changedFiles.length}): ${(changedFiles.slice(0, 20)).join(", ")}. Inspect those files, fix EVERY root cause above (never hand-edit generated TS; edit specs/ and run \`bun run extract --changed\`), verify \`bun run fix && bun run extract --changed && ${validateCmd}\`, and leave clean changes without running \`git commit\`.\n`;
  return `Self-repair continuation pass ${passNum}/${maxRepairs} for queued task \`${taskId}\` (${taskTitle ?? taskId}).\nYour previous attempt in this worktree failed the independent verification / Lion Procedure gate with:\n${repairDiag}${handoffSection}\n${actionGuidance}`;
};

/** Persists a shared cross-worktree worker run JSON report without failing on transient FS errors. */
export const persistWorkerRunReport = (repoRoot: string, storePath: string, taskId: string, epoch: number, payload: Record<string, unknown>): string => {
  const reportDir = resolveSharedWorkerRunsDir(repoRoot, storePath);
  const reportPath = join(reportDir, `${sanitizeBranchSegment(taskId)}-e${epoch}.json`);
  try {
    mkdirSync(reportDir, { "recursive": true });
    writeFileSync(reportPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  } catch (reportErr) {
    undefined;
  }
  return reportPath;
};
