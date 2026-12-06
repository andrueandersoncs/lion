import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import {
  checkPolicyCeilingHeadroom,
  decideOpsScheduledResearchSpawn,
  parsePolicyBudgetTightFiles,
  readOpsDbHealth,
  runOpsScheduledCompaction,
} from "../ops-conductor.ts";
import {
  classifyWorkTaskLane,
  computeWorkTaskRank,
  isAllowedOpsAction,
  opsQueueDisplayGroup,
  shouldAcceptFollowupEnqueue,
  shouldAutoCompactSharedDb,
  shouldAutoHarvestResearchInbox,
  shouldBroadcastTabUpdate,
  shouldEnqueueCeilingSplitTask,
  workTaskLaneLabel,
  workTaskLaneTone,
} from "../ops-kernel.ts";
import { startOpsServer } from "../ops-server.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  computeOpsTabFingerprint,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  claimWorkTask,
  completeWorkTask,
  enqueueWorkTask,
  queryClaimableWork,
  rankClaimableWorkTasks,
} from "../work-queue.ts";
import {
  computeTaskTokenOverlapPct,
  enqueueDiscoveredFollowups,
  inferFollowupChainDepth,
} from "../worker-followups.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

describe("fair-share task scheduler, SQLite auto-compaction, tab-scoped SSE caching, and auto-scout ceiling guard", () => {
  it.prop(
    "computeWorkTaskRank prioritizes urgent first and guarantees mutual anti-starvation between roadmap and followup lanes",
    [intBetween(0, 10), intBetween(1, 6), intBetween(0, 10), intBetween(1, 5)],
    ([roadmapStreak, roadmapQuota, followupStreak, maxFollowups]) => {
      const urg = computeWorkTaskRank(
        0,
        roadmapStreak,
        roadmapQuota,
        followupStreak,
        maxFollowups
      );
      const rm = computeWorkTaskRank(
        1,
        roadmapStreak,
        roadmapQuota,
        followupStreak,
        maxFollowups
      );
      const fu = computeWorkTaskRank(
        2,
        roadmapStreak,
        roadmapQuota,
        followupStreak,
        maxFollowups
      );
      expect(urg).toBeLessThan(rm);
      expect(urg).toBeLessThan(fu);
      if (followupStreak >= maxFollowups) {
        expect(rm).toBeLessThan(fu);
      } else if (roadmapStreak >= roadmapQuota) {
        expect(fu).toBeLessThan(rm);
      } else {
        expect(rm).toBeLessThan(fu);
      }
    }
  );

  it("ranks res-* roadmap tasks ahead of followup-* tasks in SQLite work-queue without starving maintenance or breaking urgent priority", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lion-fair-sched-"));
    const storePath = join(dir, "queue.sqlite");
    try {
      const h = await openSharedQueueSession(dir, storePath);
      await enqueueWorkTask(h.session, {
        createdAtMs: 100,
        id: "followup-alpha-micro",
        magnitude: "S",
        title: "Small followup maintenance",
      });
      await enqueueWorkTask(h.session, {
        createdAtMs: 200,
        id: "res-duckdb-csv-sniffer",
        magnitude: "M",
        title: "Roadmap CSV sniffer",
      });
      await enqueueWorkTask(h.session, {
        createdAtMs: 300,
        id: "fix-eval-regression-abc1234",
        magnitude: "M",
        title: "Urgent eval regression fix",
      });

      const ordered = await queryClaimableWork(h.session);
      expect(ordered.map((t) => t.taskId)).toEqual([
        "fix-eval-regression-abc1234",
        "res-duckdb-csv-sniffer",
        "followup-alpha-micro",
      ]);

      await enqueueWorkTask(h.session, {
        createdAtMs: 210,
        id: "res-roadmap-two",
        magnitude: "M",
        title: "Second roadmap task",
      });
      await enqueueWorkTask(h.session, {
        createdAtMs: 220,
        id: "res-roadmap-three",
        magnitude: "M",
        title: "Third roadmap task",
      });
      for (const tid of ["res-duckdb-csv-sniffer", "res-roadmap-two"]) {
        const lease = await claimWorkTask(h.session, {
          agentId: "w-1",
          nowMs: 1000,
          taskId: tid,
        });
        await completeWorkTask(h.session, {
          agentId: "w-1",
          epoch: lease.epoch,
          taskId: tid,
        });
      }
      const afterTwoRoadmap = await queryClaimableWork(h.session);
      expect(afterTwoRoadmap[0]?.taskId).toBe("fix-eval-regression-abc1234");
      expect(afterTwoRoadmap[1]?.taskId).toBe("followup-alpha-micro");
      expect(afterTwoRoadmap[2]?.taskId).toBe("res-roadmap-three");

      expect(classifyWorkTaskLane("fix-ceiling-ops-test")).toBe(0);
      const ranked = rankClaimableWorkTasks(
        [
          { createdAtMs: 10, magnitude: "S", taskId: "followup-a", title: "A" },
          { createdAtMs: 20, magnitude: "M", taskId: "res-z", title: "Z" },
        ],
        0,
        1
      );
      expect(ranked[0]?.taskId).toBe("res-z");
      h.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it.prop(
    "shouldAcceptFollowupEnqueue rejects chains at/above maxDepth and near-duplicates at/above maxOverlapPct",
    [
      intBetween(0, 6),
      intBetween(0, 4),
      intBetween(0, 100),
      intBetween(1, 100),
    ],
    ([chainDepth, maxDepth, overlapPct, maxOverlapPct]) => {
      const ok = shouldAcceptFollowupEnqueue(
        chainDepth,
        maxDepth,
        overlapPct,
        maxOverlapPct
      );
      if (
        maxDepth <= 0 ||
        chainDepth >= maxDepth ||
        overlapPct >= maxOverlapPct
      ) {
        expect(ok).toBe(false);
      } else {
        expect(ok).toBe(true);
      }
    }
  );

  it("enforces strict depth-1 FOLLOWUP recursion cap and deduplicates near-identical open followup tasks", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lion-fu-dedup-"));
    const storePath = join(dir, "queue.sqlite");
    try {
      const h = await openSharedQueueSession(dir, storePath);
      await enqueueWorkTask(h.session, {
        createdAtMs: 90,
        id: "res-root-task",
        magnitude: "M",
        title: "Root roadmap task",
      });
      await enqueueWorkTask(h.session, {
        createdAtMs: 100,
        id: "followup-parent-d1",
        magnitude: "S",
        title: "Parent depth-1 followup",
      });
      await enqueueWorkTask(h.session, {
        createdAtMs: 110,
        id: "followup-unify-spec-expr-ref-collector",
        magnitude: "M",
        title:
          "Extract shared spec expression reference walker across unused policy rules",
      });
      await enqueueWorkTask(h.session, {
        createdAtMs: 120,
        id: "followup-parent-d2",
        magnitude: "S",
        title: "[d2] Already at depth 2",
      });

      expect(
        inferFollowupChainDepth("res-root-task", "Root roadmap task")
      ).toBe(0);
      expect(inferFollowupChainDepth("followup-parent-d1", "Parent")).toBe(1);
      expect(
        inferFollowupChainDepth("followup-parent-d2", "[d2] Already at depth 2")
      ).toBe(2);
      expect(
        computeTaskTokenOverlapPct(
          "unify spec expr ref walker across unused policy rules",
          "unify spec expr ref collector across unused policy rules"
        )
      ).toBeGreaterThanOrEqual(65);

      // Root roadmap parent: near-duplicate is rejected, distinct child is accepted
      const enqRoot = await enqueueDiscoveredFollowups(
        h.session,
        [
          "FOLLOWUP: unify-spec-expr-ref-walker | M | Extract shared spec expression reference walker across unused policy rules",
          "FOLLOWUP: tighten-sqlite-wal-checkpoint-metrics | S | Measure SQLite WAL checkpoint truncation duration in telemetry",
        ].join("\n"),
        "res-root-task"
      );
      expect(enqRoot).toEqual([
        "followup-tighten-sqlite-wal-checkpoint-metrics",
      ]);

      // Followup parents are blocked completely by depth-1 recursion cap
      const enqD1 = await enqueueDiscoveredFollowups(
        h.session,
        "FOLLOWUP: recursive-followup-child | S | Should be rejected because parent is already a followup",
        "followup-parent-d1"
      );
      expect(enqD1).toEqual([]);
      const enqD2 = await enqueueDiscoveredFollowups(
        h.session,
        "FOLLOWUP: infinite-chain-leaf | S | Should be rejected because parent is already depth 2",
        "followup-parent-d2"
      );
      expect(enqD2).toEqual([]);
      h.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it.prop(
    "shouldAutoCompactSharedDb enforces idle writes, cooldown, and size/revision thresholds",
    [
      intBetween(0, 200_000_000),
      intBetween(1, 100_000_000),
      intBetween(0, 500),
      intBetween(1, 300),
      intBetween(0, 3),
      intBetween(0, 200_000),
      intBetween(1, 100_000),
    ],
    ([
      dbBytes,
      thresholdBytes,
      objectCount,
      objectThreshold,
      runningWrites,
      elapsedMs,
      cooldownMs,
    ]) => {
      const ok = shouldAutoCompactSharedDb(
        dbBytes,
        thresholdBytes,
        objectCount,
        objectThreshold,
        runningWrites,
        elapsedMs,
        cooldownMs
      );
      const expected =
        runningWrites <= 0 &&
        elapsedMs >= cooldownMs &&
        (dbBytes >= thresholdBytes || objectCount >= objectThreshold);
      expect(ok).toBe(expected);
    }
  );

  it("runs lock-coordinated runOpsScheduledCompaction + VACUUM, persists compaction metadata, and surfaces DB health on #proofs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lion-db-compact-"));
    const storePath = join(dir, "queue.sqlite");
    try {
      const h = await openSharedQueueSession(dir, storePath);
      await enqueueWorkTask(h.session, {
        createdAtMs: Date.now(),
        id: "res-compact-probe",
        magnitude: "S",
        title: "Probe compaction",
      });
      const rev = h.session.revision;
      h.close();

      const beforeHealth = readOpsDbHealth(dir, storePath, rev);
      expect(beforeHealth.dbBytes).toBeGreaterThan(0);
      expect(beforeHealth.uncompactedRevisions).toBe(rev);

      const cRes = await runOpsScheduledCompaction(dir, storePath);
      expect(cRes.afterBytes).toBeGreaterThan(0);
      expect(cRes.checkpointRevision).toBeGreaterThanOrEqual(rev);

      const afterHealth = readOpsDbHealth(
        dir,
        storePath,
        cRes.checkpointRevision
      );
      expect(afterHealth.lastCompactedAt).toBeDefined();
      expect(afterHealth.uncompactedRevisions).toBe(0);
      expect(isAllowedOpsAction("compact-db")).toBe(true);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it.prop(
    "shouldBroadcastTabUpdate never renders or broadcasts on zero clients or unchanged tabs",
    [Schema.Boolean, Schema.Boolean, intBetween(0, 10)],
    ([tabFingerprintChanged, uiDirty, clientCount]) => {
      expect(
        shouldBroadcastTabUpdate(tabFingerprintChanged, uiDirty, clientCount)
      ).toBe(clientCount > 0 && (tabFingerprintChanged || uiDirty));
    }
  );

  it("isolates #proofs and #merge tab fingerprints from worker log churn and serves compact-db over live Mission Control", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lion-tab-sse-"));
    const storePath = join(dir, "queue.sqlite");
    let srv: Awaited<ReturnType<typeof startOpsServer>> | undefined;
    try {
      const h = await openSharedQueueSession(dir, storePath);
      const baseSnap = await collectOpsSnapshot({
        handle: h,
        processes: [
          {
            command: "bun run worker",
            exitCode: null,
            id: "worker-1",
            kind: "worker",
            logLines: ["line 1"],
            pid: 1234,
            startedAt: "2026-12-06T00:00:00.000Z",
            status: "running",
          },
        ],
        repoRoot: dir,
        storePath,
      });
      const baseProc = baseSnap.processes[0];
      expect(baseProc).toBeDefined();
      const noisySnap = {
        ...baseSnap,
        processes: [
          {
            ...(baseProc ?? {
              command: "bun run worker",
              exitCode: null,
              id: "worker-1",
              kind: "worker" as const,
              logLines: [],
              pid: 1234,
              startedAt: "2026-12-06T00:00:00.000Z",
              status: "running" as const,
            }),
            logLines: ["line 1", "line 2 churning stdout", "line 3"],
          },
        ],
      };
      const uiState = createDefaultOpsUiState();
      expect(computeOpsTabFingerprint(baseSnap, uiState, [], "proofs")).toBe(
        computeOpsTabFingerprint(noisySnap, uiState, [], "proofs")
      );
      expect(computeOpsTabFingerprint(baseSnap, uiState, [], "merge")).toBe(
        computeOpsTabFingerprint(noisySnap, uiState, [], "merge")
      );
      expect(computeOpsTabFingerprint(baseSnap, uiState, [], "overview")).toBe(
        computeOpsTabFingerprint(noisySnap, uiState, [], "overview")
      );
      expect(
        computeOpsTabFingerprint(baseSnap, uiState, [], "workers")
      ).not.toBe(computeOpsTabFingerprint(noisySnap, uiState, [], "workers"));

      const proofsTree = buildOpsDashboardUi(
        baseSnap,
        { ...uiState, activeTab: "proofs" },
        [],
        REPOSITORY
      );
      const rep = await Effect.runPromise(verifyUiTree(proofsTree));
      expect(rep.violations).toEqual([]);
      const serialized = JSON.stringify(proofsTree);
      expect(serialized).toContain("ops-db-health-card");
      expect(serialized).toContain("ops-compact-db-btn");
      h.close();

      srv = await startOpsServer({
        autoDrainWorkers: false,
        autoLandBranches: false,
        passiveMirror: true,
        pollIntervalMs: 0,
        port: 0,
        repoRoot: dir,
        storePath,
      });
      const actRes = await fetch(`${srv.url}/api/ops/action`, {
        body: JSON.stringify({ action: { type: "compact-db" } }),
        headers: {
          Authorization: `Bearer ${srv.authToken}`,
          "Content-Type": "application/json",
          "X-Lion-Ops": "1",
        },
        method: "POST",
      });
      expect(actRes.status).toBe(200);
      const body = (await actRes.json()) as { message?: string };
      expect(body.message ?? "").toContain("Compacted shared DB");
    } finally {
      if (srv !== undefined) {
        await srv.close();
      }
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it.prop(
    "shouldAutoHarvestResearchInbox and shouldEnqueueCeilingSplitTask enforce budget caps, empty inbox, and ceiling deduplication",
    [
      intBetween(0, 5),
      intBetween(0, 40),
      intBetween(0, 2),
      intBetween(0, 2500),
      intBetween(0, 2000),
      intBetween(0, 12_000),
      intBetween(0, 10_000),
      intBetween(0, 10_000),
      intBetween(1, 10_000),
      Schema.Boolean,
    ],
    ([
      queuedInbox,
      uncovered,
      runningScout,
      spentToday,
      dailyCap,
      spentWeek,
      weeklyCap,
      usedPctBps,
      thresholdBps,
      existingOpenSplit,
    ]) => {
      const harvest = shouldAutoHarvestResearchInbox(
        queuedInbox,
        uncovered,
        runningScout,
        spentToday,
        dailyCap,
        spentWeek,
        weeklyCap
      );
      expect(harvest).toBe(
        queuedInbox <= 0 &&
          uncovered > 0 &&
          runningScout <= 0 &&
          dailyCap > 0 &&
          weeklyCap > 0 &&
          spentToday < dailyCap &&
          spentWeek < weeklyCap
      );
      const spawnPlan = decideOpsScheduledResearchSpawn(
        queuedInbox,
        uncovered,
        runningScout,
        spentToday,
        dailyCap,
        spentWeek,
        weeklyCap,
        "agy",
        "gemini-4-neon-high"
      );
      expect(spawnPlan.kind).toBe(harvest ? "scout" : "research");

      expect(
        shouldEnqueueCeilingSplitTask(
          usedPctBps,
          thresholdBps,
          existingOpenSplit
        )
      ).toBe(usedPctBps >= thresholdBps && !existingOpenSplit);
    }
  );

  it("parses policy --budget tight files and proactively enqueues deduplicated fix-ceiling-* split tasks", async () => {
    const sampleBudget = [
      "Subject                                                                 Kind  Actual / Ceiling  Remaining  % Used",
      "packages/core (host LOC)                                            host-loc       1095 / 1100          5   99.5%",
      "packages/metrics/src/tests/ops-control-plane.test.ts            tooling-file        994 / 1000          6   99.4%",
      "packages/metrics/src/merge-queue-cli.ts                         tooling-file        987 / 1000         13   98.7%",
      "packages/metrics/src/work-queue.ts                              tooling-file        880 / 1000        120   88.0%",
    ].join("\n");
    const parsed = parsePolicyBudgetTightFiles(sampleBudget);
    expect(parsed.length).toBe(3);
    expect(parsed[0]?.subject).toBe(
      "packages/metrics/src/tests/ops-control-plane.test.ts"
    );
    expect(parsed[0]?.usedPctBps).toBe(9940);

    const dir = mkdtempSync(join(tmpdir(), "lion-ceil-guard-"));
    const storePath = join(dir, "queue.sqlite");
    try {
      const r1 = await checkPolicyCeilingHeadroom(
        dir,
        storePath,
        9800,
        true,
        sampleBudget
      );
      expect(r1.warningCount).toBe(2);
      expect(r1.enqueuedTaskId).toBe("fix-ceiling-ops-control-plane-test-ts");

      const r2 = await checkPolicyCeilingHeadroom(
        dir,
        storePath,
        9800,
        true,
        sampleBudget
      );
      expect(r2.enqueuedTaskId).toBe("fix-ceiling-merge-queue-cli-ts");

      const r3 = await checkPolicyCeilingHeadroom(
        dir,
        storePath,
        9800,
        true,
        sampleBudget
      );
      expect(r3.enqueuedTaskId).toBeUndefined();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("verifies all 130 Lion formal proofs and TLA+ models with zero legacy HITL copy", () => {
    const checks = runOpsFormalVerification(REPOSITORY, true);
    expect(checks.length).toBeGreaterThanOrEqual(130);
    const failed = checks.filter((c) => !(c.holds && c.valid));
    expect(failed).toEqual([]);
    const names = new Set(checks.map((c) => c.name));
    for (const required of [
      "fair_share_roadmap_never_starved",
      "followup_depth_and_overlap_guard",
      "db_auto_compact_idle_threshold_guard",
      "tab_sse_skip_unchanged_sound",
      "auto_scout_budget_and_empty_inbox_guard",
      "ceiling_split_dedup_threshold_sound",
      "fair_share_scheduler_starvation_freedom",
      "lexicographic_starvation_bug_caught",
      "db_auto_compaction_write_safety",
      "db_compact_during_write_bug_caught",
      "db_compaction_bound_liveness",
      "auto_scout_budget_safety",
      "queue_fair_share_display_order_sound",
    ]) {
      expect(names.has(required)).toBe(true);
    }
    expect(checks.some((c) => c.detail.includes("HITL Enqueue Merge"))).toBe(
      false
    );
  });

  it.prop(
    "workTaskLaneLabel, workTaskLaneTone, and opsQueueDisplayGroup partition lanes and strictly prioritize active and claimable open rows",
    [
      intBetween(-2, 5),
      Schema.Literals([
        "open",
        "claimed",
        "merging",
        "awaiting_qa",
        "quarantined",
        "done",
      ]),
      Schema.Boolean,
      Schema.Boolean,
    ],
    ([lane, status, isClaimable, hasExpiredLease]) => {
      const label = workTaskLaneLabel(lane);
      const tone = workTaskLaneTone(lane);
      if (lane <= 0) {
        expect(label).toBe("urgent");
        expect(tone).toBe("error");
      } else if (lane === 1) {
        expect(label).toBe("roadmap");
        expect(tone).toBe("accent");
      } else {
        expect(label).toBe("followup");
        expect(tone).toBe("muted");
      }
      const group = opsQueueDisplayGroup(status, isClaimable, hasExpiredLease);
      expect(group).toBeGreaterThanOrEqual(0);
      expect(group).toBeLessThanOrEqual(4);
      if (status === "open" && isClaimable) {
        expect(group).toBe(1);
      } else if (status === "open" && !isClaimable) {
        expect(group).toBe(2);
      } else if (status === "done" && !isClaimable) {
        expect(group).toBe(4);
      }
    }
  );

  it("sorts Mission Control #queue open rows by live fair-share scheduling order with verified lane badges", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lion-ops-queue-order-"));
    const storePath = join(dir, "queue.sqlite");
    const findNodeById = (
      node: unknown,
      targetId: string
    ): Record<string, unknown> | undefined => {
      if (node === null || typeof node !== "object") {
        return undefined;
      }
      const rec = node as Record<string, unknown>;
      const props = rec.props as Record<string, unknown> | undefined;
      if (props?.id === targetId || rec.id === targetId) {
        return rec;
      }
      if (Array.isArray(rec.children)) {
        for (const ch of rec.children) {
          const hit = findNodeById(ch, targetId);
          if (hit !== undefined) {
            return hit;
          }
        }
      }
      return undefined;
    };
    try {
      const h = await openSharedQueueSession(dir, storePath);
      await enqueueWorkTask(h.session, {
        createdAtMs: 50,
        id: "a-done-early",
        magnitude: "S",
        title: "Already completed alphabetically-first task",
      });
      const doneLease = await claimWorkTask(h.session, {
        agentId: "w-0",
        nowMs: 60,
        taskId: "a-done-early",
      });
      await completeWorkTask(h.session, {
        agentId: "w-0",
        epoch: doneLease.epoch,
        taskId: "a-done-early",
      });

      await enqueueWorkTask(h.session, {
        createdAtMs: 70,
        id: "z-claimed-active",
        magnitude: "S",
        title: "Actively running claimed task",
      });
      await claimWorkTask(h.session, {
        agentId: "w-live",
        nowMs: Date.now(),
        taskId: "z-claimed-active",
        ttlMs: 300_000,
      });

      await enqueueWorkTask(h.session, {
        createdAtMs: 100,
        id: "followup-alpha-micro",
        magnitude: "S",
        title: "Followup maintenance task",
      });
      await enqueueWorkTask(h.session, {
        createdAtMs: 200,
        id: "res-zebra-roadmap",
        magnitude: "M",
        title: "Roadmap feature task",
      });
      await enqueueWorkTask(h.session, {
        createdAtMs: 250,
        id: "res-blocked-child",
        magnitude: "M",
        title: "Blocked roadmap child",
        blockedBy: ["res-zebra-roadmap"],
      });
      await enqueueWorkTask(h.session, {
        createdAtMs: 300,
        id: "fix-ceiling-z-file",
        magnitude: "S",
        title: "Urgent ceiling headroom repair",
      });

      const snap = await collectOpsSnapshot({
        handle: h,
        repoRoot: dir,
        storePath,
      });
      expect(snap.tasks.map((t) => t.id)).toEqual([
        "z-claimed-active",
        "fix-ceiling-z-file",
        "res-zebra-roadmap",
        "followup-alpha-micro",
        "res-blocked-child",
        "a-done-early",
      ]);
      expect(
        snap.tasks
          .filter((t) => t.isClaimable)
          .map((t) => ({
            id: t.id,
            lane: t.scheduleLane,
            order: t.scheduleOrder,
          }))
      ).toEqual([
        { id: "fix-ceiling-z-file", lane: "urgent", order: 1 },
        { id: "res-zebra-roadmap", lane: "roadmap", order: 2 },
        { id: "followup-alpha-micro", lane: "followup", order: 3 },
      ]);

      const uiState = createDefaultOpsUiState();
      const queueTree = buildOpsDashboardUi(
        snap,
        { ...uiState, activeTab: "queue" },
        [],
        REPOSITORY
      );
      const report = await Effect.runPromise(verifyUiTree(queueTree));
      expect(report.violations).toEqual([]);

      const table = findNodeById(queueTree, "ops-tasks-table");
      expect(table).toBeDefined();
      const tableProps = (table?.props ?? {}) as {
        readonly rows?: readonly Record<string, unknown>[];
      };
      const rowIds = (tableProps.rows ?? []).map((r) => String(r.id));
      expect(rowIds).toEqual([
        "z-claimed-active",
        "fix-ceiling-z-file",
        "res-zebra-roadmap",
        "followup-alpha-micro",
        "res-blocked-child",
        "a-done-early",
      ]);
      const serialized = JSON.stringify(queueTree);
      expect(serialized).toContain("Urgent #1");
      expect(serialized).toContain("Roadmap #2");
      expect(serialized).toContain("Follow-up #3");
      expect(serialized).toContain("q-ln-fix-ceiling-z-file");
      expect(serialized).toContain("q-ln-res-zebra-roadmap");
      expect(serialized).toContain("q-ln-followup-alpha-micro");

      // After 2 roadmap completions hit quota=2, followup-alpha-micro dynamically rises ahead of remaining roadmap tasks
      await enqueueWorkTask(h.session, {
        createdAtMs: 210,
        id: "res-roadmap-two",
        magnitude: "M",
        title: "Second roadmap task",
      });
      await enqueueWorkTask(h.session, {
        createdAtMs: 220,
        id: "res-roadmap-three",
        magnitude: "M",
        title: "Third roadmap task",
      });
      for (const tid of ["res-zebra-roadmap", "res-roadmap-two"]) {
        const lease = await claimWorkTask(h.session, {
          agentId: "w-1",
          nowMs: Date.now(),
          taskId: tid,
        });
        await completeWorkTask(h.session, {
          agentId: "w-1",
          epoch: lease.epoch,
          taskId: tid,
        });
      }
      const afterSnap = await collectOpsSnapshot({
        handle: h,
        repoRoot: dir,
        storePath,
      });
      const claimableAfter = afterSnap.tasks
        .filter((t) => t.isClaimable)
        .map((t) => t.id);
      expect(claimableAfter.slice(0, 3)).toEqual([
        "fix-ceiling-z-file",
        "followup-alpha-micro",
        "res-roadmap-three",
      ]);
      h.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("keeps backend friction lessons tagged agent and clarifies the human friction rule in AGENTS.md", () => {
    const frictionRaw = JSON.parse(
      readFileSync(
        join(
          REPOSITORY,
          "policy/friction/autonomous-fleet-scheduler-compaction-and-sse.json"
        ),
        "utf8"
      )
    ) as unknown[];
    const factForm = frictionRaw[1] as unknown[];
    const lessons = factForm.slice(1) as readonly (readonly string[])[];
    expect(lessons.length).toBe(4);
    for (const lesson of lessons) {
      expect(lesson[0]).toBe("friction_lesson");
      expect(lesson[2]).toBe("agent");
    }

    const agentsMd = readFileSync(join(REPOSITORY, "AGENTS.md"), "utf8");
    expect(agentsMd).toContain("never tag backend/agent bugs as `human`");
    expect(agentsMd).toContain("manual review or live QA");
  });
});
