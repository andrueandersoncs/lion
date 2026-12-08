import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import {
  classifyResearchReviewWaveAction,
  classifyResearchWaveAction,
  classifyWorkerRepairWaveAction,
  comparePendingInboxLeads,
  computeRetryBackoffMs,
  computeRoundRobinRotatedTimestamp,
  DEFAULT_RETRY_BASE_COOLDOWN_MS,
  DEFAULT_RETRY_MAX_COOLDOWN_MS,
  DEFAULT_STALL_WAVE_LIMIT,
  didWorkerRepairMakeProgress,
  workerFailureStageRank,
} from "../infinite-retry-kernel.ts";
import {
  classifyOrphanMergingTask,
  reconcileStuckMergeStates,
} from "../merge-queue.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { collectInfiniteAgentRetryLoopAtoms } from "../policy/infinite-agent-retry-loop.ts";
import { openSharedQueueSession, queryQueueStatus } from "../queue-cli.ts";
import {
  inboxStatusFromTerminalPhase,
  isInactiveResearchPhase,
  isInboxLeadPendingResearch,
  isTerminalResearchPhase,
} from "../research-autonomy-kernel.ts";
import { executeAutonomousResearchLead } from "../research-execute.ts";
import {
  pickNextEligibleInboxLead,
  prepareResearchWorktreeForRun,
  readMergedResearchInboxRecords,
  sortEligibleInboxLeads,
} from "../research-execute-helpers.ts";
import { extractRecentPromotions } from "../research-ledger-kernel.ts";
import {
  selectResearchRunDecision,
  selectResearchSelfReviewDecision,
} from "../research-quality-kernel.ts";
import { loadResearchCharter } from "../research-runner.ts";
import { selectResearchLandingPhase } from "../research-runner-kernel.ts";
import { reconcileZombieResearchRuns } from "../research-watchdog.ts";
import { REPOSITORY } from "../sources.ts";
import {
  claimWorkTask,
  enqueueWorkTask,
  markWorkTaskMerging,
  reopenWorkTaskForContinuousRetry,
  settleMergeItemAndTaskAtomic,
} from "../work-queue.ts";
import { canEnqueueReconcile } from "../worker-procedure-kernel.ts";

const intRange = (min: number, max: number) =>
  Schema.Int.check(Schema.isBetween({ maximum: max, minimum: min }));

const slugArb = Schema.String.check(Schema.isPattern(/^[a-z]{3,7}$/));

const git = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  }).trim();

const writeMinimalCharter = (repo: string): void => {
  mkdirSync(join(repo, "research"), { recursive: true });
  writeFileSync(
    join(repo, "research/charter.json"),
    JSON.stringify(
      {
        allowAutoMergeToMain: false,
        autoPromoteToQueue: true,
        budget: {
          circuitBreakerCooldownMin: 30,
          circuitBreakerMinPromotions: 1,
          circuitBreakerWindow: 3,
          tier2DeepDiveCostCents: 0,
        },
        domains: [{ id: "pl_compilers", label: "PL & Compilers" }],
        levels: [{ id: "system", label: "System" }],
        schedule: {
          branchPrefix: "research/auto/",
          dailyDeepDiveCap: 10,
          digestDir: "research/digests",
          weeklyDeepDiveCap: 50,
        },
        version: 1,
      },
      null,
      2
    ),
    "utf8"
  );
};

describe("infinite agent retry loop across research, workers, and merge queue", () => {
  it.prop(
    "infinite-retry-kernel and research/worker kernels universally eliminate failed/quarantined sinks, continue on progress, and rotate fairly on stall",
    {
      aIdx: intRange(0, 50),
      aTs: intRange(0, 10_000),
      attempt: intRange(1, 20),
      bIdx: intRange(0, 50),
      bTs: intRange(0, 10_000),
      bestScore: intRange(0, 12),
      curScore: intRange(0, 12),
      gatesOk: Schema.Boolean,
      madeProgress: Schema.Boolean,
      newest: intRange(0, 100_000),
      nowMs: intRange(0, 100_000),
      orig: intRange(0, 100_000),
      passedAll: Schema.Boolean,
      retryCount: intRange(-2, 20),
      revApproved: Schema.Boolean,
      stallWaves: intRange(0, 6),
    },
    ({
      aIdx,
      aTs,
      attempt,
      bIdx,
      bTs,
      bestScore,
      curScore,
      gatesOk,
      madeProgress,
      newest,
      nowMs,
      orig,
      passedAll,
      retryCount,
      revApproved,
      stallWaves,
    }) => {
      const rAct = classifyResearchWaveAction(
        passedAll,
        curScore,
        bestScore,
        stallWaves,
        DEFAULT_STALL_WAVE_LIMIT
      );
      expect([
        "proceed_review",
        "continue_repair",
        "rotate_retrying",
      ]).toContain(rAct);
      if (!passedAll && curScore > bestScore) {
        expect(rAct).toBe("continue_repair");
      }

      const rvAct = classifyResearchReviewWaveAction(
        gatesOk,
        revApproved,
        madeProgress,
        stallWaves,
        DEFAULT_STALL_WAVE_LIMIT
      );
      expect([
        "auto_land_and_queue",
        "continue_revision",
        "rotate_retrying",
      ]).toContain(rvAct);
      if (!(gatesOk && revApproved) && madeProgress) {
        expect(rvAct).toBe("continue_revision");
      }

      const wAct = classifyWorkerRepairWaveAction(
        gatesOk,
        madeProgress,
        stallWaves,
        DEFAULT_STALL_WAVE_LIMIT
      );
      expect(["complete", "continue_repair", "rotate_open"]).toContain(wAct);
      if (!gatesOk && madeProgress) {
        expect(wAct).toBe("continue_repair");
      }

      const runDec = selectResearchRunDecision(
        passedAll,
        curScore,
        bestScore,
        stallWaves,
        DEFAULT_STALL_WAVE_LIMIT
      );
      expect(["commit_staged", "run_repair", "rotate_retrying"]).toContain(
        runDec
      );

      const srDec = selectResearchSelfReviewDecision(
        gatesOk,
        revApproved,
        madeProgress,
        stallWaves,
        DEFAULT_STALL_WAVE_LIMIT
      );
      expect([
        "auto_land_and_queue",
        "run_revision",
        "rotate_retrying",
      ]).toContain(srDec);

      expect(selectResearchLandingPhase(false, false, false)).toBe("retrying");
      expect(inboxStatusFromTerminalPhase("retrying")).toBe("retrying");
      expect(isInboxLeadPendingResearch("retrying", true, true)).toBe(true);
      expect(isTerminalResearchPhase("retrying")).toBe(false);
      expect(isInactiveResearchPhase("retrying")).toBe(true);

      const rotated = computeRoundRobinRotatedTimestamp(orig, newest, nowMs);
      expect(rotated).toBeGreaterThan(orig);
      expect(rotated).toBeGreaterThan(newest);
      expect(rotated).toBeGreaterThan(nowMs);

      const cmp = comparePendingInboxLeads(aTs, aIdx, bTs, bIdx);
      if (aTs < bTs) {
        expect(cmp).toBe(-1);
      } else if (aTs > bTs) {
        expect(cmp).toBe(1);
      }

      const backoff = computeRetryBackoffMs(
        retryCount,
        DEFAULT_RETRY_BASE_COOLDOWN_MS,
        DEFAULT_RETRY_MAX_COOLDOWN_MS
      );
      expect(backoff).toBeGreaterThanOrEqual(0);
      expect(backoff).toBeLessThanOrEqual(DEFAULT_RETRY_MAX_COOLDOWN_MS);
      if (retryCount <= 0) {
        expect(backoff).toBe(0);
      } else {
        expect(backoff).toBeGreaterThanOrEqual(DEFAULT_RETRY_BASE_COOLDOWN_MS);
      }

      expect(canEnqueueReconcile(attempt, 0)).toBe(true);
      expect(classifyOrphanMergingTask("merging", false, false)).toBe("reopen");
      expect(didWorkerRepairMakeProgress(3, 2, 1, 1)).toBe(true);
      expect(
        workerFailureStageRank("validate-failed:typecheck")
      ).toBeGreaterThan(workerFailureStageRank("procedure-missing:note"));

      // wip_checkpoint entries never poison recentPromotions yield circuit breaker
      const promos = extractRecentPromotions(
        [
          {
            branchName: "research/auto/a",
            channel: "inbox",
            costCents: 10,
            dateCompact: "20261208",
            domain: "pl_compilers",
            id: "a",
            level: "system",
            outcome: "wip_checkpoint",
            promoted: false,
            weekKey: "2026-W50",
          },
          {
            branchName: "research/auto/b",
            channel: "inbox",
            costCents: 10,
            dateCompact: "20261208",
            domain: "pl_compilers",
            id: "b",
            level: "system",
            outcome: "wip_checkpoint",
            promoted: false,
            weekKey: "2026-W50",
          },
          {
            branchName: "research/auto/c",
            channel: "inbox",
            costCents: 10,
            dateCompact: "20261208",
            domain: "pl_compilers",
            id: "c",
            level: "system",
            outcome: "staged",
            promoted: true,
            weekKey: "2026-W50",
          },
        ],
        3
      );
      expect(promos).toEqual([1]);
    },
    { arbitrary: { runs: 100 } }
  );

  it.effect.prop(
    "research worktree resumption preserves WIP commits, stalled waves rotate to retrying with round-robin fairness, and watchdog never writes failed",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-inf-res-${slug}-`));
        const repo = join(tmp, "repo");
        const storePath = join(tmp, "lion-project.sqlite");
        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);
          writeMinimalCharter(repo);
          const inboxPath = join(repo, "research/inbox.json");
          writeFileSync(
            inboxPath,
            JSON.stringify(
              {
                items: [
                  {
                    domain: "pl_compilers",
                    id: `lead-a-${slug}`,
                    level: "system",
                    status: "pending",
                    title: `Lead A ${slug}`,
                    url: `https://example.org/a/${slug}`,
                  },
                  {
                    domain: "pl_compilers",
                    id: `lead-b-${slug}`,
                    level: "system",
                    status: "pending",
                    title: `Lead B ${slug}`,
                    url: `https://example.org/b/${slug}`,
                  },
                ],
                version: 1,
              },
              null,
              2
            ),
            "utf8"
          );
          git(repo, ["add", "-A"]);
          git(repo, ["commit", "-m", "init"]);

          // Wave 1: stalled mock agent checkpoints WIP on branch and transitions lead A to "retrying" (never "failed")
          let agentCalls = 0;
          const rep = await executeAutonomousResearchLead({
            autoLand: false,
            charter: loadResearchCharter(repo),
            dateCompact: "20261208",
            deepReview: false,
            executeAgent: ({ worktreeDir }) => {
              agentCalls += 1;
              writeFileSync(
                join(worktreeDir, `wip-pass-${agentCalls}.txt`),
                `pass ${agentCalls}\n`,
                "utf8"
              );
              return Promise.resolve({
                costUsd: 0.5,
                finalText: `pass ${agentCalls}`,
                ok: false,
                tokens: 1000,
                turns: 2,
              });
            },
            fetchFn: () =>
              Promise.resolve(
                new Response("<html><title>Stub</title></html>", {
                  status: 200,
                })
              ),
            leadId: `lead-a-${slug}`,
            repoRoot: repo,
            storePath,
            title: `Lead A ${slug}`,
            url: `https://example.org/a/${slug}`,
          });

          // Initial pass + DEFAULT_STALL_WAVE_LIMIT non-improving repair passes = 3 calls
          expect(agentCalls).toBe(1 + DEFAULT_STALL_WAVE_LIMIT);
          expect(rep.phase).toBe("retrying");
          expect(rep.wipSaved).toBe(true);

          // Runtime status transition lives in shared untracked storage; git-tracked research/inbox.json stays untouched
          expect(git(repo, ["status", "--porcelain", "-uno"])).toBe("");
          const mergedItems = readMergedResearchInboxRecords(repo) as readonly {
            readonly branchName?: string;
            readonly id: string;
            readonly lastAttemptAt?: string;
            readonly retryCount?: number;
            readonly status?: string;
          }[];
          const leadA = mergedItems.find((i) => i.id === `lead-a-${slug}`);
          expect(leadA?.status).toBe("retrying");
          expect(leadA?.retryCount).toBe(1);
          expect(typeof leadA?.lastAttemptAt).toBe("string");
          expect(leadA?.branchName).toBe(rep.branchName);

          // Round-robin fairness: waiting never-attempted Lead B is picked strictly ahead of rotated Lead A!
          const sorted = sortEligibleInboxLeads(mergedItems);
          expect(sorted[0]?.id).toBe(`lead-b-${slug}`);
          expect(sorted[1]?.id).toBe(`lead-a-${slug}`);
          const nextPick = pickNextEligibleInboxLead(mergedItems, Date.now());
          expect(nextPick?.id).toBe(`lead-b-${slug}`);

          // Worktree resumption: prepareResearchWorktreeForRun preserves existing WIP branch commits!
          const wt2 = join(tmp, "resume-wt");
          const baseSha = git(repo, ["rev-parse", "main"]);
          const prep = prepareResearchWorktreeForRun(
            repo,
            wt2,
            baseSha,
            rep.branchName,
            rep.slug,
            rep.branchName
          );
          expect(prep.resumed).toBe(true);
          expect(prep.branchName).toBe(rep.branchName);
          expect(existsSync(join(wt2, "wip-pass-1.txt"))).toBe(true);
          git(repo, ["worktree", "remove", "--force", wt2]);

          // Watchdog ignores parked "retrying" reports (never double-recovers or converts to "failed")
          const wd = reconcileZombieResearchRuns(repo, storePath, Date.now());
          expect(wd.recoveredRuns).toEqual([]);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "workers and merge queue never quarantine across unbounded retry epochs and always rotate behind waiting open peers",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-inf-wq-${slug}-`));
        const repo = join(tmp, "repo");
        const storePath = join(tmp, "lion-project.sqlite");
        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(repo, "README.md"), "base\n", "utf8");
          git(repo, ["add", "-A"]);
          git(repo, ["commit", "-m", "init"]);
          const baseSha = git(repo, ["rev-parse", "HEAD"]);

          const h = await openSharedQueueSession(repo, storePath);
          try {
            const tidA = `task-a-${slug}`;
            const tidB = `task-b-${slug}`;
            await enqueueWorkTask(h.session, {
              createdAtMs: 1000,
              id: tidA,
              magnitude: "S",
              title: `Task A ${slug}`,
            });
            await enqueueWorkTask(h.session, {
              createdAtMs: 2000,
              id: tidB,
              magnitude: "S",
              title: `Task B ${slug}`,
            });

            // Reopen task A across 6 epochs (> old maxAttempts=3) -> NEVER quarantined, ALWAYS rotated behind B!
            for (let ep = 1; ep <= 6; ep += 1) {
              const claim = await claimWorkTask(h.session, {
                agentId: `worker-${ep}`,
                nowMs: 5000 + ep * 100,
                taskId: tidA,
                ttlMs: 60_000,
              });
              expect(claim.epoch).toBe(ep);
              const res = await reopenWorkTaskForContinuousRetry(h.session, {
                agentId: `worker-${ep}`,
                epoch: ep,
                reason: `stalled-wave-${ep}`,
                taskId: tidA,
              });
              expect(res.rotatedCreatedAt).toBeGreaterThan(2000);
            }

            const snapAfterReopen = await queryQueueStatus(
              h.session,
              storePath
            );
            const taskA = snapAfterReopen.tasks.find((t) => t.id === tidA);
            expect(taskA?.status).toBe("open");
            // Waiting peer B is now strictly ahead of rotated A in FIFO claim order!
            expect(snapAfterReopen.claimable[0]?.taskId).toBe(tidB);

            // Merge rejection on epoch 7 also keeps task A open (never quarantined)
            const c7 = await claimWorkTask(h.session, {
              agentId: "worker-7",
              nowMs: 20_000,
              taskId: tidA,
              ttlMs: 60_000,
            });
            await markWorkTaskMerging(h.session, {
              agentId: "worker-7",
              epoch: c7.epoch,
              taskId: tidA,
            });
            const settled = await settleMergeItemAndTaskAtomic(h.session, {
              agentId: "merge-queue",
              baseSha,
              branch: `worker/${tidA}-e${c7.epoch}`,
              epoch: c7.epoch,
              headSha: baseSha,
              id: `mq-${tidA}-e${c7.epoch}`,
              outcome: "rejected",
              reason: "conflict",
            });
            expect(settled.taskStatus).toBe("open");

            // Orphan merging reconciliation also reopens to open (never quarantines)
            const c8 = await claimWorkTask(h.session, {
              agentId: "worker-8",
              nowMs: 30_000,
              taskId: tidA,
              ttlMs: 60_000,
            });
            await markWorkTaskMerging(h.session, {
              agentId: "worker-8",
              epoch: c8.epoch,
              taskId: tidA,
            });
            const rec = await reconcileStuckMergeStates(h.session, {
              activeMergeRunner: false,
              branchExists: () => false,
              isAncestorOfTarget: () => false,
            });
            expect(rec.reopenedTasks).toContain(tidA);
            const finalSnap = await queryQueueStatus(h.session, storePath);
            expect(finalSnap.tasks.find((t) => t.id === tidA)?.status).toBe(
              "open"
            );
          } finally {
            h.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.prop(
    "formal/TLA+ proofs, modular policy invariant, and Mission Control UI reflect continuous retrying with zero failed/quarantined badges",
    { retryCount: intRange(1, 5) },
    ({ retryCount }) => {
      expect(collectInfiniteAgentRetryLoopAtoms(REPOSITORY)).toEqual([]);

      const proofs = runOpsFormalVerification(REPOSITORY, false);
      const infProofs = proofs.filter(
        (p) =>
          p.name.startsWith("infinite_retry:") ||
          p.name.startsWith("tla:infinite_retry_")
      );
      expect(infProofs.length).toBe(10);
      for (const p of infProofs) {
        expect(p.holds, `${p.name}: ${p.detail}`).toBe(true);
        expect(p.valid, `${p.name} valid`).toBe(true);
      }

      // Render Mission Control #researchers with a retrying inbox lead -> warn badge with score + retry count
      const uiState = {
        ...createDefaultOpsUiState(),
        activeTab: "researchers" as const,
      };
      const fakeSnap = {
        alignment: undefined,
        autonomyData: undefined,
        boardPosts: [],
        branches: {
          currentBranch: "main",
          mainSha: "abc1234",
          researchBranchDetails: [],
          researchBranches: [],
          workerBranchDetails: [],
          workerBranches: [],
        },
        budget: {
          allowance: "allow",
          dailyCapCents: 0,
          dailyDeepDiveCap: 10,
          dateCompact: "20261208",
          runsToday: 0,
          runsWeek: 0,
          spentTodayCents: 0,
          spentWeekCents: 0,
          weeklyCapCents: 0,
          weeklyDeepDiveCap: 50,
        },
        childApprovalDecisions: [],
        claimableCount: 0,
        fleetState: undefined,
        frictionEvents: [],
        frontier: {
          coveredNiches: 0,
          domains: [],
          levels: [],
          rows: [],
          totalNiches: 0,
          uncoveredNiches: 0,
        },
        inboxItems: [
          {
            addedAt: "2026-12-08T00:00:00Z",
            branchName: "research/auto/20261208-test",
            domain: "formal_methods",
            id: "lead-retry-ui",
            level: "system",
            notes: "",
            qualityScore: "11/12",
            retryCount,
            status: "retrying",
            title: "Alysson Refinement Types",
            url: "https://example.org/alysson",
          },
        ],
        liveWorkers: [],
        mergeItems: [],
        metrics: {
          activeWorkers: 0,
          awaitingQa: 0,
          blocked: 0,
          claimed: 0,
          done: 0,
          expired: 0,
          merging: 0,
          open: 0,
          total: 0,
        },
        pendingChildApprovals: [],
        processes: [],
        repoRoot: REPOSITORY,
        researchRuns: [],
        revision: 1,
        roadmap: [],
        roadmapLoaded: true,
        scopeLocks: [],
        scoutLeads: [],
        sessionPresence: [],
        storePath: "",
        tasks: [],
        telemetry: [],
        traceMemory: undefined,
        updatedAt: "2026-12-08T00:00:00.000Z",
        workBriefs: [],
        workMilestones: [],
        workerRuns: [],
      };
      const ui = buildOpsDashboardUi(
        fakeSnap as never,
        uiState,
        proofs.slice(0, 2)
      );
      const serialized = JSON.stringify(ui);
      expect(serialized).toContain(`retrying (11/12 · #${retryCount})`);
      expect(serialized).not.toContain(`"failed (11/12)"`);
    },
    { arbitrary: { runs: 3 } }
  );
});
