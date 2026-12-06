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
import { type OpsSnapshot, readWorkerLogTail } from "../ops-snapshot.ts";
import { buildOpsDashboardUi, createDefaultOpsUiState } from "../ops-ui.ts";
import {
  appendWorkerLogLine,
  formatAgentStreamLogLines,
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
});
