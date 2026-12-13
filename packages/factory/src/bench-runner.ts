/**
 * Local Open Factory Spec benchmark suite runner (`factory/benchmarks/<suite>/suite.yaml`).
 * Executes each (configuration, task) pair in an isolated temporary git worktree,
 * grades runs with applicable OFS scorers, cleans up worktrees, and ranks configurations.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AcpSettings } from "./acp-client.ts";
import { runGitSync } from "./factory-exec.ts";
import { appendLongitudinalMetricRecord } from "./factory-metrics.ts";
import type { LiveFactoryTask, StageScoreRecord } from "./factory-types.ts";
import { createAcpHarness, type WorkerHarness } from "./harness.ts";
import { readAcpSelection } from "./ofs-emit.ts";
import { acceptRollout, computePassPowK } from "./runtime-kernel.ts";
import { evaluateApplicableScorers } from "./scorers.ts";
import { parseYamlMapping } from "./yaml-frontmatter.ts";

export interface BenchmarkConfigSpec {
  readonly name: string;
  readonly workers: readonly {
    readonly model: string;
    readonly provider: NonNullable<AcpSettings["provider"]>;
    readonly reasoningLevel?: string;
    readonly worker: string;
  }[];
}

export interface BenchmarkTaskSpec {
  readonly prompt: string;
  readonly slug: string;
  readonly startingRefSha: string;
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

export interface BenchmarkRunOutcome extends AcpSettings {
  readonly acceptanceDigest: string | null;
  readonly baseSha: string;
  readonly candidateSha: string;
  readonly configName: string;
  readonly counterexample?: string;
  readonly durationMs: number;
  readonly evaluatorSha: string | null;
  readonly ok: boolean;
  readonly outputPreview: string;
  readonly promptBytes: number;
  readonly rolloutIndex: number;
  readonly scores: readonly StageScoreRecord[];
  readonly stage: string;
  readonly taskSlug: string;
  readonly tokens: number | null;
  readonly verifiedByWorld: boolean;
}

export interface BenchmarkConfigSummary {
  readonly avgDurationMs: number;
  readonly avgScore: number;
  readonly avgTokens: number | null;
  readonly configName: string;
  readonly millisecondsPerVerifiedTask: number | null;
  readonly missingUsage: number;
  readonly passAt1: number;
  readonly passAtK: number;
  readonly passedRollouts: number;
  readonly passedTasks: number;
  readonly passPowK: number;
  readonly passRate: number;
  readonly recoveredTasks: number;
  readonly rollouts: number;
  readonly tokensPerVerifiedTask: number | null;
  readonly totalRollouts: number;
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

const segment = /^[a-z0-9][a-z0-9_-]*$/i;
const requireSegment = (slug: string) => {
  if (!segment.test(slug)) {
    throw new Error(`Invalid benchmark identifier: ${slug}`);
  }
  return slug;
};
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
  requireSegment(suiteSlug);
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
    const w = rawWorkers[0];
    if (
      rawWorkers.length !== 1 ||
      typeof w?.worker !== "string" ||
      !w.worker.trim()
    ) {
      throw new Error(
        "Each benchmark config requires exactly one worker and model"
      );
    }
    const { type: provider, model, reasoningLevel } = readAcpSelection(w);
    return {
      name: requireSegment(String(c.name ?? "")),
      workers: [
        {
          worker: w.worker,
          model,
          provider,
          ...(reasoningLevel ? { reasoningLevel } : {}),
        },
      ],
    };
  });
  const taskSlugs = Array.isArray(raw.tasks) ? raw.tasks.map(String) : [];
  if (
    !(configurations.length && taskSlugs.length) ||
    new Set(configurations.map((c) => c.name)).size !== configurations.length ||
    new Set(taskSlugs).size !== taskSlugs.length
  ) {
    throw new Error(
      "Benchmark tasks and configurations must be nonempty and unique"
    );
  }
  const tasks: BenchmarkTaskSpec[] = taskSlugs.map((slug) => {
    requireSegment(slug);
    const taskPath = join(suiteDir, "tasks", `${slug}.yaml`);
    if (!existsSync(taskPath)) {
      throw new Error(`Benchmark task file not found: ${taskPath}`);
    }
    const t = parseYamlMapping(readFileSync(taskPath, "utf8"));
    const refs = Array.isArray(t.startingRepoRefs)
      ? t.startingRepoRefs.map(String)
      : [];
    const sha = refs.length > 0 ? extractCommitSha(refs[0] ?? "") : undefined;
    if (
      !sha ||
      refs.length !== 1 ||
      !String(t.prompt ?? "").trim() ||
      !String(t.successCriteria ?? "").trim()
    ) {
      throw new Error(
        `Missing or invalid benchmark ref, prompt or criteria: ${slug}`
      );
    }
    return {
      prompt: String(t.prompt),
      slug,
      startingRefSha: sha,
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

export const assertPinnedRefs = (
  repoRoot: string,
  suite: LoadedBenchmarkSuite
): void => {
  for (const task of suite.tasks) {
    const pinned = () =>
      runGitSync(repoRoot, ["cat-file", "-t", task.startingRefSha]);
    let check = pinned();
    if (!check.ok && /^[a-f0-9]{40}$/.test(task.startingRefSha)) {
      const fixture = join(
        repoRoot,
        "factory/benchmarks",
        requireSegment(suite.slug),
        "controls",
        `${task.startingRefSha}.bundle`
      );
      if (existsSync(fixture)) {
        const imported = runGitSync(repoRoot, ["bundle", "unbundle", fixture]);
        if (!imported.ok) {
          throw new Error(`Invalid benchmark fixture ${imported.stderr}`);
        }
        check = pinned();
      }
    }
    if (!check.ok || check.stdout.trim() !== "commit") {
      throw new Error(`Missing pinned commit ${task.startingRefSha}`);
    }
  }
};

/** Executes a local OFS benchmark suite across all configurations, tasks, and k rollouts in isolated worktrees. */
export const runFactoryBenchmarkSuite = async (options: {
  readonly factoryDir: string;
  readonly harness?: WorkerHarness;
  readonly evaluatorSha?: string;
  readonly acceptanceDigests?: Readonly<Record<string, string>>;
  readonly holdoutDir?: string;
  readonly intentDbPath?: string;
  readonly repoRoot: string;
  readonly rollouts?: number;
  readonly suiteSlug: string;
  readonly verifyTask: (
    cwd: string,
    task: BenchmarkTaskSpec
  ) => Promise<{ readonly ok: boolean; readonly output?: string }>;
}): Promise<FactoryBenchReport> => {
  const factoryDir = resolve(options.factoryDir);
  const repoRoot = resolve(options.repoRoot);
  const rollouts = options.rollouts ?? 1;
  if (
    !Number.isSafeInteger(rollouts) ||
    rollouts < 1 ||
    typeof options.verifyTask !== "function"
  ) {
    throw new Error(
      "Expected a positive rollout count and an independent verifier"
    );
  }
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
    assertPinnedRefs(repoRoot, suite);
    for (const cfg of suite.configurations) {
      const [selection] = cfg.workers;
      if (!selection) {
        throw new Error("Missing benchmark worker");
      }
      const { worker, model: modelId, ...optionsForWorker } = selection;
      const settings = { modelId, ...optionsForWorker };
      for (const task of suite.tasks) {
        const baseSha = task.startingRefSha;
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

          try {
            const prompt = `${task.title}\n\n${task.prompt}\n\nSuccess criteria:\n${task.successCriteria}`;
            const runOut = await harness.executeStage({
              attempt: rolloutIdx,
              headSha: baseSha,
              ...settings,
              prompt,
              repoRoot: cwd,
              scopeWorker: "foreman",
              stage: suite.stage,
              taskId: opaqueId,
              worker,
            });
            const candidateSha = runGitSync(cwd, [
              "rev-parse",
              "HEAD",
            ]).stdout.trim();
            const graded = await options
              .verifyTask(cwd, task)
              .catch((error: unknown) => ({
                ok: false,
                output: String(error),
              }));
            const patch = runGitSync(cwd, ["diff", baseSha, candidateSha]);
            const status = runGitSync(cwd, ["status", "--porcelain"]);
            const unchanged =
              runGitSync(cwd, ["rev-parse", "HEAD"]).stdout.trim() ===
              candidateSha;
            const worldCheck =
              unchanged &&
              status.ok &&
              !status.stdout.trim() &&
              candidateSha !== baseSha &&
              patch.ok &&
              patch.stdout.trim() &&
              runGitSync(cwd, [
                "merge-base",
                "--is-ancestor",
                baseSha,
                candidateSha,
              ]).ok
                ? graded
                : {
                    ok: false,
                    output: "No clean, changed descendant of the pinned commit",
                  };
            const rolloutOk =
              runOut.ok && runOut.exitCode === 0 && worldCheck.ok;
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
              gitDiff: patch.stdout,
              gitStatus: "",
              goal: task.prompt,
              headSha: candidateSha,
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
                  headSha: candidateSha,
                  ...settings,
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
            const tokens =
              runOut.totalTokens !== undefined &&
              Number.isSafeInteger(runOut.totalTokens) &&
              runOut.totalTokens >= 0
                ? runOut.totalTokens
                : null;
            const ok = acceptRollout(
              rolloutOk,
              worldCheck.ok,
              scores.length > 0 && scores.every((s) => s.passed)
            );
            results.push({
              candidateSha,
              evaluatorSha: options.evaluatorSha ?? null,
              acceptanceDigest: options.acceptanceDigests?.[task.slug] ?? null,
              promptBytes: Buffer.byteLength(prompt),
              configName: cfg.name,
              durationMs,
              ...settings,
              ok,
              baseSha,
              ...(ok
                ? {}
                : {
                    counterexample: (worldCheck.ok
                      ? (scores.find((s) => !s.passed)?.rationale ??
                        runOut.output)
                      : (worldCheck.output ?? "Behavioral check rejected")
                    ).slice(-2000),
                  }),
              outputPreview: runOut.output.slice(0, 400),
              rolloutIndex: rolloutIdx,
              scores,
              stage: suite.stage,
              taskSlug: task.slug,
              tokens,
              verifiedByWorld: worldCheck.ok,
            });
          } finally {
            runGitSync(repoRoot, ["worktree", "remove", "--force", wtPath]);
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
      const missingUsage = cfgRuns.filter((r) => r.tokens === null).length;
      const totalTokens = cfgRuns.reduce((a, r) => a + (r.tokens ?? 0), 0);
      const avgTokens = missingUsage
        ? null
        : Math.round(totalTokens / cfgRuns.length);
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
        missingUsage,
        recoveredTasks: passAtKCount - passAt1Count,
        tokensPerVerifiedTask:
          missingUsage || !passAtKCount ? null : totalTokens / passAtKCount,
        millisecondsPerVerifiedTask: passAtKCount
          ? cfgRuns.reduce((a, r) => a + r.durationMs, 0) / passAtKCount
          : null,
        configName: cfg.name,
        passAt1: uniqueTaskCount > 0 ? passAt1Count / uniqueTaskCount : 0,
        passAtK: uniqueTaskCount > 0 ? passAtKCount / uniqueTaskCount : 0,
        passedRollouts: passedTasks,
        passedTasks: passAtKCount,
        passPowK: uniqueTaskCount > 0 ? passPowKCount / uniqueTaskCount : 0,
        passRate: cfgRuns.length > 0 ? passedTasks / cfgRuns.length : 0,
        rollouts,
        totalRollouts: cfgRuns.length,
        totalTasks: uniqueTaskCount,
      };
    })
    .sort(
      (a, b) =>
        b.passPowK - a.passPowK ||
        b.passRate - a.passRate ||
        b.avgScore - a.avgScore ||
        (a.avgTokens ?? Number.POSITIVE_INFINITY) -
          (b.avgTokens ?? Number.POSITIVE_INFINITY) ||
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
    summaryByConfig,
    samples: results.map(
      ({
        baseSha,
        candidateSha,
        evaluatorSha,
        acceptanceDigest,
        promptBytes,
        provider,
        modelId,
        reasoningLevel,
        configName,
        durationMs,
        ok,
        rolloutIndex,
        taskSlug,
        tokens,
        verifiedByWorld,
      }) => ({
        baseSha,
        candidateSha,
        evaluatorSha,
        acceptanceDigest,
        promptBytes,
        provider,
        modelId,
        reasoningLevel,
        configName,
        durationMs,
        ok,
        rolloutIndex,
        taskSlug,
        tokens,
        verifiedByWorld,
      })
    ),
  });
  return report;
};
