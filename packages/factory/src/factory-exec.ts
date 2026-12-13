/**
 * Git worktree utilities, Antigravity ACP streaming stage execution (`agy acp --stdio`),
 * and live Intent DB directive capture for the Factory Orchestrator.
 */

import { spawnSync } from "node:child_process";
import type { webcrypto } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { query } from "@lionlang/core";
import {
  generateSigningKeyPair,
  type SigningKeyPair,
} from "@lionlang/core/logic";
import { Effect } from "effect";
import type { CandidateVerifier } from "./acceptance.ts";
import {
  type AcpActiveSessionHandle,
  type AcpServerCommand,
  runAcpStage,
} from "./acp-client.ts";
import { collectEvidence, methodRevision } from "./engineering.ts";
import { prepareStagePrompt } from "./factory-prompts.ts";
import type { LiveFactoryTask, LiveStageRun } from "./factory-types.ts";
import {
  buildSanitizedGitEnv,
  buildWorkerEnv,
  type StageRunRequest,
  type StageRunResult,
  type WorkerHarness,
} from "./harness.ts";
import { openIntentDatabase } from "./intent-db.ts";
import {
  classifyIntentPolarity,
  classifyIntentScope,
  isSecretBearingText,
} from "./intent-kernel.ts";
import { bundledInput, loadFactoryDatabase } from "./ofs-loader.ts";
import {
  classifyChangeRisk as classifyPaths,
  executionModeForStage,
  isTokenBudgetWarning,
  parseFailClosedReviewVerdict,
  isProtectedPath as protectedPath,
} from "./runtime-kernel.ts";
import { checkRemedy } from "./scout.ts";
import {
  parseFrontmatterMarkdown,
  parseYamlMapping,
} from "./yaml-frontmatter.ts";

const mapping = JSON.parse(
  readFileSync(bundledInput("spec-targets.json", "policy"), "utf8")
) as { entries: { spec: string; target: string }[] };
const protectedSpecs = new Set(
  mapping.entries
    .filter(({ target }) => protectedPath(target))
    .map(({ spec }) => spec)
);

export const isProtectedPath = (path: string) => {
  const normalized = posix.normalize(path.trim().replaceAll("\\", "/"));
  return (
    !path.trim() ||
    normalized.startsWith("/") ||
    normalized.startsWith("../") ||
    protectedSpecs.has(normalized) ||
    protectedPath(normalized)
  );
};

export const classifyChangeRisk = (paths: readonly string[], limit: number) =>
  paths.some(isProtectedPath) ? "high" : classifyPaths(paths, limit);

const MAX_LOG_CHARS = 32_000;

/** Runs a synchronous git command with sanitized GIT_* environment variables. */
export const runGitSync = (
  cwd: string,
  args: readonly string[]
): {
  readonly ok: boolean;
  readonly stderr: string;
  readonly stdout: string;
} => {
  const res = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: buildSanitizedGitEnv(),
  });
  return {
    ok: res.status === 0,
    stderr: res.stderr ?? "",
    stdout: res.stdout ?? "",
  };
};

/** An archived landing is evidence at its recorded SHA. Check unmerged work against disk without mutating the controller task. */
export const observeTaskRevision = (task: LiveFactoryTask): LiveFactoryTask => {
  if (task.mergedSha === task.headSha && task.mergedAt) {
    return task;
  }
  const cwd = task.worktreePath;
  if (cwd) {
    const status = runGitSync(cwd, ["status", "--porcelain"]);
    const head = runGitSync(cwd, ["rev-parse", "HEAD"]);
    if (
      status.ok &&
      !status.stdout &&
      head.ok &&
      head.stdout.trim() === task.headSha
    ) {
      return task;
    }
  }
  return { ...task, gitStatus: "Unconfirmed worktree revision" };
};

/** Refreshes live HEAD SHA, git status, and git diff from the task's isolated worktree. */
export const refreshTaskGitState = (
  task: LiveFactoryTask,
  repoRoot: string
): void => {
  const cwd =
    task.worktreePath !== null && existsSync(task.worktreePath)
      ? task.worktreePath
      : repoRoot;
  const rev = runGitSync(cwd, ["rev-parse", "HEAD"]);
  if (rev.ok && rev.stdout.trim().length === 40) {
    task.headSha = rev.stdout.trim();
  }
  const tree = runGitSync(cwd, ["rev-parse", "HEAD^{tree}"]);
  if (tree.ok && tree.stdout.trim().length === 40) {
    task.treeSha = tree.stdout.trim();
  }
  const st = runGitSync(cwd, ["status", "--short"]);
  task.gitStatus = st.ok ? st.stdout.trim() : "Git status unavailable";
  const diff = runGitSync(cwd, ["diff", task.baseSha]);
  const wtDiff = runGitSync(cwd, ["diff"]);
  const combined = diff.stdout.trim() || wtDiff.stdout.trim();
  task.gitDiff = combined.slice(0, 24_000);
  const diffStat = runGitSync(cwd, ["diff", "--stat", task.baseSha]);
  task.gitDiffStat = diffStat.ok ? diffStat.stdout.trim() : "";
  const nameDiff = runGitSync(cwd, [
    "diff",
    "--no-renames",
    "--name-only",
    "-z",
    task.baseSha,
  ]);
  const untracked = runGitSync(cwd, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
  ]);
  task.changedFiles =
    nameDiff.ok && untracked.ok
      ? [
          ...new Set(
            (nameDiff.stdout + untracked.stdout).split("\0").filter(Boolean)
          ),
        ].sort()
      : [];
};

const READ_ONLY_WORKERS = new Set(["reviewer", "triage"]);

const loadWorkerDeclaredSecrets = (
  factoryDir: string,
  worker: string
): readonly string[] => {
  const workerPath = join(factoryDir, "workers", worker, "worker.md");
  if (!existsSync(workerPath)) {
    return [];
  }
  try {
    const doc = parseFrontmatterMarkdown(readFileSync(workerPath, "utf8"));
    return Array.isArray(doc.frontmatter.secrets)
      ? doc.frontmatter.secrets.map(String)
      : [];
  } catch {
    return [];
  }
};

const loadFactoryMcpServers = (factoryDir: string): readonly unknown[] => {
  const yamlPath = join(factoryDir, "factory.yaml");
  if (!existsSync(yamlPath)) {
    return [];
  }
  try {
    const parsed = parseYamlMapping(readFileSync(yamlPath, "utf8"));
    const raw = parsed.mcpServers;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return [];
    }
    return Object.entries(raw as Record<string, unknown>).flatMap(
      ([name, cfg]) => {
        if (typeof cfg !== "object" || cfg === null || Array.isArray(cfg)) {
          return [];
        }
        const rec = cfg as Record<string, unknown>;
        if (
          typeof rec.command !== "string" ||
          rec.command.trim().length === 0
        ) {
          return [];
        }
        return [
          {
            args: Array.isArray(rec.args) ? rec.args.map(String) : [],
            command: rec.command.trim(),
            name,
          },
        ];
      }
    );
  } catch {
    return [];
  }
};

const deriveWorkerModel = async (
  factoryDir: string,
  worker: string
): Promise<string | undefined> => {
  try {
    const { database } = await loadFactoryDatabase(factoryDir);
    const rows = (await query(database, [
      "effective_worker_model",
      worker,
      "?m",
    ])) as readonly { readonly m: string }[];
    const derivedModel = rows[0]?.m;
    return derivedModel !== undefined && derivedModel.length > 0
      ? derivedModel
      : undefined;
  } catch {
    return undefined;
  }
};

/** Creates a live streaming Antigravity ACP WorkerHarness wired to a task's worktree, prompt assembly, and SSE emitter. */
export const createTaskStreamingHarness = (params: {
  readonly acpCommand?: AcpServerCommand;
  readonly verifyCandidate: CandidateVerifier;
  readonly runtimeDir?: string;
  readonly previous?: () => LiveFactoryTask[];
  readonly activeSessions: Map<string, AcpActiveSessionHandle>;
  readonly factoryDir: string;
  readonly intentDbPath?: string;
  readonly maxAutoFiles?: number;
  readonly maxTaskTokens?: number;
  readonly onUpdate: (task: LiveFactoryTask) => void;
  readonly repoRoot: string;
  readonly task: LiveFactoryTask;
}): WorkerHarness => {
  const {
    acpCommand,
    activeSessions,
    factoryDir,
    intentDbPath,
    maxTaskTokens = 0,
    onUpdate,
    repoRoot,
    task,
  } = params;
  return {
    executeStage: async (req: StageRunRequest): Promise<StageRunResult> => {
      const executionMode = executionModeForStage(req.worker, req.scopeWorker);
      const modelId =
        req.modelId ?? (await deriveWorkerModel(factoryDir, req.worker));
      const tokensUsedSoFar = task.stageRuns.reduce(
        (sum, r) => sum + (r.totalTokens ?? 0),
        0
      );
      const budgetWarning = isTokenBudgetWarning(tokensUsedSoFar, maxTaskTokens)
        ? `This task has used ${tokensUsedSoFar} of ${maxTaskTokens} budgeted tokens (>=75%). Prioritize essential verification and wrap up cleanly.`
        : undefined;
      if (params.maxAutoFiles !== undefined) {
        task.riskTier = classifyChangeRisk(
          task.changedFiles?.length
            ? task.changedFiles
            : (task.targetPaths ?? []),
          params.maxAutoFiles
        );
      }
      const revision = methodRevision(task, intentDbPath);
      const promptCtx = {
        task,
        baseSha: task.baseSha,
        ...(budgetWarning === undefined ? {} : { budgetWarning }),
        ...(task.gitDiffStat === undefined
          ? {}
          : { diffStat: task.gitDiffStat }),
        factoryDir,
        ...(task.gate?.feedback === undefined
          ? {}
          : { gateFeedback: task.gate.feedback }),
        gitDiff: task.gitDiff,
        goal: task.goal,
        headSha: task.headSha,
        ...(intentDbPath === undefined ? {} : { intentDbPath }),
        priorOutputs: task.stageRuns
          .filter((r) => r.finishedAt !== null)
          .map((r) => ({ output: r.output, stage: r.stage, worker: r.worker })),
        stage: req.stage,
        taskId: task.id,
        title: task.title,
        worker: req.worker,
      };
      const { prompt, judgment } = await prepareStagePrompt(promptCtx, {
        ...(params.runtimeDir ? { directory: params.runtimeDir } : {}),
        ...(modelId ? { model: modelId } : {}),
        previous: params.previous?.() ?? [],
      });
      const assembledPrompt = [
        prompt,
        `Delivery key: ${req.idempotencyKey}`,
      ].join("\n");
      if (revision !== methodRevision(task, intentDbPath)) {
        throw new Error("Intent changed during prompt assembly");
      }
      const runEntry: LiveStageRun = {
        judgment,
        methodRevision: revision,
        promptBytes: Buffer.byteLength(assembledPrompt),
        executionMode,
        exitCode: null,
        finishedAt: null,
        headSha: req.headSha,
        ...(modelId === undefined ? {} : { modelId }),
        ok: null,
        output: "",
        promptPreview: assembledPrompt.slice(0, 8000),
        stage: req.stage,
        startedAt: new Date().toISOString(),
        ...(task.treeSha === undefined ? {} : { treeSha: task.treeSha }),
        worker: req.worker,
      };
      task.stageRuns.push(runEntry);
      task.activeStageRunning = true;
      onUpdate(task);

      if (task.worktreePath === null || !existsSync(task.worktreePath)) {
        const errMsg = `Fail-closed worktree isolation: missing or invalid worktree for task "${task.id}". Refusing to run worker in repoRoot.`;
        const failedRun: LiveStageRun = {
          ...runEntry,
          exitCode: 1,
          faultKind: "harness",
          finishedAt: new Date().toISOString(),
          ok: false,
          output: errMsg,
          stopReason: "worktree_error",
        };
        task.stageRuns[task.stageRuns.length - 1] = failedRun;
        task.activeStageRunning = false;
        onUpdate(task);
        return {
          capturedIntentExcerpts: [],
          executionMode,
          exitCode: 1,
          faultKind: "harness",
          nextHeadSha: task.headSha,
          ok: false,
          output: errMsg,
          stopReason: "worktree_error",
        };
      }
      const cwd = task.worktreePath;
      const addDirs: string[] = [];
      const commonDir = runGitSync(cwd, ["rev-parse", "--git-common-dir"]);
      if (commonDir.ok && commonDir.stdout.trim().length > 0) {
        addDirs.push(commonDir.stdout.trim());
      }
      const allowedSecrets =
        req.allowedSecrets ?? loadWorkerDeclaredSecrets(factoryDir, req.worker);
      const readOnly = req.readOnly ?? READ_ONLY_WORKERS.has(req.worker);
      const mcpServers = req.mcpServers ?? loadFactoryMcpServers(factoryDir);

      let logBuf = "";
      const messages: string[] = [];
      const acpRes = await runAcpStage({
        ...(acpCommand === undefined ? {} : { acpCommand }),
        addDirs,
        cwd,
        env: buildWorkerEnv(allowedSecrets),
        mcpServers,
        ...(modelId === undefined ? {} : { modelId }),
        onHandle: (handle) => {
          activeSessions.set(task.id, handle);
        },
        onMessage: (text) => messages.push(text),
        onText: (chunk) => {
          logBuf = (logBuf + chunk).slice(-MAX_LOG_CHARS);
          runEntry.output = logBuf;
          onUpdate(task);
        },
        onUsage: (tokens) => {
          runEntry.totalTokens = tokens;
          onUpdate(task);
        },
        prompt: assembledPrompt,
        readOnly,
      });
      activeSessions.delete(task.id);

      let output = logBuf.length > 0 ? logBuf : acpRes.output;
      refreshTaskGitState(task, repoRoot);
      let accepted: ReturnType<CandidateVerifier> | undefined;
      if (req.stage === "verify" && acpRes.ok) {
        try {
          accepted = params.verifyCandidate(cwd, task.headSha);
          if (accepted.ok && task.findingKey) {
            const check = await checkRemedy(cwd, task.findingKey);
            if (!check.ok) {
              accepted = check;
            }
          }
        } catch (error) {
          accepted = { ok: false, output: String(error) };
        }
      }
      const passed = acpRes.ok && accepted?.ok !== false;
      if (accepted) {
        output +=
          "\n[controller acceptance] " +
          (accepted.output ?? String(accepted.ok));
      }
      const verdict =
        req.stage === "review"
          ? parseFailClosedReviewVerdict(acpRes.ok, output)
          : undefined;
      const requestedNextStage =
        req.stage === "triage" && /NEXT_STAGE:\s*end\b/i.test(output)
          ? "end"
          : undefined;
      const isHarnessFault =
        !acpRes.ok &&
        (acpRes.stopReason === "spawn_error" ||
          acpRes.stopReason === "rpc_error" ||
          acpRes.stopReason === "closed_early" ||
          acpRes.stopReason === "timeout");
      const finished: LiveStageRun = {
        ...runEntry,
        workerEvidence: collectEvidence(messages.join("")),
        durationMs: Date.now() - Date.parse(runEntry.startedAt),
        ...(accepted?.ok ? { acceptedSha: task.headSha } : {}),
        exitCode: acpRes.exitCode,
        ...(passed ? {} : { faultKind: isHarnessFault ? "harness" : "model" }),
        finishedAt: new Date().toISOString(),
        headSha: task.headSha,
        ...(acpRes.modelId === undefined ? {} : { modelId: acpRes.modelId }),
        ok: passed,
        output,
        ...(verdict === undefined ? {} : { reviewVerdict: verdict }),
        ...(acpRes.sessionId === undefined
          ? {}
          : { sessionId: acpRes.sessionId }),
        stopReason: acpRes.stopReason,
        ...(acpRes.totalTokens === undefined
          ? {}
          : { totalTokens: acpRes.totalTokens }),
        ...(task.treeSha === undefined ? {} : { treeSha: task.treeSha }),
      };
      task.stageRuns[task.stageRuns.length - 1] = finished;
      task.activeStageRunning = false;
      onUpdate(task);
      return {
        capturedIntentExcerpts: [],
        executionMode,
        exitCode: acpRes.exitCode,
        ...(passed ? {} : { faultKind: isHarnessFault ? "harness" : "model" }),
        ...(acpRes.modelId === undefined ? {} : { modelId: acpRes.modelId }),
        nextHeadSha: task.headSha,
        ok: passed,
        output,
        ...(requestedNextStage === undefined ? {} : { requestedNextStage }),
        ...(verdict === undefined ? {} : { reviewVerdict: verdict }),
        ...(acpRes.sessionId === undefined
          ? {}
          : { sessionId: acpRes.sessionId }),
        stopReason: acpRes.stopReason,
        ...(acpRes.totalTokens === undefined
          ? {}
          : { totalTokens: acpRes.totalTokens }),
      };
    },
  };
};

/** Captures a human task prompt or gate answer directly into the live Lion Intent Fact Database. */
export const recordLiveTaskIntent = async (params: {
  readonly intentDbPath: string | undefined;
  readonly locator: string;
  readonly sourceKind: "gate_answer" | "user_explicit";
  readonly task: LiveFactoryTask;
  readonly text: string;
}): Promise<void> => {
  const { intentDbPath, locator, sourceKind, task, text } = params;
  if (
    intentDbPath === undefined ||
    text.trim().length < 12 ||
    isSecretBearingText(text)
  ) {
    return;
  }
  const handle = await openIntentDatabase(intentDbPath);
  const cleaned = text.trim().replaceAll(/\s+/g, " ").slice(0, 220);
  const hasProhib = /\b(never|must not|do not|don't|forbid|avoid)\b/i.test(
    cleaned
  );
  const hasReq = /\b(must|always|require|enforce|ensure|keep|prove)\b/i.test(
    cleaned
  );
  const polarity = classifyIntentPolarity(hasProhib, hasReq);
  const scope = classifyIntentScope(
    /\bproof|test|verify|vacuous\b/i.test(cleaned),
    /\bfactory|gate|worker|blueprint\b/i.test(cleaned),
    /\barchitecture|spec|lion\b/i.test(cleaned),
    /\bperf|speed|bench\b/i.test(cleaned),
    /\bui|visual|studio|ux\b/i.test(cleaned)
  );
  await handle.recordIntent(
    {
      cwd: "lion",
      gitBranch: task.branch ?? "open_factory_spec_lion",
      sessionId: `factory:${task.id}`,
      sourcePath: `factory:${task.id}`,
      sourceTool: "factory",
      startedAt: task.createdAt,
    },
    {
      excerpt: cleaned,
      locator,
      polarity,
      recordedAt: new Date().toISOString(),
      revision: task.revision + 1,
      scope,
      sessionId: `factory:${task.id}`,
      sourceFile: `factory:${task.id}`,
      sourceKind,
      statement: cleaned,
      tags: ["factory-live", task.id, scope],
      topic: `factory:${task.id}:${polarity}`,
    }
  );
  handle.saveToFile(intentDbPath);
};

/** Loads or generates a persistent local Ed25519 signing keypair under `<runtimeDir>/factory-signing-key.json` (mode 0600). */
export const loadOrCreateFactorySigningKey = async (
  runtimeDir: string
): Promise<SigningKeyPair> => {
  const keyPath = join(runtimeDir, "factory-signing-key.json");
  if (existsSync(keyPath)) {
    try {
      const parsed = JSON.parse(readFileSync(keyPath, "utf8")) as {
        readonly privateJwk?: webcrypto.JsonWebKey;
        readonly publicJwk?: SigningKeyPair["publicKeyJwk"];
      };
      if (parsed.privateJwk !== undefined && parsed.publicJwk !== undefined) {
        const privateKey = await crypto.subtle.importKey(
          "jwk",
          parsed.privateJwk,
          { name: "Ed25519" },
          true,
          ["sign"]
        );
        const publicKey = await crypto.subtle.importKey(
          "jwk",
          parsed.publicJwk,
          { name: "Ed25519" },
          true,
          ["verify"]
        );
        return {
          privateKey,
          publicKey,
          publicKeyJwk: parsed.publicJwk,
        };
      }
    } catch {
      // Fall through to regenerate.
    }
  }
  const fresh = await Effect.runPromise(generateSigningKeyPair());
  try {
    const privateJwk = await crypto.subtle.exportKey("jwk", fresh.privateKey);
    mkdirSync(runtimeDir, { recursive: true });
    writeFileSync(
      keyPath,
      JSON.stringify({ privateJwk, publicJwk: fresh.publicKeyJwk }, null, 2),
      { encoding: "utf8", mode: 0o600 }
    );
  } catch {
    // Best-effort key persistence.
  }
  return fresh;
};
