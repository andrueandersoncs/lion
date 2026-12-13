/**
 * Local Open Factory Spec benchmark suite runner (`factory/benchmarks/<suite>/suite.yaml`).
 * Executes each (configuration, task) pair in an isolated temporary git worktree,
 * grades runs with applicable OFS scorers, cleans up worktrees, and ranks configurations.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  type BenchmarkRunOutcome,
  type FactoryBenchReport,
  reportBenchmark,
} from "./bench-report.ts";
import {
  engineeringPlan,
  engineeringPrompt,
  practiceIntents,
} from "./engineering.ts";
import { classifyChangeRisk, runGitSync } from "./factory-exec.ts";
import type { LiveFactoryTask } from "./factory-types.ts";
import {
  buildInitialFactoryTask,
  DEFAULT_MAX_AUTO_FILES,
} from "./factory-types.ts";
import { createAcpHarness, type WorkerHarness } from "./harness.ts";
import { type Experiment, hash, recordExperiment } from "./judgment.ts";
import { acceptRollout } from "./runtime-kernel.ts";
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
  readonly startingRefSha: string;
  readonly successCriteria: string;
  readonly targetPaths?: readonly string[];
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
    if (
      rawWorkers.length !== 1 ||
      !String(rawWorkers[0]?.worker ?? "").trim() ||
      !String(rawWorkers[0]?.model ?? "").trim()
    ) {
      throw new Error(
        "Each benchmark config requires exactly one worker and model"
      );
    }
    return {
      name: requireSegment(String(c.name ?? "")),
      workers: rawWorkers.map((w) => ({
        model: String(w.model ?? ""),
        worker: String(w.worker ?? "implementer"),
      })),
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
    const paths = t.targetPaths;
    if (
      paths !== undefined &&
      !(
        Array.isArray(paths) &&
        paths.every((p) => typeof p === "string" && p.trim())
      )
    ) {
      throw new Error(`Invalid benchmark targetPaths: ${slug}`);
    }
    return {
      ...(paths === undefined ? {} : { targetPaths: paths }),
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

/** Change exactly one discretionary increment. Required evidence stays in both arms. */
const ablation = async (input: {
  id: string;
  stage: string;
  task: BenchmarkTaskSpec;
  model: string;
  evaluator: string | undefined;
  test: string | undefined;
  intent: string | undefined;
  directory: string;
  holdout: boolean;
  index: number;
}) => {
  const { task, id, stage, model, evaluator, test, intent, holdout, index } =
    input;
  if (!(evaluator && test && model)) {
    throw new Error("Ablation requires a pinned model, evaluator and test");
  }
  const subject = buildInitialFactoryTask({
    input: {
      title: task.title,
      goal: task.prompt,
      ...(task.targetPaths ? { targetPaths: task.targetPaths } : {}),
    },
    id: task.slug,
    baseSha: evaluator,
    branch: null,
    worktreePath: null,
  });
  subject.riskTier = classifyChangeRisk(
    task.targetPaths ?? [],
    DEFAULT_MAX_AUTO_FILES
  );
  const directives = await practiceIntents(intent);
  const plan = engineeringPlan(stage, subject, intent, {
    model,
    directory: input.directory,
    directives,
  });
  const target = plan.decisions.find((d) => d.id === id);
  // A suspension changes live work. Allow explicit replication where the original plan selected it.
  if (
    !(
      target &&
      (target.mandatory ||
        target.extra ||
        engineeringPlan(stage, subject, intent, {
          model,
          directives,
        }).best.ids.includes(id))
    )
  ) {
    throw new Error(
      "Expected a required practice or selected optional check in the benchmark stage"
    );
  }
  const first = (index + Number(holdout)) % 2 === 0 ? "control" : "method";
  const arms: Partial<Record<"control" | "method", Experiment["method"]>> = {};
  const trees = new Set<string>();
  const variant = (n: number) =>
    n === 0 ? first : first === "control" ? "method" : "control";
  return {
    variant,
    prompt: (n: number) =>
      engineeringPrompt(stage, subject, intent, {
        ...plan,
        decisions: plan.decisions.map((d) => {
          const extra =
            (d.id === id && variant(n) === "method") ||
            (!d.mandatory && target.prerequisites.includes(d.id));
          return { ...d, depth: Number(d.mandatory) + Number(extra), extra };
        }),
      }),
    observe: (n: number, arm: Experiment["method"], cwd: string) => {
      const tree = runGitSync(cwd, ["rev-parse", `${arm.candidate}^{tree}`]);
      if (tree.ok && tree.stdout.trim()) {
        trees.add(tree.stdout.trim());
      }
      arms[variant(n)] = arm;
    },
    pair: (): Experiment => {
      if (!(arms.control && arms.method)) {
        throw new Error("Incomplete ablation");
      }
      return {
        epoch: plan.epoch,
        basis: plan.basis,
        subject: hash(task.prompt),
        test,
        id,
        features: target.features,
        mandatory: target.mandatory,
        predicted: target.extra,
        base: task.startingRefSha,
        split: holdout ? "holdout" : "train",
        first,
        control: {
          ...arms.control,
          completed: arms.control.completed && trees.size === 2,
        },
        method: {
          ...arms.method,
          completed: arms.method.completed && trees.size === 2,
        },
      };
    },
  };
};

/** Executes a local OFS benchmark suite across all configurations, tasks, and k rollouts in isolated worktrees. */
export const runFactoryBenchmarkSuite = async (options: {
  readonly factoryDir: string;
  readonly harness?: WorkerHarness;
  readonly ablate?: string;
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
  ) => Promise<{
    readonly ok: boolean;
    readonly output?: string;
    readonly failedAssertions?: number;
  }>;
}): Promise<FactoryBenchReport> => {
  const factoryDir = resolve(options.factoryDir);
  const repoRoot = resolve(options.repoRoot);
  const rollouts = options.rollouts ?? 1;
  if (options.ablate !== undefined && rollouts !== 1) {
    throw new Error("Ablation uses a single matched pair per case");
  }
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
  const pairs: Experiment[] = [];
  const tmpBase = mkdtempSync(join(tmpdir(), "lion-factory-bench-"));

  try {
    assertPinnedRefs(repoRoot, suite);
    for (const cfg of suite.configurations) {
      for (const [index, task] of suite.tasks.entries()) {
        const workerOverride = cfg.workers[0];
        const worker = workerOverride?.worker ?? "implementer";
        const modelId =
          workerOverride !== undefined && workerOverride.model.length > 0
            ? workerOverride.model
            : undefined;
        const baseSha = task.startingRefSha;
        const trial =
          options.ablate === undefined
            ? undefined
            : await ablation({
                id: options.ablate,
                directory: join(repoRoot, ".lion/factory"),
                task,
                index,
                stage: suite.stage,
                model: modelId ?? "",
                evaluator: options.evaluatorSha,
                test: options.acceptanceDigests?.[task.slug],
                intent: options.intentDbPath,
                holdout: Boolean(options.holdoutDir?.trim()),
              });
        for (
          let rolloutIdx = 0;
          rolloutIdx < (trial ? 2 : rollouts);
          rolloutIdx += 1
        ) {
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
            const request = `${task.title}\n\n${task.prompt}\n\nSuccess criteria:\n${task.successCriteria}`;
            const prompt = trial
              ? `${request}\n\nWork only in this isolated checkout. Verify your change, then stage and commit it locally. Do not push.\n\n${trial.prompt(rolloutIdx)}`
              : request;
            const runOut = await harness.executeStage({
              attempt: trial ? 0 : rolloutIdx,
              headSha: baseSha,
              ...(modelId === undefined ? {} : { modelId }),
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
              .catch((error: unknown) => {
                return { ok: false, output: String(error) };
              });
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
              ...buildInitialFactoryTask({
                id: opaqueId,
                baseSha,
                branch: null,
                worktreePath: cwd,
                input: { title: task.title, goal: task.prompt },
              }),
              gitDiff: patch.stdout,
              headSha: candidateSha,
              revision: 1,
              stage: suite.stage,
              stageRuns: [
                {
                  durationMs,
                  executionMode: runOut.executionMode,
                  exitCode: runOut.exitCode,
                  finishedAt: nowIso,
                  headSha: candidateSha,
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
              createdAt: nowIso,
              updatedAt: nowIso,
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
            trial?.observe(
              rolloutIdx,
              {
                candidate: candidateSha,
                prompt: hash(prompt),
                bytes: Buffer.byteLength(prompt),
                passed: ok,
                completed:
                  (worldCheck.ok ||
                    ("failedAssertions" in worldCheck &&
                      typeof worldCheck.failedAssertions === "number" &&
                      Number.isSafeInteger(worldCheck.failedAssertions) &&
                      worldCheck.failedAssertions > 0)) &&
                  runOut.ok &&
                  runOut.exitCode === 0 &&
                  runOut.modelId === modelId &&
                  !runOut.faultKind,
                ms: durationMs,
                tokens: tokens === 0 ? null : tokens,
              },
              cwd
            );
            results.push({
              candidateSha,
              evaluatorSha: options.evaluatorSha ?? null,
              acceptanceDigest: options.acceptanceDigests?.[task.slug] ?? null,
              promptBytes: Buffer.byteLength(prompt),
              configName: trial
                ? `${cfg.name}-${trial.variant(rolloutIdx)}`
                : cfg.name,
              durationMs,
              ...(modelId === undefined ? {} : { modelId }),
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
              rolloutIndex: trial ? 0 : rolloutIdx,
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
        if (trial) {
          pairs.push(trial.pair());
        }
      }
    }
  } finally {
    rmSync(tmpBase, { force: true, recursive: true });
  }

  for (const pair of pairs) {
    recordExperiment(join(repoRoot, ".lion/factory"), pair);
  }
  return reportBenchmark(
    suite,
    results,
    startedAt,
    repoRoot,
    rollouts,
    options.ablate
  );
};
