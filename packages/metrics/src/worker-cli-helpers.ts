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

import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanGitEnv } from "./git-env.ts";
import { DEFAULT_MERGE_VALIDATE_CMD, gitExec as gitInDir, labelGateCommand, splitShellGateSteps } from "./merge-queue-cli.ts";
import { DEFAULT_USER_PRINCIPLES, formatActivePrinciplesPromptBlock, type OpsUserPrincipleItem } from "./ops-alignment.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { formatPromptGuardrailsSection, type PromptMemoryGuardrailItem } from "./worker-memory-loop.ts";
import { inferTaskKind, isFeatureMagnitude } from "./worker-procedure-kernel.ts";
import type { WorkGoalFeedbackRow, WorkGoalRow } from "./work-provenance.ts";

export interface WorkerResumeContext {
  readonly branch: string;
  readonly changedFiles: readonly string[];
  readonly mergedCleanly: boolean;
  readonly missingDeliverables: readonly string[];
  readonly priorError?: string | undefined;
}

export const DEFAULT_HEARTBEAT_SUMMARY_EVERY: number = 4;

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

/** Builds the full Lion Procedure instruction prompt for an autonomous worker including DB-first preflight, reified plan, property tests, live docs-model/blog publishing, friction recording, optional prior-WIP resume context, active goals/feedback, and research probe verification. */
export const buildWorkerPrompt = (taskId: string, taskTitle: string | undefined, agentId: string, epoch: number, branch: string, magnitude: string = "M", resumeContext: WorkerResumeContext | undefined = undefined, guardrails: readonly PromptMemoryGuardrailItem[] | undefined = undefined, userPrinciples: readonly OpsUserPrincipleItem[] | undefined = undefined, activeGoals: readonly WorkGoalRow[] | undefined = undefined, goalFeedback: readonly WorkGoalFeedbackRow[] | undefined = undefined): string => {
  const isResearch = taskId.startsWith("res-");
  const taskKind = inferTaskKind(taskId, (taskTitle ?? taskId));
  const needsFullProcedure = isFeatureMagnitude(magnitude) || isResearch;
  const guardrailSection = guardrails !== undefined ? formatPromptGuardrailsSection(guardrails) : "";
  const principlesSection = formatActivePrinciplesPromptBlock((userPrinciples ?? DEFAULT_USER_PRINCIPLES));
  const goalsSection = formatActiveGoalsPromptBlock(activeGoals, goalFeedback);
  const resumeSection = resumeContext === undefined ? "" : (resumeContext.mergedCleanly ? `\nResume context: Prior partial WIP from branch \`${resumeContext.branch}\` has already been merged into this worktree (${resumeContext.changedFiles.length > 0 ? resumeContext.changedFiles.join(", ") : "existing checkpoint commit"}). Inspect and build upon the existing files instead of rewriting from scratch${resumeContext.missingDeliverables.length > 0 ? `, and complete remaining missing deliverables: ${resumeContext.missingDeliverables.join(", ")}` : ""}${(resumeContext.priorError !== undefined) && (resumeContext.priorError.length > 0) ? `. Previous epoch stopped on: ${resumeContext.priorError} — diagnose the root cause directly instead of repeating the same edit` : ""}.\n` : `\nResume context: Prior partial WIP branch \`${resumeContext.branch}\` conflicted with latest base; this worktree starts clean. You may inspect \`git show ${resumeContext.branch}\` to reuse prior work.\n`);
  const featureChecklist = needsFullProcedure ? `\nFull Lion Procedure (required for magnitude ${magnitude} / ${taskKind} tasks per AGENTS.md):\n1. Implement apps and features IN LION directly (generate TypeScript from declarative \`specs/\` ONLY at an unavoidable host boundary, never hand-edit generated TS). Include (a) formal specifications using Lion's proof features (\`proof/prove\`, \`proof/smt\`, \`proof/bounds\`, \`proof/valid?\`) and (b) a TLA+ behavioral model (\`proof/invariant\`, \`proof/bmc\` with injected-bug counterexample, \`proof/liveness\` with fairness \`wf\`/\`sf\`, \`proof/refines\`) when introducing stateful protocols or new capabilities.\n2. Reify your plan in Lion via \`bun run history new-note <topic>\`, confirm \`bun run history plan <topic>\` starts \`[TODO]\`, reach \`plan_complete\` (verified independently by the orchestrator!), and run \`bun run history write && bun run history check\`.\n3. Write property-based tests (\`it.prop\`/\`it.effect.prop\` — example-only tests fail the procedure gate) verifying your changes and run \`bunx vitest run <your-test-files>\`; if touching \`@lionlang/core\`, run \`bun run measure --against main\`, \`bun run bench --against main\`, and \`bun run scale --against main\`.\n${taskKind === "refactor" ? "4. Update `docs-model/` if user-facing behavior changed and run `bun run docs` (a marketing blog post is optional for internal refactors).\n" : "4. Update `docs-model/` and publish a live website blog post at `docs-model/blog/<slug>.json` (with runnable examples, measured facts, and Twitter/X summary), run `bun run docs`, and confirm `bun run compare main --docs`.\n"}5. When you hit structural friction, record root-cause class lessons in \`policy/friction/<topic>.json\`.\nSpec DSL & lint guardrails (avoid M-task extract/lint bounces): use \`["as", expr, "Type"]\` (never \`ts/as\`), \`["or", ...]\` (never \`||\`), \`["spread", expr]\` inside \`["array/make", ...]\` (never \`"..."\`), \`["global", "Array"]\` in \`.call\`, theorem \`"goal"\` (never \`"claim"\`), keep function cyclomatic complexity <= 14 with zero unused imports/symbols, and always run \`bun run fix\` before \`bun run check\`.\n${isResearch ? "6. Because this is a research-promoted task (`res-*`), read the referenced `research/runs/<run>/report.md` and `research/probes/capabilities/<run>.json` first, honor every recorded caveat/mitigation, run `(cd research && node ../skills/lion-research/scripts/replay.mjs)`, and confirm the candidate's live capability probe(s) flip in `bun run research-runner roadmap`.\n" : ""}` : "";
  return `Autonomous Lion worker ${agentId} on branch ${branch} (epoch ${epoch}, magnitude ${magnitude}) executing queued work/task \`${taskId}\`.\nTask instruction: ${taskTitle ?? taskId}${resumeSection}${principlesSection}${goalsSection}${guardrailSection}\nDB-first v3 procedure: First run \`bun run project:prime --fast\` (passing your target files with \`--files\`), act directly on its [spec_generated], [standing_rule], [friction_trap], [active_lock], Quick test cmd, Spec outline (jump directly to constants@L / insertFnBefore=L / fns@L instead of scanning the full spec), and Spec DSL tip outputs. Never hand-edit generated TS files. Every new feature MUST be immediately wired into Mission Control (\`bun run ops\`) and \`AGENTS.md\` (\`docs-model/repo/agents.json\`) so autonomous R&D immediately dogfoods it. Any time your task involves enumerating a finite set or combinatorial pairs \`A × B\`, follow AGENTS.md Goal #13: recursively define the enclosing domain -> intensional Datalog concept rules -> complete enumeration -> sub-entity/option/pair enumerations via \`proof/prove\` + \`proof/valid? = true\` with universal omission sensitivity and counterfactual \`assuming\` retraction at every level.${featureChecklist}${taskId.startsWith("followup-") || taskId.startsWith("reconcile-") || taskId.startsWith("cleanup-") || taskId.startsWith("wire-") || taskId.startsWith("qa-capture-") || taskId.startsWith("qa-fix-") ? "This is a bounded depth-1 derived task: stay strictly scoped to this task and do NOT emit FOLLOWUP: lines.\n" : "If you discover out-of-scope follow-up bugs, tech debt, or enhancements while working, emit up to 3 lines in your final summary formatted as `FOLLOWUP: <short-slug> | <S|M> | <clear actionable task title>` so the worker orchestrator automatically enqueues them into `work/task`.\n"}Independent quality bar (enforced before merge): run \`bun run fix && bun run extract --changed && ${DEFAULT_MERGE_VALIDATE_CMD} && bun run build\` and verify every new test and history plan passes. Leave your verified changes in the working tree without running \`git commit\` (the orchestrator independently re-verifies your worktree, runs self-repair if anything fails, persists shared run telemetry, and lands cleanly via the generated-file-aware speculative merge queue).\n`;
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
