import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { LionRuntimeSession } from "@lionlang/cli/runtime";
import { SqliteObjectStore } from "@lionlang/cli/storage";
import { openObjectStoreJournal } from "@lionlang/core/logic/object-store";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { projectDbPermissionsForRole } from "../mcp-repo.ts";
import { failTaskQa } from "../ops-alignment.ts";
import { isAllowedOpsAction } from "../ops-kernel.ts";
import { collectOpsSnapshot, type OpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  handleOpsTeamworkAction,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  approveWorkBrief,
  buildMilestoneHandoffContext,
  decideWorkChildApproval,
  enqueueWorkTask,
  queryBoardPosts,
  queryChildApprovalDecisions,
  queryPendingChildApprovals,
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
            snap.board?.messages.some((m) => m.taskId === `task-${slug}`)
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

  it.effect.prop(
    "legacy pre-Stage-1 SQLite WAL databases auto-evolve new policy/work-queue.json relations on both readOnly replicas and writable sessions, and collectOpsSnapshot reads metrics/scorecard.gates research reports",
    {
      cands: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 15 }))
      ),
      pubs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }))
      ),
      slug: slugArb,
    },
    ({ cands, pubs, slug }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-wal-evolve-"));
        const storePath = join(dir, "legacy-project.sqlite");
        try {
          // 1. Seed a legacy SQLite WAL containing ONLY the 3 old probe relations
          // (simulating an existing long-lived <git-common-dir>/lion-project.sqlite).
          const sqlite = await Effect.runPromise(
            SqliteObjectStore.open(storePath)
          );
          try {
            const journal = await Effect.runPromise(
              openObjectStoreJournal(sqlite, "project-db/")
            );
            const legacySession = await Effect.runPromise(
              LionRuntimeSession.create({
                objectStoreJournal: journal,
                store: journal,
              })
            );
            await Effect.runPromise(
              legacySession.commit([
                "begin",
                ["relation", "hist/decision", ["id", "title"], { key: ["id"] }],
                [
                  "relation",
                  "work/task",
                  ["id", "title", "magnitude", "status", "created_at"],
                  { key: ["id"] },
                ],
                [
                  "relation",
                  "work/worker_heartbeat",
                  [
                    "agent_id",
                    "task_id",
                    "epoch",
                    "pid",
                    "branch",
                    "phase",
                    "updated_at",
                  ],
                  { key: ["agent_id"] },
                ],
                [
                  "fact",
                  [
                    "work/task",
                    ["quote", `legacy-${slug}`],
                    ["quote", `Legacy task ${slug}`],
                    ["quote", "S"],
                    ["quote", "open"],
                    1000,
                  ],
                ],
              ])
            );
          } finally {
            sqlite.close();
          }

          // 2. Read-only replica must auto-load missing board/message & work/brief without throwing.
          const roHandle = await openSharedQueueSession(REPOSITORY, storePath, {
            readOnly: true,
          });
          try {
            const initialPosts = await queryBoardPosts(roHandle.session);
            expect(initialPosts).toEqual([]);
          } finally {
            roHandle.close();
          }

          // 3. Writable session (skipRefreshIfInitialized: true) must auto-migrate missing relations and persist board post.
          const rwHandle = await openSharedQueueSession(REPOSITORY, storePath);
          try {
            const msg = await handleOpsTeamworkAction(
              rwHandle.session,
              "post-board",
              { body: `Migrated post ${slug}`, taskId: `legacy-${slug}` },
              createDefaultOpsUiState().drafts
            );
            expect(msg).toContain("Posted to board");
            const posts = await queryBoardPosts(
              rwHandle.session,
              `legacy-${slug}`
            );
            expect(posts.length).toBe(1);
            expect(posts[0]?.body).toBe(`Migrated post ${slug}`);
          } finally {
            rwHandle.close();
          }

          // 4. Verify collectOpsSnapshot parses research-executor metrics + scorecard.gates format (never 0/12).
          const runsDir = join(dir, ".cache/research-runs");
          mkdirSync(runsDir, { recursive: true });
          writeFileSync(
            join(runsDir, `20261205-${slug}.json`),
            JSON.stringify({
              branchName: `research/auto/20261205-${slug}`,
              finishedAt: "2026-12-05T16:26:50.508Z",
              id: `20261205-${slug}`,
              metrics: {
                candidateCount: cands,
                closedObligations: 4,
                distinctPublishers: pubs,
                liveProbeCount: 23,
              },
              ok: true,
              phase: "staged-for-hitl-review",
              scorecard: {
                gates: Array.from({ length: 12 }, (_, idx) => ({
                  id: `g${idx + 1}`,
                  passed: true,
                })),
              },
              slug,
              title: `Run ${slug}`,
              turns: 10,
            }),
            "utf8"
          );

          const snap = await collectOpsSnapshot({
            includeRoadmap: false,
            processes: [],
            repoRoot: dir,
            storePath,
          });
          expect(
            snap.boardPosts?.some((p) => p.taskId === `legacy-${slug}`)
          ).toBe(true);
          const runRow = snap.researchRuns.find((r) => r.slug === slug);
          expect(runRow?.passedCount).toBe(12);
          expect(runRow?.totalCount).toBe(12);
          expect(runRow?.phase).toBe("staged");
          expect(runRow?.candidatesCount).toBe(cands);
          expect(runRow?.externalPublishersCount).toBe(pubs);
          expect(runRow?.liveCapProbesCount).toBe(23);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "bubbled child approvals enforce non-delegable human ACLs, block self-approval, render in Mission Control Queue tab, and pass formal SMT + TLA+ proofs",
    {
      actionKind: Arbitrary.schema(
        Schema.Literals(["approve-child", "deny-child"])
      ),
      slug: slugArb,
    },
    ({ actionKind, slug }) =>
      Effect.gen(function* () {
        expect(isAllowedOpsAction("approve-child")).toBe(true);
        expect(isAllowedOpsAction("deny-child")).toBe(true);

        const dir = mkdtempSync(join(tmpdir(), "lion-child-appr-"));
        const storePath = join(dir, "project.sqlite");
        try {
          const reqId = `req-${slug}`;
          const childRunId = `child-${slug}`;
          const taskId = `task-${slug}`;

          // 1. Shared WAL session enforces worker/evaluator writableRelations ACLs, blocks self-approval, renders in Queue UI, and settles on approve-child / deny-child.
          const handle = yield* Effect.promise(() =>
            openSharedQueueSession(REPOSITORY, storePath)
          );
          try {
            const workerPerms = projectDbPermissionsForRole("worker");
            const evalPerms = projectDbPermissionsForRole("evaluator");
            const conductorPerms = projectDbPermissionsForRole("conductor");
            const hasRel = (
              rels: readonly string[] | ReadonlySet<string> | undefined,
              rel: string
            ): boolean => Array.from(rels ?? []).includes(rel);
            expect(
              hasRel(
                workerPerms.writableRelations,
                "work/child_approval_request"
              )
            ).toBe(true);
            expect(
              hasRel(
                workerPerms.writableRelations,
                "work/child_approval_decision"
              )
            ).toBe(false);
            expect(
              hasRel(
                evalPerms.writableRelations,
                "work/child_approval_decision"
              )
            ).toBe(false);
            expect(
              hasRel(
                conductorPerms.writableRelations,
                "work/child_approval_decision"
              )
            ).toBe(true);

            const journal = handle.session.journal;
            if (journal === undefined) {
              throw new Error("Expected writable journal on shared queue");
            }
            const workerReqExit = yield* Effect.exit(
              journal.commit(
                [
                  "fact",
                  [
                    "work/child_approval_request",
                    ["quote", reqId],
                    ["quote", taskId],
                    ["quote", childRunId],
                    ["quote", `call-${slug}`],
                    ["quote", "shell"],
                    ["quote", JSON.stringify({ cmd: `echo ${slug}` })],
                    Date.now(),
                  ],
                ],
                { permissions: workerPerms }
              )
            );
            expect(workerReqExit._tag).toBe("Success");

            const workerSpoofExit = yield* Effect.exit(
              journal.commit(
                [
                  "fact",
                  [
                    "work/child_approval_decision",
                    ["quote", reqId],
                    ["quote", "approve"],
                    ["quote", "human-ops"],
                    ["quote", "spoofed"],
                    Date.now(),
                  ],
                ],
                { permissions: workerPerms }
              )
            );
            expect(workerSpoofExit._tag).toBe("Failure");

            const evalSpoofExit = yield* Effect.exit(
              journal.commit(
                [
                  "fact",
                  [
                    "work/child_approval_decision",
                    ["quote", reqId],
                    ["quote", "approve"],
                    ["quote", "human-ops"],
                    ["quote", "spoofed-eval"],
                    Date.now(),
                  ],
                ],
                { permissions: evalPerms }
              )
            );
            expect(evalSpoofExit._tag).toBe("Failure");

            // Self-approval forbidden by runtime guard and kernel invariant
            yield* Effect.promise(() =>
              expect(
                decideWorkChildApproval(
                  handle.session,
                  reqId,
                  "approve",
                  childRunId,
                  "self"
                )
              ).rejects.toThrow("Self-approval forbidden")
            );
            yield* Effect.promise(() =>
              expect(
                Effect.runPromise(
                  handle.session.commit([
                    "fact",
                    [
                      "work/child_approval_decision",
                      ["quote", reqId],
                      ["quote", "approve"],
                      ["quote", childRunId],
                      ["quote", "raw-self"],
                      Date.now(),
                    ],
                  ])
                )
              ).rejects.toThrow()
            );

            const pendingBefore = yield* Effect.promise(() =>
              queryPendingChildApprovals(handle.session, taskId)
            );
            expect(pendingBefore.length).toBe(1);
            expect(pendingBefore[0]?.requestId).toBe(reqId);

            // Snapshot + Mission Control Queue UI must render Pending Child Approvals card cleanly with 0 verifyUiTree violations
            const snapBefore = yield* Effect.promise(() =>
              collectOpsSnapshot({
                includeRoadmap: false,
                processes: [],
                repoRoot: dir,
                storePath,
              })
            );
            expect(
              snapBefore.pendingChildApprovals?.some(
                (r) => r.requestId === reqId
              )
            ).toBe(true);
            const uiState = {
              ...createDefaultOpsUiState(),
              activeTab: "queue" as const,
            };
            const tree = buildOpsDashboardUi(snapBefore, uiState, []);
            const serialized = JSON.stringify(tree);
            expect(serialized).toContain("Pending Child Approvals");
            expect(serialized).toContain("approve-child");
            expect(serialized).toContain("deny-child");
            expect(serialized).toContain(reqId);
            const uiCheck = yield* verifyUiTree(tree);
            expect(uiCheck.violations).toEqual([]);
            expect(uiCheck.hardPassed).toBe(true);

            // Operator action approves or denies request
            const msg = yield* Effect.promise(() =>
              handleOpsTeamworkAction(
                handle.session,
                actionKind,
                { note: `reviewed-${slug}`, requestId: reqId },
                uiState.drafts
              )
            );
            const expectedOutcome =
              actionKind === "deny-child" ? "deny" : "approve";
            expect(msg).toContain(expectedOutcome);

            const pendingAfter = yield* Effect.promise(() =>
              queryPendingChildApprovals(handle.session, taskId)
            );
            expect(pendingAfter).toEqual([]);
            const decisions = yield* Effect.promise(() =>
              queryChildApprovalDecisions(handle.session)
            );
            const matched = decisions.find((d) => d.requestId === reqId);
            expect(matched?.decision).toBe(expectedOutcome);
            expect(matched?.decidedBy).toBe("human-ops");
          } finally {
            handle.close();
          }
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "failTaskQa posts live QA rejection directly to canonical board/message and queryBoardPosts merges pre-existing legacy work/board_post rows losslessly",
    {
      mismatchKind: Arbitrary.schema(
        Schema.Literals(["wrong_intent", "mental_model_gap", "ux_friction"])
      ),
      slug: slugArb,
    },
    ({ mismatchKind, slug }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), `lion-unified-board-${slug}-`));
        const storePath = join(dir, "project.sqlite");
        const taskId = `qa-board-${slug}`;
        try {
          // 1. Seed a legacy SQLite WAL containing a pre-migration work/board_post row
          const sqlite = await Effect.runPromise(
            SqliteObjectStore.open(storePath)
          );
          try {
            const journal = await Effect.runPromise(
              openObjectStoreJournal(sqlite, "project-db/")
            );
            const legacySession = await Effect.runPromise(
              LionRuntimeSession.create({
                objectStoreJournal: journal,
                store: journal,
              })
            );
            await Effect.runPromise(
              legacySession.commit([
                "begin",
                [
                  "relation",
                  "work/board_post",
                  [
                    "post_id",
                    "task_id",
                    "author",
                    "kind",
                    "body",
                    "created_ms",
                  ],
                  { key: ["post_id"] },
                ],
                [
                  "fact",
                  [
                    "work/board_post",
                    ["quote", `legacy-post-${slug}`],
                    ["quote", taskId],
                    ["quote", "legacy-worker"],
                    ["quote", "status"],
                    ["quote", `Legacy history ${slug}`],
                    900,
                  ],
                ],
              ])
            );
          } finally {
            sqlite.close();
          }

          // 2. Open with unified schema, put task into awaiting_qa, and fail live QA
          const handle = await openSharedQueueSession(REPOSITORY, storePath);
          try {
            await Effect.runPromise(
              handle.session.commit([
                "fact",
                [
                  "work/task",
                  ["quote", taskId],
                  ["quote", `QA task ${slug}`],
                  ["quote", "M"],
                  ["quote", "awaiting_qa"],
                  1000,
                ],
              ])
            );
            await failTaskQa(
              handle.session,
              taskId,
              mismatchKind,
              `Clarify state for ${slug}`
            );

            // 3. Feedback landed in canonical board/message (not legacy work/board_post)
            const canonicalMsgs = await queryRows(handle.session, [
              "query",
              [
                "board/message",
                "?id",
                "?ch",
                "?au",
                "?kind",
                "?body",
                "?_rep",
                ["quote", taskId],
                "?_path",
                "?_ts",
              ],
            ]);
            expect(
              canonicalMsgs.some(
                (m) =>
                  m.ch === "blockers" &&
                  m.au === "human-operator" &&
                  m.kind === "alert" &&
                  String(m.body ?? "").includes(`Clarify state for ${slug}`)
              )
            ).toBe(true);

            // 4. queryBoardPosts returns both the new canonical board/message AND the legacy WAL row newest-first
            const combined = await queryBoardPosts(handle.session, taskId);
            expect(combined.length).toBe(2);
            expect(combined[0]?.author).toBe("human-operator");
            expect(combined[0]?.kind).toBe("alert");
            expect(combined[1]?.postId).toBe(`legacy-post-${slug}`);
            expect(combined[1]?.body).toBe(`Legacy history ${slug}`);
          } finally {
            handle.close();
          }
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect(
    "formal-spec.lion.json and tla-model.lion.json verify all child approval SMT and TLA+ proofs",
    () =>
      Effect.sync(() => {
        const checks = runOpsFormalVerification(REPOSITORY);
        const byName = new Map(checks.map((c) => [c.name, c]));
        for (const name of [
          "child_approval_human_only_smt",
          "child_approval_bubbling_safety",
          "child_self_approval_bypass_caught",
          "child_approval_resolution_liveness",
        ]) {
          const rec = byName.get(name);
          expect(rec, `missing formal check ${name}`).toBeDefined();
          expect(rec?.holds, `check ${name} did not hold`).toBe(true);
          expect(rec?.valid, `check ${name} invalid proof`).toBe(true);
        }
      })
  );
});
