import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  buildSanitizedGitEnv,
  canAutoApproveGate,
  canAutoMergeBranch,
  classifyChangeRisk,
  createFactoryOrchestrator,
  createFactoryScheduler,
  createMockHarness,
  isCircuitBreakerOpen,
  isProtectedPath,
  matchesCronExpression,
  openFactoryRuntime,
  parseAutomationSchedules,
} from "../index.ts";
import { generateSigningKeyPair } from "../lion-runtime.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const FACTORY_DIR = join(REPO_ROOT, "factory");

const initTempGitRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "lion-factory-auto-"));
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

describe("Local-first autonomous factory: risk-tiered kernel, WAL crash recovery, cron scheduler, and merge queue", () => {
  it.prop(
    "risk-tier and circuit-breaker kernels are strictly fail-closed across arbitrary inputs",
    {
      cbOpen: Arbitrary.schema(Schema.Boolean),
      failures: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: -2 }))
      ),
      humanOk: Arbitrary.schema(Schema.Boolean),
      maxAuto: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 8, minimum: -1 }))
      ),
      reviewOk: Arbitrary.schema(Schema.Boolean),
      reverts: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: -1 }))
      ),
      safeCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: 0 }))
      ),
      scoresOk: Arbitrary.schema(Schema.Boolean),
      threshold: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 5, minimum: -1 }))
      ),
      traceOk: Arbitrary.schema(Schema.Boolean),
      verifyOk: Arbitrary.schema(Schema.Boolean),
    },
    ({
      cbOpen,
      failures,
      humanOk,
      maxAuto,
      reviewOk,
      reverts,
      safeCount,
      scoresOk,
      threshold,
      traceOk,
      verifyOk,
    }) => {
      const safePaths = Array.from(
        { length: safeCount },
        (_, i) => `packages/factory/src/tests/safe-${i}.test.ts`
      );
      const expectedSafeTier =
        safeCount > 0 && maxAuto > 0 && safeCount <= maxAuto ? "low" : "high";
      expect(classifyChangeRisk(safePaths, maxAuto)).toBe(expectedSafeTier);

      // Adding any protected path ALWAYS escalates to high risk
      expect(
        classifyChangeRisk(
          [...safePaths, ".lion/proofs/kernel-v2/replay.mjs"],
          100
        )
      ).toBe("high");
      expect(isProtectedPath("packages/core/src/index.ts")).toBe(true);
      expect(isProtectedPath(".lion/proofs/kernel-v2/phase4.mjs")).toBe(true);
      expect(isProtectedPath("policy/invariants/foo.json")).toBe(true);
      expect(isProtectedPath("   ")).toBe(true);
      expect(isProtectedPath("packages/factory/src/tests/a.test.ts")).toBe(
        false
      );

      // Circuit breaker opens on non-positive threshold, any revert >= 1, or failures >= threshold
      const expectedBreaker =
        threshold <= 0 || reverts >= 1 || failures >= threshold;
      expect(isCircuitBreakerOpen(failures, reverts, threshold)).toBe(
        expectedBreaker
      );

      // Auto-approve never permits high risk or open breaker
      expect(canAutoApproveGate("high", cbOpen)).toBe(false);
      expect(canAutoApproveGate("low", cbOpen)).toBe(!cbOpen);

      // Auto-merge 5-key fail-closed lock (including scoresPassed)
      expect(
        canAutoMergeBranch(
          "high",
          humanOk,
          reviewOk,
          traceOk,
          verifyOk,
          scoresOk,
          cbOpen
        )
      ).toBe(humanOk && reviewOk && traceOk && verifyOk && scoresOk && !cbOpen);
      expect(
        canAutoMergeBranch(
          "low",
          humanOk,
          reviewOk,
          traceOk,
          verifyOk,
          scoresOk,
          cbOpen
        )
      ).toBe(reviewOk && traceOk && verifyOk && scoresOk && !cbOpen);
    }
  );

  it.prop(
    "matchesCronExpression matches exact, wildcard, and step UTC schedules",
    {
      day: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 28, minimum: 1 }))
      ),
      hour: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 23, minimum: 0 }))
      ),
      minute: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 59, minimum: 0 }))
      ),
      month: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 12, minimum: 1 }))
      ),
    },
    ({ day, hour, minute, month }) => {
      const d = new Date(Date.UTC(2026, month - 1, day, hour, minute, 0));
      expect(matchesCronExpression("* * * * *", d)).toBe(true);
      expect(matchesCronExpression(`${minute} ${hour} * * *`, d)).toBe(true);
      expect(matchesCronExpression("0 */6 * * *", d)).toBe(
        minute === 0 && hour % 6 === 0
      );
      expect(matchesCronExpression("bad cron", d)).toBe(false);
    }
  );

  it.effect(
    "rehydrates durable trace_step facts from the WAL across restarts and preserves valid verifyRunTrace proofs",
    () =>
      Effect.promise(async () => {
        const storeDir = mkdtempSync(join(tmpdir(), "lion-factory-wal-"));
        try {
          const sha = "a".repeat(40);
          const harness = createMockHarness((req) => ({
            capturedIntentExcerpts: [],
            executionMode: "child_run",
            exitCode: 0,
            nextHeadSha: req.headSha,
            ok: true,
            output: `ok:${req.stage}`,
            ...(req.stage === "review" ? { reviewVerdict: "approved" } : {}),
          }));

          // Process 1: enqueue -> triage -> open_gate at spec -> CRASH/RESTART
          const rt1 = await openFactoryRuntime({ harness, storeDir });
          await rt1.enqueueTask({
            deliveryId: "crash-1",
            headSha: sha,
            maxRetries: 3,
            sourceKind: "local",
            stage: "triage",
            taskId: "task-crash",
            worker: "triage",
          });
          await rt1.step(); // triage -> spec
          await rt1.step(); // open_gate at spec
          const traceBeforeRestart = rt1.trace().length;
          expect(traceBeforeRestart).toBe(3);

          // Process 2: reopen from same WAL storeDir -> approve gate -> implement -> CRASH/RESTART
          const rt2 = await openFactoryRuntime({ harness, storeDir });
          expect(rt2.trace().length).toBe(traceBeforeRestart);
          await rt2.approveGate(
            "task-crash",
            "proof_architecture_signoff",
            sha,
            "approved"
          );
          await rt2.step(); // spec -> implement
          await rt2.step(); // implement -> review

          // Process 3: reopen again -> review -> verify -> handoff -> verifyRunTrace
          const rt3 = await openFactoryRuntime({ harness, storeDir });
          await rt3.step(); // review -> verify
          await rt3.step(); // verify -> handoff
          await rt3.step(); // emit_handoff -> completed

          const keyPair = await generateSigningKeyPair();
          const verified = await rt3.verifyRunTrace(keyPair);
          expect(verified.report.proved).toBe(true);
          expect(verified.report.kernelValid).toBe(true);
          expect(verified.envelope?.digest.length).toBeGreaterThan(10);
        } finally {
          rmSync(storeDir, { force: true, recursive: true });
        }
      })
  );

  it.effect(
    "local cron scheduler loads only local schedules, deduplicates per minute and scout cooldown, and respects circuit breaker",
    () =>
      Effect.promise(async () => {
        const repoDir = initTempGitRepo();
        const runtimeDir = join(repoDir, ".lion", "factory");
        try {
          const schedules = parseAutomationSchedules(FACTORY_DIR);
          const names = schedules.map((s) => s.automationName).sort();
          expect(names).toEqual([
            "health-scout",
            "intent-sync",
            "weekly-proof-health",
          ]);

          const orch = createFactoryOrchestrator({
            autonomyMode: "manual",
            factoryDir: FACTORY_DIR,
            repoRoot: repoDir,
            runtimeDir,
          });
          const stateFile = join(runtimeDir, "scheduler-state.json");
          const sched1 = createFactoryScheduler({
            autoStart: false,
            cooldownMs: 60_000,
            factoryDir: FACTORY_DIR,
            orchestrator: orch,
            stateFile,
          });

          // 2026-12-14 is Monday: 12:00 UTC matches health-scout (0 */6) & intent-sync (0 12)
          const t0 = new Date(Date.UTC(2026, 11, 14, 12, 0, 0));
          const fired1 = await sched1.tick(t0);
          expect([...fired1].sort()).toEqual(["health-scout", "intent-sync"]);

          // Reopening scheduler in same UTC minute must NOT double-fire
          const sched2 = createFactoryScheduler({
            autoStart: false,
            cooldownMs: 60_000,
            factoryDir: FACTORY_DIR,
            orchestrator: orch,
            stateFile,
          });
          const fired2 = await sched2.tick(t0);
          expect(fired2).toEqual([]);

          // Scout finding dedup within cooldown, re-allowed after cooldown
          const s1 = await sched2.enqueueScoutFinding(
            "mutant:core:1",
            {
              autoStart: false,
              goal: "Fix surviving mutant",
              title: "Mutant 1",
            },
            t0
          );
          expect(s1.deduplicated).toBe(false);
          expect(s1.task?.sourceAutomation).toBe("health-scout");

          const s2 = await sched2.enqueueScoutFinding(
            "mutant:core:1",
            {
              autoStart: false,
              goal: "Fix surviving mutant",
              title: "Mutant 1",
            },
            new Date(t0.getTime() + 10_000)
          );
          expect(s2.deduplicated).toBe(true);

          // Recording a revert trips circuit breaker and blocks scout & cron ticks
          if (s1.task !== undefined) {
            orch.recordRevert(s1.task.id);
          }
          expect(orch.getMetrics().circuitBreakerOpen).toBe(true);
          const s3 = await sched2.enqueueScoutFinding(
            "mutant:core:2",
            { autoStart: false, goal: "Another mutant", title: "Mutant 2" },
            new Date(t0.getTime() + 120_000)
          );
          expect(s3.skippedCircuitBreaker).toBe(true);
          const firedBlocked = await sched2.tick(
            new Date(Date.UTC(2026, 11, 14, 18, 0, 0))
          );
          expect(firedBlocked).toEqual([]);

          orch.dispose();
        } finally {
          rmSync(repoDir, { force: true, recursive: true });
        }
      })
  );
});
