import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { gitExec } from "../hot-reload.ts";
import { pruneStaleTempWorktrees } from "../merge-queue-recovery.ts";
import {
  adoptUserPrinciple,
  collectOpsAlignmentSnapshot,
  dismissUserPrinciple,
  failTaskQa,
  formatActivePrinciplesPromptBlock,
  inspectLandedQaCommit,
  queryUserPrinciples,
  recordIntentSignal,
  settleMergedItemWithSelectiveQa,
} from "../ops-alignment.ts";
import { checkAlignmentEvalHealth } from "../ops-conductor.ts";
import {
  buildQaVerificationTarget,
  canPruneTempWorktree,
  detectAlignmentEvalRegression,
  isAllowedOpsAction,
  shouldProposePrincipleFromMismatch,
} from "../ops-kernel.ts";
import type { OpsSnapshot } from "../ops-snapshot.ts";
import { buildOpsDashboardUi, createDefaultOpsUiState } from "../ops-ui.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { enqueueWorkTask, queryRows } from "../work-queue.ts";
import {
  ensureWorkerWorktreeExists,
  isWorktreeDirty,
  readWorktreeOwnerPid,
  writeWorktreeOwnerPid,
} from "../worktree-lifecycle.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/))
);

const initTempGitRepo = (dir: string): string => {
  gitExec(dir, ["init", "-b", "main"]);
  gitExec(dir, ["config", "user.email", "test@lionlang.dev"]);
  gitExec(dir, ["config", "user.name", "Lion Test"]);
  writeFileSync(join(dir, "README.md"), "# temp\n", "utf8");
  gitExec(dir, ["add", "README.md"]);
  gitExec(dir, ["commit", "-m", "init"]);
  return gitExec(dir, ["rev-parse", "HEAD"]).stdout.trim();
};

describe("10s Live QA verification cards, closed-loop principle proposals, self-eval alignment, and temp-worktree hygiene", () => {
  it.prop(
    "verified kernel guards clamp ports, require wrong_intent/mental_model_gap for proposals, stay honest on unmeasured self-eval, and fail closed on temp worktree pruning",
    {
      port: intBetween(-500, 70_000),
      verdicts: intBetween(0, 12),
      minVerdicts: intBetween(1, 5),
      threshold: intBetween(50, 95),
      score: intBetween(-1, 100),
      ahead: intBetween(0, 5),
      ageMs: intBetween(0, 2_000_000),
    },
    ({ port, verdicts, minVerdicts, threshold, score, ahead, ageMs }) => {
      // 1. Action allowlist includes adopt/dismiss principle actions
      expect(isAllowedOpsAction("adopt-user-principle")).toBe(true);
      expect(isAllowedOpsAction("dismiss-user-principle")).toBe(true);

      // 2. buildQaVerificationTarget always yields non-empty actionable instructions
      const uiTarget = buildQaVerificationTarget(
        "ui",
        "packages/metrics/ops/app.lion.json",
        port
      );
      expect(uiTarget).toContain("127.0.0.1:");
      expect(
        buildQaVerificationTarget("cli", "packages/cli/src/main.ts", port)
      ).toContain("packages/cli");
      expect(
        buildQaVerificationTarget(
          "user-facing",
          "packages/site-runtime/build-docs.ts",
          port
        )
      ).toContain("bun run docs");

      // 3. Principle proposal gate only triggers for wrong_intent / mental_model_gap
      expect(shouldProposePrincipleFromMismatch("wrong_intent")).toBe(true);
      expect(shouldProposePrincipleFromMismatch("mental_model_gap")).toBe(true);
      expect(shouldProposePrincipleFromMismatch("defect_regression")).toBe(
        false
      );
      expect(shouldProposePrincipleFromMismatch("overengineered_scope")).toBe(
        false
      );

      // 4. Alignment self-eval honesty: never triggers when unmeasured (-1) or below minVerdicts
      expect(
        detectAlignmentEvalRegression(
          -1,
          -1,
          verdicts,
          verdicts,
          minVerdicts,
          threshold
        )
      ).toBe(false);
      if (verdicts < minVerdicts) {
        expect(
          detectAlignmentEvalRegression(
            0,
            0,
            verdicts,
            verdicts,
            minVerdicts,
            threshold
          )
        ).toBe(false);
      }
      if (score >= threshold) {
        expect(
          detectAlignmentEvalRegression(
            score,
            score,
            verdicts,
            verdicts,
            minVerdicts,
            threshold
          )
        ).toBe(false);
      }

      // 5. Temp worktree hygiene fails closed on non-tmp paths, active leases, dirty working trees, or unmerged commits ahead
      expect(
        canPruneTempWorktree(
          "/Users/dev/Workspace/lion",
          "/tmp",
          true,
          false,
          0,
          true,
          ageMs,
          900_000,
          true,
          false
        )
      ).toBe(false);
      expect(
        canPruneTempWorktree(
          "/tmp/lion-mq-wt-abc",
          "/tmp",
          true,
          true,
          0,
          true,
          ageMs,
          900_000,
          true,
          false
        )
      ).toBe(false);
      expect(
        canPruneTempWorktree(
          "/tmp/lion-worker-wt-abc",
          "/tmp",
          false,
          false,
          0,
          true,
          ageMs,
          900_000,
          true,
          true
        )
      ).toBe(false);
      if (ahead > 0) {
        expect(
          canPruneTempWorktree(
            "/tmp/lion-worker-wt-abc",
            "/tmp",
            false,
            false,
            ahead,
            false,
            ageMs,
            900_000,
            true,
            false
          )
        ).toBe(false);
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "enriches awaiting_qa items with real git diffStat + verifyTarget, keeps proposed principles isolated until adopted, and triggers alignment self-eval regression only at >= minVerdicts",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const repoDir = mkdtempSync(join(tmpdir(), `lion-qa-loop-${slug}-`));
        const storePath = join(repoDir, "lion-project.sqlite");
        try {
          const baseSha = initTempGitRepo(repoDir);
          mkdirSync(join(repoDir, "packages/metrics/ops"), { recursive: true });
          writeFileSync(
            join(repoDir, "packages/metrics/ops/app.lion.json"),
            '["quote", "v2"]\n',
            "utf8"
          );
          gitExec(repoDir, ["add", "packages/metrics/ops/app.lion.json"]);
          gitExec(repoDir, ["commit", "-m", `ui change ${slug}`]);
          const headSha = gitExec(repoDir, ["rev-parse", "HEAD"]).stdout.trim();

          const handle = await openSharedQueueSession(repoDir, storePath);
          try {
            const taskId = `ui-card-${slug}`;
            await enqueueWorkTask(handle.session, {
              id: taskId,
              magnitude: "S",
              title: `Polish Mission Control ${slug}`,
            });
            await settleMergedItemWithSelectiveQa(handle.session, repoDir, {
              baseSha,
              branch: `worker/${taskId}-e1`,
              epoch: 1,
              headSha,
              id: `mq-${taskId}-e1`,
            });

            // 10s verification card info populated from real landed git commit
            const qaInfo = inspectLandedQaCommit(
              repoDir,
              headSha,
              "ui",
              "packages/metrics/ops/app.lion.json",
              3040
            );
            expect(qaInfo.changedFiles).toContain(
              "packages/metrics/ops/app.lion.json"
            );
            expect(qaInfo.diffStat).toContain("1 file changed");
            expect(qaInfo.verifyTarget).toContain("127.0.0.1:3040");

            const snapBefore = await collectOpsAlignmentSnapshot(
              handle.session,
              [{ id: taskId, status: "awaiting_qa", title: `Polish ${slug}` }],
              [],
              [],
              repoDir,
              3040
            );
            expect(snapBefore.pendingQaItems).toHaveLength(1);
            expect(snapBefore.pendingQaItems[0]?.verifyTarget).toContain(
              "127.0.0.1:3040"
            );
            expect(snapBefore.pendingQaItems[0]?.diffStat).toContain(
              "1 file changed"
            );

            // Fail QA with wrong_intent synthesizes a proposed principle (NOT yet active in worker prompts!)
            const failRes = await failTaskQa(
              handle.session,
              taskId,
              "wrong_intent",
              `Always verify ${slug} controls match live state`
            );
            expect(failRes.proposedPrincipleId).toBeDefined();
            const propId = failRes.proposedPrincipleId ?? "";

            const afterFailPrinciples = await queryUserPrinciples(
              handle.session
            );
            const propRow = afterFailPrinciples.find(
              (p) => p.principleId === propId
            );
            expect(propRow?.status).toBe("proposed");
            expect(propRow?.active).toBe(false);
            // Proposed principle must NEVER leak into autonomous worker prompt before adoption
            const promptBeforeAdopt =
              formatActivePrinciplesPromptBlock(afterFailPrinciples);
            expect(promptBeforeAdopt).not.toContain(
              `Always verify ${slug} controls match live state`
            );

            // Adopt transitions proposed -> active and injects into worker prompt
            await adoptUserPrinciple(handle.session, propId);
            const afterAdoptPrinciples = await queryUserPrinciples(
              handle.session
            );
            expect(
              formatActivePrinciplesPromptBlock(afterAdoptPrinciples)
            ).toContain(`Always verify ${slug} controls match live state`);

            // Record a mental_model_gap signal and dismiss its proposed principle
            const sigRes = await recordIntentSignal(
              handle.session,
              `sig-${slug}`,
              "mental_model_gap",
              false,
              `Label ${slug} button honestly in queue`
            );
            expect(sigRes.proposedPrincipleId).toBeDefined();
            const dimId = sigRes.proposedPrincipleId ?? "";
            await dismissUserPrinciple(handle.session, dimId);
            const afterDismiss = await queryUserPrinciples(handle.session);
            expect(afterDismiss.some((p) => p.principleId === dimId)).toBe(
              false
            );
          } finally {
            handle.close();
          }

          // Self-eval alignment health: with only 2 verdicts (< 3 minVerdicts), must NOT regress
          const eval2 = await checkAlignmentEvalHealth(
            repoDir,
            storePath,
            headSha,
            3,
            80,
            true
          );
          expect(eval2.alignmentVerdicts).toBe(2);
          expect(eval2.alignmentRegressed).toBe(false);
          expect(eval2.enqueuedAlignmentTaskId).toBeUndefined();

          // Add a 3rd misaligned verdict -> alignment drops to 0% with 3 verdicts -> enqueues deduplicated fix task
          const h2 = await openSharedQueueSession(repoDir, storePath);
          try {
            await recordIntentSignal(
              h2.session,
              `sig2-${slug}`,
              "wrong_intent",
              false,
              `Third misaligned check for ${slug}`
            );
          } finally {
            h2.close();
          }

          const eval3 = await checkAlignmentEvalHealth(
            repoDir,
            storePath,
            headSha,
            3,
            80,
            true
          );
          expect(eval3.alignmentVerdicts).toBe(3);
          expect(eval3.alignmentScorePct).toBe(0);
          expect(eval3.alignmentRegressed).toBe(true);
          expect(eval3.enqueuedAlignmentTaskId).toBe(
            `fix-alignment-regression-${headSha.slice(0, 8)}`
          );

          // Second call is idempotent (deduplicated)
          const eval3Again = await checkAlignmentEvalHealth(
            repoDir,
            storePath,
            headSha,
            3,
            80,
            true
          );
          expect(eval3Again.enqueuedAlignmentTaskId).toBeUndefined();
          const checkH = await openSharedQueueSession(repoDir, storePath, {
            readOnly: true,
          });
          try {
            const rows = await queryRows(checkH.session, [
              "query",
              [
                "work/task",
                ["quote", `fix-alignment-regression-${headSha.slice(0, 8)}`],
                "?_t",
                "?_m",
                "?st",
                "?_ts",
              ],
            ]);
            expect(rows).toHaveLength(1);
          } finally {
            checkH.close();
          }
        } finally {
          rmSync(repoDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "pruneStaleTempWorktrees removes aged orphaned /tmp/lion-mq-* and merged worker worktrees while strictly preserving active, fresh, unmerged, and non-tmp worktrees",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const rootDir = mkdtempSync(join(tmpdir(), `lion-wt-hyg-${slug}-`));
        const repoDir = join(rootDir, "repo");
        const fakeTmp = join(rootDir, "fake-tmp");
        const userWt = join(rootDir, "user-feature-wt");
        mkdirSync(repoDir, { recursive: true });
        mkdirSync(fakeTmp, { recursive: true });
        try {
          const baseSha = initTempGitRepo(repoDir);
          const realTmp = realpathSync(fakeTmp);

          // 1. Orphaned detached /tmp/lion-mq-wt-* (aged) -> MUST prune
          const staleMq = join(realTmp, `lion-mq-wt-stale-${slug}`);
          gitExec(repoDir, ["worktree", "add", "--detach", staleMq, baseSha]);

          // 2. Merged 0-ahead worker/* worktree (aged, inactive) -> MUST prune + delete branch
          const mergedWorkerWt = join(realTmp, `lion-worker-wt-merged-${slug}`);
          const mergedWorkerBr = `worker/merged-${slug}-e1`;
          gitExec(repoDir, [
            "worktree",
            "add",
            "-b",
            mergedWorkerBr,
            mergedWorkerWt,
            baseSha,
          ]);

          // 3. Active leased worker/* worktree -> MUST preserve
          const activeWorkerWt = join(realTmp, `lion-worker-wt-active-${slug}`);
          const activeWorkerBr = `worker/active-${slug}-e1`;
          gitExec(repoDir, [
            "worktree",
            "add",
            "-b",
            activeWorkerBr,
            activeWorkerWt,
            baseSha,
          ]);

          // 4. Unmerged worker/* worktree with +1 commit ahead -> MUST preserve
          const unmergedWorkerWt = join(
            realTmp,
            `lion-worker-wt-unmerged-${slug}`
          );
          const unmergedWorkerBr = `worker/unmerged-${slug}-e1`;
          gitExec(repoDir, [
            "worktree",
            "add",
            "-b",
            unmergedWorkerBr,
            unmergedWorkerWt,
            baseSha,
          ]);
          writeFileSync(join(unmergedWorkerWt, "wip.txt"), "wip\n", "utf8");
          gitExec(unmergedWorkerWt, ["add", "wip.txt"]);
          gitExec(unmergedWorkerWt, ["commit", "-m", "unmerged wip"]);

          // 5. Dirty uncommitted 0-ahead worker/* worktree (aged, not in activeBranches) -> MUST preserve!
          const dirtyWorkerWt = join(realTmp, `lion-worker-wt-dirty-${slug}`);
          const dirtyWorkerBr = `worker/dirty-${slug}-e1`;
          gitExec(repoDir, [
            "worktree",
            "add",
            "-b",
            dirtyWorkerBr,
            dirtyWorkerWt,
            baseSha,
          ]);
          writeFileSync(
            join(dirtyWorkerWt, "uncommitted.txt"),
            "in-flight worker edit\n",
            "utf8"
          );
          expect(isWorktreeDirty(dirtyWorkerWt)).toBe(true);

          // 6. Clean 0-ahead worker/* worktree owned by a live OS PID (aged, NOT in activeBranches) -> MUST preserve!
          const livePidWorkerWt = join(
            realTmp,
            `lion-worker-wt-livepid-${slug}`
          );
          const livePidWorkerBr = `worker/livepid-${slug}-e1`;
          gitExec(repoDir, [
            "worktree",
            "add",
            "-b",
            livePidWorkerBr,
            livePidWorkerWt,
            baseSha,
          ]);
          expect(writeWorktreeOwnerPid(livePidWorkerWt, process.pid)).toBe(
            true
          );
          expect(readWorktreeOwnerPid(livePidWorkerWt)).toBe(process.pid);
          expect(isWorktreeDirty(livePidWorkerWt)).toBe(false);

          // 7. Clean 0-ahead worker/* worktree owned by a dead PID (aged, inactive) -> MUST prune!
          const deadPidWorkerWt = join(
            realTmp,
            `lion-worker-wt-deadpid-${slug}`
          );
          const deadPidWorkerBr = `worker/deadpid-${slug}-e1`;
          gitExec(repoDir, [
            "worktree",
            "add",
            "-b",
            deadPidWorkerBr,
            deadPidWorkerWt,
            baseSha,
          ]);
          expect(writeWorktreeOwnerPid(deadPidWorkerWt, 999_999_991)).toBe(
            true
          );

          // 8. Non-tmp user worktree -> MUST NEVER touch
          gitExec(repoDir, ["worktree", "add", "--detach", userWt, baseSha]);

          const futureNowMs = Date.now() + 3_600_000;
          // While mergeLockActive = true, detached lion-mq-wt-* must stay preserved!
          const lockedRes = pruneStaleTempWorktrees(
            repoDir,
            "main",
            new Set([activeWorkerBr]),
            true,
            900_000,
            futureNowMs,
            realTmp
          );
          expect(lockedRes.prunedPaths).not.toContain(staleMq);
          expect(lockedRes.prunedPaths).toContain(mergedWorkerWt);
          expect(lockedRes.prunedBranches).toContain(mergedWorkerBr);
          expect(lockedRes.prunedPaths).toContain(deadPidWorkerWt);
          expect(lockedRes.prunedBranches).toContain(deadPidWorkerBr);
          expect(lockedRes.prunedPaths).not.toContain(dirtyWorkerWt);
          expect(lockedRes.prunedPaths).not.toContain(livePidWorkerWt);

          // Once mergeLockActive = false, aged detached lion-mq-wt-* is pruned cleanly,
          // while dirty & live-PID worktrees remain intact!
          const unlockedRes = pruneStaleTempWorktrees(
            repoDir,
            "main",
            new Set([activeWorkerBr]),
            false,
            900_000,
            futureNowMs,
            realTmp
          );
          expect(unlockedRes.prunedPaths).toContain(staleMq);
          expect(existsSync(staleMq)).toBe(false);
          expect(existsSync(mergedWorkerWt)).toBe(false);
          expect(existsSync(deadPidWorkerWt)).toBe(false);
          expect(existsSync(dirtyWorkerWt)).toBe(true);
          expect(existsSync(livePidWorkerWt)).toBe(true);
          expect(existsSync(activeWorkerWt)).toBe(true);
          expect(existsSync(unmergedWorkerWt)).toBe(true);
          expect(existsSync(userWt)).toBe(true);

          // 9. ensureWorkerWorktreeExists recreates a deleted worktree cleanly and stamps owner PID
          rmSync(deadPidWorkerWt, { force: true, recursive: true });
          expect(existsSync(deadPidWorkerWt)).toBe(false);
          await ensureWorkerWorktreeExists(
            repoDir,
            deadPidWorkerWt,
            `worker/recreated-${slug}-e1`,
            baseSha
          );
          expect(existsSync(join(deadPidWorkerWt, ".git"))).toBe(true);
          expect(readWorktreeOwnerPid(deadPidWorkerWt)).toBe(process.pid);
        } finally {
          rmSync(rootDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "Mission Control Overview, Queue, and Proofs render proposed principles, 10s QA verification targets, and self-eval alignment metrics with zero UI violations",
    { slug: slugArb },
    ({ slug }) =>
      Effect.gen(function* () {
        const snap: OpsSnapshot = {
          alignment: {
            alignedCount: 4,
            autoDoneCount: 9,
            autonomyRatePct: 90,
            confidence: "low",
            firstPassQaPct: 100,
            intentAlignmentPct: 80,
            interventionsPerLandedTask: 0.5,
            manualQaDoneCount: 1,
            mentalModelClarityPct: 100,
            misalignedCount: 1,
            mismatchBreakdown: {
              defectRegression: 0,
              mentalModelGap: 0,
              overengineeredScope: 0,
              wrongIntent: 1,
            },
            pendingQaCount: 1,
            pendingQaItems: [
              {
                changedFiles: ["packages/metrics/ops/app.lion.json"],
                commitSha: "abc1234567",
                commitSubject: `feat(ops): upgrade QA card ${slug}`,
                diffPreview: "+qa card diff",
                diffStat: "1 file changed, 24 insertions(+)",
                epoch: 1,
                fileStat: " packages/metrics/ops/app.lion.json | 24 ++++",
                landedMs: Date.now(),
                surface: "ui",
                taskId: `ui-${slug}`,
                title: `Upgrade QA card ${slug}`,
                touchedSummary: "packages/metrics/ops/app.lion.json",
                verifyTarget:
                  "Open http://127.0.0.1:3040/ (Mission Control live UI)",
              },
            ],
            preventableInterventionPct: 20,
            principles: [
              {
                active: true,
                principleId: "p-min",
                statement: "Keep human intervention minimal.",
                status: "active",
                title: "Minimal Human Intervention",
                updatedMs: 0,
              },
            ],
            proposedPrinciples: [
              {
                active: false,
                principleId: `p-prop-${slug}`,
                statement: `Always show 10s verification steps for ${slug}.`,
                status: "proposed",
                title: `Align Intent: ${slug}`,
                updatedMs: Date.now(),
              },
            ],
            proposedPrinciplesCount: 1,
            ratedDecisions: 5,
            recentReviews: [],
            recentSignals: [],
            totalLandedCount: 10,
          },
          board: undefined,
          boardPosts: [],
          branches: {
            researchBranchDetails: [],
            researchBranches: [],
            workerBranchDetails: [],
            workerBranches: [],
          },
          budget: {
            dailyCapCents: 1200,
            dateCompact: "20261206",
            spentTodayCents: 100,
            spentWeekCents: 500,
            weeklyCapCents: 10_000,
          },
          childApprovalDecisions: [],
          claimableCount: 0,
          conductor: {
            expiresAtMs: Date.now() + 30_000,
            isConductor: true,
            leasePath: "/tmp/lease.json",
            ownerAlive: true,
            ownerPid: 123,
            ownerPort: 3040,
            ownerWorktree: "lion",
            tookOver: false,
          },
          dbHealth: {
            currentRevision: 10,
            dbBytes: 1_048_576,
            lastCompactedAtMs: 0,
            lastCompactedRevision: 0,
            lastSavedBytes: 0,
            needsCompact: false,
            storePath: "/tmp/db.sqlite",
            uncompactedRevisions: 10,
            walBytes: 4096,
          },
          fleetState: undefined,
          frictionEvents: [],
          frontier: {
            coveredNiches: 10,
            domains: ["pl_compilers"],
            levels: ["system"],
            rows: [{ counts: { system: 1 }, domain: "pl_compilers", total: 1 }],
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
          roadmapLoaded: true,
          scopeLocks: [],
          scoutLeads: [],
          selfEval: {
            latest: {
              alignmentRegressed: false,
              alignmentScorePct: 80,
              alignmentVerdicts: 5,
              checkedAt: "2026-12-06T20:00:00.000Z",
              enqueuedTaskId: undefined,
              firstPassQaPct: 100,
              headSha: "abcdef123456",
              healthBps: 9800,
              healthPct: 98.0,
              procPassBps: 9500,
              procPassPct: 95.0,
              procTaskCount: 10,
              proposedPrinciplesCount: 1,
              regressionDetected: false,
              regressionSummary: "No regression detected",
            },
            previous: undefined,
            regressionsDetected: 0,
            totalRuns: 1,
          },
          stalledTasks: [],
          storePath: "/tmp/db.sqlite",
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
              magnitude: "S",
              qaSurface: "ui",
              requiresManualQa: true,
              status: "awaiting_qa",
              title: `Upgrade QA card ${slug}`,
            },
          ],
          telemetry: [],
          traceMemory: undefined,
          updatedAt: "2026-12-06T20:00:00.000Z",
          verificationGates: [],
          workBriefs: [],
          workerRuns: [],
        };

        for (const tab of ["overview", "queue", "proofs"] as const) {
          const tree = buildOpsDashboardUi(
            snap,
            { ...createDefaultOpsUiState(), activeTab: tab },
            []
          );
          const ser = JSON.stringify(tree);
          if (tab === "overview") {
            expect(ser).toContain("ops-proposed-principles");
            expect(ser).toContain("adopt-user-principle");
            expect(ser).toContain("dismiss-user-principle");
          }
          if (tab === "queue") {
            expect(ser).toContain("127.0.0.1:3040");
            expect(ser).toContain("1 file changed, 24 insertions(+)");
          }
          if (tab === "proofs") {
            expect(ser).toContain("Alignment: 80%");
            expect(ser).toContain("First-Pass QA: 100%");
          }
          const verified = yield* verifyUiTree(tree);
          expect(verified.violations).toEqual([]);
          expect(verified.hardPassed).toBe(true);
        }
      }),
    { arbitrary: { runs: 3 } }
  );
});
