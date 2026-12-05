import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { LionRuntimeSession } from "../../../cli/src/mcp.ts";
import { isAllowedOpsAction } from "../ops-kernel.ts";
import { collectOpsSnapshot, type OpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  handleOpsTeamworkAction,
} from "../ops-ui.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  approveWorkBrief,
  buildMilestoneHandoffContext,
  enqueueWorkTask,
  queryBoardPosts,
  queryRows,
  queryWorkBriefs,
  queryWorkMilestones,
  recordVerificationGate,
  recordWorkBrief,
  recordWorkMilestone,
} from "../work-queue.ts";

const WORK_QUEUE_POLICY = JSON.parse(
  readFileSync(join(REPOSITORY, "policy/work-queue.json"), "utf8")
);

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

const epochArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 }))
);

const shaHexArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[0-9a-f]{16,24}$/))
);

const makeTeamworkSnapshot = (
  slug: string,
  epoch: number,
  sha: string
): OpsSnapshot => ({
  boardPosts: [
    {
      author: "human-ops",
      body: `Coordinate ${slug} rollout`,
      createdMs: 1_700_000_005_000,
      kind: "human",
      postId: `post-${slug}`,
      taskId: `task-${slug}`,
    },
  ],
  branches: {
    researchBranches: [],
    workerBranches: [`worker/task-${slug}`],
  },
  budget: {
    dailyCapCents: 1200,
    dateCompact: "20261205",
    spentTodayCents: 100,
    spentWeekCents: 100,
    weeklyCapCents: 10_000,
  },
  claimableCount: 1,
  frictionEvents: [],
  frontier: {
    coveredNiches: 1,
    domains: ["pl_compilers"],
    levels: ["system"],
    rows: [
      {
        counts: { system: 1 },
        domain: "pl_compilers",
        total: 1,
      },
    ],
    totalNiches: 1,
    uncoveredNiches: 0,
  },
  inboxItems: [],
  liveWorkers: [],
  mergeItems: [
    {
      baseSha: sha.slice(0, 8),
      branch: `worker/task-${slug}`,
      epoch,
      headSha: sha.slice(0, 12),
      id: `mi-${slug}`,
      status: "queued",
    },
  ],
  milestones: [
    {
      createdMs: 1_700_000_006_000,
      epoch,
      gitSha: sha,
      milestoneId: `ms-${slug}`,
      openObligations: "",
      summary: `Completed ${slug}`,
      taskId: `task-${slug}`,
    },
  ],
  processes: [],
  researchRuns: [],
  roadmap: [],
  roadmapLoaded: true,
  scopeLocks: [],
  scoutLeads: [],
  stalledTasks: [
    {
      agentId: `worker-${slug}`,
      epoch,
      reason: "heartbeat-stale",
      taskId: `task-${slug}`,
    },
  ],
  storePath: "/tmp/lion-teamwork.sqlite",
  tasks: [
    {
      blockedBy: [],
      createdAt: 1_700_000_000_000,
      hasExpiredLease: false,
      id: `task-${slug}`,
      isBlocked: false,
      isClaimable: false,
      leaseAgent: `worker-${slug}`,
      leaseEpoch: epoch,
      magnitude: "M",
      status: "claimed",
      title: `Deliver ${slug}`,
    },
  ],
  telemetry: [],
  updatedAt: "2026-12-05T15:00:00.000Z",
  verificationGates: [
    {
      cheatingFlags: 0,
      epoch,
      evidenceHash: sha,
      integrityMode: "strict",
      taskId: `task-${slug}`,
      verdict: "passed",
      verifiedMs: 1_700_000_007_000,
      verifierId: `verifier-${slug}`,
      verifierModel: "gemini-4-neon-high",
    },
  ],
  workBriefs: [
    {
      acceptanceCmd: "bun run check",
      approvedBy: "",
      briefId: `brief-${slug}`,
      scopeSummary: `Scope for ${slug}`,
      status: "draft",
      taskId: `task-${slug}`,
      updatedMs: 1_700_000_004_000,
    },
  ],
  workerRuns: [],
});

describe("Stage-1 Teamwork Ops: work/brief, work/milestone, board, watchdog & verification gates", () => {
  it.effect.prop(
    "work/brief HITL lifecycle, work/milestone latest rule, and bounded handoff context work deterministically",
    {
      epoch: epochArb,
      sha1: shaHexArb,
      sha2: shaHexArb,
      slug: slugArb,
    },
    ({ epoch, sha1, sha2, slug }) =>
      Effect.promise(async () => {
        const session = Effect.runSync(LionRuntimeSession.create({}));
        await Effect.runPromise(session.commit(WORK_QUEUE_POLICY));

        const taskId = `task-${slug}`;
        const briefId = `brief-${slug}`;
        await enqueueWorkTask(session, {
          createdAtMs: 1000,
          id: taskId,
          magnitude: "M",
          title: `Task ${slug}`,
        });

        await recordWorkBrief(session, {
          acceptanceCmd: `bun run test -- ${slug}`,
          briefId,
          scopeSummary: `Scoped ${slug}`,
          status: "draft",
          taskId,
          updatedMs: 1100,
        });

        const pendingBefore = await queryRows(session, [
          "query",
          ["work/brief_pending", ["quote", briefId], "?tid", "?scope", "?cmd"],
        ]);
        expect(pendingBefore.length).toBe(1);
        expect(pendingBefore[0]?.tid).toBe(taskId);

        await approveWorkBrief(session, briefId, "human-reviewer", "approved");

        const pendingAfter = await queryRows(session, [
          "query",
          ["work/brief_pending", ["quote", briefId], "?tid", "?scope", "?cmd"],
        ]);
        expect(pendingAfter.length).toBe(0);

        const briefs = await queryWorkBriefs(session, taskId);
        expect(briefs.length).toBe(1);
        expect(briefs[0]?.status).toBe("approved");
        expect(briefs[0]?.approvedBy).toBe("human-reviewer");

        await recordWorkMilestone(session, {
          createdMs: 2000,
          epoch,
          gitSha: sha1,
          milestoneId: `ms-${slug}-1`,
          openObligations: "add-proofs",
          summary: `First milestone ${slug}`,
          taskId,
        });
        await recordWorkMilestone(session, {
          createdMs: 3000,
          epoch: epoch + 1,
          gitSha: sha2,
          milestoneId: `ms-${slug}-2`,
          openObligations: "",
          summary: `Second milestone ${slug}`,
          taskId,
        });

        const latestRows = await queryRows(session, [
          "query",
          [
            "work/latest_milestone",
            ["quote", taskId],
            "?ms_id",
            "?ep",
            "?sha",
            "?summary",
            "?open",
          ],
        ]);
        expect(latestRows.length).toBe(1);
        expect(latestRows[0]?.ms_id).toBe(`ms-${slug}-2`);
        expect(latestRows[0]?.sha).toBe(sha2);

        const milestones = await queryWorkMilestones(session, taskId);
        expect(milestones[0]?.milestoneId).toBe(`ms-${slug}-2`);

        const handoff = buildMilestoneHandoffContext(briefs[0], milestones[0]);
        expect(handoff).toContain(`[work/brief ${briefId} status=approved]`);
        expect(handoff).toContain(`sha=${sha2.slice(0, 12)}`);
        expect(handoff).toContain("open=none");
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "handleOpsTeamworkAction and collectOpsSnapshot persist and surface briefs, board posts, gates, and milestones",
    {
      epoch: epochArb,
      sha: shaHexArb,
      slug: slugArb,
    },
    ({ epoch, sha, slug }) =>
      Effect.promise(async () => {
        expect(isAllowedOpsAction("approve-brief")).toBe(true);
        expect(isAllowedOpsAction("post-board")).toBe(true);

        const dir = mkdtempSync(join(tmpdir(), "lion-ops-teamwork-"));
        const storePath = join(dir, "project.sqlite");
        try {
          const handle = await openSharedQueueSession(REPOSITORY, storePath);
          try {
            const taskId = `task-${slug}`;
            const briefId = `brief-${slug}`;
            await enqueueWorkTask(handle.session, {
              createdAtMs: 1000,
              id: taskId,
              magnitude: "M",
              title: `Teamwork ${slug}`,
            });
            await recordWorkBrief(handle.session, {
              acceptanceCmd: "bun run check",
              briefId,
              scopeSummary: `Scope ${slug}`,
              status: "draft",
              taskId,
              updatedMs: 1200,
            });
            await recordVerificationGate(handle.session, {
              cheatingFlags: 0,
              epoch,
              evidenceHash: sha,
              integrityMode: "strict",
              taskId,
              verdict: "passed",
              verifiedMs: 1300,
              verifierId: `verifier-${slug}`,
              verifierModel: "gemini-4-neon-high",
            });
            await recordWorkMilestone(handle.session, {
              createdMs: 1400,
              epoch,
              gitSha: sha,
              milestoneId: `ms-${slug}`,
              openObligations: "",
              summary: `Milestone ${slug}`,
              taskId,
            });

            const drafts = createDefaultOpsUiState().drafts;
            const postMsg = await handleOpsTeamworkAction(
              handle.session,
              "post-board",
              { body: `Human steering note ${slug}`, taskId },
              drafts
            );
            expect(postMsg).toContain("Posted to board");

            const approveMsg = await handleOpsTeamworkAction(
              handle.session,
              "approve-brief",
              { briefId, decision: "approved" },
              drafts
            );
            expect(approveMsg).toBe(`Brief ${briefId} approved`);

            const posts = await queryBoardPosts(handle.session, taskId);
            expect(posts.length).toBe(1);
            expect(posts[0]?.author).toBe("human-ops");

            await expect(
              handleOpsTeamworkAction(
                handle.session,
                "post-board",
                { body: "   ", taskId },
                drafts
              )
            ).rejects.toThrow("Board post body cannot be empty.");

            await expect(
              handleOpsTeamworkAction(
                handle.session,
                "approve-brief",
                { briefId: "" },
                drafts
              )
            ).rejects.toThrow("Missing briefId for approve-brief.");
          } finally {
            await handle.close();
          }

          const snap = await collectOpsSnapshot({
            includeRoadmap: false,
            processes: [],
            repoRoot: REPOSITORY,
            storePath,
          });
          expect(
            snap.boardPosts?.some((p) => p.taskId === `task-${slug}`)
          ).toBe(true);
          expect(
            snap.workBriefs?.some(
              (b) => b.briefId === `brief-${slug}` && b.status === "approved"
            )
          ).toBe(true);
          expect(
            snap.verificationGates?.some(
              (g) => g.taskId === `task-${slug}` && g.verdict === "passed"
            )
          ).toBe(true);
          expect(
            snap.milestones?.some((m) => m.milestoneId === `ms-${slug}`)
          ).toBe(true);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "Mission Control Queue and Merge tabs render Teamwork cards cleanly and satisfy verifyUiTree with zero errors",
    {
      epoch: epochArb,
      sha: shaHexArb,
      slug: slugArb,
    },
    ({ epoch, sha, slug }) =>
      Effect.gen(function* () {
        const snap = makeTeamworkSnapshot(slug, epoch, sha);
        const base = createDefaultOpsUiState();

        for (const tab of ["queue", "merge"] as const) {
          const tree = buildOpsDashboardUi(
            snap,
            { ...base, activeTab: tab },
            [],
            REPOSITORY
          );
          const serialized = JSON.stringify(tree);
          const verified = yield* verifyUiTree(tree);
          expect(verified.violations).toEqual([]);
          expect(verified.hardPassed).toBe(true);

          if (tab === "queue") {
            expect(serialized).toContain("Coordination Board & Stall Watchdog");
            expect(serialized).toContain(`Coordinate ${slug} rollout`);
            expect(serialized).toContain("Campaign Briefs (1)");
            expect(serialized).toContain(`brief-${slug}`);
          } else {
            expect(serialized).toContain("Verification Gates (1)");
            expect(serialized).toContain(`verifier-${slug}`);
          }
        }
      }),
    { arbitrary: { runs: 6 } }
  );
});
