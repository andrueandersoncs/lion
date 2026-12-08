import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { parseOpsArgs } from "../../ops.ts";
import { parseWorkerArgs } from "../../worker.ts";
import { MAX_WORKER_CONCURRENCY } from "../agent-runner.ts";
import {
  clampAutoWorkerCount,
  computeAutoDrainSlotsForMaxParallelism,
  isLockedOpsDraftField,
  LOCKED_OPS_DRAFT_FIELDS,
  MAX_AUTO_WORKER_CONCURRENCY,
  shouldAutoDrainWorkersAtMaxParallelism,
  WORKER_STARTUP_GRACE_MS,
} from "../ops-kernel.ts";
import {
  applyOpsUiLocalAction,
  computePendingStartupWorkerSlots,
  type ManagedProcRecord,
} from "../ops-server-helpers.ts";
import {
  buildOpsAutoDrainCmdArgs,
  buildOpsResearchSpawnSpec,
  buildOpsWorkerCmdArgs,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import {
  collectZeroClickAutonomyAtoms,
  FORBIDDEN_DEAD_CONFIG_CONTROL_IDS,
} from "../policy/zero-click-autonomy.ts";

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
  Schema.isPattern(/^[a-z][a-z0-9-]*$/)
);

describe("Maximum parallelism, always Lion Agent runner, and zero timeout across Mission Control and workers", () => {
  it.prop(
    "shouldAutoDrainWorkersAtMaxParallelism and computeAutoDrainSlotsForMaxParallelism refill spare headroom even while stragglers run without oversubscribing",
    {
      alive: intBetween(-2, 20),
      claimable: intBetween(-2, 25),
      cooldown: intBetween(-10, 60_000),
      elapsed: intBetween(-10, 90_000),
      maxP: intBetween(-2, 24),
      pending: intBetween(-2, 20),
      running: intBetween(-1, 20),
    },
    ({ alive, claimable, cooldown, elapsed, maxP, pending, running }) => {
      const cap = clampAutoWorkerCount(maxP);
      const effOccupied = Math.max(0, alive) + Math.max(0, pending);

      expect(
        shouldAutoDrainWorkersAtMaxParallelism(
          false,
          claimable,
          running,
          alive,
          pending,
          maxP,
          elapsed,
          cooldown
        )
      ).toBe(false);

      const expected =
        claimable > 0 &&
        cap >= 1 &&
        running >= 0 &&
        running < cap &&
        effOccupied < cap &&
        cooldown >= 0 &&
        elapsed >= cooldown;

      expect(
        shouldAutoDrainWorkersAtMaxParallelism(
          true,
          claimable,
          running,
          alive,
          pending,
          maxP,
          elapsed,
          cooldown
        )
      ).toBe(expected);

      // Straggler-free refill witness: 1 running worker with headroom MUST still dispatch.
      if (
        claimable > 0 &&
        cap >= 2 &&
        effOccupied < cap &&
        cooldown >= 0 &&
        elapsed >= cooldown
      ) {
        expect(
          shouldAutoDrainWorkersAtMaxParallelism(
            true,
            claimable,
            1,
            alive,
            pending,
            maxP,
            elapsed,
            cooldown
          )
        ).toBe(true);
      }

      const slots = computeAutoDrainSlotsForMaxParallelism(
        claimable,
        alive,
        pending,
        maxP
      );
      expect(slots).toBeGreaterThanOrEqual(0);
      expect(slots).toBeLessThanOrEqual(MAX_AUTO_WORKER_CONCURRENCY);
      if (claimable <= 0) {
        expect(slots).toBe(0);
      } else {
        expect(slots).toBeLessThanOrEqual(claimable);
      }
      if (alive >= 0 && pending >= 0 && cap >= 0 && effOccupied <= cap) {
        expect(effOccupied + slots).toBeLessThanOrEqual(cap);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "computePendingStartupWorkerSlots counts only fresh unheartbeated running worker processes inside startup grace",
    {
      ageInsideMs: intBetween(0, WORKER_STARTUP_GRACE_MS - 1),
      extraAgeMs: intBetween(0, 60_000),
      freshSlots: intBetween(1, 8),
      heartbeatedSlots: intBetween(1, 8),
      staleSlots: intBetween(1, 8),
    },
    ({ ageInsideMs, extraAgeMs, freshSlots, heartbeatedSlots, staleSlots }) => {
      const nowMs = 2_000_000;
      const procs: readonly ManagedProcRecord[] = [
        {
          child: null,
          command: "bun run worker",
          exitCode: null,
          id: "worker-fresh",
          kind: "worker",
          logLines: [],
          pid: 1001,
          requestedSlots: freshSlots,
          startedAt: new Date(nowMs - ageInsideMs).toISOString(),
          startedAtMs: nowMs - ageInsideMs,
          status: "running",
        },
        {
          child: null,
          command: "bun run worker",
          exitCode: null,
          id: "worker-heartbeated",
          kind: "worker",
          logLines: [],
          pid: 1002,
          requestedSlots: heartbeatedSlots,
          startedAt: new Date(nowMs - ageInsideMs).toISOString(),
          startedAtMs: nowMs - ageInsideMs,
          status: "running",
        },
        {
          child: null,
          command: "bun run worker",
          exitCode: null,
          id: "worker-stale",
          kind: "worker",
          logLines: [],
          pid: 1003,
          requestedSlots: staleSlots,
          startedAt: new Date(
            nowMs - WORKER_STARTUP_GRACE_MS - extraAgeMs
          ).toISOString(),
          startedAtMs: nowMs - WORKER_STARTUP_GRACE_MS - extraAgeMs,
          status: "running",
        },
        {
          child: null,
          command: "bun run worker",
          exitCode: 0,
          id: "worker-exited",
          kind: "worker",
          logLines: [],
          pid: 1004,
          requestedSlots: 4,
          startedAt: new Date(nowMs - ageInsideMs).toISOString(),
          startedAtMs: nowMs - ageInsideMs,
          status: "exited",
        },
        {
          child: null,
          command: "bun run merge-queue",
          exitCode: null,
          id: "merge-1",
          kind: "merge-queue",
          logLines: [],
          pid: 1005,
          requestedSlots: 2,
          startedAt: new Date(nowMs - ageInsideMs).toISOString(),
          startedAtMs: nowMs - ageInsideMs,
          status: "running",
        },
      ];
      const liveWorkers = [
        {
          agentId: "worker-1",
          alive: true,
          branch: "worker/t1-e1",
          epoch: 1,
          logTail: [],
          phase: "running",
          pid: 1002,
          source: "heartbeat" as const,
          taskId: "t1",
          updatedAtMs: nowMs,
        },
      ];

      expect(computePendingStartupWorkerSlots(procs, liveWorkers, nowMs)).toBe(
        freshSlots
      );
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "CLI defaults, Mission Control command builders, and locked update-draft fields always enforce 16-slot max parallelism, --runner lion, and --print-timeout 0s",
    {
      badTimeout: intBetween(30, 7200),
      leadSlug: slugArb,
      slots: intBetween(1, 16),
    },
    ({ badTimeout, leadSlug, slots }) => {
      expect(MAX_AUTO_WORKER_CONCURRENCY).toBe(16);
      expect(MAX_WORKER_CONCURRENCY).toBe(16);
      expect(parseOpsArgs([]).autoWorkers).toBe(16);
      expect(parseWorkerArgs([]).concurrency).toBe(16);
      expect(parseWorkerArgs([]).runner).toBe("lion");
      expect(parseWorkerArgs([]).printTimeout).toBe("0s");

      const base = createDefaultOpsUiState();
      expect(base.drafts.workerConcurrency).toBe("16");
      expect(base.drafts.workerRunner).toBe("lion");
      expect(base.drafts.researchRunner).toBe("lion");
      expect(base.drafts.workerTimeoutSec).toBe("0");

      // Attempted draft mutations to locked fields must never downgrade invariants.
      for (const field of LOCKED_OPS_DRAFT_FIELDS) {
        expect(isLockedOpsDraftField(field)).toBe(true);
        const attempted = applyOpsUiLocalAction(base, "update-draft", "agy", {
          field,
          type: "update-draft",
        });
        expect(attempted.handled).toBe(true);
        expect(attempted.uiState.drafts).toEqual(base.drafts);
      }

      // Model tier steering remains unlocked.
      expect(isLockedOpsDraftField("workerModel")).toBe(false);
      const modelUpdated = applyOpsUiLocalAction(
        base,
        "update-draft",
        "gemini-4-neon-xhigh",
        { field: "workerModel", type: "update-draft" }
      );
      expect(modelUpdated.uiState.drafts.workerModel).toBe(
        "gemini-4-neon-xhigh"
      );

      // Even if a caller constructs a synthetic draft with agy/timeout, builders force lion + 0s.
      const hostileDraft = {
        ...base.drafts,
        researchRunner: "agy" as const,
        workerRunner: "agy" as const,
        workerTimeoutSec: String(badTimeout),
      };
      const drainArgs = buildOpsAutoDrainCmdArgs(
        hostileDraft,
        slots,
        undefined
      );
      expect(drainArgs[drainArgs.indexOf("--runner") + 1]).toBe("lion");
      expect(drainArgs[drainArgs.indexOf("--print-timeout") + 1]).toBe("0s");

      const workerArgs = buildOpsWorkerCmdArgs(
        hostileDraft,
        String(slots),
        undefined
      );
      expect(workerArgs[workerArgs.indexOf("--runner") + 1]).toBe("lion");
      expect(workerArgs[workerArgs.indexOf("--print-timeout") + 1]).toBe("0s");

      const resCycle = buildOpsResearchSpawnSpec(
        "run-research-cycle",
        hostileDraft,
        {},
        undefined
      );
      expect(resCycle).toBeDefined();
      expect(
        resCycle?.args[(resCycle?.args.indexOf("--runner") ?? -2) + 1]
      ).toBe("lion");
      expect(
        resCycle?.args[(resCycle?.args.indexOf("--print-timeout") ?? -2) + 1]
      ).toBe("0s");

      const resInbox = buildOpsResearchSpawnSpec(
        "run-inbox-research",
        hostileDraft,
        { leadId: `lead-${leadSlug}` },
        undefined
      );
      expect(resInbox).toBeDefined();
      expect(
        resInbox?.args[(resInbox?.args.indexOf("--runner") ?? -2) + 1]
      ).toBe("lion");
      expect(
        resInbox?.args[(resInbox?.args.indexOf("--print-timeout") ?? -2) + 1]
      ).toBe("0s");
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "Mission Control app.lion.json removes all 7 dead config controls and zero-click policy rejects reintroducing any forbidden control or legacy agy runner option",
    {
      badControlId: Schema.Literals([
        "ops-w-conc",
        "ops-w-runner",
        "ops-w-timeout",
        "ops-w-strict",
        "ops-w-verify",
        "ops-w-drain",
        "ops-res-runner",
      ]),
    },
    ({ badControlId }) => {
      const appSrc = readFileSync(
        join(REPO_ROOT, "packages/metrics/ops/app.lion.json"),
        "utf8"
      );
      for (const cid of FORBIDDEN_DEAD_CONFIG_CONTROL_IDS) {
        expect(appSrc).not.toContain(`"${cid}"`);
      }
      expect(appSrc).toContain('"ops-w-model"');
      expect(appSrc).toContain('"ops-w-auto-drain"');
      expect(collectZeroClickAutonomyAtoms(REPO_ROOT)).toEqual([]);

      const tmpDir = mkdtempSync(join(tmpdir(), "lion-dead-cfg-pol-"));
      try {
        mkdirSync(join(tmpDir, "packages/metrics/ops"), { recursive: true });
        writeFileSync(
          join(tmpDir, "packages/metrics/ops/app.lion.json"),
          JSON.stringify([
            "ui/select",
            {
              id: ["quote", badControlId],
              options: ["array/make", ["quote", "agy"], ["quote", "lion"]],
            },
          ]),
          "utf8"
        );
        const atoms = collectZeroClickAutonomyAtoms(
          tmpDir
        ) as readonly (readonly unknown[])[];
        const serialized = JSON.stringify(atoms);
        expect(serialized).toContain("forbidden-dead-config-control");
        expect(serialized).toContain(badControlId);
        expect(serialized).toContain("legacy-agy-runner-option");
      } finally {
        rmSync(tmpDir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 14 } }
  );

  it("verifies all 10 modular Lion formal proofs and TLA+ models for max-parallelism-lion-runner", () => {
    const checks = runOpsFormalVerification(REPO_ROOT);
    for (const reqName of [
      "max_parallelism:straggler_free_headroom_dispatch",
      "max_parallelism:slot_conservation_and_bounds",
      "lion_agent:zero_timeout_normalization",
      "max_parallelism:no_oversubscription_smt",
      "max_parallelism:define_then_enumerate_pool_controls",
      "tla:max_parallelism_slot_safety",
      "tla:missing_pending_reservation_oversubscription_bmc",
      "tla:straggler_blocking_starvation_bmc",
      "tla:max_parallelism_straggler_refill_liveness",
      "tla:max_parallelism_pool_refines",
    ]) {
      const hit = checks.find((c) => c.name === reqName);
      expect(hit, `Missing proof check ${reqName}`).toBeDefined();
      expect(hit?.holds, `Proof ${reqName} did not hold`).toBe(true);
      expect(hit?.valid, `Proof ${reqName} certificate invalid`).toBe(true);
    }
  });
});
