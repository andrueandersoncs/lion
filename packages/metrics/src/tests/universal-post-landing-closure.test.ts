import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import {
  appendCoordIterationTimingsBatch,
  readCoordAgentEvents,
} from "@lionlang/cli/runtime";
import { Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import {
  readIterationSpeedSummary,
  summarizeIterationSpeed,
} from "../iteration-speed-telemetry.ts";
import { runGitSpeculativeMergeCycle } from "../merge-queue-cli.ts";
import { runOpsFormalVerification } from "../ops-ui.ts";
import { collectUniversalPostLandingClosureAtoms } from "../policy/universal-post-landing-closure.ts";
import {
  enqueueVelocityBottleneckTasksOnSession,
  inspectLandedDiffForClosure,
  isDerivedPostLandingTaskId,
  isMaintenanceParentTaskId,
  isRuntimeFeatureCodePath,
  MAX_AUTO_VELOCITY_TASKS_PER_CYCLE,
  planVelocityBottleneckTasks,
  resolvePostLandingParentTaskId,
  shouldAutoEnqueueVelocityBottleneck,
  shouldRunPostLandingClosureForLanding,
} from "../post-landing-closure.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { queryTaskProvenance } from "../work-provenance.ts";
import { queryRows } from "../work-queue.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "../../../..");

const intBetween = (min: number, max: number) =>
  Schema.Number.check(
    Schema.isInt(),
    Schema.isGreaterThanOrEqualTo(min),
    Schema.isLessThanOrEqualTo(max)
  );

const slugArb = Schema.String.check(
  Schema.isMinLength(2),
  Schema.isMaxLength(14),
  Schema.isPattern(/^[a-z0-9]+$/)
);

const git = (cwd: string, args: readonly string[]) =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

describe("Universal Post-Landing Closure, QA Surface Classification, and Velocity Bottleneck Guard", () => {
  it.prop(
    "kernel decisions enforce universal closure trigger, idempotent velocity auto-enqueueing, and derived-branch loop freedom",
    {
      alreadyExists: Schema.Boolean,
      dryRun: Schema.Boolean,
      loopScorePct: intBetween(-5, 105),
      mergedCount: intBetween(-2, 10),
      phaseP50Ms: intBetween(0, 300_000),
      phaseSharePct: intBetween(0, 100),
      slug: slugArb,
    },
    ({
      alreadyExists,
      dryRun,
      loopScorePct,
      mergedCount,
      phaseP50Ms,
      phaseSharePct,
      slug,
    }) => {
      expect(shouldRunPostLandingClosureForLanding(dryRun, mergedCount)).toBe(
        !dryRun && mergedCount > 0
      );

      const expectedVel =
        !alreadyExists &&
        loopScorePct >= 0 &&
        loopScorePct < 85 &&
        phaseSharePct >= 25 &&
        phaseP50Ms >= 10_000;
      expect(
        shouldAutoEnqueueVelocityBottleneck(
          loopScorePct,
          phaseSharePct,
          phaseP50Ms,
          alreadyExists
        )
      ).toBe(expectedVel);

      // Interactive feature branches get a non-empty synthetic branch-* parent id
      const syntheticId = resolvePostLandingParentTaskId(
        `feat/${slug}`,
        undefined
      );
      expect(syntheticId.startsWith("branch-")).toBe(true);
      expect(isDerivedPostLandingTaskId(syntheticId)).toBe(false);

      // Worker task ids are preserved verbatim
      expect(
        resolvePostLandingParentTaskId(`worker/${slug}-e1`, `res-${slug}`)
      ).toBe(`res-${slug}`);

      // Both bare and branch-prefixed derived/speed ids are blocked from recursing (depth <= 1)
      for (const prefix of [
        "followup-",
        "cleanup-",
        "wire-",
        "qa-capture-",
        "speed-",
      ]) {
        expect(isDerivedPostLandingTaskId(`${prefix}${slug}`)).toBe(true);
        expect(isDerivedPostLandingTaskId(`branch-${prefix}${slug}`)).toBe(
          true
        );
      }

      // requiresManualQa=true always emits a qa_capture task traced to first-pass-qa-100
      const cands = inspectLandedDiffForClosure({
        changedFiles: [`packages/repl/src/${slug}.ts`],
        commitSha: "abcdef123456",
        parentTaskId: syntheticId,
        requiresManualQa: true,
      });
      const qaCand = cands.find((c) => c.originKind === "qa_capture");
      expect(qaCand).toBeDefined();
      expect(qaCand?.goalId).toBe("first-pass-qa-100");
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "landing an interactive UI feature branch via --branches triggers qa_capture, wire_up, merge_landed event, and bounded idempotent velocity speed-* tasks",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-uplc-${slug}-`));
        const repo = join(tmp, "repo");
        const slotDir = join(tmp, "slots");
        const storePath = join(tmp, "lion-project.sqlite");
        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(repo, "README.md"), "# test\n", "utf8");
          git(repo, ["add", "README.md"]);
          git(repo, ["commit", "-m", "init"]);

          // Interactive feature branch touching a UI file (packages/repl/src/...) without ops/AGENTS wiring
          const branch = `feature_${slug}`;
          git(repo, ["checkout", "-b", branch, "main"]);
          mkdirSync(join(repo, "packages/repl/src"), { recursive: true });
          writeFileSync(
            join(repo, `packages/repl/src/${slug}.ts`),
            `// TODO: polish ${slug} keyboard focus\nexport const view_${slug} = 1;\n`,
            "utf8"
          );
          git(repo, ["add", "."]);
          git(repo, ["commit", "-m", `feat(repl): add ${slug} view`]);
          git(repo, ["checkout", "main"]);

          // Seed slow live iteration timings into the isolated SQLite store
          const now = Date.now();
          appendCoordIterationTimingsBatch(storePath, [
            {
              branch,
              detail: "pre-commit",
              durationMs: 310_000,
              loopKind: "pre_commit",
              ok: true,
              phase: "total",
              recordedAtMs: now - 4000,
              source: "pre-commit",
            },
            {
              branch,
              detail: "pre-commit",
              durationMs: 260_000,
              loopKind: "pre_commit",
              ok: true,
              phase: "affected_tests",
              recordedAtMs: now - 3900,
              source: "pre-commit",
            },
            {
              branch,
              detail: "merge-queue",
              durationMs: 320_000,
              loopKind: "merge_queue",
              ok: true,
              phase: "total",
              recordedAtMs: now - 2000,
              source: "merge-queue",
            },
            {
              branch,
              detail: "merge-queue",
              durationMs: 188_000,
              loopKind: "merge_queue",
              ok: true,
              phase: "regen_history_write",
              recordedAtMs: now - 1900,
              source: "merge-queue",
            },
          ]);

          // Land via explicit --branches mode (useDb=false!)
          const report = await runGitSpeculativeMergeCycle({
            branches: [branch],
            dryRun: false,
            refreshProbes: false,
            repoRoot: repo,
            slotDir,
            storePath,
            targetBranch: "main",
            useDb: false,
            validateWorktree: () => Promise.resolve({ ok: true }),
          });
          expect(report.cycle.merged).toHaveLength(1);

          // Verify ALL 4 structural guarantees persisted cleanly into SQLite WAL!
          const handle = await openSharedQueueSession(repo, storePath, {
            readOnly: true,
          });
          try {
            const tasks = await queryRows(handle.session, [
              "query",
              ["work/task", "?id", "?title", "?mag", "?status", "?at"],
            ]);
            const taskIds = tasks.map((r) => String(r.id));
            expect(taskIds.some((id) => id.startsWith("wire-branch-"))).toBe(
              true
            );
            expect(taskIds.some((id) => id.startsWith("cleanup-branch-"))).toBe(
              true
            );
            expect(
              taskIds.some((id) => id.startsWith("qa-capture-branch-"))
            ).toBe(true);
            const speedIds = taskIds.filter((id) => id.startsWith("speed-"));
            expect(speedIds.length).toBeGreaterThanOrEqual(1);
            expect(speedIds.length).toBeLessThanOrEqual(
              MAX_AUTO_VELOCITY_TASKS_PER_CYCLE
            );

            const provs = await queryTaskProvenance(handle.session);
            expect(provs.some((p) => p.originKind === "qa_capture")).toBe(true);
            expect(
              provs.some(
                (p) =>
                  p.originKind === "metric_hill_climb" &&
                  p.goalId === "iteration-speed-fast"
              )
            ).toBe(true);
          } finally {
            handle.close();
          }

          // Verify merge_landed live event was emitted even under --branches mode
          const events = readCoordAgentEvents(storePath, 20);
          expect(
            events.some(
              (ev) => ev.eventKind === "merge_landed" && ev.branch === branch
            )
          ).toBe(true);

          // Verify strict idempotence on re-running velocity bottleneck auto-enqueue
          const writeHandle = await openSharedQueueSession(repo, storePath);
          try {
            const summary = readIterationSpeedSummary(storePath, 500);
            expect(
              planVelocityBottleneckTasks(summary).length
            ).toBeLessThanOrEqual(MAX_AUTO_VELOCITY_TASKS_PER_CYCLE);
            const secondRun = await enqueueVelocityBottleneckTasksOnSession(
              writeHandle.session,
              summary
            );
            expect(secondRun).toEqual([]);
          } finally {
            writeHandle.close();
          }

          // Verify fast summary plans 0 velocity tasks
          const fastSummary = summarizeIterationSpeed([
            {
              branch: "main",
              detail: "",
              durationMs: 12_000,
              loopKind: "pre_commit",
              ok: true,
              phase: "total",
              recordedAtMs: now,
              source: "pre-commit",
              timingId: "fast-1",
            },
            {
              branch: "main",
              detail: "",
              durationMs: 8000,
              loopKind: "pre_commit",
              ok: true,
              phase: "policy",
              recordedAtMs: now,
              source: "pre-commit",
              timingId: "fast-2",
            },
          ]);
          expect(planVelocityBottleneckTasks(fastSummary)).toEqual([]);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it("verifies all 5 formal/SMT/combinatorial proofs, all 4 TLA+ proofs live in Mission Control, and 0 policy invariant violations", () => {
    const allProofs = runOpsFormalVerification(REPO_ROOT);
    const expected = [
      "closure:universal_landing_trigger",
      "closure:velocity_auto_enqueue_idempotent",
      "closure:velocity_sla_completeness",
      "closure:velocity_batch_cap_smt",
      "closure:combinatorial_landing_matrix_exhaustive",
      "tla:universal_closure_safety_invariant",
      "tla:universal_closure_bypass_counterexample",
      "tla:universal_closure_liveness",
      "tla:universal_closure_refines",
    ];
    for (const name of expected) {
      const row = allProofs.find((r) => r.name === name);
      expect(row, `missing Mission Control proof: ${name}`).toBeDefined();
      expect(row?.holds, `proof holds=false: ${name}`).toBe(true);
      expect(row?.valid, `proof valid=false: ${name}`).toBe(true);
    }

    expect(collectUniversalPostLandingClosureAtoms(REPO_ROOT)).toEqual([]);
  });

  it.prop(
    "suppresses false-positive wire_up tasks for internal metrics/history/site-runtime/examples specs and ceiling/repair/consolidation maintenance tasks while keeping cleanup, qa_capture, and genuine runtime feature wire_up intact",
    { slug: slugArb },
    ({ slug }) => {
      // Runtime feature specs and runtime package sources are classified as runtime feature code
      for (const runtimePath of [
        `specs/${slug}.lion.json`,
        `specs/core/${slug}.lion.json`,
        `specs/cli/${slug}.lion.json`,
        `specs/repl/${slug}.lion.json`,
        `specs/agent/${slug}.lion.json`,
        `specs/ui/${slug}.lion.json`,
        `packages/core/src/${slug}.ts`,
        `packages/cli/src/${slug}.ts`,
        `packages/repl/src/${slug}.ts`,
        `packages/agent/src/${slug}.ts`,
        `packages/ui/src/${slug}.ts`,
      ]) {
        expect(isRuntimeFeatureCodePath(runtimePath)).toBe(true);
      }

      // Internal tooling/history/site-runtime/examples specs, metrics sources, and test files are excluded
      for (const internalPath of [
        `specs/metrics/${slug}.lion.json`,
        `specs/history/${slug}.lion.json`,
        `specs/site-runtime/${slug}.lion.json`,
        `specs/examples/${slug}.lion.json`,
        `packages/metrics/src/${slug}.ts`,
        `packages/core/src/tests/${slug}.test.ts`,
        `packages/ui/src/${slug}.test.ts`,
      ]) {
        expect(isRuntimeFeatureCodePath(internalPath)).toBe(false);
      }

      // Maintenance, ceiling-split, repair, and consolidation task ids suppress wire_up
      for (const prefix of [
        "fix-ceiling-",
        "fix-eval-",
        "fix-self-eval-",
        "self-eval-",
        "fix-main-",
        "fix-async-verify-",
        "async-verify-",
        "fix-alignment-",
        "consolidate-",
        "uit-unused-kernel-exports-",
        "unused-kernel-exports-",
      ]) {
        expect(isMaintenanceParentTaskId(`${prefix}${slug}`)).toBe(true);
        expect(isMaintenanceParentTaskId(`branch-${prefix}${slug}`)).toBe(true);
        expect(
          isMaintenanceParentTaskId(`  ${prefix.toUpperCase()}${slug}  `)
        ).toBe(true);
      }
      expect(isMaintenanceParentTaskId(`res-${slug}`)).toBe(false);
      expect(isMaintenanceParentTaskId(`branch-feat-${slug}`)).toBe(false);

      // Regression: unused-kernel-exports retirement waves (like uit-unused-kernel-exports-core-agent-history) emit 0 wire_up tasks
      const unusedKernelWaveCands = inspectLandedDiffForClosure({
        changedFiles: [
          `specs/agent/${slug}.lion.json`,
          `packages/core/src/logic/${slug}.ts`,
          "policy/invariants/unused-kernel-exports.json",
        ],
        commitSha: "cdf98d610a42",
        parentTaskId: "uit-unused-kernel-exports-core-agent-history",
        requiresManualQa: false,
      });
      expect(unusedKernelWaveCands).toEqual([]);

      // Regression: internal policy ceiling split (like fix-ceiling-metrics-policy-ts) emits 0 wire_up tasks
      const policyCeilingCands = inspectLandedDiffForClosure({
        changedFiles: [
          `specs/metrics/${slug}.lion.json`,
          `specs/metrics/${slug}-collectors.lion.json`,
          `packages/metrics/src/${slug}.ts`,
          `packages/metrics/src/${slug}-collectors.ts`,
        ],
        commitSha: "576f4a20893e",
        parentTaskId: `fix-ceiling-metrics-${slug}-ts`,
        requiresManualQa: false,
      });
      expect(policyCeilingCands).toEqual([]);

      // Even if a fix-ceiling-* split touches a runtime package file, wire_up is suppressed while cleanup & qa_capture remain active
      const runtimeCeilingCands = inspectLandedDiffForClosure({
        changedFiles: [`packages/cli/src/${slug}.ts`],
        commitSha: "576f4a20893e",
        diffText: `+// TODO: follow up ${slug}\n`,
        parentTaskId: `fix-ceiling-cli-${slug}-ts`,
        requiresManualQa: true,
      });
      expect(runtimeCeilingCands.map((c) => c.originKind).sort()).toEqual([
        "cleanup",
        "qa_capture",
      ]);

      // Genuine runtime feature tasks still emit wire_up when neither Mission Control nor AGENTS.md is touched
      const featureCands = inspectLandedDiffForClosure({
        changedFiles: [`specs/${slug}.lion.json`],
        commitSha: "deadbeef1234",
        parentTaskId: `res-${slug}`,
        requiresManualQa: false,
      });
      expect(featureCands.map((c) => c.originKind)).toEqual(["wire_up"]);
    },
    { arbitrary: { runs: 40 } }
  );
});
