import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { isLoopbackHost } from "@lionlang/cli/runtime";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Effect } from "effect";
import { parseOpsArgs } from "../../ops.ts";
import { parseWorkerArgs } from "../../worker.ts";
import {
  ALLOWED_OPS_ACTIONS,
  clampOpsPort,
  frontierCellTone,
  isAllowedOpsAction,
  shouldAutoLandMergeQueue,
  shouldTriggerScheduledResearch,
  taskStatusTone,
  validateInboxUrl,
} from "../ops-kernel.ts";
import { normalizeOpsTab } from "../ops-server.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { collectToolingFileSizeMeasurements } from "../policy/tooling-file-size-ceiling.ts";
import {
  intBetween,
  makeSyntheticSnapshot,
  slugArb,
  tabArb,
} from "./ops-control-plane-fixtures.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

describe("Lion Mission Control (ops-kernel, ops-ui, formal proofs)", () => {
  it.prop(
    "ops-kernel verified invariants and CLI flag validation hold across arbitrary inputs",
    {
      count: intBetween(-5, 20),
      port: intBetween(-1000, 90_000),
      slug: slugArb,
    },
    ({ count, port, slug }) => {
      const clamped = clampOpsPort(port);
      expect(clamped).toBeGreaterThanOrEqual(1024);
      expect(clamped).toBeLessThanOrEqual(65_535);
      expect(clampOpsPort(clamped)).toBe(clamped);
      if (port >= 1024 && port <= 65_535) {
        expect(clamped).toBe(port);
      }

      expect(isLoopbackHost("127.0.0.1")).toBe(true);
      expect(isLoopbackHost("localhost")).toBe(true);
      expect(isLoopbackHost("::1")).toBe(true);
      expect(isLoopbackHost("0.0.0.0")).toBe(false);
      expect(isLoopbackHost(`${slug}.example.com`)).toBe(false);

      for (const action of ALLOWED_OPS_ACTIONS) {
        expect(isAllowedOpsAction(action)).toBe(true);
      }
      expect(isAllowedOpsAction(`unknown-${slug}`)).toBe(false);

      expect(taskStatusTone("done", true, true)).toBe("ok");
      expect(taskStatusTone("claimed", false, true)).toBe("error");
      expect(taskStatusTone("open", false, true)).toBe("accent");
      expect(taskStatusTone("open", true, false)).toBe("warn");
      expect(taskStatusTone("claimed", false, false)).toBe("accent");
      expect(taskStatusTone("open", false, false)).toBe("accent");
      expect(taskStatusTone("archived", false, false)).toBe("muted");

      const cellTone = frontierCellTone(count);
      if (count <= 0) {
        expect(cellTone).toBe("muted");
      } else if (count === 1) {
        expect(cellTone).toBe("accent");
      } else {
        expect(cellTone).toBe("ok");
      }

      expect(validateInboxUrl(`https://arxiv.org/abs/${slug}`)).toBe(true);
      expect(
        validateInboxUrl(`http://news.ycombinator.com/item?id=${slug}`)
      ).toBe(true);
      expect(validateInboxUrl(`http://localhost:3040/${slug}`)).toBe(false);
      expect(validateInboxUrl(`javascript:alert('${slug}')`)).toBe(false);
      expect(validateInboxUrl(`https://example.com/${slug} extra`)).toBe(false);

      const parsed = parseOpsArgs([
        "--port",
        String(clamped),
        "--host",
        "localhost",
        "--once-snapshot",
      ]);
      expect(parsed.port).toBe(clamped);
      expect(parsed.host).toBe("localhost");
      expect(parsed.onceSnapshot).toBe(true);
      expect(parsed.unknownFlags).toEqual([]);
      expect(parseOpsArgs([`--bogus-${slug}`]).unknownFlags).toHaveLength(1);

      const wParsed = parseWorkerArgs(["--watch"]);
      expect(wParsed.watch).toBe(true);
      expect(wParsed.unknownFlags).toEqual([]);
      expect(
        parseWorkerArgs(["--task", `task-${slug}`]).unknownFlags
      ).toContain("task");
      expect(isAllowedOpsAction("run-task")).toBe(false);

      expect(
        shouldTriggerScheduledResearch(0, 0, 0, 1200, 0, 10_000, 9_999_999)
      ).toBe(false);
      expect(
        shouldTriggerScheduledResearch(30, 1, 0, 1200, 0, 10_000, 9_999_999)
      ).toBe(false);
      expect(
        shouldTriggerScheduledResearch(30, 0, 1200, 1200, 0, 10_000, 9_999_999)
      ).toBe(false);
      expect(
        shouldTriggerScheduledResearch(
          30,
          0,
          0,
          1200,
          10_000,
          10_000,
          9_999_999
        )
      ).toBe(false);
      expect(
        shouldTriggerScheduledResearch(30, 0, 0, 1200, 0, 10_000, 1_799_999)
      ).toBe(false);
      expect(
        shouldTriggerScheduledResearch(30, 0, 100, 1200, 100, 10_000, 1_800_000)
      ).toBe(true);
      expect(normalizeOpsTab("workers")).toBe("workers");
      expect(normalizeOpsTab(`bogus-${slug}`)).toBeUndefined();

      expect(shouldAutoLandMergeQueue(false, 2, 0, 60_000, 30_000)).toBe(false);
      expect(shouldAutoLandMergeQueue(true, 0, 0, 60_000, 30_000)).toBe(false);
      expect(shouldAutoLandMergeQueue(true, 2, 1, 60_000, 30_000)).toBe(false);
      expect(shouldAutoLandMergeQueue(true, 2, 0, 10_000, 30_000)).toBe(false);
      expect(shouldAutoLandMergeQueue(true, 2, 0, 30_000, 30_000)).toBe(true);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "makeSyntheticSnapshot preserves frontier/slug invariants and ceiling-split targets stay strictly below 850 lines",
    {
      covered: intBetween(0, 6),
      slug: slugArb,
      spentTodayCents: intBetween(0, 1200),
    },
    ({ covered, slug, spentTodayCents }) => {
      const snap = makeSyntheticSnapshot(slug, covered, spentTodayCents);
      expect(snap.frontier.uncoveredNiches).toBe(Math.max(0, 4 - covered));
      expect(snap.budget.spentTodayCents).toBe(spentTodayCents);
      expect(snap.branches.workerBranches).toEqual([`worker/${slug}`]);
      expect(snap.tasks.some((t) => t.id === `task-${slug}`)).toBe(true);

      const measured = new Map(
        collectToolingFileSizeMeasurements(REPO_ROOT).map((m) => [
          m.path,
          m.actual,
        ])
      );
      for (const path of [
        "packages/metrics/src/tests/ops-control-plane.test.ts",
        "packages/metrics/src/tests/ops-control-plane-fixtures.ts",
        "packages/metrics/src/tests/ops-control-plane-server.test.ts",
        "packages/metrics/src/merge-queue-cli.ts",
        "packages/metrics/src/spec-lift.ts",
      ]) {
        const lines = measured.get(path);
        expect(lines).toBeDefined();
        expect(lines ?? 1000).toBeLessThan(850);
      }
    },
    { arbitrary: { runs: 10 } }
  );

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
      "guardrail_utility_decay_sound",
      "guardrail_decay_safety",
      "guardrail_premature_demotion_bug_caught",
      "guardrail_decay_liveness",
      "guardrail_decay_refinement",
      "autonomous_memory_storage_sound",
      "autonomous_memory_auto_decay_sound",
      "autonomous_memory_lifecycle_safety",
      "autonomous_memory_taint_bypass_bug_caught",
      "autonomous_memory_storage_liveness",
      "autonomous_memory_storage_refinement",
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
    "buildOpsDashboardUi evaluates pure Lion app.lion.json and passes Lion's formal Datalog verifyUiTree across all 6 tabs with zero manual-refresh clutter",
    {
      covered: intBetween(0, 4),
      slug: slugArb,
      spentTodayCents: intBetween(0, 1200),
      tab: tabArb,
    },
    ({ covered, slug, spentTodayCents, tab }) =>
      Effect.gen(function* () {
        const snap = makeSyntheticSnapshot(slug, covered, spentTodayCents);
        const state = {
          ...createDefaultOpsUiState(),
          activeTab: tab,
          toast: { message: `Loaded ${tab}`, tone: "ok" as const },
        };
        const sampleProofs = [
          {
            detail: "Verified inductive safety invariant",
            holds: true,
            kind: "TLA+ proof/invariant",
            name: `inv-${slug}`,
            valid: true,
          },
        ];
        const tree = buildOpsDashboardUi(snap, state, sampleProofs);
        const serialized = JSON.stringify(tree);
        expect(serialized).toContain("ops-toast-dismiss");
        for (const removedId of [
          "ops-btn-refresh",
          "ops-updated-badge",
          "ops-act-clock",
          "ops-btn-clock",
          "ops-res-refresh-rm",
          "ops-btn-verify-models",
          "ops-quick-actions-card",
          "ops-mq-auto-sweep",
        ]) {
          expect(serialized).not.toContain(removedId);
        }
        expect(serialized).not.toContain("HITL");
        const verified = yield* verifyUiTree(tree);
        expect(verified.violations).toEqual([]);
        expect(verified.hardPassed).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );
});
