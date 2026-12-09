import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import {
  addUserPrinciple,
  classifyPathsQaSurface,
  collectOpsAlignmentSnapshot,
  flagLandedTask,
  formatActivePrinciplesPromptBlock,
  queryUserPrinciples,
  recordIntentSignal,
  toggleUserPrinciple,
} from "../ops-alignment.ts";
import { checkAlignmentEvalHealth } from "../ops-conductor.ts";
import {
  alignmentMisalignmentWeight,
  classifyQaSurfaceFromPath,
  computeAlignmentScorePct,
  computeAutonomyRatePct,
  isAllowedOpsAction,
  taskRequiresLiveQa,
} from "../ops-kernel.ts";
import type { OpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  normalizeOpsTabValue,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  claimWorkTask,
  completeMergedWorkTask,
  enqueueWorkTask,
  markWorkTaskMerging,
  queryRows,
  settleMergeItemAndTaskAtomic,
} from "../work-queue.ts";
import { buildWorkerPrompt } from "../worker-cli-helpers.ts";

const SLUG_RE = /^[a-z]{4,7}$/;
const FILE_RE = /^[a-z]{3,8}$/;

const emptySnapshot = (): OpsSnapshot => ({
  boardPosts: [],
  branches: { researchBranches: [], workerBranches: [] },
  budget: {
    dailyCapCents: 1200,
    dateCompact: "20261206",
    spentTodayCents: 0,
    spentWeekCents: 0,
    weeklyCapCents: 6000,
  },
  childApprovalDecisions: [],
  claimableCount: 0,
  frictionEvents: [],
  frontier: {
    coveredNiches: 10,
    domains: [],
    levels: [],
    rows: [],
    totalNiches: 54,
    uncoveredNiches: 44,
  },
  inboxItems: [],
  liveWorkers: [],
  mergeItems: [],
  milestones: [],
  pendingChildApprovals: [],
  processes: [],
  researchRuns: [],
  roadmap: [],
  roadmapLoaded: false,
  scopeLocks: [],
  scoutLeads: [],
  stalledTasks: [],
  storePath: "/tmp/test.sqlite",
  tasks: [],
  telemetry: [],
  updatedAt: new Date().toISOString(),
  verificationGates: [],
  workBriefs: [],
  workerRuns: [],
});

describe("Unified single-queue selective QA & measurable intent alignment", () => {
  it.prop(
    "classifyQaSurfaceFromPath and taskRequiresLiveQa select automated live QA capture strictly for UI/CLI/user-facing surfaces and keep internal/test edits capture-free",
    {
      fname: Arbitrary.schema(Schema.String.check(Schema.isPattern(FILE_RE))),
      internalPrefix: Arbitrary.schema(
        Schema.Literals([
          "packages/core/src/",
          "specs/core/",
          "policy/invariants/",
          "research/runs/",
          "docs-model/blog/",
          "packages/metrics/src/policy/",
          "packages/metrics/ops/proofs/",
          "specs/metrics/ops-kernel-",
        ])
      ),
      userPrefix: Arbitrary.schema(
        Schema.Literals([
          "packages/ui/src/",
          "specs/ui/",
          "packages/repl/src/",
          "specs/repl/",
          "packages/cli/src/",
          "specs/cli/",
          "packages/rex/src/",
          "packages/site-runtime/src/",
        ])
      ),
    },
    ({ fname, internalPrefix, userPrefix }) => {
      const userPath = `${userPrefix}${fname}.ts`;
      const internalPath = `${internalPrefix}${fname}.ts`;
      const testPath = `${userPrefix}tests/${fname}.test.ts`;

      const userSurf = classifyQaSurfaceFromPath(userPath);
      expect(userSurf).not.toBe("internal");
      expect(taskRequiresLiveQa(userSurf, `Update ${fname}`)).toBe(true);
      expect(taskRequiresLiveQa(userSurf, `Update ${fname} [qa:auto]`)).toBe(
        false
      );

      expect(classifyQaSurfaceFromPath(internalPath)).toBe("internal");
      expect(classifyQaSurfaceFromPath(testPath)).toBe("internal");
      expect(taskRequiresLiveQa("internal", `Refactor ${fname}`)).toBe(false);
      expect(
        taskRequiresLiveQa("internal", `Refactor ${fname} [qa:live]`)
      ).toBe(true);

      const mixed = classifyPathsQaSurface(
        [internalPath, testPath, userPath],
        `Mixed ${fname}`
      );
      expect(mixed.requiresLiveQa).toBe(true);
      expect(mixed.userFacingFiles).toEqual([userPath]);

      const pureInternal = classifyPathsQaSurface(
        [internalPath, testPath],
        `Internal ${fname}`
      );
      expect(pureInternal.requiresLiveQa).toBe(false);
      expect(pureInternal.surface).toBe("internal");
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "computeAlignmentScorePct and computeAutonomyRatePct are honest when unmeasured, bounded in [0, 100], and monotonic under misalignment",
    {
      aligned: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 200, minimum: 0 }))
      ),
      autoDone: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 200, minimum: 0 }))
      ),
      extraMisaligned: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 50, minimum: 1 }))
      ),
      misaligned: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 200, minimum: 0 }))
      ),
      totalLanded: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 200, minimum: 0 }))
      ),
    },
    ({ aligned, autoDone, extraMisaligned, misaligned, totalLanded }) => {
      expect(computeAlignmentScorePct(0, 0)).toBe(-1);
      expect(computeAutonomyRatePct(0, 0)).toBe(-1);

      if (aligned + misaligned > 0) {
        const score = computeAlignmentScorePct(aligned, misaligned);
        expect(score).toBeGreaterThanOrEqual(0);
        expect(score).toBeLessThanOrEqual(100);
        const degraded = computeAlignmentScorePct(
          aligned,
          misaligned + extraMisaligned
        );
        expect(degraded).toBeLessThanOrEqual(score);
      }

      if (totalLanded > 0) {
        const autoPct = computeAutonomyRatePct(autoDone, totalLanded);
        expect(autoPct).toBeGreaterThanOrEqual(0);
        expect(autoPct).toBeLessThanOrEqual(100);
      }

      expect(alignmentMisalignmentWeight("wrong_intent")).toBe(2);
      expect(alignmentMisalignmentWeight("mental_model_gap")).toBe(2);
      expect(alignmentMisalignmentWeight("defect_regression")).toBe(1);
      expect(alignmentMisalignmentWeight("overengineered_scope")).toBe(1);
      expect(alignmentMisalignmentWeight("none")).toBe(0);

      expect(isAllowedOpsAction("approve-qa")).toBe(false);
      expect(isAllowedOpsAction("fail-qa")).toBe(false);
      for (const act of [
        "flag-task",
        "record-intent-signal",
        "add-user-principle",
        "toggle-user-principle",
      ]) {
        expect(isAllowedOpsAction(act)).toBe(true);
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "SQLite settlement lands every task as done, operator flags reopen landed tasks without gating, living user principles, and prompt injection work end-to-end",
    {
      mismatchKind: Arbitrary.schema(
        Schema.Literals([
          "wrong_intent",
          "mental_model_gap",
          "defect_regression",
          "overengineered_scope",
        ])
      ),
      slug: Arbitrary.schema(Schema.String.check(Schema.isPattern(SLUG_RE))),
    },
    ({ mismatchKind, slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-sel-qa-"));
        const dbPath = join(tmpDir, "queue.sqlite");
        try {
          const handle = await openSharedQueueSession(REPOSITORY, dbPath);
          try {
            const internalId = `int-${slug}`;
            const uiId = `ui-${slug}`;
            await enqueueWorkTask(handle.session, {
              id: internalId,
              magnitude: "S",
              title: `Core refactor ${slug}`,
            });
            await enqueueWorkTask(handle.session, {
              id: uiId,
              magnitude: "M",
              title: `Mission Control polish ${slug}`,
            });

            const cInt = await claimWorkTask(handle.session, {
              agentId: "worker-1",
              nowMs: 1000,
              taskId: internalId,
              ttlMs: 60_000,
            });
            await markWorkTaskMerging(handle.session, {
              agentId: "worker-1",
              epoch: cInt.epoch,
              taskId: internalId,
            });
            const sInt = await settleMergeItemAndTaskAtomic(handle.session, {
              baseSha: "aaa111",
              branch: `worker/${internalId}-e${cInt.epoch}`,
              epoch: cInt.epoch,
              headSha: "bbb222",
              id: `mq-${internalId}-e${cInt.epoch}`,
              outcome: "merged",
              qaSurface: "internal",
              qaTouchedSummary: "Internal changes only",
              requiresLiveQa: false,
            });
            expect(sInt.taskStatus).toBe("done");

            const cUi = await claimWorkTask(handle.session, {
              agentId: "worker-2",
              nowMs: 1000,
              taskId: uiId,
              ttlMs: 60_000,
            });
            await markWorkTaskMerging(handle.session, {
              agentId: "worker-2",
              epoch: cUi.epoch,
              taskId: uiId,
            });
            const sUi = await settleMergeItemAndTaskAtomic(handle.session, {
              baseSha: "aaa111",
              branch: `worker/${uiId}-e${cUi.epoch}`,
              epoch: cUi.epoch,
              headSha: "ccc333",
              id: `mq-${uiId}-e${cUi.epoch}`,
              outcome: "merged",
              qaSurface: "ui",
              qaTouchedSummary: "packages/metrics/ops/app.lion.json",
              requiresLiveQa: true,
            });
            // A UI landing completes immediately: nothing waits on a human
            expect(sUi.taskStatus).toBe("done");

            // Recovery helper is idempotent on landed tasks
            await completeMergedWorkTask(handle.session, uiId);
            const rowsAfterRecovery = await queryRows(handle.session, [
              "query",
              ["work/task", ["quote", uiId], "?_t", "?_m", "?status", "?_c"],
            ]);
            expect(rowsAfterRecovery[0]?.status).toBe("done");

            // Unmeasured alignment before any operator flag or signal
            const snap0 = await collectOpsAlignmentSnapshot(
              handle.session,
              [
                {
                  id: internalId,
                  status: "done",
                  title: `Core refactor ${slug}`,
                },
                {
                  id: uiId,
                  status: "done",
                  title: `Mission Control polish ${slug}`,
                },
              ],
              [],
              []
            );
            expect(snap0.intentAlignmentPct).toBeNull();
            expect(snap0.confidence).toBe("unmeasured");
            expect(snap0.autoDoneCount).toBe(2);
            expect(snap0.autonomyRatePct).toBe(100);
            expect(snap0.liveQaLandedCount).toBe(1);
            expect(snap0.firstPassQaPct).toBe(100);
            expect(snap0.liveQaItems.map((i) => [i.taskId, i.flagged])).toEqual(
              [[uiId, false]]
            );

            // Only landed tasks can be flagged
            await expect(
              flagLandedTask(
                handle.session,
                `missing-${slug}`,
                mismatchKind,
                ""
              )
            ).rejects.toThrow();

            // Operator flags the landed UI task -> reopens it, records misalignment & friction
            const failRes = await flagLandedTask(
              handle.session,
              uiId,
              mismatchKind,
              `Clarify button state for ${slug}`
            );
            expect(failRes.mismatchKind).toBe(mismatchKind);
            const rowsAfterFail = await queryRows(handle.session, [
              "query",
              ["work/task", ["quote", uiId], "?_t", "?_m", "?status", "?_c"],
            ]);
            expect(rowsAfterFail[0]?.status).toBe("open");

            // Re-claim and re-land epoch 2 -> done again with no approval step
            const cUi2 = await claimWorkTask(handle.session, {
              agentId: "worker-2",
              nowMs: 2000,
              taskId: uiId,
              ttlMs: 60_000,
            });
            expect(cUi2.epoch).toBeGreaterThan(cUi.epoch);
            await markWorkTaskMerging(handle.session, {
              agentId: "worker-2",
              epoch: cUi2.epoch,
              taskId: uiId,
            });
            await settleMergeItemAndTaskAtomic(handle.session, {
              baseSha: "ccc333",
              branch: `worker/${uiId}-e${cUi2.epoch}`,
              epoch: cUi2.epoch,
              headSha: "ddd444",
              id: `mq-${uiId}-e${cUi2.epoch}`,
              outcome: "merged",
              qaSurface: "ui",
              qaTouchedSummary: "packages/metrics/ops/app.lion.json",
              requiresLiveQa: true,
            });
            await recordIntentSignal(
              handle.session,
              uiId,
              "aligned_confirm",
              true,
              `Confirmed alignment ${slug}`
            );

            // Living user principles persist, toggle, and inject into worker prompt
            const added = await addUserPrinciple(
              handle.session,
              `Clarity ${slug}`,
              `Keep ${slug} direct and minimal.`
            );
            await toggleUserPrinciple(
              handle.session,
              "p-workers-auto-drain",
              false
            );
            const principles = await queryUserPrinciples(handle.session);
            const block = formatActivePrinciplesPromptBlock(principles);
            expect(block).toContain(`Clarity ${slug}`);
            expect(block).not.toContain("Automatic Queue Drain");

            const prompt = buildWorkerPrompt(
              uiId,
              `Polish ${slug}`,
              "worker-1",
              1,
              `worker/${uiId}-e1`,
              "S",
              undefined,
              undefined,
              principles
            );
            expect(prompt).toContain(`Clarity ${slug}`);

            const snap1 = await collectOpsAlignmentSnapshot(
              handle.session,
              [
                {
                  id: internalId,
                  status: "done",
                  title: `Core refactor ${slug}`,
                },
                {
                  id: uiId,
                  status: "done",
                  title: `Mission Control polish ${slug}`,
                },
              ],
              [],
              []
            );
            expect(snap1.liveQaLandedCount).toBe(1);
            expect(snap1.liveQaItems[0]?.flagged).toBe(true);
            expect(snap1.firstPassQaPct).toBe(0);
            expect(snap1.alignedCount).toBe(1);
            expect(snap1.misalignedCount).toBe(1);
            expect(snap1.intentAlignmentPct).not.toBeNull();
            expect(snap1.intentAlignmentPct ?? 0).toBeGreaterThan(0);
            expect(snap1.intentAlignmentPct ?? 100).toBeLessThan(100);
            expect(
              snap1.principles.some(
                (p) => p.principleId === added.principleId && p.active
              )
            ).toBe(true);
          } finally {
            await handle.close();
          }
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "app.lion.json removes the top-level Merge tab, aliases legacy merge -> queue, renders Alignment + recently landed live-QA changes with Flag actions cleanly, and passes verifyUiTree",
    { slug: Arbitrary.schema(Schema.String.check(Schema.isPattern(SLUG_RE))) },
    ({ slug }) =>
      Effect.gen(function* () {
        expect(normalizeOpsTabValue("merge")).toBe("queue");
        expect(normalizeOpsTabValue("queue")).toBe("queue");

        const snap: OpsSnapshot = {
          ...emptySnapshot(),
          alignment: {
            alignedCount: 5,
            autoDoneCount: 8,
            autonomyRatePct: 80,
            confidence: "medium",
            firstPassQaPct: 100,
            intentAlignmentPct: 83,
            interventionsPerLandedTask: 0.6,
            liveQaLandedCount: 1,
            mentalModelClarityPct: 100,
            misalignedCount: 1,
            mismatchBreakdown: {
              defectRegression: 1,
              mentalModelGap: 0,
              overengineeredScope: 0,
              wrongIntent: 0,
            },
            liveQaItems: [
              {
                changedFiles: ["packages/metrics/ops/app.lion.json"],
                commitSha: "abc1234def",
                commitSubject: `feat(ops): UI polish ${slug}`,
                diffPreview: "+ui polish diff",
                diffStat: "1 file changed, 12 insertions(+)",
                epoch: 1,
                fileStat: " packages/metrics/ops/app.lion.json | 12 ++",
                flagged: false,
                landedMs: Date.now(),
                surface: "ui",
                taskId: `ui-${slug}`,
                title: `UI polish ${slug}`,
                touchedSummary: "packages/metrics/ops/app.lion.json",
                verifyTarget:
                  "Open http://127.0.0.1:3040/ (Mission Control live UI)",
              },
            ],
            preventableInterventionPct: 16,
            principles: [
              {
                active: true,
                principleId: "p-single-queue-dod",
                statement: "Merged into main is done.",
                status: "active",
                title: "Single Queue DoD",
                updatedMs: 0,
              },
            ],
            proposedPrinciples: [],
            proposedPrinciplesCount: 0,
            ratedDecisions: 6,
            recentReviews: [],
            recentSignals: [],
            totalLandedCount: 10,
          },
          tasks: [
            {
              blockedBy: [],
              createdAt: 1,
              hasExpiredLease: false,
              id: `ui-${slug}`,
              isBlocked: false,
              isClaimable: false,
              leaseAgent: undefined,
              leaseEpoch: 1,
              magnitude: "M",
              qaSurface: "ui",
              requiresLiveQa: true,
              status: "done",
              title: `UI polish ${slug}`,
            },
          ],
        };

        for (const tab of ["overview", "queue", "merge"] as const) {
          const tree = buildOpsDashboardUi(
            snap,
            { ...createDefaultOpsUiState(), activeTab: tab },
            []
          );
          const json = JSON.stringify(tree);
          expect(json).not.toContain('"id":"ops-tab-merge"');
          expect(json).not.toContain('"label":"Merge"');
          if (tab === "overview") {
            expect(json).toContain("ops-alignment-card");
            expect(json).toContain("ops-principles-card");
            expect(json).toContain("Nothing waits on you");
          } else {
            expect(json).toContain("ops-qa-pending-card");
            expect(json).not.toContain("Approve QA");
            expect(json).not.toContain("awaiting_qa");
            expect(json).toContain('"type":"flag-task"');
            expect(json).toContain(`ui-${slug}`);
          }
          const verified = yield* verifyUiTree(tree, {
            id: `ops-sel-qa-${tab}-${slug}`,
            viewId: tab,
          });
          expect(verified.violations).toEqual([]);
          expect(verified.hardPassed).toBe(true);
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "firstPassQaPct measures live-QA landings never flagged (not worker lease epoch === 1) and exposes untruncated qaReviewCount",
    {
      epochOneCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 13, minimum: 8 }))
      ),
      retriedWorkerCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 6, minimum: 5 }))
      ),
      retryEpoch: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 5, minimum: 2 }))
      ),
      slug: Arbitrary.schema(Schema.String.check(Schema.isPattern(SLUG_RE))),
    },
    ({ epochOneCount, retriedWorkerCount, retryEpoch, slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-fpqa-epoch-"));
        const dbPath = join(tmpDir, "queue.sqlite");
        try {
          const handle = await openSharedQueueSession(REPOSITORY, dbPath);
          try {
            const totalFirstPass = epochOneCount + retriedWorkerCount;
            const taskMeta: {
              readonly id: string;
              readonly status: string;
              readonly title: string;
            }[] = [];

            for (let i = 0; i < totalFirstPass; i += 1) {
              const tid = `fp-${slug}-${i}`;
              const ep = i < epochOneCount ? 1 : retryEpoch;
              const title = `UI polish ${slug} #${i}`;
              await enqueueWorkTask(handle.session, {
                id: tid,
                magnitude: "S",
                title,
              });
              await settleMergeItemAndTaskAtomic(handle.session, {
                baseSha: "aaa111",
                branch: `worker/${tid}-e${ep}`,
                epoch: ep,
                headSha: `bbb${i}`,
                id: `mq-${tid}-e${ep}`,
                outcome: "merged",
                qaSurface: "ui",
                qaTouchedSummary: "packages/metrics/ops/app.lion.json",
                requiresLiveQa: true,
              });
              taskMeta.push({ id: tid, status: "done", title });
            }

            const snapAllFirstPass = await collectOpsAlignmentSnapshot(
              handle.session,
              taskMeta,
              [],
              []
            );
            // No flags: every live-QA landing passes first time, with no human verdict needed
            expect(snapAllFirstPass.intentAlignmentPct).toBeNull();
            expect(snapAllFirstPass.firstPassQaPct).toBe(100);
            expect(snapAllFirstPass.liveQaLandedCount).toBe(totalFirstPass);
            expect(snapAllFirstPass.qaReviewCount).toBe(0);
            expect(snapAllFirstPass.recentReviews.length).toBeLessThanOrEqual(
              12
            );

            // Flag a retried-worker task after it lands (epoch >= 2), then it re-lands at epoch + 1 with no approval step
            const failTid = `fp-fail-${slug}`;
            const failTitle = `UI polish retry-fail ${slug}`;
            await enqueueWorkTask(handle.session, {
              id: failTid,
              magnitude: "S",
              title: failTitle,
            });
            await settleMergeItemAndTaskAtomic(handle.session, {
              baseSha: "aaa111",
              branch: `worker/${failTid}-e${retryEpoch}`,
              epoch: retryEpoch,
              headSha: "ccc111",
              id: `mq-${failTid}-e${retryEpoch}`,
              outcome: "merged",
              qaSurface: "ui",
              qaTouchedSummary: "packages/metrics/ops/app.lion.json",
              requiresLiveQa: true,
            });
            await flagLandedTask(
              handle.session,
              failTid,
              "defect_regression",
              `Flagged after landing for ${slug}`
            );
            await settleMergeItemAndTaskAtomic(handle.session, {
              baseSha: "ccc111",
              branch: `worker/${failTid}-e${retryEpoch + 1}`,
              epoch: retryEpoch + 1,
              headSha: "ddd222",
              id: `mq-${failTid}-e${retryEpoch + 1}`,
              outcome: "merged",
              qaSurface: "ui",
              qaTouchedSummary: "packages/metrics/ops/app.lion.json",
              requiresLiveQa: true,
            });
            taskMeta.push({ id: failTid, status: "done", title: failTitle });

            const snapAfterOneFail = await collectOpsAlignmentSnapshot(
              handle.session,
              taskMeta,
              [],
              []
            );
            expect(snapAfterOneFail.qaReviewCount).toBe(1);
            expect(snapAfterOneFail.firstPassQaPct).toBe(
              Math.floor((totalFirstPass * 100) / (totalFirstPass + 1))
            );
          } finally {
            await handle.close();
          }

          // checkAlignmentEvalHealth must NOT false-alarm when no landing is flagged
          const tmpHealthyDir = mkdtempSync(
            join(tmpdir(), "lion-fpqa-healthy-")
          );
          const healthyDbPath = join(tmpHealthyDir, "queue.sqlite");
          try {
            const h2 = await openSharedQueueSession(REPOSITORY, healthyDbPath);
            try {
              const totalHealthy = epochOneCount + retriedWorkerCount;
              for (let i = 0; i < totalHealthy; i += 1) {
                const tid = `ok-${slug}-${i}`;
                const ep = i < epochOneCount ? 1 : retryEpoch;
                await enqueueWorkTask(h2.session, {
                  id: tid,
                  magnitude: "S",
                  title: `Healthy UI ${slug} #${i}`,
                });
                await settleMergeItemAndTaskAtomic(h2.session, {
                  baseSha: "aaa111",
                  branch: `worker/${tid}-e${ep}`,
                  epoch: ep,
                  headSha: `eee${i}`,
                  id: `mq-${tid}-e${ep}`,
                  outcome: "merged",
                  qaSurface: "ui",
                  qaTouchedSummary: "packages/metrics/ops/app.lion.json",
                  requiresLiveQa: true,
                });
              }
            } finally {
              await h2.close();
            }
            const health = await checkAlignmentEvalHealth(
              REPOSITORY,
              healthyDbPath,
              "9b9d5786abcd",
              3,
              80,
              true
            );
            expect(health.alignmentScorePct).toBeNull();
            expect(health.firstPassQaPct).toBe(100);
            expect(health.alignmentVerdicts).toBe(0);
            expect(health.alignmentRegressed).toBe(false);
            expect(health.enqueuedAlignmentTaskId).toBeUndefined();
          } finally {
            rmSync(tmpHealthyDir, { force: true, recursive: true });
          }
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it("formal-spec and tla-model pass 100% including all 6 selective QA and intent alignment proofs", () => {
    const checks = runOpsFormalVerification(REPOSITORY);
    expect(checks.length).toBeGreaterThanOrEqual(104);
    for (const c of checks) {
      expect(c.holds).toBe(true);
      expect(c.valid).toBe(true);
    }
    const names = new Set(checks.map((c) => c.name));
    for (const req of [
      "selective_qa_gate_soundness",
      "alignment_score_honesty_and_monotonicity",
      "qa_review_non_forgery_smt",
      "single_queue_selective_qa_safety",
      "landed_task_waits_on_human_bug_caught",
      "selective_qa_liveness",
    ]) {
      expect(names.has(req)).toBe(true);
    }
  });
});
