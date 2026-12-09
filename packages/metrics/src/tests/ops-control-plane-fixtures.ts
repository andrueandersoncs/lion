import { Arbitrary, Schema } from "effect";
import type { OpsSnapshot } from "../ops-snapshot.ts";

export const LOOPBACK_ERR_RE = /loopback/i;

export const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

export const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

export const tabArb = Arbitrary.schema(
  Schema.Literals([
    "overview",
    "queue",
    "workers",
    "researchers",
    "merge",
    "proofs",
  ])
);

export const makeSyntheticSnapshot = (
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

export const OPS_CEILING_SPLIT_TARGETS = [
  "packages/metrics/src/tests/ops-control-plane.test.ts",
  "packages/metrics/src/tests/ops-control-plane-fixtures.ts",
  "packages/metrics/src/tests/ops-control-plane-server.test.ts",
  "packages/metrics/src/merge-queue-cli.ts",
  "packages/metrics/src/spec-lift.ts",
] as const;

export const REQUIRED_OPS_FORMAL_PROOFS = [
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
] as const;

export const REQUIRED_OPS_PROOF_KINDS = [
  "proof/prove",
  "proof/smt",
  "TLA+ proof/invariant",
  "TLA+ proof/bmc (neg)",
  "TLA+ proof/liveness",
  "TLA+ proof/refines",
] as const;

export const REMOVED_OPS_UI_IDS = [
  "ops-btn-refresh",
  "ops-updated-badge",
  "ops-act-clock",
  "ops-btn-clock",
  "ops-res-refresh-rm",
  "ops-btn-verify-models",
  "ops-quick-actions-card",
  "ops-mq-auto-sweep",
] as const;

export const makeSampleFormalProofs = (slug: string) => [
  {
    detail: "Verified inductive safety invariant",
    holds: true,
    kind: "TLA+ proof/invariant",
    name: `inv-${slug}`,
    valid: true,
  },
];
