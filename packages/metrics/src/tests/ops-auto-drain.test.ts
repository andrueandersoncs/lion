import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { parseOpsArgs } from "../../ops.ts";
import {
  computeAutoDrainSlots,
  isAllowedOpsAction,
  isLeaseWallClockExpired,
  shouldAutoDrainWorkers,
  shouldEvictManagedProc,
} from "../ops-kernel.ts";
import { startOpsServer } from "../ops-server.ts";
import {
  type ManagedProcRecord,
  selectManagedProcEvictionIndex,
  trimManagedProcs,
} from "../ops-server-helpers.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsAutoDrainCmdArgs,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import {
  openSharedQueueSession,
  queryWallClockExpiredLeaseTaskIds,
} from "../queue-cli.ts";
import {
  claimWorkTask,
  enqueueWorkTask,
  recordWorkerHeartbeat,
  renewWorkLease,
} from "../work-queue.ts";

describe("Mission Control auto-drain workers & offline docs serving", () => {
  it.prop(
    "shouldAutoDrainWorkers fails closed on disabled, empty, overlapping, saturated, or cooldown states and computeAutoDrainSlots respects [0, 16] and headroom",
    {
      alive: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -2, maximum: 20 }))
      ),
      claimable: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -2, maximum: 25 }))
      ),
      cooldown: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -10, maximum: 60_000 }))
      ),
      elapsed: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -10, maximum: 90_000 }))
      ),
      running: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -1, maximum: 4 }))
      ),
      target: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -2, maximum: 24 }))
      ),
    },
    ({ alive, claimable, cooldown, elapsed, running, target }) => {
      expect(isAllowedOpsAction("set-auto-drain")).toBe(true);
      expect(
        shouldAutoDrainWorkers(
          false,
          claimable,
          running,
          alive,
          target,
          elapsed,
          cooldown
        )
      ).toBe(false);

      const expected =
        claimable > 0 &&
        running <= 0 &&
        target >= 1 &&
        alive < target &&
        cooldown >= 0 &&
        elapsed >= cooldown;
      expect(
        shouldAutoDrainWorkers(
          true,
          claimable,
          running,
          alive,
          target,
          elapsed,
          cooldown
        )
      ).toBe(expected);

      const slots = computeAutoDrainSlots(claimable, alive, target);
      expect(slots).toBeGreaterThanOrEqual(0);
      expect(slots).toBeLessThanOrEqual(16);
      if (claimable <= 0) {
        expect(slots).toBe(0);
      } else {
        expect(slots).toBeLessThanOrEqual(claimable);
      }
      if (alive >= 0 && target >= 0 && target <= 16) {
        expect(alive + slots).toBeLessThanOrEqual(Math.max(alive, target));
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "parseOpsArgs parses --no-auto-drain and buildOpsAutoDrainCmdArgs builds bounded single-wave worker args",
    {
      slots: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }))
      ),
    },
    ({ slots }) => {
      const def = createDefaultOpsUiState();
      expect(def.autonomy.autoDrainWorkers).toBe(true);
      expect(def.autonomy.lastAutoDrainAtMs).toBe(0);
      expect(parseOpsArgs([]).noAutoDrain).toBe(false);
      expect(parseOpsArgs(["--no-auto-drain"]).noAutoDrain).toBe(true);

      const args = buildOpsAutoDrainCmdArgs(def.drafts, slots, "/tmp/q.sqlite");
      expect(args).toContain("--once");
      expect(args).toContain("--concurrency");
      expect(args).toContain(String(slots));
      expect(args).toContain("--store");
      expect(args).not.toContain("--watch");
      expect(args).not.toContain("--task");
      expect(args).not.toContain("--run");
      expect(args).not.toContain("--no-drain-merge-queue");

      const pausedMergeArgs = buildOpsAutoDrainCmdArgs(
        { ...def.drafts, workerDrainMerge: false, workerVerifyGate: false },
        slots,
        undefined
      );
      expect(pausedMergeArgs).toContain("--no-drain-merge-queue");
      expect(pausedMergeArgs).toContain("--no-default-validate");
    },
    { arbitrary: { runs: 20 } }
  );

  it("verifies all 5 auto-drain Lion formal proofs and TLA+ models (guard, slot bounds, safety, neg-BMC storm, WF liveness)", () => {
    const checks = runOpsFormalVerification();
    expect(checks.length).toBeGreaterThanOrEqual(63);
    for (const reqName of [
      "auto_drain_workers_guard",
      "auto_drain_slot_bounds",
      "auto_drain_workers_safety",
      "auto_drain_overlap_storm_caught",
      "auto_drain_workers_liveness",
      "proc_ring_buffer_safety",
      "naive_pop_evicts_running_bug_caught",
      "proc_ring_buffer_liveness",
      "clock_catch22_reclaim_safety",
      "stale_clock_catch22_deadlock_caught",
      "clock_catch22_reclaim_liveness",
    ]) {
      expect(checks.some((c) => c.name === reqName && c.holds && c.valid)).toBe(
        true
      );
    }
  });

  it.prop(
    "trimManagedProcs and selectManagedProcEvictionIndex never evict running processes, evict oldest finished entries first, and drain bursts back to maxEntries on exit",
    {
      maxEntries: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 }))
      ),
      statuses: Arbitrary.schema(
        Schema.Array(Schema.Literals(["running", "exited", "stopped"])).check(
          Schema.isMaxLength(28)
        )
      ),
    },
    ({ maxEntries, statuses }) => {
      const procs: ManagedProcRecord[] = statuses.map((status, idx) => ({
        child: null,
        command: `bun run worker-${idx}`,
        exitCode: status === "running" ? null : 0,
        id: `proc-${idx}`,
        kind: status === "running" ? "worker" : "merge-queue",
        logLines: [],
        pid: 1000 + idx,
        startedAt: "2026-12-06T00:00:00.000Z",
        status,
      }));
      const runningIdsBefore = procs
        .filter((p) => p.status === "running")
        .map((p) => p.id);
      const finishedIdsBefore = procs
        .filter((p) => p.status !== "running")
        .map((p) => p.id);

      const evictIdx = selectManagedProcEvictionIndex(statuses, maxEntries);
      if (statuses.length <= maxEntries) {
        expect(evictIdx).toBe(-1);
        expect(shouldEvictManagedProc(statuses.length, maxEntries, 0)).toBe(
          false
        );
      } else if (finishedIdsBefore.length === 0) {
        expect(evictIdx).toBe(-1);
      } else {
        expect(evictIdx).toBeGreaterThanOrEqual(0);
        expect(statuses[evictIdx]).not.toBe("running");
        expect(
          shouldEvictManagedProc(statuses.length, maxEntries, evictIdx)
        ).toBe(true);
      }

      const removed = trimManagedProcs(procs, maxEntries);
      const runningIdsAfter = procs
        .filter((p) => p.status === "running")
        .map((p) => p.id);
      const finishedIdsAfter = procs
        .filter((p) => p.status !== "running")
        .map((p) => p.id);

      // 1. Zero running processes may ever be evicted.
      expect(runningIdsAfter).toEqual(runningIdsBefore);
      // 2. If any finished entry remains, total length never exceeds maxEntries.
      if (finishedIdsAfter.length > 0) {
        expect(procs.length).toBeLessThanOrEqual(maxEntries);
      }
      // 3. Newest finished entries (lowest indices) are retained in exact order.
      expect(finishedIdsAfter).toEqual(
        finishedIdsBefore.slice(0, finishedIdsAfter.length)
      );
      expect(removed).toBe(statuses.length - procs.length);

      // 4. Once a burst of >maxEntries running processes exits, trimManagedProcs shrinks back to <= maxEntries.
      for (const p of procs) {
        p.status = "exited";
      }
      trimManagedProcs(procs, maxEntries);
      expect(procs.length).toBeLessThanOrEqual(maxEntries);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "collectOpsSnapshot breaks work/clock=0 Catch-22 via wall-clock lease expiry without falsely expiring renewed or synthetic leases or resurrecting dead-PID heartbeats",
    {
      staleAgeSec: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 600 }))
      ),
      synthExp: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1000, maximum: 999_999 }))
      ),
    },
    ({ staleAgeSec, synthExp }) =>
      Effect.promise(async () => {
        const nowMs = Date.now();
        expect(isLeaseWallClockExpired(synthExp, nowMs)).toBe(false);
        expect(isLeaseWallClockExpired(nowMs + 60_000, nowMs)).toBe(false);
        expect(isLeaseWallClockExpired(nowMs - staleAgeSec * 1000, nowMs)).toBe(
          true
        );

        const tmpDir = mkdtempSync(join(tmpdir(), "lion-ops-clock22-"));
        const storePath = join(tmpDir, "project.sqlite");
        try {
          const h = await openSharedQueueSession(tmpDir, storePath);
          try {
            // 1. Wall-clock expired task while work/clock stays at 0
            await enqueueWorkTask(h.session, {
              createdAtMs: nowMs - staleAgeSec * 1000 - 10_000,
              id: "t-stale-clock22",
              magnitude: "S",
              title: "Stale clock22 task",
            });
            await claimWorkTask(h.session, {
              agentId: "w-stale",
              nowMs: nowMs - staleAgeSec * 1000 - 5000,
              taskId: "t-stale-clock22",
              ttlMs: 1000,
            });
            // 2. Renewed live epoch-2 task (must NOT be falsely expired even with old epoch-1 row)
            await enqueueWorkTask(h.session, {
              createdAtMs: nowMs - 60_000,
              id: "t-live-renewed",
              magnitude: "S",
              title: "Renewed live task",
            });
            const liveClaim = await claimWorkTask(h.session, {
              agentId: "w-live",
              nowMs: nowMs - 50_000,
              taskId: "t-live-renewed",
              ttlMs: 1000,
            });
            await renewWorkLease(h.session, {
              agentId: liveClaim.agentId,
              epoch: liveClaim.epoch,
              nowMs,
              taskId: "t-live-renewed",
              ttlMs: 300_000,
            });
            // 3. Unexpired lease whose worker PID is dead in work/worker_heartbeat
            await enqueueWorkTask(h.session, {
              createdAtMs: nowMs - 5000,
              id: "t-dead-pid",
              magnitude: "S",
              title: "Dead PID heartbeat task",
            });
            const deadClaim = await claimWorkTask(h.session, {
              agentId: "w-dead",
              nowMs,
              taskId: "t-dead-pid",
              ttlMs: 300_000,
            });
            await recordWorkerHeartbeat(h.session, {
              agentId: "w-dead",
              branch: "worker/t-dead-pid-e1",
              epoch: deadClaim.epoch,
              phase: "running",
              pid: 999_999_999,
              taskId: "t-dead-pid",
              updatedAtMs: nowMs,
            });
            const wallExpired = await queryWallClockExpiredLeaseTaskIds(
              h.session,
              nowMs
            );
            expect(wallExpired.has("t-stale-clock22")).toBe(true);
            expect(wallExpired.has("t-live-renewed")).toBe(false);
            expect(wallExpired.has("t-dead-pid")).toBe(false);
          } finally {
            h.close();
          }

          const snap = await collectOpsSnapshot({
            repoRoot: tmpDir,
            storePath,
          });
          const byId = new Map(snap.tasks.map((t) => [t.id, t]));
          expect(byId.get("t-stale-clock22")?.hasExpiredLease).toBe(true);
          expect(byId.get("t-live-renewed")?.hasExpiredLease).toBe(false);
          const liveIds = new Set(snap.liveWorkers.map((w) => w.taskId));
          expect(liveIds.has("t-stale-clock22")).toBe(false);
          expect(liveIds.has("t-dead-pid")).toBe(false);
          expect(liveIds.has("t-live-renewed")).toBe(true);
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect(
    "startOpsServer toggles set-auto-drain live and serves allowlisted /docs/docs.html while blocking traversal",
    () =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-ops-autodrain-"));
        const storePath = join(tmpDir, "project.sqlite");
        const srv = await startOpsServer({
          autoDrainWorkers: false,
          host: "127.0.0.1",
          pollIntervalMs: 0,
          port: 0,
          repoRoot: tmpDir,
          storePath,
        });
        try {
          const authHeaders = {
            Authorization: `Bearer ${srv.authToken}`,
          };

          const toggleOn = await fetch(`${srv.url}/api/ops/action`, {
            body: JSON.stringify({
              action: { type: "set-auto-drain" },
              value: true,
            }),
            headers: {
              ...authHeaders,
              "Content-Type": "application/json",
              "X-Lion-Ops": "1",
            },
            method: "POST",
          });
          expect(toggleOn.status).toBe(200);
          const onJson = (await toggleOn.json()) as {
            readonly message: string;
            readonly ok: boolean;
          };
          expect(onJson.ok).toBe(true);
          expect(onJson.message).toContain("Enabled automatic queue-draining");

          const toggleOff = await fetch(`${srv.url}/api/ops/action`, {
            body: JSON.stringify({
              action: { type: "set-auto-drain" },
              value: false,
            }),
            headers: {
              ...authHeaders,
              "Content-Type": "application/json",
              "X-Lion-Ops": "1",
            },
            method: "POST",
          });
          expect(toggleOff.status).toBe(200);
          const offJson = (await toggleOff.json()) as {
            readonly message: string;
            readonly ok: boolean;
          };
          expect(offJson.ok).toBe(true);
          expect(offJson.message).toContain("Paused automatic queue-draining");

          const docsRes = await fetch(`${srv.url}/docs/docs.html`, {
            headers: authHeaders,
          });
          expect(docsRes.status).toBe(200);
          const docsHtml = await docsRes.text();
          expect(docsHtml).toContain("Operate Lion Mission Control");

          const badTraversal = await fetch(`${srv.url}/docs/../package.json`, {
            headers: authHeaders,
          });
          expect(badTraversal.status).toBe(404);
        } finally {
          await srv.close();
          rmSync(tmpDir, { force: true, recursive: true });
        }
      })
  );
});
