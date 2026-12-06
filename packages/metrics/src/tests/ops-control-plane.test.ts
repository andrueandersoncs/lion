import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { parseOpsArgs } from "../../ops.ts";
import { parseWorkerArgs } from "../../worker.ts";
import {
  ALLOWED_OPS_ACTIONS,
  clampOpsPort,
  frontierCellTone,
  isAllowedOpsAction,
  isLoopbackHost,
  shouldAutoLandMergeQueue,
  shouldTriggerScheduledResearch,
  taskStatusTone,
  validateInboxUrl,
} from "../ops-kernel.ts";
import { normalizeOpsTab } from "../ops-server.ts";
import type { OpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

const tabArb = Arbitrary.schema(
  Schema.Literals([
    "overview",
    "queue",
    "workers",
    "researchers",
    "merge",
    "proofs",
  ])
);

const makeSyntheticSnapshot = (
  taskSlug: string,
  covered: number,
  spentTodayCents: number
): OpsSnapshot => ({
  branches: {
    researchBranches: [`research/auto/${taskSlug}`],
    workerBranches: [`worker/${taskSlug}`],
  },
  budget: {
    dailyCapCents: 1200,
    dateCompact: "20261204",
    spentTodayCents,
    spentWeekCents: spentTodayCents,
    weeklyCapCents: 10_000,
  },
  claimableCount: 1,
  frictionEvents: [
    {
      agentId: "worker-slot-1",
      category: "test-failure",
      id: `fric-${taskSlug}`,
      source: "agent",
      summary: "Transient timeout retried cleanly",
      turn: 3,
    },
  ],
  frontier: {
    coveredNiches: covered,
    domains: ["pl_compilers", "hci_ux_end_user"],
    levels: ["system", "ux_pattern"],
    rows: [
      {
        counts: { system: 2, ux_pattern: 0 },
        domain: "pl_compilers",
        total: 2,
      },
      {
        counts: { system: 1, ux_pattern: 3 },
        domain: "hci_ux_end_user",
        total: 4,
      },
    ],
    totalNiches: 4,
    uncoveredNiches: Math.max(0, 4 - covered),
  },
  inboxItems: [
    {
      addedAt: "2026-12-04T12:00:00.000Z",
      domain: "pl_compilers",
      id: `lead-${taskSlug}`,
      level: "system",
      notes: "Synthetic inbox lead",
      title: `Lead ${taskSlug}`,
      url: `https://example.org/${taskSlug}`,
    },
  ],
  liveWorkers: [
    {
      agentId: "worker-slot-1",
      alive: true,
      branch: `worker/task-${taskSlug}-e2`,
      epoch: 2,
      logTail: [`[10:00:00] [worker-slot-1] claimed task-${taskSlug}`],
      phase: "running",
      pid: process.pid,
      source: "heartbeat",
      taskId: `task-${taskSlug}`,
      updatedAtMs: 1_700_000_002_000,
    },
  ],
  mergeItems: [
    {
      baseSha: "abc1234",
      branch: `worker/${taskSlug}`,
      epoch: 1,
      headSha: "def5678",
      id: `mi-${taskSlug}`,
      status: "queued",
    },
  ],
  processes: [
    {
      command: "bun run worker --once",
      exitCode: null,
      id: "worker-1",
      kind: "worker",
      logLines: ["[started] bun run worker --once", "claiming next task..."],
      pid: 4242,
      startedAt: "2026-12-04T12:00:00.000Z",
      status: "running",
    },
  ],
  researchRuns: [
    {
      branchName: `research/auto/${taskSlug}`,
      candidatesCount: 6,
      changedFiles: [`research/runs/${taskSlug}/report.md`],
      closedObligationsCount: 3,
      commitSha: "abc1234",
      completedAt: "2026-12-05T12:00:00.000Z",
      costCents: 210,
      costUsd: 2.1,
      domain: "ai_agents_neurosymbolic",
      error: undefined,
      externalPublishersCount: 4,
      failingGates: [],
      id: `20261205-${taskSlug}`,
      leadId: `lead-${taskSlug}`,
      level: "system",
      liveCapProbesCount: 5,
      ok: true,
      passedCount: 12,
      repairAttempted: false,
      reportMarkdown: `# Autonomous Research on ${taskSlug}\n\n## Verdict\n\nAdopt gated mechanisms with zero core bloat.`,
      slug: taskSlug,
      title: `Autonomous Paper ${taskSlug}`,
      tokens: 18_500,
      totalCount: 12,
      turns: 14,
      url: "https://arxiv.org/abs/2610.17184",
      verdictSummary: `Adopt gated mechanisms for ${taskSlug} with 12/12 quality gates passed.`,
      wipSaved: false,
    },
  ],
  roadmap: [
    {
      blockedByCandidates: [],
      candidateId: `cand-${taskSlug}`,
      caveats: [],
      isUnexamined: false,
      liveProbeIds: [],
      magnitude: "M",
      mitigations: [],
      runId: "moldable-ux",
      stage: 1,
      taskId: `res-${taskSlug}`,
      title: `Build ${taskSlug}`,
      verdict: "to_build",
    },
  ],
  roadmapLoaded: true,
  scopeLocks: [
    {
      agentId: "worker-slot-1",
      mode: "write",
      pathPrefix: "packages/metrics",
      taskId: `task-${taskSlug}`,
    },
  ],
  scoutLeads: [
    {
      domain: "pl_compilers",
      id: `scout-${taskSlug}`,
      level: "system",
      source: "arxiv",
      title: `Discovered paper ${taskSlug}`,
      url: `https://arxiv.org/abs/2601.${taskSlug}`,
    },
  ],
  storePath: "/tmp/lion-project.sqlite",
  tasks: [
    {
      blockedBy: [],
      createdAt: 1_700_000_000_000,
      hasExpiredLease: false,
      id: `task-base-${taskSlug}`,
      isBlocked: false,
      isClaimable: false,
      leaseAgent: undefined,
      leaseEpoch: undefined,
      magnitude: "S",
      status: "done",
      title: `Completed base task ${taskSlug}`,
    },
    {
      blockedBy: [`task-base-${taskSlug}`],
      createdAt: 1_700_000_001_000,
      hasExpiredLease: false,
      id: `task-${taskSlug}`,
      isBlocked: false,
      isClaimable: true,
      leaseAgent: "worker-slot-1",
      leaseEpoch: 2,
      magnitude: "M",
      status: "claimed",
      title: `Implement ${taskSlug}`,
    },
  ],
  telemetry: [
    {
      afi: 0,
      agentId: "worker-slot-1",
      costUsd: 0.12,
      hfi: 0,
      magnitude: "M",
      passed: true,
      runId: `run-${taskSlug}`,
      tokens: 1200,
      turns: 4,
    },
  ],
  updatedAt: "2026-12-04T18:00:00.000Z",
  workerRuns: [
    {
      afi: 0,
      agentId: "worker-slot-1",
      blogUrls: [`https://lionlang.dev/blog/${taskSlug}.html`],
      branch: `worker/${taskSlug}`,
      changedFiles: ["packages/metrics/src/ops-ui.ts"],
      costUsd: 0.12,
      epoch: 1,
      error: undefined,
      finalText: `Landed ${taskSlug} with verified tests.`,
      id: `run-${taskSlug}`,
      magnitude: "M",
      missingDeliverables: [],
      ok: true,
      resumedFromBranch: undefined,
      taskId: `task-${taskSlug}`,
      taskTitle: `Implement ${taskSlug}`,
      tokens: 1200,
      turns: 4,
      wipSaved: false,
    },
  ],
});

describe("Lion Mission Control (ops-kernel, ops-ui, ops-server, bun run ops)", () => {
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

      const wParsed = parseWorkerArgs(["--task", `task-${slug}`, "--watch"]);
      expect(wParsed.taskId).toBe(`task-${slug}`);
      expect(wParsed.watch).toBe(true);
      expect(wParsed.unknownFlags).toEqual([]);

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
