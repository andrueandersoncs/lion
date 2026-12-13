import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { vi } from "vitest";
import { freezeAcceptance } from "../acceptance.ts";
import { measuredOutcome, reportBenchmark } from "../bench-report.ts";
import { runFactoryCli } from "../cli.ts";
import {
  engineeringPlan,
  engineeringPrompt,
  practiceIntents,
  recordEngineering,
} from "../engineering.ts";
import { buildInitialFactoryTask } from "../factory-types.ts";
import type { StageRunRequest } from "../harness.ts";
import {
  buildSanitizedGitEnv,
  createFactoryOrchestrator,
  createFactoryScheduler,
  createMockHarness,
  deterministicSampleBucket,
  evaluateApplicableScorers,
  type LiveFactoryTask,
  loadBenchmarkSuite,
  loadFactoryScorers,
  runFactoryBenchmarkSuite,
  runLocalHealthScout,
  shouldSampleScorer,
} from "../index.ts";
import { hash, readExperiments } from "../judgment.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const FACTORY_DIR = join(REPO_ROOT, "factory");
const INTENT_DB_PATH = join(FACTORY_DIR, "intent", "intent-db.json");

const commitSample = (
  cwd: string | undefined,
  content = "verified sample",
  message = "implement sample"
) => {
  if (!cwd) {
    throw new Error("Missing isolated worktree");
  }
  writeFileSync(join(cwd, "solution.txt"), content);
  for (const args of [
    ["add", "solution.txt"],
    ["commit", "-qm", message],
  ]) {
    const result = spawnSync("git", args, {
      cwd,
      encoding: "utf8",
      env: buildSanitizedGitEnv(),
    });
    if (result.status !== 0) {
      throw new Error(result.stderr);
    }
  }
};
const initTempRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "lion-factory-bench-test-"));
  const run = (args: readonly string[]) => {
    const r = spawnSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: buildSanitizedGitEnv(),
    });
    if (r.status !== 0) {
      throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
    }
  };
  run(["init", "-b", "main"]);
  run(["config", "user.email", "bench-test@lion.local"]);
  run(["config", "user.name", "Lion Bench Test"]);
  writeFileSync(join(dir, "README.md"), "# bench repo\n", "utf8");
  run(["add", "README.md"]);
  run(["commit", "-m", "init"]);
  return dir;
};

describe("Live OFS scorers and local benchmark suite runner", () => {
  it.prop(
    "shouldSampleScorer is deterministic, bounded, and monotonic in samplingRate",
    {
      rateA: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 100, minimum: 0 }))
      ),
      rateB: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 100, minimum: 0 }))
      ),
      slug: Arbitrary.schema(
        Schema.Literals(["intent-alignment", "stage-evidence"])
      ),
      stage: Arbitrary.schema(
        Schema.Literals(["implement", "review", "verify", "task"])
      ),
      taskId: Arbitrary.schema(
        Schema.Literals(["task-001", "task-002", "task-003", "task-004"])
      ),
    },
    ({ rateA, rateB, slug, stage, taskId }) => {
      const b1 = deterministicSampleBucket(taskId, slug, stage);
      const b2 = deterministicSampleBucket(taskId, slug, stage);
      expect(b1).toBe(b2);
      expect(b1).toBeGreaterThanOrEqual(0);
      expect(b1).toBeLessThan(100);

      expect(shouldSampleScorer(0, taskId, slug, stage)).toBe(false);
      expect(shouldSampleScorer(100, taskId, slug, stage)).toBe(true);

      const low = Math.min(rateA, rateB);
      const high = Math.max(rateA, rateB);
      if (shouldSampleScorer(low, taskId, slug, stage)) {
        expect(shouldSampleScorer(high, taskId, slug, stage)).toBe(true);
      }
    }
  );

  it.effect(
    "loads and evaluates repository OFS scorers for stage and task completion",
    () =>
      Effect.promise(async () => {
        const scorers = loadFactoryScorers(FACTORY_DIR);
        expect(scorers.map((s) => s.slug)).toEqual([
          "intent-alignment",
          "stage-evidence",
        ]);

        const now = new Date().toISOString();
        const sha = "a".repeat(40);
        const task: LiveFactoryTask = {
          activeStageRunning: false,
          autoRunning: false,
          baseSha: sha,
          branch: "factory/task-score",
          createdAt: now,
          envelopeHash: null,
          gate: null,
          gitDiff: "",
          gitStatus: "",
          goal: "Verify scorer evaluation",
          headSha: sha,
          id: "task-score",
          mergeAuthorized: false,
          mergedAt: null,
          mergedSha: null,
          proposedActs: [],
          revision: 1,
          stage: "implement",
          stageRuns: [
            {
              executionMode: "child_run",
              exitCode: 0,
              finishedAt: now,
              headSha: sha,
              ok: true,
              output: "ok",
              promptPreview: "",
              stage: "implement",
              startedAt: now,
              worker: "implementer",
            },
          ],
          status: "completed",
          title: "Scorer test task",
          traceReport: null,
          updatedAt: now,
          worktreePath: null,
        };

        const stageScores = await evaluateApplicableScorers({
          factoryDir: FACTORY_DIR,
          intentDbPath: INTENT_DB_PATH,
          isTaskComplete: false,
          stage: "implement",
          task,
          worker: "implementer",
        });
        expect(stageScores.length).toBe(1);
        expect(stageScores[0]?.slug).toBe("stage-evidence");
        expect(stageScores[0]?.passed).toBe(true);
        expect(stageScores[0]?.score).toBe(1);

        const taskScores = await evaluateApplicableScorers({
          factoryDir: FACTORY_DIR,
          intentDbPath: INTENT_DB_PATH,
          isTaskComplete: true,
          stage: "handoff",
          task,
        });
        expect(taskScores.length).toBe(1);
        expect(taskScores[0]?.slug).toBe("intent-alignment");
        expect(taskScores[0]?.label).toBe("aligned");
        expect(taskScores[0]?.passed).toBe(true);
      })
  );

  it.effect.prop(
    "an existing pin ignores a broken fallback bundle and a clean empty commit earns zero credit",
    { dirty: Schema.Boolean },
    ({ dirty }) =>
      Effect.promise(async () => {
        const tempRepo = initTempRepo();
        const git = (cwd: string, ...args: string[]) =>
          execFileSync("git", args, {
            cwd,
            env: buildSanitizedGitEnv(),
            encoding: "utf8",
            stdio: "pipe",
          }).trim();
        try {
          const fixtures = join(tempRepo, "factory");
          cpSync(FACTORY_DIR, fixtures, { recursive: true });
          const suite = join(fixtures, "benchmarks/lion-factory-bench");
          const pin = git(tempRepo, "rev-parse", "HEAD");
          mkdirSync(join(suite, "controls"), { recursive: true });
          writeFileSync(
            join(suite, "controls", `${pin}.bundle`),
            "invalid bundle"
          );
          for (const name of readdirSync(join(suite, "tasks"))) {
            const path = join(suite, "tasks", name);
            writeFileSync(
              path,
              readFileSync(path, "utf8").replace(/@[0-9a-f]{40}/, `@${pin}`)
            );
          }
          const report = await runFactoryBenchmarkSuite({
            factoryDir: fixtures,
            repoRoot: tempRepo,
            suiteSlug: "lion-factory-bench",
            verifyTask: async () => ({ ok: true }),
            harness: createMockHarness((req) => {
              if (!req.repoRoot) {
                throw new Error("Missing worktree");
              }
              git(
                req.repoRoot,
                "commit",
                "--allow-empty",
                "-qm",
                "no solution"
              );
              if (dirty && req.modelId === "gemini-4-neon-high") {
                writeFileSync(join(req.repoRoot, "attempt"), "uncommitted");
              }
              return { ok: true, output: "success" };
            }),
          });
          expect(report.results.map((r) => r.verifiedByWorld)).toEqual([
            false,
            false,
            false,
            false,
            false,
            false,
          ]);
        } finally {
          rmSync(tempRepo, { recursive: true, force: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
  it.effect(
    "runs lion-factory-bench across model configs in isolated worktrees and ranks configurations",
    () =>
      Effect.promise(async () => {
        const suite = loadBenchmarkSuite(FACTORY_DIR, "lion-factory-bench");
        expect(suite.configurations.map((c) => c.name)).toEqual([
          "neon-high",
          "carbon-medium",
          "astra-xhigh",
        ]);
        expect(suite.tasks.length).toBe(2);

        const tempRepo = initTempRepo();
        try {
          const harness = createMockHarness((req) => {
            expect(req.provider).toBe(
              req.modelId === "gpt-6.3-astra" ? "codex" : "antigravity"
            );
            commitSample(req.repoRoot);
            return {
              capturedIntentExcerpts: [],
              executionMode: "child_run",
              exitCode: req.modelId === "gemini-4-neon-high" ? 0 : 1,
              nextHeadSha: req.headSha,
              ok: req.modelId === "gemini-4-neon-high",
              totalTokens: req.provider === "codex" ? 200 : 100,
              output: `model=${req.modelId ?? "default"}`,
            };
          });
          const fixtures = join(tempRepo, "factory");
          cpSync(FACTORY_DIR, fixtures, { recursive: true });
          const taskDir = join(fixtures, "benchmarks/lion-factory-bench/tasks");
          const pin = spawnSync("git", ["rev-parse", "HEAD"], {
            cwd: tempRepo,
            encoding: "utf8",
            env: buildSanitizedGitEnv(),
          }).stdout.trim();
          for (const name of readdirSync(taskDir)) {
            const path = join(taskDir, name);
            writeFileSync(
              path,
              readFileSync(path, "utf8").replace(/@[0-9a-f]{40}/, `@${pin}`)
            );
          }
          const report = await runFactoryBenchmarkSuite({
            factoryDir: fixtures,
            verifyTask: async () => ({ ok: true }),
            harness,
            intentDbPath: INTENT_DB_PATH,
            repoRoot: tempRepo,
            suiteSlug: "lion-factory-bench",
          });
          expect(report.results.length).toBe(6);
          expect(
            report.results
              .filter((r) => r.provider === "codex")
              .map((r) => [r.configName, r.modelId, r.reasoningLevel])
          ).toEqual(
            new Array(2).fill(["astra-xhigh", "gpt-6.3-astra", "xhigh"])
          );
          expect(report.summaryByConfig[0]?.configName).toBe("neon-high");
          expect(report.summaryByConfig[0]?.passRate).toBe(1);
          expect(report.summaryByConfig[0]?.avgScore).toBe(1);
          expect(report.summaryByConfig[1]?.configName).toBe("carbon-medium");
          expect(report.summaryByConfig[1]?.passRate).toBe(0);
          expect(report.summaryByConfig[1]?.avgScore).toBe(0);
          expect(report.summaryByConfig[2]).toMatchObject({
            configName: "astra-xhigh",
            avgScore: 0,
            passRate: 0,
          });
        } finally {
          rmSync(tempRepo, { force: true, recursive: true });
        }
      })
  );

  it.effect(
    "runLocalHealthScout verifies clean repo health and deduplicates custom findings via scheduler",
    () =>
      Effect.promise(async () => {
        const cleanReport = await runLocalHealthScout({
          enqueue: false,
          factoryDir: FACTORY_DIR,
          intentDbPath: INTENT_DB_PATH,
        });
        expect(cleanReport.healthy).toBe(true);
        expect(cleanReport.findings).toEqual([]);

        const tempRepo = initTempRepo();
        const runtimeDir = join(tempRepo, ".lion", "factory");
        try {
          const orch = createFactoryOrchestrator({
            autonomyMode: "manual",
            factoryDir: FACTORY_DIR,
            repoRoot: tempRepo,
            runtimeDir,
          });
          const sched = createFactoryScheduler({
            autoStart: false,
            cooldownMs: 60_000,
            factoryDir: FACTORY_DIR,
            orchestrator: orch,
            stateFile: join(runtimeDir, "scheduler-state.json"),
          });
          const detector = () =>
            Promise.resolve([
              {
                findingKey: "variants:dead-rule:demo",
                goal: "Remove dead rule",
                severity: "medium" as const,
                source: "custom" as const,
                title: "Clean up dead rule",
              },
            ]);
          const t0 = new Date(Date.UTC(2026, 11, 14, 12, 0, 0));
          const r1 = await runLocalHealthScout({
            autoStart: false,
            detectors: [detector],
            factoryDir: FACTORY_DIR,
            intentDbPath: INTENT_DB_PATH,
            now: t0,
            scheduler: sched,
          });
          expect(r1.healthy).toBe(false);
          expect(r1.enqueuedTaskIds.length).toBe(1);
          expect(r1.deduplicatedCount).toBe(0);

          const r2 = await runLocalHealthScout({
            autoStart: false,
            detectors: [detector],
            factoryDir: FACTORY_DIR,
            intentDbPath: INTENT_DB_PATH,
            now: new Date(t0.getTime() + 5000),
            scheduler: sched,
          });
          expect(r2.enqueuedTaskIds.length).toBe(0);
          expect(r2.deduplicatedCount).toBe(1);
          orch.dispose();
        } finally {
          rmSync(tempRepo, { force: true, recursive: true });
        }
      })
  );
});

it.effect.prop(
  "counterbalances isolated arms, grades committed behavior, and carries blind replication into a new prompt",
  { seed: Schema.Int },
  ({ seed }) =>
    Effect.promise(async () => {
      const repoRoot = initTempRepo();
      const holdoutDir = mkdtempSync(join(tmpdir(), "lion-private-"));
      const directory = join(repoRoot, ".lion/factory");
      try {
        const factoryDir = join(repoRoot, "factory");
        cpSync(FACTORY_DIR, factoryDir, { recursive: true });
        const pin = execFileSync("git", ["rev-parse", "HEAD"], {
          cwd: repoRoot,
          env: buildSanitizedGitEnv(),
          encoding: "utf8",
        }).trim();
        const model = "fixed";
        const goal = "edit";
        const task = buildInitialFactoryTask({
          input: { title: "edit", goal },
          id: "live",
          branch: null,
          worktreePath: null,
          baseSha: pin,
        });
        const plan = () =>
          engineeringPlan("implement", task, undefined, { directory, model });
        const before = plan();
        expect(before.best.ids).toEqual([]);
        for (const held of [false, true]) {
          const suite = join(
            held ? holdoutDir : join(factoryDir, "benchmarks"),
            "check"
          );
          mkdirSync(join(suite, "tasks"), { recursive: true });
          writeFileSync(
            join(suite, "suite.yaml"),
            "name: demo\nstage: implement\nconfigurations:\n  - name: config\n    workers:\n      - worker: implementer\n        model: fixed\ntasks:\n  - check\n"
          );
          writeFileSync(
            join(suite, "tasks/check.yaml"),
            `title: edit\nprompt: edit sample ${seed} ${held}\nsuccessCriteria: sample updated\nstartingRepoRefs:\n  - local:demo@${pin}\n`
          );
          const requests: boolean[] = [];
          const report = await runFactoryBenchmarkSuite({
            factoryDir,
            repoRoot,
            suiteSlug: "check",
            evaluatorSha: pin,
            ablate: "property",
            acceptanceDigests: { check: hash(["grader", held]) },
            ...(held ? { holdoutDir } : {}),
            harness: {
              executeStage: (req) => {
                expect(req.prompt).toContain("- property");
                const enhanced = req.prompt.includes("Run red on the control");
                requests.push(enhanced);
                expect(req.prompt).toContain("stage and commit");
                commitSample(
                  req.repoRoot,
                  enhanced ? "verified sample" : "wrong answer"
                );
                return Promise.resolve({
                  ok: true,
                  exitCode: 0,
                  modelId: model,
                  provider: "antigravity" as const,
                  output: "done",
                  totalTokens: 100,
                  executionMode: "child_run",
                  capturedIntentExcerpts: [],
                  nextHeadSha: req.headSha,
                });
              },
            },
            verifyTask: (cwd) => {
              const ok =
                readFileSync(join(cwd, "solution.txt"), "utf8") ===
                "verified sample";
              return Promise.resolve({ ok, failedAssertions: ok ? 0 : 1 });
            },
          });
          expect(requests).toEqual([held, !held]);
          expect(report.results.map((x) => x.ok)).toEqual(requests);
          expect(report.summaryByConfig.map((c) => c.configName)).toEqual([
            "config-method",
            "config-control",
          ]);
          expect(plan().best.ids).toEqual(held ? ["property"] : []);
        }
        const learned = plan();
        expect(
          engineeringPrompt("implement", task, undefined, learned)
        ).toContain("Run red on the control");
        expect(learned.evidence).toHaveLength(2);
        const scout = await recordEngineering(directory, []);
        expect(scout.predictions.map((p) => p.verdict)).toEqual([
          "underuse",
          "underuse",
        ]);
      } finally {
        rmSync(repoRoot, { recursive: true, force: true });
        rmSync(holdoutDir, { recursive: true, force: true });
      }
    }),
  { arbitrary: { runs: 2 } }
);

it.prop(
  "rejects measurements from another provider or reasoning setting",
  { seed: Schema.Int },
  ({ seed }) => {
    const settings = {
      modelId: String(seed),
      provider: "codex" as const,
      reasoningLevel: "high",
    };
    const run = {
      ...settings,
      ok: true,
      exitCode: 0,
      capturedIntentExcerpts: [],
      executionMode: "child_run" as const,
      nextHeadSha: "sha",
      output: "done",
    };
    const grade = { ok: true };
    expect(measuredOutcome(run, settings, grade)).toBe(true);
    const { provider: _, ...unconfirmed } = run;
    expect(
      measuredOutcome(
        unconfirmed,
        { ...settings, provider: "antigravity" },
        grade
      )
    ).toBe(false);
    expect(
      measuredOutcome({ ...run, provider: "antigravity" }, settings, grade)
    ).toBe(false);
    expect(
      measuredOutcome({ ...run, reasoningLevel: "low" }, settings, grade)
    ).toBe(false);
  }
);
it.prop(
  "separates first-attempt passes from recoveries and never averages missing usage",
  { n: Schema.Int },
  ({ n }) => {
    const root = mkdtempSync(join(tmpdir(), "lion-report-"));
    try {
      const row = {
        acceptanceDigest: null,
        baseSha: "base",
        candidateSha: "candidate",
        configName: "c",
        durationMs: 10,
        evaluatorSha: null,
        outputPreview: "",
        promptBytes: 42,
        stage: "implement",
        tokens: 10,
        verifiedByWorld: true,
        scores: [],
      };
      const tasks = ["a", "b", "c"].map((slug) => ({
        slug,
        prompt: String(n),
        title: slug,
        startingRefSha: "base",
        successCriteria: "pass",
      }));
      const suite = {
        name: "suite",
        description: "",
        slug: "suite",
        stage: "implement",
        configurations: [{ name: "c", workers: [] }],
        tasks,
      };
      const samples = tasks.flatMap(({ slug }) =>
        [0, 1].map((i) => ({
          ...row,
          taskSlug: slug,
          rolloutIndex: i,
          ok: i === 1 && slug === "a",
          tokens: i === 0 && slug === "b" ? null : 10,
        }))
      );
      expect(
        reportBenchmark(suite, samples, "start", root, 2).summaryByConfig[0]
      ).toMatchObject({
        avgScore: 0,
        missingUsage: 1,
        avgTokens: null,
        tokensPerVerifiedTask: null,
        passAt1: 0,
        passAtK: 1 / 3,
        recoveredTasks: 1,
        passPowK: 0,
        passRate: 1 / 6,
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  { arbitrary: { runs: 3 } }
);

it.effect.prop(
  "rejects unknown benchmark modes, missing arguments and extras before dispatch",
  { n: Schema.Int },
  ({ n }) =>
    Effect.promise(async () => {
      const prefix = ["bench", `missing-${n}`];
      for (const args of [
        ["--dry-run"],
        ["--execute"],
        ["--ablate", "property"],
      ]) {
        await expect(runFactoryCli([...prefix, ...args])).rejects.toThrow(
          "Benchmark suite manifest not found"
        );
        expect(await runFactoryCli([...prefix, ...args, "extra"])).toBe(2);
      }
      for (const args of [
        ["--ablate"],
        ["--ablate", " "],
        ["--other"],
        ["--other", "property"],
      ]) {
        expect(await runFactoryCli([...prefix, ...args])).toBe(2);
      }
    }),
  { arbitrary: { runs: 2 } }
);

it.effect.prop(
  "opens an intent database only when a practice snapshot exists",
  { n: Schema.Int },
  ({ n }) =>
    Effect.promise(async () => {
      const root = mkdtempSync(join(tmpdir(), "intent-snapshot-"));
      const file = join(root, `intent-${n}.json`);
      const intentDb = await import("../intent-db.ts");
      const open = vi.spyOn(intentDb, "openIntentDatabase");
      try {
        expect(await practiceIntents(file)).toEqual([]);
        expect(open).not.toHaveBeenCalled();
        cpSync(INTENT_DB_PATH, file);
        await practiceIntents(file);
        expect(open).toHaveBeenCalledExactlyOnceWith(file);
      } finally {
        open.mockRestore();
        rmSync(root, { recursive: true, force: true });
      }
    }),
  { arbitrary: { runs: 2 } }
);

it.effect.prop(
  "requires valid pins and a known treatment before running and treats incomplete grading as unknown",
  { seed: Schema.Int },
  ({ seed }) =>
    Effect.promise(async () => {
      const repoRoot = initTempRepo();
      try {
        const pin = execFileSync("git", ["rev-parse", "HEAD"], {
          cwd: repoRoot,
          env: buildSanitizedGitEnv(),
          encoding: "utf8",
        }).trim();
        const factoryDir = join(repoRoot, "factory");
        cpSync(FACTORY_DIR, factoryDir, { recursive: true });
        const suite = join(factoryDir, "benchmarks", "probe");
        mkdirSync(join(suite, "tasks"), { recursive: true });
        writeFileSync(
          join(suite, "suite.yaml"),
          "name: probe\nstage: implement\nconfigurations:\n  - name: run\n    workers:\n      - worker: implementer\n        model: fixed\ntasks:\n  - check\n"
        );
        writeFileSync(
          join(suite, "tasks/check.yaml"),
          `title: edit\nprompt: edit ${seed}\nsuccessCriteria: sample updated\nstartingRepoRefs:\n  - local:demo@${pin}\n`
        );
        const shared = {
          factoryDir,
          repoRoot,
          suiteSlug: "probe",
          evaluatorSha: pin,
          ablate: "property",
          acceptanceDigests: { check: hash(seed) },
          verifyTask: async () => ({ ok: false, output: "no report" }),
        };
        const manifest = join(suite, "suite.yaml");
        const originalSuite = readFileSync(manifest, "utf8");
        const elapsed = 1000 + Math.abs(seed);
        const idle = elapsed - 1;
        for (const malformed of ["0", "-1", "false", "0.5", "null"]) {
          writeFileSync(manifest, `${originalSuite}timeoutMs: ${malformed}\n`);
          expect(() => loadBenchmarkSuite(factoryDir, "probe")).toThrow(
            "timeoutMs"
          );
        }
        writeFileSync(
          manifest,
          `${originalSuite}timeoutMs: ${elapsed}\nidleTimeoutMs: ${idle}\n`
        );
        let dispatches = 0;
        let sameTree = false;
        const harness = {
          executeStage: (req: StageRunRequest) => {
            expect(req.timeoutMs).toBe(elapsed);
            expect(req.idleTimeoutMs).toBe(idle);
            dispatches++;
            commitSample(
              req.repoRoot,
              sameTree ? "same" : String(dispatches),
              `sample ${dispatches}`
            );
            return Promise.resolve({
              modelId: "fixed",
              provider: "antigravity" as const,
              totalTokens: 100,
              output: "done",
              ok: true,
              executionMode: "child_run" as const,
              capturedIntentExcerpts: [],
              nextHeadSha: req.headSha,
              exitCode: 0,
            });
          },
        };
        for (const override of [
          { evaluatorSha: "" },
          { acceptanceDigests: {} },
          { ablate: `absent-${seed}` },
        ]) {
          await expect(
            runFactoryBenchmarkSuite({ ...shared, harness, ...override })
          ).rejects.toThrow(/pinned model|required practice/);
        }
        expect(dispatches).toBe(0);
        await runFactoryBenchmarkSuite({ ...shared, harness });
        const [pair] = readExperiments(join(repoRoot, ".lion/factory"));
        expect(pair?.control.completed).toBe(false);
        expect(pair?.method.completed).toBe(false);
        const interrupted = await runFactoryBenchmarkSuite({
          ...shared,
          harness: {
            executeStage: async (req) => ({
              ...(await harness.executeStage(req)),
              stopReason: "idle_timeout",
            }),
          },
          verifyTask: async () => ({ ok: true }),
        });
        expect(interrupted.results.map((r) => [r.stopReason, r.ok])).toEqual([
          ["idle_timeout", false],
          ["idle_timeout", false],
        ]);
        const timedOut = readExperiments(join(repoRoot, ".lion/factory")).at(
          -1
        );
        expect(timedOut?.control.completed).toBe(false);
        expect(timedOut?.method.completed).toBe(false);
        sameTree = true;
        await runFactoryBenchmarkSuite({
          ...shared,
          harness,
          verifyTask: () =>
            Promise.resolve(
              dispatches % 2 === 0
                ? { ok: true }
                : { ok: false, failedAssertions: 1 }
            ),
        });
        const duplicate = readExperiments(join(repoRoot, ".lion/factory")).at(
          -1
        );
        expect(duplicate?.method.candidate).not.toBe(
          duplicate?.control.candidate
        );
        expect(duplicate?.method.completed && duplicate.control.completed).toBe(
          false
        );
        sameTree = false;
        const file = join(suite, "tasks/check.yaml");
        const original = readFileSync(file, "utf8");
        for (const invalid of ["string", "[42]", "[' ']"]) {
          writeFileSync(file, `${original}targetPaths: ${invalid}\n`);
          expect(() => loadBenchmarkSuite(factoryDir, "probe")).toThrow(
            "Invalid benchmark targetPaths"
          );
        }
        writeFileSync(
          file,
          `${original.replace("prompt: edit", "prompt: recursive")}targetPaths:\n  - lib/walk.ts\n`
        );
        const seen: boolean[] = [];
        await runFactoryBenchmarkSuite({
          ...shared,
          ablate: "structure",
          verifyTask: () =>
            Promise.resolve({
              ok: !seen.at(-1),
              failedAssertions: seen.at(-1) ? 1 : 0,
            }),
          harness: {
            executeStage: (req) => {
              seen.push(req.prompt.includes("- structure —"));
              return harness.executeStage(req);
            },
          },
        });
        expect(seen).toEqual([false, true]);
        const holdoutDir = join(repoRoot, "blind");
        cpSync(suite, join(holdoutDir, "probe"), { recursive: true });
        const blindFile = join(holdoutDir, "probe/tasks/check.yaml");
        writeFileSync(
          blindFile,
          readFileSync(file, "utf8").replace("recursive", "recursive blind")
        );
        await runFactoryBenchmarkSuite({
          ...shared,
          holdoutDir,
          ablate: "structure",
          acceptanceDigests: { check: hash([seed]) },
          harness,
          verifyTask: () => Promise.resolve({ ok: true }),
        });
        expect(
          readExperiments(join(repoRoot, ".lion/factory")).at(-1)?.predicted
        ).toBe(false);
        expect(
          readExperiments(join(repoRoot, ".lion/factory")).at(-1)
        ).toMatchObject({
          id: "structure",
          mandatory: false,
          features: ["recursion"],
        });
      } finally {
        rmSync(repoRoot, { recursive: true, force: true });
      }
    }),
  { arbitrary: { runs: 2 } }
);

it.prop(
  "detects reused acceptance source at a different path",
  { seed: Schema.Int },
  ({ seed }) => {
    const folder = mkdtempSync(join(tmpdir(), "lion-digest-"));
    try {
      const fixture = join(folder, `${seed}.test.ts`);
      const slug = "verify-ofs-dominators";
      const sha = execFileSync("git", ["rev-parse", "HEAD"], {
        env: buildSanitizedGitEnv(),
        encoding: "utf8",
      }).trim();
      const source = execFileSync(
        "git",
        ["show", `${sha}:packages/factory/src/tests/ofs-verifier.test.ts`],
        { env: buildSanitizedGitEnv() }
      );
      const original = freezeAcceptance(REPO_ROOT, sha, slug);
      writeFileSync(fixture, source);
      const other = freezeAcceptance(REPO_ROOT, sha, slug, fixture);
      expect(other.digest).not.toBe(original.digest);
      expect(other.sourceDigest).toMatch(/^[a-f0-9]{64}$/);
      expect(other.sourceDigest).toBe(original.sourceDigest);
      writeFileSync(fixture, `// independent ${seed}`);
      expect(
        freezeAcceptance(REPO_ROOT, sha, slug, fixture).sourceDigest
      ).not.toBe(original.sourceDigest);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  },
  { arbitrary: { runs: 2 } }
);
