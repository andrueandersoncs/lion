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

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const FACTORY_DIR = join(REPO_ROOT, "factory");
const INTENT_DB_PATH = join(FACTORY_DIR, "intent", "intent-db.json");

const commitSample = (cwd: string | undefined) => {
  if (!cwd) {
    throw new Error("Missing isolated worktree");
  }
  writeFileSync(join(cwd, "solution.txt"), "verified sample");
  for (const args of [
    ["add", "solution.txt"],
    ["commit", "-qm", "implement sample"],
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
