import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  buildOpsJazEvalArgs,
  isAllowedOpsAction,
  normalizeOpsJazEvalSuite,
  shouldSpawnOpsJazEval,
} from "../ops-kernel.ts";
import { collectOpsSnapshot, isLocalPidAlive } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { withSharedQueueRetry } from "../queue-cli.ts";
import {
  claimWorkTask,
  enqueueWorkTask,
  recordWorkerHeartbeat,
} from "../work-queue.ts";
import {
  buildWorkerRunTraceIngestProgram,
  recordWorkerRunTrace,
} from "../worker-cli.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

describe("Lion Mission Control formal verification, live worker heartbeats, and trace memory", () => {
  it("verifies all 62+ Lion formal proofs (proof/prove, proof/smt) and TLA+ checks (invariant, neg-BMC, WF liveness, refinement)", () => {
    const checks = runOpsFormalVerification();
    expect(checks.length).toBeGreaterThanOrEqual(62);
    expect(createDefaultOpsUiState().drafts.workerTimeoutSec).toBe("0");
    expect(createDefaultOpsUiState().autonomy.autoLandBranches).toBe(true);
    for (const reqName of [
      "fleet_snapshot_slot_conservation",
      "fleet_ops_telemetry_safety",
      "worker_merge_typecheck_gate",
      "merge_item_branch_dedup_uniqueness",
      "merge_rejection_dedup_safety",
      "merge_duplicate_branch_bug_caught",
      "card_sibling_vertical_separation_smt",
      "worker_timeout_unlimited_default",
      "external_worker_visibility_soundness",
      "lease_active_claimed_only",
      "autonomy_budget_and_overlap_guard",
      "auto_promote_gate_fail_closed",
      "auto_land_merge_queue_guard",
      "followup_enqueue_bounded_no_storm",
      "research_auto_land_requires_12_gates",
      "worker_default_immediate_land",
      "worker_wip_checkpoint_safety",
      "worker_wip_discard_bug_caught",
      "research_quality_gate_fail_closed",
      "research_execution_gate_safety",
      "unverified_research_auto_land_bug_caught",
      "research_stage_without_exec_bug_caught",
      "research_execution_liveness",
      "research_execution_refinement",
      "auto_promote_unexamined_bypass_caught",
      "auto_background_sync_safety",
      "worker_restart_visibility_safety",
      "worker_restart_blind_spot_bug_caught",
      "multitab_view_isolation_safety",
      "multitab_shared_clobber_bug_caught",
      "run_archive_non_destructive_safety",
      "external_worker_log_tail_liveness",
      "auto_land_and_reconcile_safety",
      "auto_land_liveness",
      "ops_jaz_eval_staging_sound",
      "ops_jaz_eval_staging_safety",
      "ops_jaz_eval_overlap_bug_caught",
      "ops_jaz_eval_staging_liveness",
      "ops_jaz_eval_staging_refinement",
    ]) {
      expect(checks.some((c) => c.name === reqName && c.holds && c.valid)).toBe(
        true
      );
    }
    for (const c of checks) {
      expect(c.holds).toBe(true);
      expect(c.valid).toBe(true);
    }
    const kinds = new Set(checks.map((c) => c.kind));
    expect(kinds.has("proof/prove")).toBe(true);
    expect(kinds.has("proof/smt")).toBe(true);
    expect(kinds.has("TLA+ proof/invariant")).toBe(true);
    expect(kinds.has("TLA+ proof/bmc (neg)")).toBe(true);
    expect(kinds.has("TLA+ proof/liveness")).toBe(true);
    expect(kinds.has("TLA+ proof/refines")).toBe(true);
  });

  it.effect.prop(
    "collectOpsSnapshot and pure Lion UI surface external/surviving workers from SQLite heartbeats & active leases and filter stopped or dead PIDs",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        expect(isLocalPidAlive(process.pid)).toBe(true);
        expect(isLocalPidAlive(0)).toBe(false);
        expect(isLocalPidAlive(-5)).toBe(false);

        const tmpDir = mkdtempSync(join(tmpdir(), "lion-ops-ext-worker-"));
        const storePath = join(tmpDir, "lion-project.sqlite");
        const taskId = `ext-${slug}`;
        const agentId = `worker-${slug}`;
        const nowMs = Date.now();
        try {
          await withSharedQueueRetry(tmpDir, storePath, async (h) => {
            await enqueueWorkTask(h.session, {
              createdAtMs: nowMs,
              id: taskId,
              magnitude: "M",
              title: `External task ${slug}`,
            });
            await claimWorkTask(h.session, {
              agentId,
              nowMs,
              taskId,
              ttlMs: 300_000,
            });
          });

          const leaseSnap = await collectOpsSnapshot({
            processes: [],
            repoRoot: tmpDir,
            storePath,
          });
          expect(leaseSnap.liveWorkers).toHaveLength(1);
          expect(leaseSnap.liveWorkers[0]?.agentId).toBe(agentId);
          expect(leaseSnap.liveWorkers[0]?.source).toBe("lease");
          const ovTree = buildOpsDashboardUi(
            leaseSnap,
            createDefaultOpsUiState(),
            []
          );
          const ovJson = JSON.stringify(ovTree);
          expect(ovJson).toContain("ops-ov-live-workers-table");
          expect(ovJson).toContain("1 active (external)");

          await withSharedQueueRetry(tmpDir, storePath, async (h) => {
            await recordWorkerHeartbeat(h.session, {
              agentId,
              branch: `worker/${taskId}-e1`,
              epoch: 1,
              phase: "running",
              pid: process.pid,
              taskId,
              updatedAtMs: nowMs + 100,
            });
          });
          const hbSnap = await collectOpsSnapshot({
            processes: [],
            repoRoot: tmpDir,
            storePath,
          });
          expect(hbSnap.liveWorkers).toHaveLength(1);
          expect(hbSnap.liveWorkers[0]?.source).toBe("heartbeat");
          expect(hbSnap.liveWorkers[0]?.pid).toBe(process.pid);
          const workersTree = buildOpsDashboardUi(
            hbSnap,
            { ...createDefaultOpsUiState(), activeTab: "workers" },
            []
          );
          expect(JSON.stringify(workersTree)).toContain(
            "ops-active-workers-table"
          );

          await withSharedQueueRetry(tmpDir, storePath, async (h) => {
            await recordWorkerHeartbeat(h.session, {
              agentId,
              branch: `worker/${taskId}-e1`,
              epoch: 1,
              phase: "stopped",
              pid: process.pid,
              taskId,
              updatedAtMs: nowMs + 200,
            });
          });
          const stoppedSnap = await collectOpsSnapshot({
            processes: [],
            repoRoot: tmpDir,
            storePath,
          });
          expect(stoppedSnap.liveWorkers).toHaveLength(1);
          expect(stoppedSnap.liveWorkers[0]?.source).toBe("lease");

          await withSharedQueueRetry(tmpDir, storePath, async (h) => {
            const built = buildWorkerRunTraceIngestProgram({
              afi: 0,
              agentId,
              branch: `worker/${taskId}-e1`,
              changedFiles: ["packages/metrics/src/ops-snapshot.ts"],
              epoch: 1,
              finalText: `Completed ${taskId} with sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456 redacted`,
              missingDeliverables: [],
              ok: true,
              runId: `${taskId}-e1`,
              taskId,
              taskTitle: `Trace ${taskId}`,
              tokens: 900,
              turns: 3,
            });
            expect(JSON.stringify(built.program)).not.toContain(
              "sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456"
            );
            const okTrace = await recordWorkerRunTrace(h.session, {
              afi: 0,
              agentId,
              branch: `worker/${taskId}-e1`,
              changedFiles: ["packages/metrics/src/ops-snapshot.ts"],
              epoch: 1,
              finalText: `Completed ${taskId}`,
              missingDeliverables: [],
              ok: true,
              runId: `${taskId}-e1`,
              taskId,
              taskTitle: `Trace ${taskId}`,
              tokens: 900,
              turns: 3,
            });
            expect(okTrace).toBe(true);
          });
          const tmSnap = await collectOpsSnapshot({
            processes: [],
            repoRoot: tmpDir,
            storePath,
          });
          expect(tmSnap.traceMemory?.traceCount).toBeGreaterThanOrEqual(1);
          expect(tmSnap.traceMemory?.cleanPassCount).toBeGreaterThanOrEqual(1);
          const tmTree = buildOpsDashboardUi(
            tmSnap,
            { ...createDefaultOpsUiState(), activeTab: "overview" },
            []
          );
          expect(JSON.stringify(tmTree)).toContain("ops-ov-trace-memory");
          expect(JSON.stringify(tmTree)).toContain("ops-btn-run-jaz-trace");
          expect(JSON.stringify(tmTree)).toContain("ops-btn-run-jaz-meta");
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "Stage-8: Mission Control defaults workerRunner/researchRunner to lion and run-jaz-eval kernel enforces --provider agy --stage-proposals without overlap",
    {
      inFlight: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: -1 }))
      ),
      isNeon: Arbitrary.schema(Schema.Boolean),
      isValid: Arbitrary.schema(Schema.Boolean),
      slug: slugArb,
    },
    ({ inFlight, isNeon, isValid, slug }) => {
      const defaults = createDefaultOpsUiState();
      expect(defaults.drafts.workerRunner).toBe("lion");
      expect(defaults.drafts.researchRunner).toBe("lion");
      expect(isAllowedOpsAction("run-jaz-eval")).toBe(true);
      expect(normalizeOpsJazEvalSuite("meta-optimize")).toBe("meta-optimize");
      expect(normalizeOpsJazEvalSuite("trace-memory")).toBe("trace-memory");
      expect(normalizeOpsJazEvalSuite(`unknown-${slug}`)).toBe("trace-memory");

      expect(shouldSpawnOpsJazEval(inFlight, isValid, isNeon)).toBe(
        inFlight <= 0 && isValid && isNeon
      );

      const storePath = `/tmp/ops-${slug}.sqlite`;
      const argsWithStore = buildOpsJazEvalArgs(
        "trace-memory",
        "gemini-4-neon-low",
        storePath
      );
      expect(argsWithStore).toContain("--provider");
      expect(argsWithStore).toContain("agy");
      expect(argsWithStore).toContain("--stage-proposals");
      expect(argsWithStore).toContain("--store");
      expect(argsWithStore).toContain(storePath);

      const argsNoStore = buildOpsJazEvalArgs(
        "meta-optimize",
        "gemini-4-neon-high",
        ""
      );
      expect(argsNoStore).toContain("--stage-proposals");
      expect(argsNoStore).not.toContain("--store");
    },
    { arbitrary: { runs: 25 } }
  );
});
