import { spawnSync } from "node:child_process";
import {
  cpSync,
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
import { loadOrCreateFactorySigningKey } from "../factory-exec.ts";
import { appendLongitudinalMetricRecord } from "../factory-metrics.ts";
import { createFactoryOrchestrator } from "../factory-orchestrator.ts";
import type { LiveFactoryTask } from "../factory-types.ts";
import {
  assembleStagePrompt,
  buildSanitizedGitEnv,
  buildWorkerEnv,
  canDispatchWithBudget,
  computePassPowK,
  createMockHarness,
  evaluateApplicableScorers,
  isProtectedPath,
  isTokenBudgetWarning,
  isTreeShaVerificationFresh,
  openFactoryRuntime,
  openIntentDatabase,
  parseFailClosedReviewVerdict,
  runFactoryBenchmarkSuite,
  selectAcpPermissionOptionForRole,
} from "../index.ts";
import { parseAutomationSchedules } from "../scheduler.ts";
import { createPersistentDeliveryStore } from "../studio-http.ts";
import { loadFactoryConfigSnapshot } from "../studio-snapshot.ts";
import { buildFactoryVm } from "../studio-ui-tabs-vm.ts";
import { executeLocalVerifiedMerge } from "../verified-merge.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const FACTORY_DIR = join(REPO_ROOT, "factory");
const REPO_INTENT_DB = join(FACTORY_DIR, "intent", "intent-db.json");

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
const initTempGitRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "lion-factory-psival-"));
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
  run(["config", "user.email", "factory-test@lion.local"]);
  run(["config", "user.name", "Lion Factory Test"]);
  writeFileSync(join(dir, "README.md"), "# temp repo\n", "utf8");
  run(["add", "README.md"]);
  run(["commit", "-m", "init"]);
  return dir;
};

describe("PSIVal-derived software factory hardening: fail-closed review, budgets, env isolation, Pass^k, and post-rebase verification", () => {
  it.prop(
    "parseFailClosedReviewVerdict never approves on failed stage, silence, or conflicting verdict",
    {
      hasApproved: Arbitrary.schema(Schema.Boolean),
      hasChanges: Arbitrary.schema(Schema.Boolean),
      prefix: Arbitrary.schema(
        Schema.Literals(["", "All checks passed.\n", "Blocked: mutant\n"])
      ),
      stageOk: Arbitrary.schema(Schema.Boolean),
    },
    ({ hasApproved, hasChanges, prefix, stageOk }) => {
      const lines: string[] = [prefix];
      if (hasApproved) {
        lines.push("VERDICT: APPROVED");
      }
      if (hasChanges) {
        lines.push("VERDICT: CHANGES_REQUESTED");
      }
      const actual = parseFailClosedReviewVerdict(stageOk, lines.join("\n"));
      const expected =
        stageOk && hasApproved && !hasChanges
          ? "approved"
          : "changes_requested";
      expect(actual).toBe(expected);
    }
  );

  it.prop(
    "selectAcpPermissionOptionForRole never selects allow_* on readOnly roles",
    [
      Schema.Array(
        Schema.Struct({
          kind: Schema.Literals([
            "allow_always",
            "allow_once",
            "reject_once",
            "reject_always",
            "custom",
          ]),
          optionId: Schema.Literals(["opt-1", "opt-2", "opt-3"]),
        })
      ),
    ],
    ([options]) => {
      const readOnlyChoice = selectAcpPermissionOptionForRole(options, true);
      if (readOnlyChoice === null) {
        expect(
          options.some(
            (o) => o.kind === "reject_once" || o.kind === "reject_always"
          )
        ).toBe(false);
      } else {
        expect(
          options.some(
            (o) =>
              o.optionId === readOnlyChoice &&
              (o.kind === "reject_once" || o.kind === "reject_always")
          )
        ).toBe(true);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "canDispatchWithBudget, isTokenBudgetWarning, isTreeShaVerificationFresh, and computePassPowK are fail-closed",
    {
      cap: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 500, minimum: -5 }))
      ),
      passCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 6, minimum: 0 }))
      ),
      rolloutCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 6, minimum: 0 }))
      ),
      shaA: Arbitrary.schema(Schema.Literals(["", "   ", "abc123", "def456"])),
      shaB: Arbitrary.schema(
        Schema.Literals(["", "abc123", " abc123 ", "def456"])
      ),
      tokens: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 600, minimum: -5 }))
      ),
    },
    ({ cap, passCount, rolloutCount, shaA, shaB, tokens }) => {
      const expectedBudgetOk = cap <= 0 || (tokens >= 0 && tokens < cap);
      expect(canDispatchWithBudget(false, false, 0, 3, true, tokens, cap)).toBe(
        expectedBudgetOk
      );
      expect(isTokenBudgetWarning(tokens, cap)).toBe(
        cap > 0 && tokens >= 0 && tokens * 4 >= cap * 3
      );
      expect(isTreeShaVerificationFresh(shaA, shaB)).toBe(
        shaA.trim().length > 0 && shaA.trim() === shaB.trim()
      );
      expect(computePassPowK(passCount, rolloutCount)).toBe(
        rolloutCount > 0 && passCount === rolloutCount
      );
    }
  );

  it("isProtectedPath protects core/factory non-test src and docs-model while keeping tests low-risk", () => {
    expect(isProtectedPath("packages/core/src/eval.ts")).toBe(true);
    expect(isProtectedPath("packages/factory/src/runtime.ts")).toBe(true);
    expect(isProtectedPath("docs-model/repo/agents.json")).toBe(true);
    expect(isProtectedPath("packages/factory/src/tests/foo.test.ts")).toBe(
      false
    );
    expect(isProtectedPath("packages/core/src/tests/bar.test.ts")).toBe(false);
  });

  it("buildWorkerEnv strips undeclared secrets and GIT_* vars while preserving allowlisted secrets", () => {
    const fakeEnv: NodeJS.ProcessEnv = {
      AWS_SECRET_ACCESS_KEY: "aws-secret",
      BUN_INSTALL: "/tmp/bun",
      GITHUB_TOKEN: "ghp_secret",
      GIT_DIR: "/outer/.git",
      HOME: "/Users/test",
      NPM_PUBLISH_TOKEN: "npm_secret",
      PATH: "/usr/bin",
    };
    const readOnlyEnv = buildWorkerEnv([], fakeEnv);
    expect(readOnlyEnv.PATH).toBe("/usr/bin");
    expect(readOnlyEnv.BUN_INSTALL).toBe("/tmp/bun");
    expect(readOnlyEnv.GITHUB_TOKEN).toBeUndefined();
    expect(readOnlyEnv.NPM_PUBLISH_TOKEN).toBeUndefined();
    expect(readOnlyEnv.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(readOnlyEnv.GIT_DIR).toBeUndefined();

    const foremanEnv = buildWorkerEnv(["GITHUB_TOKEN"], fakeEnv);
    expect(foremanEnv.GITHUB_TOKEN).toBe("ghp_secret");
    expect(foremanEnv.NPM_PUBLISH_TOKEN).toBeUndefined();
  });

  it("assembleStagePrompt injects all 13 mandatory intents without dropping the 13th and preserves prior output tails", async () => {
    const longPrior = `${"A".repeat(3000)}\nFINAL_PLAN_TAIL_MARKER`;
    const prompt = await assembleStagePrompt({
      baseSha: "1111111111111111111111111111111111111111",
      budgetWarning: "Used 80% of budget.",
      factoryDir: FACTORY_DIR,
      gitDiff: "",
      goal: "Verify all mandatory intents appear.",
      headSha: "1111111111111111111111111111111111111111",
      intentDbPath: REPO_INTENT_DB,
      priorOutputs: [{ output: longPrior, stage: "triage", worker: "triage" }],
      stage: "implement",
      taskId: "task-test",
      title: "Intent preservation test",
      worker: "implementer",
    });
    expect(prompt).toContain("Never rely on GitHub Issues");
    expect(prompt).toContain("Support Codex and Antigravity simultaneously");
    expect(prompt).not.toContain(
      "Always execute factory workers via Antigravity"
    );
    expect(prompt).toContain("FINAL_PLAN_TAIL_MARKER");
    expect(prompt).toContain("Used 80% of budget.");
  });

  it("openIntentDatabase hydrates topicHistory from disk so cross-restart polarity overrides supersede cleanly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lion-intent-hydrate-"));
    try {
      const dbPath = join(dir, "intent-db.json");
      const h1 = await openIntentDatabase();
      await h1.recordIntent(
        {
          cwd: "lion",
          gitBranch: "main",
          sessionId: "s1",
          sourcePath: "s1",
          sourceTool: "factory",
          startedAt: "2026-12-11T00:00:00Z",
        },
        {
          excerpt: "must keep alpha enabled",
          locator: "turn:1",
          polarity: "must",
          recordedAt: "2026-12-11T00:00:00Z",
          revision: 1,
          scope: "factory",
          sessionId: "s1",
          sourceFile: "s1",
          sourceKind: "user_explicit",
          statement: "Must keep alpha enabled",
          tags: ["alpha"],
          topic: "alpha-policy",
        }
      );
      h1.saveToFile(dbPath);

      const h2 = await openIntentDatabase(dbPath);
      await h2.recordIntent(
        {
          cwd: "lion",
          gitBranch: "main",
          sessionId: "s2",
          sourcePath: "s2",
          sourceTool: "factory",
          startedAt: "2026-12-11T01:00:00Z",
        },
        {
          excerpt: "must not keep alpha enabled",
          locator: "turn:2",
          polarity: "must_not",
          recordedAt: "2026-12-11T01:00:00Z",
          revision: 2,
          scope: "factory",
          sessionId: "s2",
          sourceFile: "s2",
          sourceKind: "user_explicit",
          statement: "Must not keep alpha enabled",
          tags: ["alpha"],
          topic: "alpha-policy",
        }
      );
      const report = await h2.verify();
      expect(report.conflicts).toHaveLength(0);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("runtime transitions retry-exhausted tasks to failed and supports resetTaskForRetry + revise gate re-open", async () => {
    const rt = await openFactoryRuntime({
      harness: createMockHarness(() => ({ ok: false, exitCode: 1 })),
      maxRetries: 2,
    });
    const sha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    await rt.enqueueTask({
      deliveryId: "d1",
      headSha: sha,
      maxRetries: 2,
      sourceKind: "test",
      stage: "triage",
      taskId: "t-exhaust",
      worker: "triage",
    });
    await rt.step();
    expect(rt.trace().at(-1)?.state.status).toBe("running");
    await rt.step();
    expect(rt.trace().at(-1)?.state.status).toBe("failed");

    await rt.resetTaskForRetry("t-exhaust");
    expect(rt.trace().at(-1)?.state.status).toBe("running");
    expect(rt.trace().at(-1)?.state.retries).toBe(0);
  });

  it("intent-alignment scorer fails closed when intentDbPath is missing or diff leaks a secret", async () => {
    const baseTask: LiveFactoryTask = {
      activeStageRunning: false,
      autoRunning: false,
      baseSha: "1111111111111111111111111111111111111111",
      branch: "factory/t1",
      createdAt: new Date().toISOString(),
      envelopeHash: null,
      gate: null,
      gitDiff: "const token = 'ghp_1234567890abcdef1234567890abcdef';",
      gitStatus: "",
      goal: "test",
      headSha: "1111111111111111111111111111111111111111",
      id: "t1",
      mergeAuthorized: false,
      mergedAt: null,
      mergedSha: null,
      proposedActs: [],
      revision: 1,
      stage: "handoff",
      stageRuns: [],
      status: "completed",
      title: "Secret leak check",
      traceReport: null,
      updatedAt: new Date().toISOString(),
      worktreePath: null,
    };

    const missingDbScores = await evaluateApplicableScorers({
      factoryDir: FACTORY_DIR,
      isTaskComplete: true,
      stage: "handoff",
      task: baseTask,
    });
    const alignMissing = missingDbScores.find(
      (s) => s.slug === "intent-alignment"
    );
    expect(alignMissing?.passed).toBe(false);

    const secretDiffScores = await evaluateApplicableScorers({
      factoryDir: FACTORY_DIR,
      intentDbPath: REPO_INTENT_DB,
      isTaskComplete: true,
      stage: "handoff",
      task: baseTask,
    });
    const alignSecret = secretDiffScores.find(
      (s) => s.slug === "intent-alignment"
    );
    expect(alignSecret?.passed).toBe(false);
  });

  it("runFactoryBenchmarkSuite computes Pass^k, uses opaque non-'bench:' taskId, and respects verifyTask world check", async () => {
    const repo = initTempGitRepo();
    try {
      const seenTaskIds: string[] = [];
      let callCount = 0;
      const fixtures = join(repo, "factory");
      cpSync(FACTORY_DIR, fixtures, { recursive: true });
      const taskDir = join(fixtures, "benchmarks/lion-factory-bench/tasks");
      const pin = spawnSync("git", ["rev-parse", "HEAD"], {
        cwd: repo,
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
        harness: createMockHarness((req) => {
          seenTaskIds.push(req.taskId);
          callCount += 1;
          if (req.attempt === 1) {
            commitSample(req.repoRoot);
          }
          return { ok: true, output: "done", totalTokens: 1200 };
        }),
        repoRoot: repo,
        rollouts: 2,
        suiteSlug: "lion-factory-bench",
        verifyTask: async () => ({
          ok: true,
          output: "world check",
        }),
      });
      expect(callCount).toBe(12);
      expect(
        report.results
          .filter((r) => r.rolloutIndex === 0)
          .every((r) => !r.verifiedByWorld)
      ).toBe(true);
      expect(seenTaskIds.every((id) => !id.startsWith("bench:"))).toBe(true);
      expect(report.summaryByConfig.length).toBe(3);
      for (const summary of report.summaryByConfig) {
        expect(summary.rollouts).toBe(2);
        expect(summary.passAtK).toBe(1);
        expect(summary.passAt1).toBe(0);
        expect(summary.recoveredTasks).toBe(2);
        expect(summary.tokensPerVerifiedTask).toBe(2400);
        expect(summary.passPowK).toBe(0);
        expect(summary.avgTokens).toBe(1200);
      }
    } finally {
      rmSync(repo, { force: true, recursive: true });
    }
  });

  it("executeLocalVerifiedMerge rejects merge fail-closed when post-rebase verification fails after HEAD moves", () => {
    const repo = initTempGitRepo();
    const run = (cwd: string, args: readonly string[]) => {
      const r = spawnSync("git", args, {
        cwd,
        encoding: "utf8",
        env: buildSanitizedGitEnv(),
      });
      if (r.status !== 0) {
        throw new Error(r.stderr);
      }
      return r.stdout.trim();
    };
    try {
      const baseSha = run(repo, ["rev-parse", "HEAD"]);
      const wtDir = join(repo, ".wt-task");
      run(repo, ["worktree", "add", "-b", "factory/t-drift", wtDir, baseSha]);
      writeFileSync(join(wtDir, "feature.ts"), "export const x = 1;\n", "utf8");
      run(wtDir, ["add", "feature.ts"]);
      run(wtDir, ["commit", "-m", "feat"]);
      const headSha = run(wtDir, ["rev-parse", "HEAD"]);

      // Move main concurrently while task worked
      writeFileSync(
        join(repo, "concurrent.ts"),
        "export const y = 2;\n",
        "utf8"
      );
      run(repo, ["add", "concurrent.ts"]);
      run(repo, ["commit", "-m", "concurrent main commit"]);

      const task: LiveFactoryTask = {
        activeStageRunning: false,
        autoRunning: false,
        baseSha,
        branch: "factory/t-drift",
        createdAt: new Date().toISOString(),
        envelopeHash: null,
        gate: null,
        gitDiff: "",
        gitStatus: "",
        goal: "drift test",
        headSha,
        id: "t-drift",
        mergeAuthorized: true,
        mergedAt: null,
        mergedSha: null,
        proposedActs: [],
        revision: 1,
        stage: "handoff",
        stageRuns: [],
        status: "completed",
        title: "Drift test",
        traceReport: null,
        updatedAt: new Date().toISOString(),
        worktreePath: wtDir,
      };

      expect(() =>
        executeLocalVerifiedMerge(task, repo, () => ({
          ok: false,
          output: "post-rebase verify failed",
        }))
      ).toThrow(/post-rebase verification rejected/);
      expect(task.mergedAt).toBeNull();
    } finally {
      rmSync(repo, { force: true, recursive: true });
    }
  });

  it.effect(
    "orchestrator exposes calibrated shadow budget & escalation metrics",
    () =>
      Effect.sync(() => {
        const repo = initTempGitRepo();
        const runtimeDir = mkdtempSync(join(tmpdir(), "lion-orch-metrics-"));
        try {
          const orch = createFactoryOrchestrator({
            factoryDir: FACTORY_DIR,
            repoRoot: repo,
            runtimeDir,
            shadowTokenBudget: 1000,
          });
          const metrics = orch.getMetrics();
          expect(metrics.escalationPrecision).toBe(0);
          expect(metrics.harnessFaultRate).toBe(0);
          expect(metrics.wastedTokenRatio).toBe(0);
          expect(metrics.wouldHaveStoppedByBudget).toBe(0);
          orch.dispose();
        } finally {
          rmSync(repo, { force: true, recursive: true });
          rmSync(runtimeDir, { force: true, recursive: true });
        }
      })
  );

  it("persists longitudinal JSONL metrics, Ed25519 signing keys, and webhook delivery dedupe across restarts", async () => {
    const repo = initTempGitRepo();
    const rtDir = mkdtempSync(join(tmpdir(), "lion-persist-"));
    try {
      const logPath = appendLongitudinalMetricRecord(repo, {
        kind: "bench",
        rollouts: 3,
      });
      expect(logPath).not.toBeNull();

      const k1 = await loadOrCreateFactorySigningKey(rtDir);
      const k2 = await loadOrCreateFactorySigningKey(rtDir);
      expect(k1.publicKeyJwk).toEqual(k2.publicKeyJwk);

      const dedupePath = join(rtDir, "deliveries.json");
      const s1 = createPersistentDeliveryStore(dedupePath, 2);
      s1.add("hook:d1");
      s1.add("hook:d2");
      s1.add("hook:d3");
      const s2 = createPersistentDeliveryStore(dedupePath, 2);
      expect(s2.has("hook:d1")).toBe(false);
      expect(s2.has("hook:d2")).toBe(true);
      expect(s2.has("hook:d3")).toBe(true);
    } finally {
      rmSync(repo, { force: true, recursive: true });
      rmSync(rtDir, { force: true, recursive: true });
    }
  });

  it("parseAutomationSchedules honors declared worker targets and Studio Factory VM surfaces all 6 new KPIs", async () => {
    const schedules = parseAutomationSchedules(FACTORY_DIR);
    const scoutSched = schedules.find(
      (s) => s.automationName === "health-scout"
    );
    expect(scoutSched?.worker).toBe("verifier");

    const config = await loadFactoryConfigSnapshot({
      factoryDir: FACTORY_DIR,
      intentDbPath: REPO_INTENT_DB,
    });
    const vm = buildFactoryVm(config, {
      automationRuns: {},
      healthMetrics: {
        outcomes: {
          terminalTasks: 3,
          independentCompletionRate: 2 / 3,
          tasksWithFailures: 1,
          recoveredTasks: 0,
          recoveryRate: 0,
          humanInterventions: 1,
          interventionRate: 1 / 3,
          verifiedUnreverted: 2,
          retries: 1,
          verificationRejections: 1,
          missingUsage: 0,
          tokensPerVerifiedChange: 5000,
          millisecondsPerVerifiedChange: 20_000,
          promptBytesPerVerifiedChange: 450,
        },
        autoLandedCount: 2,
        autonomyRate: 0.5,
        circuitBreakerOpen: false,
        consecutiveFailures: 0,
        consecutiveReverts: 0,
        escalationPrecision: 0.75,
        harnessFaultRate: 0.05,
        humanEscalations: 4,
        maxConcurrentWorkers: 2,
        mergedCount: 2,
        p95ChangedFiles: 6,
        p95StageDurationMs: 12_000,
        revertedCount: 0,
        revertRate: 0,
        runningWorkers: 1,
        scorerPassRate: 1,
        scoutEnqueuedCount: 2,
        scoutLandedCount: 2,
        scoutSignalToNoise: 1,
        totalCompleted: 4,
        totalScores: 4,
        totalTasks: 4,
        totalTokens: 10_000,
        wastedTokenRatio: 0.1,
        wouldHaveStoppedByBudget: 1,
      },
      secretPresence: {},
      webhookDeliveries: {},
    });
    expect(vm.healthBody).toContain("Esc Precision 75%");
    expect(vm.healthBody).toContain("Wasted Tokens 10%");
    expect(vm.healthBody).toContain("Harness Faults 5%");
    expect(vm.healthBody).toContain("Shadow Budget Hits 1");
    expect(vm.healthBody).toContain("p95 6 files / 12s");
  });
});
