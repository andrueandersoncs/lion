/**
 * ACP worker execution boundary for @lionlang/factory:
 * - AcpHarness: executes worker stages inside isolated git worktrees over Agent Client Protocol.
 * - MockHarness: in-memory test double for pure reconciler & proof/trace verification.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query } from "@lionlang/core";
import {
  type AcpServerCommand,
  type AcpSettings,
  acpOutcome,
  runAcpStage,
} from "./acp-client.ts";
import { assess, challengeFor, challengeText } from "./application.ts";
import { loadFactoryDatabase } from "./ofs-loader.ts";
import { requireCondition } from "./plan-world.ts";
import {
  executionModeForStage,
  type StageExecutionMode,
} from "./runtime-kernel.ts";
import {
  type WorkerLimits,
  type WorkerTiming,
  workerLimits,
} from "./worker-clock.ts";
import {
  parseFrontmatterMarkdown,
  parseYamlMapping,
} from "./yaml-frontmatter.ts";

export interface StageRunRequest extends AcpSettings, WorkerLimits {
  readonly allowedSecrets?: readonly string[];
  readonly attempt: number;
  readonly factoryDir?: string;
  readonly headSha: string;
  readonly idempotencyKey?: string;
  readonly mcpServers?: readonly unknown[];
  readonly prompt: string;
  readonly readOnly?: boolean;
  readonly repoRoot?: string;
  readonly scopeWorker: string;
  readonly stage: string;
  readonly taskId: string;
  readonly worker: string;
}

export interface StageRunResult extends AcpSettings {
  readonly capturedIntentExcerpts: readonly string[];
  readonly executionMode: StageExecutionMode;
  readonly exitCode: number;
  readonly faultKind?: "harness" | "model";
  readonly nextHeadSha: string;
  readonly ok: boolean;
  readonly output: string;
  readonly requestedNextStage?: string;
  readonly reviewVerdict?: "approved" | "changes_requested";
  readonly sessionId?: string;
  readonly stopReason?: string;
  readonly timing?: WorkerTiming;
  readonly totalTokens?: number;
}

export interface WorkerHarness {
  readonly executeStage: (request: StageRunRequest) => Promise<StageRunResult>;
}

/** Only an explicit request (e.g. an isolated benchmark) can replace a configured route. */
export const workerAcp = async (
  request: StageRunRequest,
  dir = request.factoryDir
): Promise<AcpSettings & { readonly readOnly: boolean }> => {
  const { modelId, provider, reasoningLevel, stage, worker } = request;
  const readOnly =
    stage === "review" ||
    stage === "triage" ||
    worker === "reviewer" ||
    worker === "triage" ||
    request.readOnly === true;
  if (!dir || modelId !== undefined) {
    return {
      readOnly,
      provider: provider ?? "antigravity",
      ...(modelId === undefined ? {} : { modelId }),
      ...(reasoningLevel === undefined ? {} : { reasoningLevel }),
    };
  }
  const { database } = await loadFactoryDatabase(dir);
  const routes = (await query(database, [
    "effective_worker_acp",
    ["quote", worker],
    "?provider",
    "?model",
    "?level",
  ])) as readonly { provider: string; model: string; level: string }[];
  const route = routes[0];
  requireCondition(
    routes.length === 1 &&
      route &&
      (route.provider === "codex" || route.provider === "antigravity"),
    `Expected exactly one supported ACP configuration for worker ${worker}`
  );
  return {
    readOnly,
    provider: route.provider,
    modelId: route.model,
    ...(route.level ? { reasoningLevel: route.level } : {}),
  };
};

const GIT_ENV_PREFIX = "GIT_";

const BASE_WORKER_ENV_KEYS = new Set([
  "HOME",
  "LANG",
  "LOGNAME",
  "NODE_ENV",
  "PATH",
  "PWD",
  "SHELL",
  "TERM",
  "TMPDIR",
  "TZ",
  "USER",
]);

const BASE_WORKER_ENV_PREFIXES = ["AGY_", "BUN_", "LC_", "XDG_"] as const;

/** Builds a clean environment for git subprocesses so outer repo GIT_* vars never leak into worktrees. */
export const buildSanitizedGitEnv = (
  baseEnv: NodeJS.ProcessEnv = process.env
): Record<string, string> => {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (v !== undefined && !k.startsWith(GIT_ENV_PREFIX)) {
      clean[k] = v;
    }
  }
  return clean;
};

/**
 * Builds a least-privilege allowlisted environment for ACP workers:
 * passes only safe base toolchain/locale vars plus secrets explicitly declared in `worker.md` (`secrets:`).
 * Strips host credentials (`GITHUB_TOKEN`, `NPM_PUBLISH_TOKEN`, `AWS_*`, etc.) unless allowlisted.
 */
export const buildWorkerEnv = (
  allowedSecrets: readonly string[] = [],
  baseEnv: NodeJS.ProcessEnv = process.env
): Record<string, string> => {
  const secretAllow = new Set(allowedSecrets.map((s) => s.trim()));
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (v === undefined || k.startsWith(GIT_ENV_PREFIX)) {
      continue;
    }
    const isBase =
      BASE_WORKER_ENV_KEYS.has(k) ||
      BASE_WORKER_ENV_PREFIXES.some((prefix) => k.startsWith(prefix));
    if (isBase || secretAllow.has(k)) {
      clean[k] = v;
    }
  }
  return clean;
};

/** Deterministic scripted WorkerHarness test double for proofs, trajectory verification, and dry-run simulation. */
export const createMockHarness = (
  handler?: (
    req: StageRunRequest,
    mode: StageExecutionMode
  ) => Partial<StageRunResult>
): WorkerHarness => ({
  executeStage: (request) => {
    const executionMode = executionModeForStage(
      request.worker,
      request.scopeWorker
    );
    const custom = handler?.(request, executionMode) ?? {};
    return Promise.resolve({
      capturedIntentExcerpts: custom.capturedIntentExcerpts ?? [],
      executionMode,
      exitCode: custom.exitCode ?? 0,
      nextHeadSha: custom.nextHeadSha ?? request.headSha,
      ok: custom.ok ?? true,
      output:
        custom.output ??
        `[acp-sim:${executionMode}] stage=${request.stage} worker=${request.worker} task=${request.taskId}`,
      ...(custom.requestedNextStage === undefined
        ? {}
        : { requestedNextStage: custom.requestedNextStage }),
      ...(custom.reviewVerdict === undefined
        ? {}
        : { reviewVerdict: custom.reviewVerdict }),
      stopReason: custom.stopReason ?? "end_turn",
      ...(custom.totalTokens === undefined
        ? {}
        : { totalTokens: custom.totalTokens }),
    });
  },
});

/** Runs a synchronous git command with sanitized GIT_* environment variables. */
export const runGitSync = (
  cwd: string,
  args: readonly string[]
): {
  readonly ok: boolean;
  readonly stderr: string;
  readonly stdout: string;
} => {
  const command =
    args[0] === "status"
      ? [
          "status",
          "--untracked-files=all",
          "--ignore-submodules=none",
          ...args.slice(1),
        ]
      : args;
  const res = spawnSync("git", command, {
    cwd,
    env: buildSanitizedGitEnv(),
  });
  if (res.error || res.status !== 0) {
    return {
      ok: false,
      stderr: res.error?.message ?? res.stderr?.toString() ?? "git failed",
      stdout: "",
    };
  }
  try {
    return {
      ok: true,
      stderr: res.stderr.toString(),
      stdout: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        res.stdout
      ),
    };
  } catch (error) {
    return {
      ok: false,
      stderr: `Git output is not UTF-8: ${String(error)}`,
      stdout: "",
    };
  }
};

/** Executes factory worker stages inside isolated git worktrees over ACP. */
export const createAcpHarness = (options?: {
  readonly acpCommand?: AcpServerCommand;
  readonly isolateWorktree?: boolean;
}): WorkerHarness => ({
  executeStage: async (request) => {
    const executionMode = executionModeForStage(
      request.worker,
      request.scopeWorker
    );
    const settings = await workerAcp(request);
    const workerEnv = buildWorkerEnv(request.allowedSecrets ?? []);
    const limits = workerLimits(request);
    const useWorktree =
      options?.isolateWorktree === true && request.repoRoot !== undefined;
    let workDir = request.repoRoot ?? process.cwd();
    let tempWorktreeDir: string | undefined;
    try {
      if (useWorktree && request.repoRoot !== undefined) {
        tempWorktreeDir = mkdtempSync(join(tmpdir(), "lion-factory-wt-"));
        const addRes = runGitSync(request.repoRoot, [
          "worktree",
          "add",
          "--detach",
          tempWorktreeDir,
          request.headSha,
        ]);
        if (!addRes.ok) {
          return {
            capturedIntentExcerpts: [],
            executionMode,
            exitCode: 1,
            faultKind: "harness",
            nextHeadSha: request.headSha,
            ok: false,
            output: `Failed to create isolated worktree: ${addRes.stderr}`,
            stopReason: "worktree_error",
          };
        }
        workDir = tempWorktreeDir;
      }

      const addDirs: string[] = [];
      const commonDir = runGitSync(workDir, ["rev-parse", "--git-common-dir"]);
      if (commonDir.ok && commonDir.stdout.trim().length > 0) {
        addDirs.push(commonDir.stdout.trim());
      }

      const challenge = challengeFor([
        request.taskId,
        request.stage,
        request.headSha,
        request.prompt,
      ]);
      const messages: string[] = [];
      const acpRes = await runAcpStage({
        ...(options?.acpCommand === undefined
          ? {}
          : { acpCommand: options.acpCommand }),
        addDirs,
        cwd: workDir,
        env: workerEnv,
        ...(request.mcpServers === undefined
          ? {}
          : { mcpServers: request.mcpServers }),
        ...settings,
        prompt: `${request.prompt}\n${challengeText(challenge)}`,
        onMessage: (m) => messages.push(m),
        ...limits,
      });

      let nextHeadSha = request.headSha;
      if (useWorktree) {
        const rev = runGitSync(workDir, ["rev-parse", "HEAD"]);
        if (!rev.ok || rev.stdout.trim().length !== 40) {
          throw new Error("Unable to confirm isolated worker revision");
        }
        nextHeadSha = rev.stdout.trim();
      }
      return {
        ...acpOutcome(
          acpRes,
          acpRes.ok && assess(challenge, messages.join("")).ok
        ),
        capturedIntentExcerpts: [],
        executionMode,
        nextHeadSha,
      };
    } finally {
      if (tempWorktreeDir !== undefined && request.repoRoot !== undefined) {
        runGitSync(request.repoRoot, [
          "worktree",
          "remove",
          "--force",
          tempWorktreeDir,
        ]);
        rmSync(tempWorktreeDir, { force: true, recursive: true });
      }
    }
  },
});

export const loadWorkerDeclaredSecrets = (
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

export const loadFactoryMcpServers = (
  factoryDir: string
): readonly unknown[] => {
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
            env: [],
            name,
          },
        ];
      }
    );
  } catch {
    return [];
  }
};
