import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { LionRuntimeSession } from "@lionlang/cli/runtime";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { projectDbPermissionsForRole } from "../mcp-repo.ts";
import { claimNextClaimableWork } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  advanceWorkClock,
  claimWorkTask,
  compareClaimableTasksFifo,
  completeWorkTask,
  computeLeaseExpiry,
  enqueueWorkTask,
  isLeaseExpired,
  nextLeaseEpoch,
  normalizeWorkBoardKind,
  pathsOverlap,
  postBoardMessage,
  queryBoardPosts,
  queryClaimableWork,
  queryRows,
  queryStalledTasks,
  recordWorkFriction,
  recordWorkTelemetry,
  releaseWorkLease,
  renewWorkLease,
  reopenWorkTaskForRetry,
  resolveWorkBoardChannel,
  scopeModesConflict,
  scopesConflict,
} from "../work-queue.ts";

const WORK_QUEUE_ONTOLOGY = JSON.parse(
  readFileSync(join(REPOSITORY, "policy/work-queue.json"), "utf8")
) as unknown;

const PROJECT_DB_ONTOLOGY = JSON.parse(
  readFileSync(join(REPOSITORY, "policy/project-db.json"), "utf8")
) as unknown;

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const segArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{2,8}$/))
);

describe("CALM fenced work-queue primitives and invariants", () => {
  it.prop(
    "pure epoch, expiry, path-overlap, and scope-conflict axioms hold universally",
    {
      dirA: segArb,
      dirB: segArb,
      epoch: intBetween(-5, 1000),
      file: segArb,
      nowMs: intBetween(0, 1_000_000),
      ttlMs: intBetween(-10, 100_000),
    },
    ({ dirA, dirB, epoch, file, nowMs, ttlMs }) => {
      const next = nextLeaseEpoch(epoch);
      expect(next).toBeGreaterThanOrEqual(1);
      if (epoch >= 0) {
        expect(next).toBeGreaterThan(epoch);
      }
      const exp = computeLeaseExpiry(nowMs, ttlMs);
      expect(exp).toBeGreaterThan(nowMs);
      expect(isLeaseExpired(exp, nowMs)).toBe(false);
      expect(isLeaseExpired(exp, exp)).toBe(true);
      expect(isLeaseExpired(nowMs, nowMs)).toBe(true);

      const parent = `packages/${dirA}`;
      const child = `packages/${dirA}/${file}.ts`;
      const sibling = `packages/${dirA}-extra/${file}.ts`;
      expect(pathsOverlap(parent, parent)).toBe(true);
      expect(pathsOverlap(parent, child)).toBe(true);
      expect(pathsOverlap(child, parent)).toBe(true);
      expect(pathsOverlap(`${parent}/`, child)).toBe(true);
      expect(pathsOverlap(parent, sibling)).toBe(false);
      if (dirA !== dirB) {
        expect(pathsOverlap(`packages/${dirA}`, `packages/${dirB}`)).toBe(
          false
        );
      }

      expect(scopeModesConflict("read", "read")).toBe(false);
      expect(scopeModesConflict("write", "read")).toBe(true);
      expect(scopeModesConflict("read", "write")).toBe(true);
      expect(scopeModesConflict("write", "write")).toBe(true);
      expect(
        scopesConflict(
          [{ mode: "read", pathPrefix: parent }],
          [{ mode: "read", pathPrefix: child }]
        )
      ).toBe(false);
      expect(
        scopesConflict(
          [{ mode: "write", pathPrefix: parent }],
          [{ mode: "read", pathPrefix: child }]
        )
      ).toBe(true);

      // Strict oldest-first FIFO comparator axioms: older createdAt always beats lexicographically earlier taskId
      const tOld = nowMs;
      const tNew = nowMs + 1 + Math.abs(epoch);
      expect(
        compareClaimableTasksFifo(
          tOld,
          `res-z-${dirA}`,
          tNew,
          `followup-a-${dirB}`
        )
      ).toBe(-1);
      expect(
        compareClaimableTasksFifo(
          tNew,
          `followup-a-${dirB}`,
          tOld,
          `res-z-${dirA}`
        )
      ).toBe(1);
      expect(
        compareClaimableTasksFifo(tOld, `a-${dirA}`, tOld, `b-${dirA}`)
      ).toBe(-1);
      expect(
        compareClaimableTasksFifo(tOld, `b-${dirA}`, tOld, `a-${dirA}`)
      ).toBe(1);
      expect(
        compareClaimableTasksFifo(tOld, `a-${dirA}`, tOld, `a-${dirA}`)
      ).toBe(0);
    }
  );

  it.effect.prop(
    "queryClaimableWork and claimNextClaimableWork drain strictly oldest-first FIFO (preventing newer followup-* from starving older res-*), and reopenWorkTaskForRetry preserves FIFO position and monotonic epoch",
    {
      gapMs: intBetween(1, 50_000),
      seed: segArb,
      tBase: intBetween(1000, 500_000),
    },
    ({ gapMs, seed, tBase }) =>
      Effect.promise(async () => {
        const session = await Effect.runPromise(LionRuntimeSession.create({}));
        await Effect.runPromise(
          session.commit(["begin", PROJECT_DB_ONTOLOGY, WORK_QUEUE_ONTOLOGY])
        );

        const oldestId = `res-z-oldest-${seed}`;
        const tieAId = `res-a-tie-${seed}`;
        const tieBId = `res-m-tie-${seed}`;
        const newestFollowupId = `followup-a-newest-${seed}`;

        // Enqueue in scrambled order: newest followup-* first, oldest res-z-* last
        await enqueueWorkTask(session, {
          createdAtMs: tBase + gapMs * 2,
          id: newestFollowupId,
          magnitude: "S",
          title: "Brand-new followup created later",
        });
        await enqueueWorkTask(session, {
          createdAtMs: tBase + gapMs,
          id: tieBId,
          magnitude: "S",
          title: "Mid timestamp tie B",
        });
        await enqueueWorkTask(session, {
          createdAtMs: tBase + gapMs,
          id: tieAId,
          magnitude: "S",
          title: "Mid timestamp tie A",
        });
        await enqueueWorkTask(session, {
          createdAtMs: tBase,
          id: oldestId,
          magnitude: "M",
          title: "Oldest task that must never starve",
        });

        const claimable = await queryClaimableWork(session);
        expect(claimable.map((c) => c.taskId)).toEqual([
          oldestId,
          tieAId,
          tieBId,
          newestFollowupId,
        ]);
        expect(claimable.map((c) => c.createdAt)).toEqual([
          tBase,
          tBase + gapMs,
          tBase + gapMs,
          tBase + gapMs * 2,
        ]);

        // Generic FIFO worker claim must pull oldestId first despite followup-a-* sorting earlier alphabetically
        const firstClaim = await claimNextClaimableWork(session, {
          agentId: `w1-${seed}`,
          nowMs: tBase + gapMs * 3,
          ttlMs: 60_000,
        });
        expect(firstClaim?.taskId).toBe(oldestId);
        expect(firstClaim?.epoch).toBe(1);

        // Reopening oldestId for retry preserves original created_at (FIFO front) and monotonic epoch
        await reopenWorkTaskForRetry(session, oldestId);
        const afterReopen = await queryClaimableWork(session);
        expect(afterReopen[0]?.taskId).toBe(oldestId);
        expect(afterReopen[0]?.createdAt).toBe(tBase);

        const reclaimed = await claimNextClaimableWork(session, {
          agentId: `w2-${seed}`,
          nowMs: tBase + gapMs * 3 + 10,
          ttlMs: 60_000,
        });
        expect(reclaimed?.taskId).toBe(oldestId);
        expect(reclaimed?.epoch).toBe(2);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "enforces DAG acyclicity, was-fenced monotonic leases, TTL reclamation, scope locks, and role ACLs",
    {
      agentA: segArb,
      agentB: segArb,
      dirA: segArb,
      dirB: segArb,
      ttlMs: intBetween(50, 5000),
    },
    ({ agentA, agentB, dirA, dirB, ttlMs }) =>
      Effect.promise(async () => {
        const a1 = `a1-${agentA}`;
        const a2 = `a2-${agentB}`;
        const scopeA = `packages/${dirA}`;
        const scopeB = `packages/${dirB}-other`;

        const session = await Effect.runPromise(LionRuntimeSession.create({}));
        await Effect.runPromise(
          session.commit(["begin", PROJECT_DB_ONTOLOGY, WORK_QUEUE_ONTOLOGY])
        );

        await enqueueWorkTask(session, {
          createdAtMs: 100,
          id: "t1",
          magnitude: "S",
          title: "First task",
        });
        await enqueueWorkTask(session, {
          blockedBy: ["t1"],
          createdAtMs: 101,
          id: "t2",
          magnitude: "M",
          title: "Dependent task",
        });

        // Cycle in work/blocks must be rejected by graph/cycles invariant
        const cycleRes = await Effect.runPromiseExit(
          session.commit([
            "fact",
            ["work/blocks", ["quote", "t2"], ["quote", "t1"]],
          ])
        );
        expect(cycleRes._tag).toBe("Failure");

        // Only unblocked t1 is claimable
        const initialClaimable = await queryClaimableWork(session);
        expect(initialClaimable.map((t) => t.taskId)).toEqual(["t1"]);

        // Claim t1 as a1 with write scope lock
        const lease1 = await claimWorkTask(session, {
          agentId: a1,
          nowMs: 1000,
          scopeLocks: [{ mode: "write", pathPrefix: scopeA }],
          taskId: "t1",
          ttlMs,
        });
        expect(lease1.epoch).toBe(1);
        expect(lease1.expiresAtMs).toBe(1000 + ttlMs);

        // Renewing as active owner at same epoch works
        const renewed = await renewWorkLease(session, {
          agentId: a1,
          epoch: lease1.epoch,
          nowMs: 1010,
          taskId: "t1",
          ttlMs,
        });
        expect(renewed.epoch).toBe(1);
        expect(renewed.expiresAtMs).toBe(1010 + ttlMs);

        // Overlapping scope lock on another task must fail work/scope_conflict invariant
        const conflictLock = await Effect.runPromiseExit(
          session.commit([
            "fact",
            [
              "work/scope_lock",
              ["quote", "t2"],
              ["quote", a2],
              ["quote", `${scopeA}/nested.ts`],
              ["quote", "read"],
            ],
          ])
        );
        expect(conflictLock._tag).toBe("Failure");

        // Advance conductor clock past lease expiry -> t1 becomes claimable again
        await advanceWorkClock(session, renewed.expiresAtMs + 10);
        const reclaimedClaimable = await queryClaimableWork(session);
        expect(reclaimedClaimable.map((t) => t.taskId)).toEqual(["t1"]);

        // Cross-agent takeover at same epoch 1 is forbidden by two-state `was` invariant
        const sameEpochTakeover = await Effect.runPromiseExit(
          session.commit([
            "fact",
            [
              "work/lease",
              ["quote", "t1"],
              ["quote", a2],
              1,
              renewed.expiresAtMs + 500,
            ],
          ])
        );
        expect(sameEpochTakeover._tag).toBe("Failure");

        // Fenced takeover by a2 increments epoch to 2
        const lease2 = await claimWorkTask(session, {
          agentId: a2,
          nowMs: renewed.expiresAtMs + 20,
          scopeLocks: [{ mode: "write", pathPrefix: scopeB }],
          taskId: "t1",
          ttlMs,
        });
        expect(lease2.epoch).toBe(2);

        // Zombie a1 at epoch 1 is rejected both at helper level and raw Datalog `was` invariant
        await expect(
          completeWorkTask(session, { agentId: a1, epoch: 1, taskId: "t1" })
        ).rejects.toThrow("Stale lease fence");
        const zombieCommit = await Effect.runPromiseExit(
          session.commit([
            "fact",
            [
              "work/lease",
              ["quote", "t1"],
              ["quote", a1],
              1,
              renewed.expiresAtMs + 999,
            ],
          ])
        );
        expect(zombieCommit._tag).toBe("Failure");

        // Active owner a2 completes t1 -> releases locks, drops t1 from work/lease_active, and unblocks t2
        await completeWorkTask(session, {
          agentId: a2,
          epoch: lease2.epoch,
          taskId: "t1",
        });
        const activeLeasesAfterDone = await queryRows(session, [
          "query",
          ["work/lease_active", "?task_id", "?agent_id", "?epoch"],
        ]);
        expect(
          activeLeasesAfterDone.some((r) => String(r.task_id) === "t1")
        ).toBe(false);
        const afterDone = await queryClaimableWork(session);
        expect(afterDone.map((t) => t.taskId)).toEqual(["t2"]);

        // Claim and release t2 -> reopens t2 while preserving monotonic epoch
        const t2Lease = await claimWorkTask(session, {
          agentId: a1,
          nowMs: renewed.expiresAtMs + 30,
          scopeLocks: [{ mode: "write", pathPrefix: scopeA }],
          taskId: "t2",
          ttlMs,
        });
        expect(t2Lease.epoch).toBe(1);
        await releaseWorkLease(session, {
          agentId: a1,
          epoch: t2Lease.epoch,
          taskId: "t2",
        });
        const afterRelease = await queryClaimableWork(session);
        expect(afterRelease.map((t) => t.taskId)).toEqual(["t2"]);

        // Friction and telemetry facts persist cleanly
        await recordWorkFriction(session, {
          agentId: a1,
          category: "spec-bounce",
          id: `f-${dirA}`,
          source: "agent",
          summary: "Checked preflight",
          turn: 1,
        });
        await recordWorkTelemetry(session, {
          afi: 0.1,
          agentId: a1,
          costUsd: 0.05,
          hfi: 0,
          magnitude: "S",
          passed: true,
          runId: `r-${dirA}`,
          tokens: 1200,
          turns: 3,
        });

        // Verify worker role cannot mutate conductor-only work/clock
        const workerPerms = projectDbPermissionsForRole("worker");
        expect(workerPerms.writableRelations).not.toContain("work/clock");
        expect(
          projectDbPermissionsForRole("conductor").writableRelations
        ).toContain("work/clock");
      }),
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "kernel-checked Lion proof/invariant verifies monotonic fenced lease safety",
    {
      initialEpoch: intBetween(1, 100),
    },
    ({ initialEpoch }) => {
      const program = [
        "begin",
        [
          "define",
          "cert",
          [
            "proof/invariant",
            {
              init: [
                "lambda",
                ["s"],
                ["number/equals?", ["object/get", "s", "epoch"], initialEpoch],
              ],
              invariant: [
                "lambda",
                ["s"],
                [
                  "number/greaterThanOrEqualTo",
                  ["object/get", "s", "epoch"],
                  initialEpoch,
                ],
              ],
              next: [
                "lambda",
                ["s", "s2"],
                [
                  "boolean/or",
                  [
                    "number/equals?",
                    ["object/get", "s2", "epoch"],
                    ["object/get", "s", "epoch"],
                  ],
                  [
                    "number/equals?",
                    ["object/get", "s2", "epoch"],
                    ["number/add", ["object/get", "s", "epoch"], 1],
                  ],
                ],
              ],
              vars: { epoch: "value/integer?" },
            },
          ],
        ],
        [
          "boolean/and",
          ["=", ["object/get", "cert", ["quote", "proved"]], true],
          ["=", ["proof/valid?", "cert"], true],
        ],
      ];
      const verified = Effect.runSync(run(program, stdlib));
      expect(verified).toBe(true);
    },
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "enforces unified board/message channel cap, zero-token work/stalled_task watchdog, and role ACL isolation",
    {
      agentId: segArb,
      bodyToken: segArb,
      postCount: intBetween(1, 4),
    },
    ({ agentId, bodyToken, postCount }) =>
      Effect.promise(async () => {
        const session = await Effect.runPromise(LionRuntimeSession.create({}));
        await Effect.runPromise(
          session.commit(["begin", PROJECT_DB_ONTOLOGY, WORK_QUEUE_ONTOLOGY])
        );
        expect(session.database.relations.has("board/message")).toBe(true);
        expect(session.database.relations.has("work/board_post")).toBe(false);

        await enqueueWorkTask(session, {
          createdAtMs: 1000,
          id: "t-board",
          magnitude: "M",
          title: "Board watchdog task",
        });
        await claimWorkTask(session, {
          agentId,
          nowMs: 1000,
          taskId: "t-board",
          ttlMs: 3_600_000,
        });

        // Initially not stalled right after claim
        const fresh = await queryStalledTasks(session, 1500);
        expect(fresh.some((s) => s.taskId === "t-board")).toBe(false);

        // Silent past default 900_000ms threshold with no board messages -> flagged as stalled (0 tokens)
        const silentInitial = await queryStalledTasks(session, 1_000_000);
        expect(
          silentInitial.some(
            (s) =>
              s.taskId === "t-board" && s.reason === "no_progress_since_claim"
          )
        ).toBe(true);

        // Posting a progress update writes directly to canonical board/message and clears the stall alert immediately
        for (let i = 0; i < postCount; i += 1) {
          await postBoardMessage(session, {
            author: agentId,
            body: `progress-${bodyToken}-${i}`,
            createdMs: 1_000_000 + i * 1000,
            kind: "status",
            postId: `p-${bodyToken}-${i}`,
            taskId: "t-board",
          });
        }
        const posts = await queryBoardPosts(session, "t-board");
        expect(posts.length).toBe(postCount);
        expect(posts.every((p) => p.kind === "note")).toBe(true);

        // Verify facts landed in canonical board/message and derived work/task_board_message_count
        const canonicalMsgs = await queryRows(session, [
          "query",
          [
            "board/message",
            "?id",
            "?ch",
            "?au",
            "?kind",
            "?body",
            "?_rep",
            ["quote", "t-board"],
            "?_path",
            "?_ts",
          ],
        ]);
        expect(canonicalMsgs.length).toBe(postCount);
        expect(canonicalMsgs.every((m) => m.ch === "coordination")).toBe(true);
        const countRows = await queryRows(session, [
          "query",
          ["work/task_board_message_count", ["quote", "t-board"], "?c"],
        ]);
        expect(Number(countRows[0]?.c ?? 0)).toBe(postCount);

        const afterPost = await queryStalledTasks(
          session,
          1_000_000 + postCount * 1000
        );
        expect(afterPost.some((s) => s.taskId === "t-board")).toBe(false);

        // Silent again past 900_000ms after last board message -> flagged as no_recent_progress
        const silentAgain = await queryStalledTasks(
          session,
          1_000_000 + postCount * 1000 + 905_000
        );
        expect(
          silentAgain.some(
            (s) => s.taskId === "t-board" && s.reason === "no_recent_progress"
          )
        ).toBe(true);

        // Role ACL checks: workers can post to board/message & milestone, NOT legacy work/board_post, verification_gate, or brief
        const workerRels =
          projectDbPermissionsForRole("worker").writableRelations;
        expect(workerRels).toContain("board/message");
        expect(workerRels).not.toContain("work/board_post");
        expect(workerRels).toContain("work/milestone");
        expect(workerRels).not.toContain("work/verification_gate");
        expect(workerRels).not.toContain("work/brief");
        expect(
          projectDbPermissionsForRole("evaluator").writableRelations
        ).toContain("work/verification_gate");
        expect(
          projectDbPermissionsForRole("conductor").writableRelations
        ).toContain("work/brief");
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "normalizes legacy work/board_post kinds and channels into canonical board/message and enforces <= 64 task-scoped cap without blocking general channel messages",
    {
      kind: Arbitrary.schema(
        Schema.Literals([
          "status",
          "human",
          "verifier",
          "watchdog",
          "blocker",
          "handoff",
          "note",
          "question",
          "answer",
          "claim",
          "decision",
          "proof",
          "alert",
          "resolution",
        ])
      ),
      slug: segArb,
    },
    ({ kind, slug }) =>
      Effect.promise(async () => {
        const canonical = normalizeWorkBoardKind(kind);
        expect([
          "note",
          "question",
          "answer",
          "handoff",
          "claim",
          "decision",
          "blocker",
          "proof",
          "alert",
          "resolution",
        ]).toContain(canonical);
        const channel = resolveWorkBoardChannel(canonical);
        expect(["blockers", "handoffs", "proofs", "coordination"]).toContain(
          channel
        );
        expect(resolveWorkBoardChannel(canonical, `  ${slug}  `)).toBe(slug);

        const session = await Effect.runPromise(LionRuntimeSession.create({}));
        await Effect.runPromise(
          session.commit(["begin", PROJECT_DB_ONTOLOGY, WORK_QUEUE_ONTOLOGY])
        );

        // General board/message with empty task_id does NOT count toward per-task cap or queryBoardPosts()
        await Effect.runPromise(
          session.commit([
            "fact",
            [
              "board/message",
              ["quote", `gen-${slug}`],
              ["quote", "general"],
              ["quote", `agent-${slug}`],
              ["quote", "note"],
              ["quote", "general chatter"],
              ["quote", ""],
              ["quote", ""],
              ["quote", ""],
              500,
            ],
          ])
        );
        expect(await queryBoardPosts(session)).toEqual([]);

        // Commit 64 task-scoped messages in one batch -> allowed; 65th fails closed via kernel invariant
        const batchFacts: unknown[] = [];
        for (let i = 0; i < 64; i += 1) {
          batchFacts.push([
            "board/message",
            ["quote", `cap-${slug}-${i}`],
            ["quote", channel],
            ["quote", `agent-${slug}`],
            ["quote", canonical],
            ["quote", `msg ${i}`],
            ["quote", ""],
            ["quote", `task-${slug}`],
            ["quote", ""],
            1000 + i,
          ]);
        }
        await Effect.runPromise(session.commit(["fact", ...batchFacts]));
        await expect(
          postBoardMessage(session, {
            author: `agent-${slug}`,
            body: "overflow 65th message",
            createdMs: 2000,
            kind,
            postId: `cap-${slug}-64`,
            taskId: `task-${slug}`,
          })
        ).rejects.toThrow();
      }),
    { arbitrary: { runs: 6 } }
  );
});
