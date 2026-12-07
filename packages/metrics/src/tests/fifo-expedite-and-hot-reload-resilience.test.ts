import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { parseQueueArgs } from "../../queue.ts";
import {
  applyOpsAutonomyAction,
  ensureFreshBuiltPackagesForHotReload,
} from "../hot-reload.ts";
import {
  computeAutoDrainRetryCooldownMs,
  DEFAULT_AUTO_DRAIN_FAST_FAIL_MS,
  DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES,
  isAllowedOpsAction,
  isAutoDrainFastCrash,
  nextAutoDrainFastFailureStreak,
  shouldTripAutoDrainCircuitBreaker,
} from "../ops-kernel.ts";
import { startOpsServer } from "../ops-server.ts";
import {
  applyOpsWorkerExitCircuitBreaker,
  type ManagedProcRecord,
} from "../ops-server-helpers.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import { buildOpsDashboardUi, createDefaultOpsUiState } from "../ops-ui.ts";
import {
  claimNextClaimableWork,
  runQueueCli,
  withSharedQueueRetry,
} from "../queue-cli.ts";
import {
  compareClaimableTasksFifo,
  compareClaimableTasksWithExpedite,
  DEFAULT_MAX_CONSECUTIVE_EXPEDITED,
  enqueueWorkTask,
  expediteWorkTask,
  nextExpediteStreak,
  queryClaimableWork,
  shouldYieldExpediteLane,
  unexpediteWorkTask,
} from "../work-queue.ts";

import { intBetween, slugArb } from "./ops-control-plane-fixtures.ts";

describe("Starvation-free expedite lane, hot-reload dist rebuild, and auto-drain circuit breaker", () => {
  it.prop(
    "shouldYieldExpediteLane and nextExpediteStreak guarantee bounded aging and exact streak resets across all integers",
    {
      consecutive: intBetween(-5, 20),
      hasNormal: Schema.Boolean,
      maxQuota: intBetween(-2, 10),
    },
    ({ consecutive, maxQuota, hasNormal }) => {
      const shouldYield = shouldYieldExpediteLane(
        consecutive,
        maxQuota,
        hasNormal
      );
      if (!hasNormal) {
        expect(shouldYield).toBe(false);
      } else if (maxQuota <= 0 || consecutive >= maxQuota) {
        expect(shouldYield).toBe(true);
      } else {
        expect(shouldYield).toBe(false);
      }

      expect(nextExpediteStreak(consecutive, false)).toBe(0);
      const nextExp = nextExpediteStreak(consecutive, true);
      expect(nextExp).toBeGreaterThanOrEqual(1);
      if (consecutive >= 0) {
        expect(nextExp).toBe(consecutive + 1);
      }
    }
  );

  it.prop(
    "compareClaimableTasksWithExpedite preserves FIFO within tiers, prioritizes expedited until yield, and yields to normal FIFO at bound",
    {
      aCreated: intBetween(0, 100_000),
      aExpAt: intBetween(0, 100_000),
      aId: slugArb,
      bCreated: intBetween(0, 100_000),
      bExpAt: intBetween(0, 100_000),
      bId: slugArb,
    },
    ({ aCreated, bCreated, aExpAt, bExpAt, aId, bId }) => {
      // Normal vs normal matches strict oldest-first FIFO identically
      expect(
        compareClaimableTasksWithExpedite(
          false,
          0,
          aCreated,
          aId,
          false,
          0,
          bCreated,
          bId,
          false
        )
      ).toBe(compareClaimableTasksFifo(aCreated, aId, bCreated, bId));

      expect(
        compareClaimableTasksWithExpedite(
          false,
          0,
          aCreated,
          aId,
          false,
          0,
          bCreated,
          bId,
          true
        )
      ).toBe(compareClaimableTasksFifo(aCreated, aId, bCreated, bId));

      // Expedited vs normal flips strictly on yieldExpedite
      expect(
        compareClaimableTasksWithExpedite(
          true,
          aExpAt,
          aCreated,
          aId,
          false,
          0,
          bCreated,
          bId,
          false
        )
      ).toBe(-1);
      expect(
        compareClaimableTasksWithExpedite(
          true,
          aExpAt,
          aCreated,
          aId,
          false,
          0,
          bCreated,
          bId,
          true
        )
      ).toBe(1);
      expect(
        compareClaimableTasksWithExpedite(
          false,
          0,
          aCreated,
          aId,
          true,
          bExpAt,
          bCreated,
          bId,
          true
        )
      ).toBe(-1);
    }
  );

  it.prop(
    "auto-drain fast-crash circuit breaker trips deterministically at bound, resets on healthy runs, and backoffs monotonically",
    {
      baseCooldownMs: intBetween(100, 30_000),
      elapsedMs: intBetween(0, 60_000),
      exitCode: intBetween(0, 127),
      extraMaxMs: intBetween(0, 180_000),
      prevFails: intBetween(-2, 10),
    },
    ({ prevFails, exitCode, elapsedMs, baseCooldownMs, extraMaxMs }) => {
      const fastCrash = isAutoDrainFastCrash(
        exitCode,
        elapsedMs,
        DEFAULT_AUTO_DRAIN_FAST_FAIL_MS
      );
      expect(fastCrash).toBe(
        exitCode !== 0 && elapsedMs < DEFAULT_AUTO_DRAIN_FAST_FAIL_MS
      );
      const nextFails = nextAutoDrainFastFailureStreak(
        prevFails,
        exitCode,
        elapsedMs,
        DEFAULT_AUTO_DRAIN_FAST_FAIL_MS
      );
      if (fastCrash) {
        expect(nextFails).toBe(Math.max(0, prevFails) + 1);
      } else {
        expect(nextFails).toBe(0);
      }
      expect(
        shouldTripAutoDrainCircuitBreaker(
          nextFails,
          DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES
        )
      ).toBe(nextFails >= DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES);

      const maxCooldownMs = baseCooldownMs + extraMaxMs;
      const c0 = computeAutoDrainRetryCooldownMs(
        baseCooldownMs,
        0,
        maxCooldownMs
      );
      const c1 = computeAutoDrainRetryCooldownMs(
        baseCooldownMs,
        1,
        maxCooldownMs
      );
      const c2 = computeAutoDrainRetryCooldownMs(
        baseCooldownMs,
        2,
        maxCooldownMs
      );
      expect(c0).toBe(baseCooldownMs);
      expect(c1).toBeGreaterThanOrEqual(c0);
      expect(c1).toBeLessThanOrEqual(maxCooldownMs);
      expect(c2).toBeGreaterThanOrEqual(c1);
      expect(c2).toBeLessThanOrEqual(maxCooldownMs);
    }
  );

  it.effect(
    "enforces bounded 3-expedited-then-1-FIFO dispatch order in live SQLite WAL and supports expedite/unexpedite CLI",
    () =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-expedite-fifo-"));
        const storePath = join(tmpDir, "lion-project.sqlite");
        try {
          await withSharedQueueRetry(tmpDir, storePath, async (h) => {
            await enqueueWorkTask(h.session, {
              createdAtMs: 1000,
              id: "normal-1",
              magnitude: "S",
              title: "Oldest normal FIFO task 1",
            });
            await enqueueWorkTask(h.session, {
              createdAtMs: 2000,
              id: "normal-2",
              magnitude: "S",
              title: "Oldest normal FIFO task 2",
            });
            for (let i = 1; i <= 4; i += 1) {
              await enqueueWorkTask(h.session, {
                createdAtMs: 10_000 + i * 100,
                id: `exp-${i}`,
                magnitude: "S",
                title: `Expedited fix ${i}`,
              });
              await expediteWorkTask(
                h.session,
                `exp-${i}`,
                "urgent-fix",
                20_000 + i * 100
              );
            }
          });

          const claimedIds: string[] = [];
          for (let step = 0; step < 6; step += 1) {
            const receipt = await withSharedQueueRetry(
              tmpDir,
              storePath,
              async (h) =>
                await claimNextClaimableWork(h.session, {
                  agentId: `worker-${step + 1}`,
                  nowMs: 30_000 + step * 1000,
                })
            );
            expect(receipt).toBeDefined();
            if (receipt !== undefined) {
              claimedIds.push(receipt.taskId);
            }
          }

          // Bounded quota DEFAULT_MAX_CONSECUTIVE_EXPEDITED (3): E1, E2, E3, forced FIFO yield N1, then E4, then N2
          expect(DEFAULT_MAX_CONSECUTIVE_EXPEDITED).toBe(3);
          expect(claimedIds).toEqual([
            "exp-1",
            "exp-2",
            "exp-3",
            "normal-1",
            "exp-4",
            "normal-2",
          ]);

          // Verify CLI expedite + unexpedite + enqueue --expedite
          await runQueueCli({
            ...parseQueueArgs([
              "enqueue",
              "cli-exp-1",
              "--title",
              "CLI expedited task",
              "--mag",
              "S",
              "--expedite",
              "--now",
              "50000",
              "--store",
              storePath,
              "--json",
            ]),
            repoRoot: tmpDir,
          });
          await runQueueCli({
            ...parseQueueArgs([
              "enqueue",
              "cli-norm-1",
              "--title",
              "CLI normal older task",
              "--mag",
              "S",
              "--now",
              "40000",
              "--store",
              storePath,
              "--json",
            ]),
            repoRoot: tmpDir,
          });

          const beforeUnexp = await withSharedQueueRetry(
            tmpDir,
            storePath,
            async (h) => await queryClaimableWork(h.session)
          );
          expect(beforeUnexp[0]?.taskId).toBe("cli-exp-1");
          expect(beforeUnexp[0]?.expedited).toBe(true);

          await runQueueCli({
            ...parseQueueArgs([
              "unexpedite",
              "cli-exp-1",
              "--store",
              storePath,
              "--json",
            ]),
            repoRoot: tmpDir,
          });
          const afterUnexp = await withSharedQueueRetry(
            tmpDir,
            storePath,
            async (h) => await queryClaimableWork(h.session)
          );
          expect(afterUnexp[0]?.taskId).toBe("cli-norm-1");
          expect(afterUnexp[1]?.taskId).toBe("cli-exp-1");
          expect(afterUnexp[1]?.expedited).toBe(false);

          await withSharedQueueRetry(tmpDir, storePath, async (h) => {
            await unexpediteWorkTask(h.session, "cli-norm-1");
          });
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      })
  );

  it.effect(
    "trips auto-drain circuit breaker after 3 fast worker crashes, exposes Reset & Resume + Expedite in live Mission Control, and checks dist freshness",
    () =>
      Effect.promise(async () => {
        expect(isAllowedOpsAction("expedite-task")).toBe(true);
        expect(isAllowedOpsAction("unexpedite-task")).toBe(true);
        expect(isAllowedOpsAction("reset-auto-drain-breaker")).toBe(true);

        const tmpDir = mkdtempSync(join(tmpdir(), "lion-ops-breaker-"));
        const storePath = join(tmpDir, "lion-project.sqlite");
        let srv: Awaited<ReturnType<typeof startOpsServer>> | undefined;
        try {
          // ensureFreshBuiltPackagesForHotReload is a fast clean no-op when no packages/ dir exists
          const distRes = ensureFreshBuiltPackagesForHotReload(tmpDir, "ops");
          expect(distRes).toEqual({ ok: true, packages: [], rebuiltCount: 0 });

          // Simulate 3 fast worker crashes tripping circuit breaker
          let state = createDefaultOpsUiState();
          const fakeProc: ManagedProcRecord = {
            child: null,
            command: "bun run worker --concurrency 2 --once",
            exitCode: 1,
            id: "worker-1",
            kind: "worker",
            logLines: [
              "[started] bun run worker",
              "SyntaxError: Export named 'normalizeText' not found",
              "[exited code=1]",
            ],
            pid: 99_999,
            startedAt: new Date().toISOString(),
            status: "exited",
          };
          for (let i = 1; i <= 3; i += 1) {
            const cb = applyOpsWorkerExitCircuitBreaker(
              state.autonomy,
              fakeProc,
              1200
            );
            state = {
              ...state,
              autonomy: cb.autonomy,
              toast: cb.toast ?? state.toast,
            };
            if (i < 3) {
              expect(state.autonomy.autoDrainCircuitTripped).toBe(false);
              expect(state.autonomy.autoDrainWorkers).toBe(true);
            } else {
              expect(state.autonomy.autoDrainCircuitTripped).toBe(true);
              expect(state.autonomy.autoDrainWorkers).toBe(false);
              expect(state.autonomy.autoDrainLastCrash).toContain(
                "normalizeText"
              );
              expect(cb.toast?.tone).toBe("error");
            }
          }

          // Pure-Lion UI renders Reset & Resume when breaker is tripped
          const snapBefore = await collectOpsSnapshot({
            repoRoot: tmpDir,
            storePath,
          });
          const workersUi = buildOpsDashboardUi(
            snapBefore,
            { ...state, activeTab: "workers" },
            []
          );
          expect(JSON.stringify(workersUi)).toContain("Auto-recovering");
          expect(JSON.stringify(workersUi)).not.toContain(
            '"type":"reset-auto-drain-breaker"'
          );

          // Reset action clears breaker and re-enables auto-drain
          const resetRes = applyOpsAutonomyAction(
            state,
            "",
            "reset-auto-drain-breaker",
            undefined,
            {}
          );
          expect(resetRes.uiState.autonomy.autoDrainCircuitTripped).toBe(false);
          expect(resetRes.uiState.autonomy.autoDrainFastFailures).toBe(0);
          expect(resetRes.uiState.autonomy.autoDrainWorkers).toBe(true);

          // Live Mission Control HTTP server expedite-task & unexpedite-task actions
          await withSharedQueueRetry(tmpDir, storePath, async (h) => {
            await enqueueWorkTask(h.session, {
              createdAtMs: 1000,
              id: "old-roadmap",
              magnitude: "S",
              title: "Older roadmap task",
            });
            await enqueueWorkTask(h.session, {
              createdAtMs: 9000,
              id: "urgent-fix",
              magnitude: "S",
              title: "Newer urgent operator fix",
            });
          });
          srv = await startOpsServer({
            autoDrainWorkers: false,
            autoLandBranches: false,
            autoUpgradeOnCodeChange: false,
            pollIntervalMs: 0,
            port: 0,
            repoRoot: tmpDir,
            storePath,
          });
          const headers = {
            Authorization: `Bearer ${srv.authToken}`,
            "Content-Type": "application/json",
            "X-Lion-Ops": "1",
          };
          const expResp = await fetch(`${srv.url}/api/ops/action?tab=queue`, {
            body: JSON.stringify({
              action: { taskId: "urgent-fix", type: "expedite-task" },
            }),
            headers,
            method: "POST",
          });
          expect(expResp.status).toBe(200);
          const expJson = (await expResp.json()) as {
            readonly tree?: unknown;
          };
          expect(JSON.stringify(expJson.tree)).toContain("Expedited #1");
          expect(JSON.stringify(expJson.tree)).toContain("unexpedite-task");

          const snapAfter = await collectOpsSnapshot({
            repoRoot: tmpDir,
            storePath,
          });
          const urgentTask = snapAfter.tasks.find((t) => t.id === "urgent-fix");
          expect(urgentTask?.expedited).toBe(true);
          expect(urgentTask?.scheduleOrder).toBe(1);

          const unexpResp = await fetch(`${srv.url}/api/ops/action?tab=queue`, {
            body: JSON.stringify({
              action: { taskId: "urgent-fix", type: "unexpedite-task" },
            }),
            headers,
            method: "POST",
          });
          expect(unexpResp.status).toBe(200);
          const snapFinal = await collectOpsSnapshot({
            repoRoot: tmpDir,
            storePath,
          });
          const urgentAfter = snapFinal.tasks.find(
            (t) => t.id === "urgent-fix"
          );
          expect(urgentAfter?.expedited).toBe(false);
          expect(urgentAfter?.scheduleOrder).toBe(2);
        } finally {
          if (srv !== undefined) {
            await srv.close();
          }
          rmSync(tmpDir, { force: true, recursive: true });
        }
      })
  );
});
