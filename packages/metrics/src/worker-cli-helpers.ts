// Generated from specs/metrics/worker-cli-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Leaf helpers extracted from worker-cli for log tailing, git porcelain parsing, prior-WIP resume discovery, autonomous worker prompt construction, and async subprocess execution.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanGitEnv } from "./git-env.ts";
import { gitExec as gitInDir } from "./merge-queue-cli.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { formatPromptGuardrailsSection, type PromptMemoryGuardrailItem } from "./worker-memory-loop.ts";
import { inferTaskKind, isFeatureMagnitude } from "./worker-procedure-kernel.ts";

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

/** Extracts compact human-readable progress lines from raw agy/lion stream-json or stderr chunks for live external log tailing. */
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
              out.push(`tool: ${String(((obj["name"] ?? obj["tool"]) ?? "call"))}`);
            }
            if (typ === "result") {
              out.push(`result: ${String((obj["subtype"] ?? "done"))}`);
            }
            if (typ === "error") {
              out.push(`error: ${String(((obj["message"] ?? obj["error"]) ?? line))}`);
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
export const findPriorWipContext = (repoRoot: string, storePath: string, taskId: string, currentEpoch: number, baseSha: string): { readonly branch: string; readonly changedFiles: readonly string[]; readonly missingDeliverables: readonly string[] } | undefined => {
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
