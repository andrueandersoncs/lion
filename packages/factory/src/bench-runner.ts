/**
 * Local Open Factory Spec benchmark suite runner (`factory/benchmarks/<suite>/suite.yaml`).
 * Executes each (configuration, task) pair in an isolated temporary git worktree,
 * grades runs with applicable OFS scorers, cleans up worktrees, and ranks configurations.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runGitSync } from "./factory-exec.ts";
import { appendLongitudinalMetricRecord } from "./factory-metrics.ts";
import type { LiveFactoryTask, StageScoreRecord } from "./factory-types.ts";
import { createAcpHarness, type WorkerHarness } from "./harness.ts";
import { computePassPowK } from "./runtime-kernel.ts";
import { evaluateApplicableScorers } from "./scorers.ts";
import { parseYamlMapping } from "./yaml-frontmatter.ts";

export interface BenchmarkConfigSpec {
  readonly name: string;
  readonly workers: readonly {
    readonly model: string;
    readonly worker: string;
  }[];
}

export interface BenchmarkTaskSpec {
  readonly prompt: string;
  readonly slug: string;
  readonly startingRefSha?: string;
  readonly successCriteria: string;
  readonly title: string;
}

export interface LoadedBenchmarkSuite {
  readonly configurations: readonly BenchmarkConfigSpec[];
  readonly description: string;
  readonly name: string;
  readonly slug: string;
  readonly stage: string;
  readonly tasks: readonly BenchmarkTaskSpec[];
}

export interface BenchmarkRunOutcome {
  readonly configName: string;
  readonly durationMs: number;
  readonly modelId?: string;
  readonly ok: boolean;
  readonly outputPreview: string;
  readonly rolloutIndex: number;
  readonly scores: readonly StageScoreRecord[];
  readonly stage: string;
  readonly taskSlug: string;
  readonly tokens: number;
  readonly verifiedByWorld?: boolean;
}

export interface BenchmarkConfigSummary {
  readonly avgDurationMs: number;
  readonly avgScore: number;
  readonly avgTokens: number;
  readonly configName: string;
  readonly passAt1: number;
  readonly passAtK: number;
  readonly passedTasks: number;
  readonly passPowK: number;
  readonly passRate: number;
  readonly rollouts: number;
  readonly totalTasks: number;
}

export interface FactoryBenchReport {
  readonly finishedAt: string;
  readonly results: readonly BenchmarkRunOutcome[];
  readonly startedAt: string;
  readonly suiteName: string;
  readonly suiteSlug: string;
  readonly summaryByConfig: readonly BenchmarkConfigSummary[];
}

const extractCommitSha = (ref: string): string | undefined => {
  const atIdx = ref.lastIndexOf("@");
  if (atIdx < 0) {
    return undefined;
  }
  const candidate = ref.slice(atIdx + 1).trim();
  return /^[0-9a-f]{40}$/i.test(candidate) ? candidate : undefined;
};

/** Loads an OFS benchmark suite and all referenced task definitions from `factory/benchmarks/<slug>/` (or an external blind `holdoutDir`). */
export const loadBenchmarkSuite = (
  factoryDir: string,
  suiteSlug: string,
  holdoutDir?: string
): LoadedBenchmarkSuite => {
  const suiteDir =
    holdoutDir !== undefined && holdoutDir.trim().length > 0
      ? join(resolve(holdoutDir), suiteSlug)
      : join(resolve(factoryDir), "benchmarks", suiteSlug);
  const suitePath = join(suiteDir, "suite.yaml");
  if (!existsSync(suitePath)) {
    throw new Error(`Benchmark suite manifest not found: ${suitePath}`);
  }
  const raw = parseYamlMapping(readFileSync(suitePath, "utf8"));
  const rawConfigs = Array.isArray(raw.configurations)
    ? (raw.configurations as readonly Record<string, unknown>[])
    : [];
  const configurations: BenchmarkConfigSpec[] = rawConfigs.map((c) => {
    const rawWorkers = Array.isArray(c.workers)
      ? (c.workers as readonly Record<string, unknown>[])
      : [];
    return {
      name: String(c.name ?? "default"),
      workers: rawWorkers.map((w) => ({
        model: String(w.model ?? ""),
        worker: String(w.worker ?? "implementer"),
      })),
    };
  });
  const taskSlugs = Array.isArray(raw.tasks) ? raw.tasks.map(String) : [];
  const tasks: BenchmarkTaskSpec[] = taskSlugs.map((slug) => {
    const taskPath = join(suiteDir, "tasks", `${slug}.yaml`);
    if (!existsSync(taskPath)) {
      throw new Error(`Benchmark task file not found: ${taskPath}`);
    }
    const t = parseYamlMapping(readFileSync(taskPath, "utf8"));
    const refs = Array.isArray(t.startingRepoRefs)
      ? t.startingRepoRefs.map(String)
      : [];
    const sha = refs.length > 0 ? extractCommitSha(refs[0] ?? "") : undefined;
    return {
      prompt: String(t.prompt ?? ""),
      slug,
      ...(sha === undefined ? {} : { startingRefSha: sha }),
      successCriteria: String(t.successCriteria ?? ""),
      title: String(t.title ?? slug),
    };
  });
  return {
    configurations,
    description: String(raw.description ?? ""),
    name: String(raw.name ?? suiteSlug),
    slug: suiteSlug,
    stage: String(raw.stage ?? "implement"),
    tasks,
  };
};

/** Executes a local OFS benchmark suite across all configurations, tasks, and k rollouts in isolated worktrees. */
export const runFactoryBenchmarkSuite = async (options: {
  readonly earlyStopOnFail?: boolean;
  readonly factoryDir: string;
  readonly harness?: WorkerHarness;
  readonly holdoutDir?: string;
  readonly intentDbPath?: string;
  readonly repoRoot: string;
  readonly rollouts?: number;
  readonly suiteSlug: string;
  readonly verifyTask?: (
    cwd: string,
    task: BenchmarkTaskSpec
  ) => Promise<{ readonly ok: boolean; readonly output?: string }>;
}): Promise<FactoryBenchReport> => {
  const factoryDir = resolve(options.factoryDir);
  const repoRoot = resolve(options.repoRoot);
  const rollouts = Math.max(1, Math.floor(options.rollouts ?? 1));
  const suite = loadBenchmarkSuite(
    factoryDir,
    options.suiteSlug,
    options.holdoutDir
  );
  const harness = options.harness ?? createAcpHarness();
  const startedAt = new Date().toISOString();
  const results: BenchmarkRunOutcome[] = [];
  const tmpBase = mkdtempSync(join(tmpdir(), "lion-factory-bench-"));

  try {
    const headRes = runGitSync(repoRoot, ["rev-parse", "HEAD"]);
    const fallbackSha = headRes.ok ? headRes.stdout.trim() : "HEAD";

    for (const cfg of suite.configurations) {
      for (const task of suite.tasks) {
        const workerOverride = cfg.workers[0];
        const worker = workerOverride?.worker ?? "implementer";
        const modelId =
          workerOverride !== undefined && workerOverride.model.length > 0
            ? workerOverride.model
            : undefined;
        let baseSha = fallbackSha;
        if (task.startingRefSha !== undefined) {
          const checkRef = runGitSync(repoRoot, [
            "cat-file",
            "-e",
            `${task.startingRefSha}^{commit}`,
          ]);
          if (checkRef.ok) {
            baseSha = task.startingRefSha;
          }
        }
        for (let rolloutIdx = 0; rolloutIdx < rollouts; rolloutIdx += 1) {
          const opaqueId = `task-${createHash("sha256")
            .update(`${cfg.name}:${task.slug}:${rolloutIdx}:${startedAt}`)
            .digest("hex")
            .slice(0, 10)}`;
          const wtPath = join(
            tmpBase,
            `${cfg.name}-${task.slug}-r${rolloutIdx}`
          );
          const wtRes = runGitSync(repoRoot, [
            "worktree",
            "add",
            "--detach",
            wtPath,
            baseSha,
          ]);
          if (!wtRes.ok) {
            throw new Error(
              `Fail-closed bench isolation: git worktree add failed for ${cfg.name}/${task.slug}: ${wtRes.stderr || wtRes.stdout}`
            );
          }
          const cwd = wtPath;
          const t0 = Date.now();
          let rolloutOk = false;
          try {
            const runOut = await harness.executeStage({
              attempt: rolloutIdx,
              headSha: baseSha,
              ...(modelId === undefined ? {} : { modelId }),
              prompt: `${task.title}\n\n${task.prompt}\n\nSuccess criteria:\n${task.successCriteria}`,
              repoRoot: cwd,
              scopeWorker: "foreman",
              stage: suite.stage,
              taskId: opaqueId,
              worker,
            });
            const worldCheck =
              options.verifyTask === undefined
                ? undefined
                : await options.verifyTask(cwd, task);
            rolloutOk =
              runOut.ok && (worldCheck === undefined || worldCheck.ok);
            const durationMs = Date.now() - t0;
            const nowIso = new Date().toISOString();
            const syntheticTask: LiveFactoryTask = {
              activeStageRunning: false,
              autoRunning: false,
              baseSha,
              branch: null,
              createdAt: nowIso,
              envelopeHash: null,
              gate: null,
              gitDiff: "",
              gitStatus: "",
              goal: task.prompt,
              headSha: runOut.nextHeadSha,
              id: opaqueId,
              mergeAuthorized: false,
              mergedAt: null,
              mergedSha: null,
              proposedActs: [],
              revision: 1,
              stage: suite.stage,
              stageRuns: [
                {
                  durationMs,
                  executionMode: runOut.executionMode,
                  exitCode: runOut.exitCode,
                  finishedAt: nowIso,
                  headSha: runOut.nextHeadSha,
                  ...(modelId === undefined ? {} : { modelId }),
                  ok: rolloutOk,
                  output: runOut.output,
                  promptPreview: task.prompt.slice(0, 200),
                  stage: suite.stage,
                  startedAt: nowIso,
                  worker,
                },
              ],
              status: rolloutOk ? "completed" : "failed",
              title: task.title,
              traceReport: null,
              updatedAt: nowIso,
              worktreePath: cwd,
            };
            const scores = await evaluateApplicableScorers({
              factoryDir,
              ...(options.intentDbPath === undefined
                ? {}
                : { intentDbPath: options.intentDbPath }),
              isTaskComplete: false,
              stage: suite.stage,
              task: syntheticTask,
              worker,
            });
            const tokenMatch = runOut.output.match(/tokens=(\d+)/);
            const tokens =
              runOut.totalTokens ??
              (tokenMatch?.[1] === undefined ? 0 : Number(tokenMatch[1]));
            results.push({
              configName: cfg.name,
              durationMs,
              ...(modelId === undefined ? {} : { modelId }),
              ok: rolloutOk,
              outputPreview: runOut.output.slice(0, 400),
              rolloutIndex: rolloutIdx,
              scores,
              stage: suite.stage,
              taskSlug: task.slug,
              tokens,
              ...(worldCheck === undefined
                ? {}
                : { verifiedByWorld: worldCheck.ok }),
            });
          } finally {
            runGitSync(repoRoot, ["worktree", "remove", "--force", wtPath]);
          }
          if (options.earlyStopOnFail === true && !rolloutOk) {
            break;
          }
        }
      }
    }
  } finally {
    rmSync(tmpBase, { force: true, recursive: true });
  }

  const summaryByConfig: BenchmarkConfigSummary[] = suite.configurations
    .map((cfg) => {
      const cfgRuns = results.filter((r) => r.configName === cfg.name);
      const passedTasks = cfgRuns.filter((r) => r.ok).length;
      const allScores = cfgRuns.flatMap((r) => r.scores.map((s) => s.score));
      const avgScore =
        allScores.length > 0
          ? allScores.reduce((a, b) => a + b, 0) / allScores.length
          : 0;
      const avgDurationMs =
        cfgRuns.length > 0
          ? Math.round(
              cfgRuns.reduce((a, b) => a + b.durationMs, 0) / cfgRuns.length
            )
          : 0;
      const avgTokens =
        cfgRuns.length > 0
          ? Math.round(
              cfgRuns.reduce((a, b) => a + b.tokens, 0) / cfgRuns.length
            )
          : 0;
      const uniqueTaskCount = suite.tasks.length;
      let passAt1Count = 0;
      let passAtKCount = 0;
      let passPowKCount = 0;
      for (const t of suite.tasks) {
        const taskRuns = cfgRuns.filter((r) => r.taskSlug === t.slug);
        if (taskRuns.some((r) => r.rolloutIndex === 0 && r.ok)) {
          passAt1Count += 1;
        }
        const taskPasses = taskRuns.filter((r) => r.ok).length;
        if (taskPasses > 0) {
          passAtKCount += 1;
        }
        if (computePassPowK(taskPasses, rollouts)) {
          passPowKCount += 1;
        }
      }
      return {
        avgDurationMs,
        avgScore,
        avgTokens,
        configName: cfg.name,
        passAt1: uniqueTaskCount > 0 ? passAt1Count / uniqueTaskCount : 0,
        passAtK: uniqueTaskCount > 0 ? passAtKCount / uniqueTaskCount : 0,
        passedTasks,
        passPowK: uniqueTaskCount > 0 ? passPowKCount / uniqueTaskCount : 0,
        passRate: cfgRuns.length > 0 ? passedTasks / cfgRuns.length : 0,
        rollouts,
        totalTasks: cfgRuns.length,
      };
    })
    .sort(
      (a, b) =>
        b.passPowK - a.passPowK ||
        b.passRate - a.passRate ||
        b.avgScore - a.avgScore ||
        a.avgTokens - b.avgTokens ||
        a.avgDurationMs - b.avgDurationMs
    );

  const report: FactoryBenchReport = {
    finishedAt: new Date().toISOString(),
    results,
    startedAt,
    suiteName: suite.name,
    suiteSlug: suite.slug,
    summaryByConfig,
  };
  appendLongitudinalMetricRecord(repoRoot, {
    kind: "bench",
    rollouts,
    suiteSlug: suite.slug,
    summaryByConfig: summaryByConfig.map((s) => ({
      avgTokens: s.avgTokens,
      configName: s.configName,
      passAt1: s.passAt1,
      passAtK: s.passAtK,
      passPowK: s.passPowK,
      passRate: s.passRate,
    })),
  });
  return report;
};
