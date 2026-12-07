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
});
