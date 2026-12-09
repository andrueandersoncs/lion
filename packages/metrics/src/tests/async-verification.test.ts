import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import { installMergeDriver } from "../merge-driver.ts";
import { DEFAULT_MERGE_VALIDATE_CMD } from "../merge-queue-cli.ts";
import {
  ASYNC_VERIFY_MAIN_CHECKS,
  formatOpsAsyncVerifyToast,
  loadOpsAsyncVerifyHistory,
  loadOpsAsyncVerifySummary,
  type OpsAsyncVerifyCheckSpec,
  runOpsAsyncVerifyCycle,
  shouldLaunchOpsAsyncVerify,
} from "../ops-async-verify.ts";
import {
  clampAsyncVerifyIntervalMin,
  classifyAsyncVerifyStatus,
  computeAsyncVerifyBackoffMs,
  computeAsyncVerifyHealthPct,
  DEFAULT_ASYNC_VERIFY_INTERVAL_MIN,
  MAX_ASYNC_VERIFY_FIX_TASKS_PER_CYCLE,
  shouldEnqueueAsyncVerifyFixTask,
  shouldLaunchAsyncVerify,
} from "../ops-async-verify-kernel.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { openSharedQueueSession, queryQueueStatus } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import { DEFAULT_AUTONOMY_GOALS } from "../work-provenance.ts";

const makeTempGitRepo = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const env = cleanGitEnv();
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, env });
  execFileSync("git", ["config", "user.email", "test@lionlang.dev"], {
    cwd: dir,
    env,
  });
  execFileSync("git", ["config", "user.name", "Lion Test"], { cwd: dir, env });
  writeFileSync(join(dir, "package.json"), '{"name":"temp-repo"}\n', "utf8");
  writeFileSync(join(dir, "README.md"), "# temp\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir, env });
  execFileSync(
    "git",
    ["-c", "core.hooksPath=/dev/null", "commit", "-m", "init"],
    { cwd: dir, env }
  );
  return dir;
};

describe("Mission Control Asynchronous Continuous Verification & Zero Git Hooks", () => {
  it.prop(
    "clampAsyncVerifyIntervalMin always bounds minutes to [0, 1440]",
    {
      rawMin: Schema.Int.check(
        Schema.isBetween({ maximum: 5000, minimum: -500 })
      ),
    },
    ({ rawMin }) => {
      const clamped = clampAsyncVerifyIntervalMin(rawMin);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clamped).toBeLessThanOrEqual(1440);
      if (rawMin <= 0) {
        expect(clamped).toBe(0);
      } else if (rawMin > 1440) {
        expect(clamped).toBe(1440);
      } else {
        expect(clamped).toBe(rawMin);
      }
    }
  );

  it.prop(
    "shouldLaunchAsyncVerify fails closed unless enabled, idle, due, and needing verification",
    {
      elapsedMs: Schema.Int.check(
        Schema.isBetween({ maximum: 7_200_000, minimum: -1000 })
      ),
      inFlight: Schema.Int.check(Schema.isBetween({ maximum: 3, minimum: 0 })),
      intervalMin: Schema.Int.check(
        Schema.isBetween({ maximum: 60, minimum: -5 })
      ),
      lastFailed: Schema.Boolean,
      mainMoved: Schema.Boolean,
      neverVerified: Schema.Boolean,
    },
    ({
      elapsedMs,
      inFlight,
      intervalMin,
      lastFailed,
      mainMoved,
      neverVerified,
    }) => {
      const ok = shouldLaunchAsyncVerify(
        intervalMin,
        inFlight,
        mainMoved,
        lastFailed,
        neverVerified,
        elapsedMs
      );
      const expected =
        intervalMin > 0 &&
        inFlight <= 0 &&
        (mainMoved || lastFailed || neverVerified) &&
        elapsedMs >= intervalMin * 60_000;
      expect(ok).toBe(expected);
    }
  );

  it.prop(
    "computeAsyncVerifyHealthPct honestly scores -1 for empty suites and [0, 100] otherwise",
    {
      passed: Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: -3 })),
      total: Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: -3 })),
    },
    ({ passed, total }) => {
      const pct = computeAsyncVerifyHealthPct(passed, total);
      if (total <= 0) {
        expect(pct).toBe(-1);
      } else {
        expect(pct).toBeGreaterThanOrEqual(0);
        expect(pct).toBeLessThanOrEqual(100);
        if (passed >= total) {
          expect(pct).toBe(100);
        }
        if (passed <= 0) {
          expect(pct).toBe(0);
        }
      }
    }
  );

  it.prop(
    "shouldEnqueueAsyncVerifyFixTask enforces deduplication and burst cap strictly",
    {
      cap: Schema.Int.check(Schema.isBetween({ maximum: 6, minimum: -1 })),
      checkPassed: Schema.Boolean,
      hasActive: Schema.Boolean,
      soFar: Schema.Int.check(Schema.isBetween({ maximum: 6, minimum: -1 })),
    },
    ({ cap, checkPassed, hasActive, soFar }) => {
      const res = shouldEnqueueAsyncVerifyFixTask(
        checkPassed,
        hasActive,
        soFar,
        cap
      );
      expect(res).toBe(
        !(checkPassed || hasActive) && cap > 0 && soFar >= 0 && soFar < cap
      );
    }
  );

  it.prop(
    "classifyAsyncVerifyStatus exhaustively partitions into 5 valid statuses",
    {
      failedChecks: Schema.Int.check(
        Schema.isBetween({ maximum: 7, minimum: 0 })
      ),
      inFlight: Schema.Boolean,
      mainDrifted: Schema.Boolean,
      totalRuns: Schema.Int.check(
        Schema.isBetween({ maximum: 10, minimum: 0 })
      ),
    },
    ({ failedChecks, inFlight, mainDrifted, totalRuns }) => {
      const status = classifyAsyncVerifyStatus(
        totalRuns,
        inFlight,
        failedChecks,
        mainDrifted
      );
      expect(["running", "unverified", "failing", "stale", "green"]).toContain(
        status
      );
      if (inFlight) {
        expect(status).toBe("running");
      } else if (totalRuns === 0) {
        expect(status).toBe("unverified");
      } else if (failedChecks > 0) {
        expect(status).toBe("failing");
      } else if (mainDrifted) {
        expect(status).toBe("stale");
      } else {
        expect(status).toBe("green");
      }
    }
  );

  it.prop(
    "computeAsyncVerifyBackoffMs stays strictly within [baseIntervalMs, maxIntervalMs]",
    {
      base: Schema.Int.check(Schema.isBetween({ maximum: 60_000, minimum: 1 })),
      errs: Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: -1 })),
      extraMax: Schema.Int.check(
        Schema.isBetween({ maximum: 240_000, minimum: 0 })
      ),
    },
    ({ base, errs, extraMax }) => {
      const maxMs = base + extraMax;
      const out = computeAsyncVerifyBackoffMs(base, errs, maxMs);
      expect(out).toBeGreaterThanOrEqual(base);
      expect(out).toBeLessThanOrEqual(maxMs);
    }
  );

  it("removes git hooks permanently, unsets core.hooksPath on prepare, and uses fast policy-gated merge validation", () => {
    expect(existsSync(join(REPOSITORY, ".husky"))).toBe(false);
    expect(DEFAULT_MERGE_VALIDATE_CMD).toBe(
      "bun run extract --changed --check && bun run typecheck && bun run check && bun run policy --new-only"
    );
    expect(ASYNC_VERIFY_MAIN_CHECKS.map((c) => c.id)).toEqual([
      "extract",
      "typecheck",
      "lint",
      "policy",
      "history",
      "docs",
      "tests",
    ]);
    expect(
      DEFAULT_AUTONOMY_GOALS.some((g) => g.goalId === "main-async-verify-100")
    ).toBe(true);

    const repoDir = makeTempGitRepo("lion-no-hooks-");
    try {
      const env = cleanGitEnv();
      execFileSync("git", ["config", "core.hooksPath", ".husky/_"], {
        cwd: repoDir,
        env,
      });
      installMergeDriver(repoDir);
      let hooksPath = "";
      try {
        hooksPath = execFileSync("git", ["config", "--get", "core.hooksPath"], {
          cwd: repoDir,
          encoding: "utf8",
          env,
        }).trim();
      } catch {
        hooksPath = "";
      }
      expect(hooksPath).toBe("");
    } finally {
      rmSync(repoDir, { force: true, recursive: true });
    }
  });

  it("runs isolated detached-worktree async verification, persists history, and deduplicates fix-main-* tasks", async () => {
    const repoDir = makeTempGitRepo("lion-av-repo-");
    const storePath = join(repoDir, ".cache/project.sqlite");
    try {
      const fakeChecks: readonly OpsAsyncVerifyCheckSpec[] = [
        {
          args: ["-e", "process.exit(0)"],
          command: process.execPath,
          id: "extract",
          label: "Fake Extract",
          scopeHint: "specs",
          timeoutMs: 10_000,
        },
        {
          args: ["-e", 'console.error("broken policy check"); process.exit(1)'],
          command: process.execPath,
          id: "policy",
          label: "Fake Policy",
          scopeHint: "policy",
          timeoutMs: 10_000,
        },
      ];

      expect(
        shouldLaunchOpsAsyncVerify(
          repoDir,
          storePath,
          DEFAULT_ASYNC_VERIFY_INTERVAL_MIN,
          false,
          100_000,
          0
        )
      ).toBe(true);

      const entry1 = await runOpsAsyncVerifyCycle(repoDir, storePath, {
        checksOverride: fakeChecks,
        targetBranch: "main",
        useWorktree: true,
      });
      expect(entry1.ok).toBe(false);
      expect(entry1.passedCount).toBe(1);
      expect(entry1.failedCount).toBe(1);
      expect(entry1.healthPct).toBe(50);
      expect(entry1.enqueuedTaskIds).toEqual(["fix-main-policy"]);
      expect(formatOpsAsyncVerifyToast(entry1).tone).toBe("warn");

      const wtList = execFileSync("git", ["worktree", "list"], {
        cwd: repoDir,
        encoding: "utf8",
        env: cleanGitEnv(),
      });
      expect(wtList).not.toContain("lion-async-verify-");

      // Re-running while fix-main-policy is still open must NOT enqueue a duplicate task!
      const entry2 = await runOpsAsyncVerifyCycle(repoDir, storePath, {
        checksOverride: fakeChecks,
        targetBranch: "main",
        useWorktree: false,
      });
      expect(entry2.enqueuedTaskIds).toEqual([]);
      expect(loadOpsAsyncVerifyHistory(repoDir, storePath).length).toBe(2);

      const qHandle = await openSharedQueueSession(repoDir, storePath);
      try {
        const status = await queryQueueStatus(qHandle.session, storePath);
        const policyFixes = status.tasks.filter((t) =>
          String(t.id).startsWith("fix-main-policy")
        );
        expect(policyFixes.length).toBe(1);
        expect(MAX_ASYNC_VERIFY_FIX_TASKS_PER_CYCLE).toBe(4);
      } finally {
        qHandle.close();
      }

      const summaryFail = loadOpsAsyncVerifySummary(repoDir, storePath);
      expect(summaryFail.status).toBe("failing");
      expect(summaryFail.healthPct).toBe(50);

      // Green pass transitions status to green and 100% health
      const greenChecks: readonly OpsAsyncVerifyCheckSpec[] = [
        {
          args: ["-e", "process.exit(0)"],
          command: process.execPath,
          id: "extract",
          label: "Fake Extract",
          scopeHint: "specs",
          timeoutMs: 10_000,
        },
      ];
      const entry3 = await runOpsAsyncVerifyCycle(repoDir, storePath, {
        checksOverride: greenChecks,
        targetBranch: "main",
        useWorktree: false,
      });
      expect(entry3.ok).toBe(true);
      expect(entry3.healthPct).toBe(100);
      expect(formatOpsAsyncVerifyToast(entry3).tone).toBe("ok");
      const summaryGreen = loadOpsAsyncVerifySummary(repoDir, storePath);
      expect(summaryGreen.status).toBe("green");
      expect(summaryGreen.healthPct).toBe(100);
    } finally {
      rmSync(repoDir, { force: true, recursive: true });
    }
  });

  it("verifies all formal & TLA+ async-verification proofs and renders the read-only Overview card with 0 buttons", async () => {
    const proofChecks = runOpsFormalVerification(REPOSITORY, false);
    const avChecks = proofChecks.filter(
      (c) =>
        c.name.startsWith("async_verify:") ||
        c.name.startsWith("tla:async_verify_")
    );
    expect(avChecks.length).toBeGreaterThanOrEqual(10);
    for (const c of avChecks) {
      expect(c.holds, `proof ${c.name} must hold: ${c.detail}`).toBe(true);
      expect(c.valid, `proof ${c.name} must be valid: ${c.detail}`).toBe(true);
    }

    const dir = mkdtempSync(join(tmpdir(), "lion-ops-av-ui-"));
    try {
      const storePath = join(dir, "project.sqlite");
      const snap = await collectOpsSnapshot({
        includeRoadmap: false,
        repoRoot: REPOSITORY,
        storePath,
      });
      const uiState = createDefaultOpsUiState();
      const tree = buildOpsDashboardUi(snap, uiState, proofChecks);
      const verification = Effect.runSync(verifyUiTree(tree));
      expect(verification.hardPassed).toBe(true);

      const findById = (node: unknown, id: string): unknown => {
        if (node === null || typeof node !== "object") {
          return undefined;
        }
        const rec = node as Record<string, unknown>;
        const props = rec.props as Record<string, unknown> | undefined;
        if (props?.id === id) {
          return node;
        }
        const kids = rec.children;
        if (Array.isArray(kids)) {
          for (const k of kids) {
            const hit = findById(k, id);
            if (hit !== undefined) {
              return hit;
            }
          }
        }
        return undefined;
      };

      const card = findById(tree, "ops-async-verify-card");
      expect(card).toBeDefined();
      // Goal #12 Zero-Click Autonomy: strictly zero manual chore buttons inside ops-async-verify-card!
      expect(JSON.stringify(card)).not.toContain('"type":"button"');
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
