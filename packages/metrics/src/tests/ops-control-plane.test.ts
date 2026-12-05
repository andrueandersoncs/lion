import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { parseOpsArgs } from "../../ops.ts";
import { cleanGitEnv } from "../git-env.ts";
import {
  ALLOWED_OPS_ACTIONS,
  clampOpsPort,
  frontierCellTone,
  isAllowedOpsAction,
  isLoopbackHost,
  taskStatusTone,
  validateInboxUrl,
} from "../ops-kernel.ts";
import { startOpsServer } from "../ops-server.ts";
import type { OpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";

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
      relatedUrls: ["https://arxiv.org/abs/0704.1147"],
      status: "pending",
      title: `Lead ${taskSlug}`,
      url: `https://example.org/${taskSlug}`,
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
      autoPromotedCount: 1,
      branchName: `research/auto/20261205-${taskSlug}`,
      candidates: [
        {
          candidateId: `cand-${taskSlug}`,
          stage: 1,
          title: `Adopt ${taskSlug}`,
          toBuild: true,
          verdict: "worth adopting",
        },
      ],
      claimsCount: 12,
      completedAt: "2026-12-05T15:00:00.000Z",
      costCents: 180,
      costUsd: 1.8,
      domain: "ai_agents_neurosymbolic",
      gate: {
        candidates: [
          {
            candidateId: `cand-${taskSlug}`,
            stage: 1,
            title: `Adopt ${taskSlug}`,
            toBuild: true,
            verdict: "worth adopting",
          },
        ],
        claimsCount: 12,
        comprehensivenessDetail: "8/8 verified",
        comprehensivenessValid: true,
        decision: "stage_branch",
        failures: [],
        misquotedCount: 0,
        openObligationCount: 0,
        policyViolations: 0,
        probeContradictionCount: 0,
        quotesOk: true,
        quotesSummary: "12/12 quotes verified",
        replayOk: true,
        reportExists: true,
        reportProseOk: true,
        reportProseProblems: [],
        sourcesCount: 4,
        unexaminedCount: 0,
        unjudgedCount: 0,
        unquotedCount: 0,
      },
      headSha: "abc1234",
      level: "paradigm",
      mergeCommand: "bun run merge-main",
      model: "gemini-4-neon-high",
      notes: "Synthetic autonomous research run",
      ok: true,
      phase: "staged",
      prefetchedSources: [],
      promotedTaskIds: [`res-cand-${taskSlug}`],
      relatedUrls: ["https://arxiv.org/abs/0704.1147"],
      repairAttempts: 0,
      reportMarkdown: `# Synthetic Report for ${taskSlug}\n\nVerified findings.`,
      reportPath: `research/runs/${taskSlug}/report.md`,
      runId: `20261205-${taskSlug}`,
      runner: "agy",
      slug: taskSlug,
      sourcesCount: 4,
      startedAt: "2026-12-05T14:50:00.000Z",
      status: "staged",
      title: `Research ${taskSlug}`,
      toBuildCount: 1,
      tokens: 24_000,
      turns: 9,
      url: `https://example.org/${taskSlug}`,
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
    },
    { arbitrary: { runs: 25 } }
  );

  it("verifies all 27 Lion formal proofs (proof/prove, proof/smt) and TLA+ checks (invariant, neg-BMC, WF liveness, refinement)", () => {
    const checks = runOpsFormalVerification();
    expect(checks.length).toBeGreaterThanOrEqual(27);
    expect(createDefaultOpsUiState().drafts.workerTimeoutSec).toBe("0");
    for (const reqName of [
      "card_sibling_vertical_separation_smt",
      "worker_timeout_unlimited_default",
      "worker_wip_checkpoint_safety",
      "worker_wip_discard_bug_caught",
      "auto_background_sync_safety",
      "autonomous_research_gate_fail_closed",
      "roadmap_auto_bootstrap_completeness",
      "auto_promote_gate_fail_closed",
      "autonomous_research_lifecycle_safety",
      "autonomous_research_gate_bypass_caught",
      "autonomous_research_liveness",
      "auto_promote_unexamined_bypass_caught",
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
        if (tab === "researchers") {
          expect(serialized).toContain("ops-rr-phase-pills");
          expect(serialized).toContain("ops-rr-ph-promo");
          expect(serialized).toContain("ops-rr-queue-merge");
        }
        for (const removedId of [
          "ops-btn-refresh",
          "ops-updated-badge",
          "ops-act-clock",
          "ops-btn-clock",
          "ops-res-refresh-rm",
          "ops-btn-verify-models",
          "ops-quick-actions-card",
        ]) {
          expect(serialized).not.toContain(removedId);
        }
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

          const indexRes = await fetch(`${activeSrv.url}/`);
          expect(indexRes.status).toBe(200);
          expect(await indexRes.text()).toContain('id="lion-live-root"');

          const shellRes = await fetch(`${activeSrv.url}/ops-shell.js`);
          expect(shellRes.status).toBe(200);
          expect((await shellRes.text()).length).toBeGreaterThan(1000);

          const cssRes = await fetch(`${activeSrv.url}/ui-styles.css`);
          expect(cssRes.status).toBe(200);
          expect(await cssRes.text()).toContain(".ops-shell");

          const preflightRes = await fetch(`${activeSrv.url}/api/ops/action`, {
            headers: { Origin: "http://localhost:5173" },
            method: "OPTIONS",
          });
          expect(preflightRes.status).toBe(204);
          expect(preflightRes.headers.get("access-control-allow-origin")).toBe(
            "http://localhost:5173"
          );

          const uiRes = await fetch(`${activeSrv.url}/api/ops/ui`);
          expect(uiRes.status).toBe(200);
          const uiJson = (await uiRes.json()) as {
            readonly rev: number;
            readonly tree: { readonly $ui: string };
          };
          expect(uiJson.tree.$ui).toBe("stack");

          // CSRF rejection without X-Lion-Ops: 1
          const csrfRes = await fetch(`${activeSrv.url}/api/ops/action`, {
            body: JSON.stringify({ action: { type: "refresh" } }),
            headers: { "Content-Type": "application/json" },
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

          const snapRes = await fetch(`${activeSrv.url}/api/ops/snapshot`);
          expect(snapRes.status).toBe(200);
          const snap = (await snapRes.json()) as OpsSnapshot;
          expect(snap.tasks.some((t) => t.id === taskId)).toBe(true);
          expect(snap.claimableCount).toBe(1);

          // Advance work clock
          expect((await postAction({ type: "advance-clock" })).status).toBe(
            200
          );

          // Add & remove multi-URL inbox lead in isolated temp repo
          const leadUrl = `https://example.org/papers/${slug}`;
          const relUrl = "https://arxiv.org/abs/0704.1147";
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
                { field: "inboxRelatedUrls", type: "update-draft" },
                `${relUrl}\nhttps://www.giulioruffini.com/kt/`
              )
            ).status
          ).toBe(200);
          expect(
            (
              await postAction(
                { field: "inboxNotes", type: "update-draft" },
                `Compare physical machines and AIT for ${slug}`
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
              readonly notes: string;
              readonly relatedUrls: readonly string[];
              readonly status: string;
              readonly url: string;
            }[];
          };
          expect(inboxDisk.items).toHaveLength(1);
          expect(inboxDisk.items[0]?.url).toBe(leadUrl);
          expect(inboxDisk.items[0]?.id).toBe(`paper-${slug}`);
          expect(inboxDisk.items[0]?.relatedUrls).toEqual([
            relUrl,
            "https://www.giulioruffini.com/kt/",
          ]);
          expect(inboxDisk.items[0]?.notes).toContain(slug);
          expect(inboxDisk.items[0]?.status).toBe("pending");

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

          // queue-research-merge refuses non-isolated branches and enqueues research/auto/* branches into mergeItems
          const badMergeRes = await postAction({
            branch: "main",
            headSha: "abc1234",
            runId: `20261205-${slug}`,
            type: "queue-research-merge",
          });
          expect(badMergeRes.status).toBe(400);

          const gitEnv = {
            ...cleanGitEnv(),
            GIT_AUTHOR_EMAIL: "lion-test@example.com",
            GIT_AUTHOR_NAME: "Lion Test",
            GIT_COMMITTER_EMAIL: "lion-test@example.com",
            GIT_COMMITTER_NAME: "Lion Test",
          };
          writeFileSync(join(tmpDir, "ok.txt"), "ok", "utf8");
          execFileSync("git", ["init", "-q"], { cwd: tmpDir, env: gitEnv });
          execFileSync("git", ["add", "ok.txt"], { cwd: tmpDir, env: gitEnv });
          execFileSync("git", ["commit", "-q", "-m", "init"], {
            cwd: tmpDir,
            env: gitEnv,
          });
          const okMergeRes = await postAction({
            branch: `research/auto/20261205-${slug}`,
            headSha: "deadbeef1234",
            runId: `20261205-${slug}`,
            type: "queue-research-merge",
          });
          expect(okMergeRes.status).toBe(200);
          const snapAfterMerge = (await (
            await fetch(`${activeSrv.url}/api/ops/snapshot`)
          ).json()) as OpsSnapshot;
          expect(
            snapAfterMerge.mergeItems.some(
              (m) => m.branch === `research/auto/20261205-${slug}`
            )
          ).toBe(true);

          const verifyRes = await postAction({ type: "verify-models" });
          expect(verifyRes.status).toBe(200);
        } finally {
          if (srv !== undefined) {
            await srv.close();
          }
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
