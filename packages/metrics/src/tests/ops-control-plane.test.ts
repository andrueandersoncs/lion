import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import {
  archiveWorkerRunReport,
  normalizeOpsTab,
  startOpsServer,
} from "../ops-server.ts";
import {
  collectOpsSnapshot,
  isLocalPidAlive,
  type OpsSnapshot,
  readWorkerLogTail,
} from "../ops-snapshot.ts";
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
  appendWorkerLogLine,
  buildWorkerRunTraceIngestProgram,
  formatAgentStreamLogLines,
  recordWorkerRunTrace,
} from "../worker-cli.ts";

const LOOPBACK_ERR_RE = /loopback/i;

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

  it.effect.prop(
    "startOpsServer enforces loopback-only + CSRF, serves @lionlang/ui live-shell, and mutates SQLite WAL & research inbox live",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-ops-test-"));
        const storePath = join(tmpDir, "lion-project.sqlite");
        let srv: Awaited<ReturnType<typeof startOpsServer>> | undefined;
        try {
          await expect(
            startOpsServer({
              host: "0.0.0.0",
              pollIntervalMs: 0,
              port: 0,
              repoRoot: tmpDir,
              storePath,
            })
          ).rejects.toThrow(LOOPBACK_ERR_RE);

          const activeSrv = await startOpsServer({
            host: "127.0.0.1",
            pollIntervalMs: 0,
            port: 0,
            repoRoot: tmpDir,
            storePath,
          });
          srv = activeSrv;
          const authHeaders = {
            Authorization: `Bearer ${activeSrv.authToken}`,
          };

          const indexRes = await fetch(activeSrv.launchUrl);
          expect(indexRes.status).toBe(200);
          expect(await indexRes.text()).toContain('id="lion-live-root"');

          const sessionCookieHeader = {
            Cookie: `lion_ops_session=${activeSrv.authToken}`,
          };
          const shellRes = await fetch(`${activeSrv.url}/ops-shell.js`, {
            headers: sessionCookieHeader,
          });
          expect(shellRes.status).toBe(200);
          expect((await shellRes.text()).length).toBeGreaterThan(1000);

          const cssRes = await fetch(`${activeSrv.url}/ui-styles.css`, {
            headers: sessionCookieHeader,
          });
          expect(cssRes.status).toBe(200);
          expect(await cssRes.text()).toContain(".ops-shell");

          const uiRes = await fetch(`${activeSrv.url}/api/ops/ui`, {
            headers: authHeaders,
          });
          expect(uiRes.status).toBe(200);
          const uiJson = (await uiRes.json()) as {
            readonly rev: number;
            readonly tree: { readonly $ui: string };
          };
          expect(uiJson.tree.$ui).toBe("stack");

          // CSRF rejection without X-Lion-Ops: 1 (even with valid Bearer token)
          const csrfRes = await fetch(`${activeSrv.url}/api/ops/action`, {
            body: JSON.stringify({ action: { type: "refresh" } }),
            headers: {
              ...authHeaders,
              "Content-Type": "application/json",
            },
            method: "POST",
          });
          expect(csrfRes.status).toBe(403);

          const postAction = async (
            action: Record<string, unknown>,
            value?: unknown
          ) =>
            fetch(`${activeSrv.url}/api/ops/action`, {
              body: JSON.stringify({ action, value }),
              headers: {
                ...authHeaders,
                "Content-Type": "application/json",
                "X-Lion-Ops": "1",
              },
              method: "POST",
            });

          // Disallowed action rejected with 400
          const badRes = await postAction({ type: "exec-arbitrary" });
          expect(badRes.status).toBe(400);

          // Enqueue task through drafts + enqueue-task and verify SWMR syncReplica reflects it immediately
          const taskId = `ops-task-${slug}`;
          expect(
            (
              await postAction(
                { field: "taskId", type: "update-draft" },
                taskId
              )
            ).status
          ).toBe(200);
          expect(
            (
              await postAction(
                { field: "taskTitle", type: "update-draft" },
                `Verify ${slug} live`
              )
            ).status
          ).toBe(200);
          expect(
            (
              await postAction(
                { field: "taskMagnitude", type: "update-draft" },
                "S"
              )
            ).status
          ).toBe(200);
          const enqRes = await postAction({ type: "enqueue-task" });
          expect(enqRes.status).toBe(200);

          const snapRes = await fetch(`${activeSrv.url}/api/ops/snapshot`, {
            headers: authHeaders,
          });
          expect(snapRes.status).toBe(200);
          const snap = (await snapRes.json()) as OpsSnapshot;
          expect(snap.tasks.some((t) => t.id === taskId)).toBe(true);
          expect(snap.claimableCount).toBe(1);

          // Advance work clock
          expect((await postAction({ type: "advance-clock" })).status).toBe(
            200
          );

          // Add & remove inbox lead in isolated temp repo
          const leadUrl = `https://example.org/papers/${slug}`;
          expect(
            (
              await postAction(
                { field: "inboxUrl", type: "update-draft" },
                leadUrl
              )
            ).status
          ).toBe(200);
          expect(
            (
              await postAction(
                { field: "inboxTitle", type: "update-draft" },
                `Paper ${slug}`
              )
            ).status
          ).toBe(200);
          expect((await postAction({ type: "add-inbox-lead" })).status).toBe(
            200
          );

          const inboxDisk = JSON.parse(
            readFileSync(join(tmpDir, "research/inbox.json"), "utf8")
          ) as {
            readonly items: readonly {
              readonly id: string;
              readonly url: string;
            }[];
          };
          expect(inboxDisk.items).toHaveLength(1);
          expect(inboxDisk.items[0]?.url).toBe(leadUrl);

          const leadId = inboxDisk.items[0]?.id ?? "";
          expect(
            (await postAction({ leadId, type: "remove-inbox-lead" })).status
          ).toBe(200);
          const inboxAfter = JSON.parse(
            readFileSync(join(tmpDir, "research/inbox.json"), "utf8")
          ) as { readonly items: readonly unknown[] };
          expect(inboxAfter.items).toHaveLength(0);

          // Switch tabs across all 6 views cleanly + re-verify models & queue scout lead
          for (const tab of [
            "queue",
            "workers",
            "researchers",
            "merge",
            "proofs",
            "overview",
          ]) {
            const tabRes = await postAction({ tab, type: "set-tab" });
            expect(tabRes.status).toBe(200);
          }

          const debouncedRes = await postAction(
            { debounce: true, field: "taskId", type: "update-draft" },
            `deb-${slug}`
          );
          expect(debouncedRes.status).toBe(200);
          const debJson = (await debouncedRes.json()) as {
            readonly ok: boolean;
            readonly tree?: unknown;
          };
          expect(debJson.ok).toBe(true);
          expect(debJson.tree).toBeUndefined();

          const queueLeadRes = await postAction({
            domain: "pl_compilers",
            level: "system",
            title: `Scout ${slug}`,
            type: "queue-scout-lead",
            url: `https://arxiv.org/abs/2601.${slug}`,
          });
          expect(queueLeadRes.status).toBe(200);

          // Discard non-research branch must fail closed with 400
          const badDiscard = await postAction({
            branchName: "main",
            type: "discard-research-branch",
          });
          expect(badDiscard.status).toBe(400);

          const badMergeEnq = await postAction({
            branchName: "main",
            type: "enqueue-research-merge",
          });
          expect(badMergeEnq.status).toBe(400);

          const selResearchRes = await postAction({
            runId: `20261205-${slug}`,
            type: "select-research-run",
          });
          expect(selResearchRes.status).toBe(200);

          const verifyRes = await postAction({ type: "verify-models" });
          expect(verifyRes.status).toBe(200);

          // Multi-tab ?tab= isolation: /api/ops/ui?tab=queue and ?tab=proofs stay independent
          const qUi = (await (
            await fetch(`${activeSrv.url}/api/ops/ui?tab=queue`, {
              headers: authHeaders,
            })
          ).json()) as { readonly activeTab?: string; readonly tree: unknown };
          const pUi = (await (
            await fetch(`${activeSrv.url}/api/ops/ui?tab=proofs`, {
              headers: authHeaders,
            })
          ).json()) as { readonly activeTab?: string; readonly tree: unknown };
          expect(qUi.activeTab).toBe("queue");
          expect(JSON.stringify(qUi.tree)).toContain("ops-tab-queue");
          expect(pUi.activeTab).toBe("proofs");
          expect(JSON.stringify(pUi.tree)).toContain("ops-tab-proofs");

          // Autonomy schedule and auto-land branch toggles persist cleanly
          const autoOn = await postAction({ type: "set-autonomy" }, "60");
          expect(autoOn.status).toBe(200);
          const autoOff = await postAction({ type: "set-autonomy" }, "0");
          expect(autoOff.status).toBe(200);
          const landOff = await postAction({ type: "set-auto-land" }, false);
          expect(landOff.status).toBe(200);
          const landOn = await postAction({ type: "set-auto-land" }, true);
          expect(landOn.status).toBe(200);
          const mUi = (await (
            await fetch(`${activeSrv.url}/api/ops/ui?tab=merge`, {
              headers: authHeaders,
            })
          ).json()) as { readonly tree: unknown };
          expect(JSON.stringify(mUi.tree)).toContain("ops-merge-auto-land");

          // Non-destructive archive-run moves .json and .log to .cache/worker-runs/archived/
          const runsDir = join(tmpDir, ".cache/worker-runs");
          mkdirSync(runsDir, { recursive: true });
          const repFile = join(runsDir, `arch-${slug}-e1.json`);
          const logFile = join(runsDir, `arch-${slug}-e1.log`);
          writeFileSync(
            repFile,
            JSON.stringify({
              agentId: "worker-1",
              branch: `worker/arch-${slug}-e1`,
              epoch: 1,
              ok: false,
              taskId: `arch-${slug}`,
            })
          );
          appendWorkerLogLine(logFile, `started arch-${slug}`);
          expect(
            formatAgentStreamLogLines(
              "stdout",
              '{"type":"tool_use","name":"read_file"}\n'
            )
          ).toEqual(["tool: read_file"]);
          expect(readWorkerLogTail(tmpDir, `arch-${slug}`, 1)).toHaveLength(1);

          const archRes = await postAction({
            epoch: 1,
            taskId: `arch-${slug}`,
            type: "archive-run",
          });
          expect(archRes.status).toBe(200);
          expect(existsSync(repFile)).toBe(false);
          expect(existsSync(logFile)).toBe(false);
          expect(
            existsSync(join(runsDir, "archived", `arch-${slug}-e1.json`))
          ).toBe(true);
          expect(
            existsSync(join(runsDir, "archived", `arch-${slug}-e1.log`))
          ).toBe(true);
          expect(archiveWorkerRunReport(tmpDir, `missing-${slug}`, 9)).toBe(
            false
          );

          // Seed a dummy file just to ensure cleanup handles nested artifacts
          writeFileSync(join(tmpDir, "ok.txt"), "ok", "utf8");
        } finally {
          if (srv !== undefined) {
            await srv.close();
          }
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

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

          // 1. Lease-only fallback (pre-heartbeat external worker) surfaces immediately even with processes: []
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

          // 2. Explicit live heartbeat with real PID overrides lease fallback with exact PID & branch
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

          // 3. Stopped heartbeat + dead PID never leaves ghost worker rows once task isn't actively running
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
          // Lease is still claimed so lease fallback still tracks the open lease until released,
          // and no duplicate heartbeat entry exists.
          expect(stoppedSnap.liveWorkers).toHaveLength(1);
          expect(stoppedSnap.liveWorkers[0]?.source).toBe("lease");

          // 4. Worker trace ingestion + Mission Control traceMemory summary & UI card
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
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
