import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import {
  appendCoordAgentEvent,
  appendCoordIterationTimingsBatch,
  readCoordSessionCompletions,
  recordCoordSessionCompletion,
  releaseCoordSessionLocks,
  upsertCoordSession,
} from "@lionlang/cli/runtime";
import { BROWSER_SNAPSHOT_SCRIPT } from "@lionlang/ui/oracle";
import { Effect, Schema } from "effect";
import { runRecordIterationCli } from "../../record-iteration.ts";
import { startOpsServer } from "../ops-server.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { reconcileOpsZeroClickAutonomyTick } from "../ops-zero-click-autonomy.ts";
import { collectSessionBottleneckAutonomyAtoms } from "../policy/session-bottleneck-autonomy.ts";
import { captureQaVideoForTask } from "../qa-video-capture.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  buildSessionBottleneckTaskId,
  drainPendingSessionBottlenecksOnSession,
  ENUMERATED_SESSION_COMPLETION_BOUNDARIES,
  finalizeAndQueueSessionSlowestAspect,
  isSelfOptimizingAspectTask,
  MIN_SESSION_BOTTLENECK_MS,
  selectSlowestSessionPhase,
  shouldAdvanceSlowestCandidate,
  shouldPreferGranularPhase,
  shouldQueueSessionSlowestAspect,
} from "../session-bottleneck.ts";
import {
  queryRows,
  queryTaskProvenance,
  queryWorkQaArtifacts,
} from "../work-queue.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

const intRange = (min: number, max: number) =>
  Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(min),
    Schema.isLessThanOrEqualTo(max)
  );

describe("Post-session slowest-aspect auto-queueing", () => {
  it.prop(
    "kernel predicates guarantee every novel >=1s completed session queues, granular phases beat total, and self-recursion/duplicates are blocked",
    {
      candMs: intRange(0, 500_000),
      bestMs: intRange(0, 500_000),
      candTie: Schema.Boolean,
      hasActive: Schema.Boolean,
      hasFresh: Schema.Boolean,
      hasGranular: Schema.Boolean,
      isSelf: Schema.Boolean,
      isTotal: Schema.Boolean,
      minMs: intRange(1, 5000),
      slowMs: intRange(0, 500_000),
    },
    ({
      bestMs,
      candMs,
      candTie,
      hasActive,
      hasFresh,
      hasGranular,
      isSelf,
      isTotal,
      minMs,
      slowMs,
    }) => {
      const q = shouldQueueSessionSlowestAspect(
        slowMs,
        minMs,
        hasActive,
        hasFresh,
        isSelf
      );
      if (slowMs < minMs || hasActive || !hasFresh || isSelf) {
        expect(q).toBe(false);
      } else {
        expect(q).toBe(true);
      }

      const pref = shouldPreferGranularPhase(isTotal, hasGranular);
      expect(pref).toBe(!(isTotal && hasGranular));

      const adv = shouldAdvanceSlowestCandidate(candMs, bestMs, candTie);
      if (candMs > bestMs) {
        expect(adv).toBe(true);
      } else if (candMs < bestMs) {
        expect(adv).toBe(false);
      } else {
        expect(adv).toBe(candTie);
      }
    }
  );

  it("selectSlowestSessionPhase prefers granular phases over total and breaks exact ties deterministically", () => {
    const picked = selectSlowestSessionPhase([
      { durationMs: 90_000, loopKind: "worker_task", phase: "total" },
      { durationMs: 12_000, loopKind: "worker_task", phase: "deps_install" },
      { durationMs: 22_000, loopKind: "worker_task", phase: "verify" },
      { durationMs: 22_000, loopKind: "worker_task", phase: "agent" },
    ]);
    expect(picked).toEqual({
      durationMs: 22_000,
      loopKind: "worker_task",
      phase: "agent",
    });

    const totalFallback = selectSlowestSessionPhase([
      { durationMs: 4500, loopKind: "inner_loop", phase: "total" },
    ]);
    expect(totalFallback).toEqual({
      durationMs: 4500,
      loopKind: "inner_loop",
      phase: "total",
    });
    expect(buildSessionBottleneckTaskId("worker_task", "verify", 0)).toBe(
      "speed-worker-task-verify"
    );
    expect(buildSessionBottleneckTaskId("worker_task", "verify", 2)).toBe(
      "speed-worker-task-verify-r3"
    );
    expect(
      isSelfOptimizingAspectTask(
        "speed-worker-task-verify-r2",
        "speed-worker-task-verify"
      )
    ).toBe(true);
    expect(
      isSelfOptimizingAspectTask("feat-unrelated", "speed-worker-task-verify")
    ).toBe(false);
  });

  it("automatically records slowest aspect on Stop/worker releaseCoordSessionLocks, drains via zero-click Conductor (even below static SLA), prevents self-recursion, and re-queues -r2 after completion", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "lion-session-bottleneck-"));
    const storePath = join(tmp, "lion-project.sqlite");
    try {
      const t0 = Date.now() - 40_000;
      const br = "feat/fast-below-sla";

      // 1. Interactive coding session starts, records a 4.5s (below static SLA!) slowest phase, and finishes via Stop (releaseCoordSessionLocks)
      upsertCoordSession(storePath, {
        agentId: "antigravity:sess-1",
        branch: br,
        host: "antigravity",
        intent: "implement feature",
        nowMs: t0,
        status: "active",
        worktree: "wt-1",
      });
      appendCoordIterationTimingsBatch(storePath, [
        {
          branch: br,
          detail: "fast-build",
          durationMs: 1200,
          loopKind: "inner_loop",
          ok: true,
          phase: "typecheck",
          recordedAtMs: t0 + 1000,
          source: "antigravity:sess-1",
        },
        {
          branch: br,
          detail: "slowest-in-session",
          durationMs: 4500,
          loopKind: "inner_loop",
          ok: true,
          phase: "policy",
          recordedAtMs: t0 + 2000,
          source: "antigravity:sess-1",
        },
        {
          branch: br,
          detail: "total",
          durationMs: 6000,
          loopKind: "inner_loop",
          ok: true,
          phase: "total",
          recordedAtMs: t0 + 2500,
          source: "antigravity:sess-1",
        },
      ]);
      // Stop hook releases locks -> MUST automatically record slowest granular phase (inner_loop:policy, 4500ms)
      releaseCoordSessionLocks(
        storePath,
        "antigravity:sess-1",
        "idle",
        t0 + 5000
      );

      // 2. Interactive session with ONLY agent events (no iteration timings) falls back to slowest tool gap
      upsertCoordSession(storePath, {
        agentId: "claude:sess-events",
        branch: "feat/events-only",
        host: "claude",
        intent: "debug ui",
        nowMs: t0,
        status: "active",
        worktree: "wt-2",
      });
      appendCoordAgentEvent(storePath, {
        agentId: "claude:sess-events",
        branch: "feat/events-only",
        eventKind: "PostToolUse",
        host: "claude",
        pathOrTool: "read_file:a.ts",
        recordedAtMs: t0 + 500,
      });
      appendCoordAgentEvent(storePath, {
        agentId: "claude:sess-events",
        branch: "feat/events-only",
        eventKind: "PostToolUse",
        host: "claude",
        pathOrTool: "run_command:vitest",
        recordedAtMs: t0 + 3800,
      });
      releaseCoordSessionLocks(
        storePath,
        "claude:sess-events",
        "idle",
        t0 + 4000
      );

      // 3. Worker session running speed-inner-loop-policy MUST NOT self-requeue itself!
      upsertCoordSession(storePath, {
        agentId: "worker:w-self",
        branch: "worker/speed-inner-loop-policy-e1",
        host: "worker",
        nowMs: t0 + 6000,
        status: "active",
        taskId: "speed-inner-loop-policy",
        worktree: "wt-self",
      });
      appendCoordIterationTimingsBatch(storePath, [
        {
          branch: "worker/speed-inner-loop-policy-e1",
          durationMs: 9000,
          loopKind: "inner_loop",
          ok: true,
          phase: "policy",
          recordedAtMs: t0 + 7000,
          source: "w-self",
        },
      ]);
      releaseCoordSessionLocks(
        storePath,
        "worker:w-self",
        "offline",
        t0 + 8000
      );

      const pendingBefore = readCoordSessionCompletions(storePath, 20, true);
      expect(pendingBefore.length).toBe(3);
      expect(pendingBefore[0]?.slowestLoop).toBe("interactive_session");
      expect(pendingBefore[0]?.slowestPhase).toBe("run_command");
      expect(pendingBefore[1]?.slowestLoop).toBe("inner_loop");
      expect(pendingBefore[1]?.slowestPhase).toBe("policy");
      expect(pendingBefore[1]?.slowestDurationMs).toBe(4500);

      // Zero-click Conductor tick automatically drains all pending session bottlenecks!
      const snap = await collectOpsSnapshot({ repoRoot: REPO, storePath });
      const tick = await reconcileOpsZeroClickAutonomyTick(
        REPO,
        storePath,
        snap,
        Date.now(),
        true
      );
      expect(tick.enqueuedSessionBottlenecks).toContain(
        "speed-inner-loop-policy"
      );
      expect(tick.enqueuedSessionBottlenecks).toContain(
        "speed-interactive-session-run-command"
      );

      // Verify self-optimizing worker completion was marked skipped:self, and all pending are drained
      expect(readCoordSessionCompletions(storePath, 20, true)).toEqual([]);
      const allComps = readCoordSessionCompletions(storePath, 20, false);
      const selfComp = allComps.find((c) => c.sessionId === "worker:w-self");
      expect(selfComp?.enqueuedTaskId).toBe("skipped:self");

      // Verify provenance traces to iteration-speed-fast + session originRef
      const h = await openSharedQueueSession(REPO, storePath);
      try {
        const provs = await queryTaskProvenance(h.session);
        expect(
          provs.some(
            (p) =>
              p.taskId === "speed-inner-loop-policy" &&
              p.originKind === "metric_hill_climb" &&
              p.goalId === "iteration-speed-fast" &&
              p.originRef === "session:interactive_session:antigravity:sess-1"
          )
        ).toBe(true);

        // Complete speed-inner-loop-policy -> done at t0 + 12_000
        const rows = await queryRows(h.session, [
          "query",
          [
            "work/task",
            ["quote", "speed-inner-loop-policy"],
            "?title",
            "?mag",
            "?status",
            "?at",
          ],
        ]);
        const r = rows[0];
        if (!r) {
          throw new Error("Expected speed-inner-loop-policy task");
        }
        await Effect.runPromise(
          h.session.commit([
            "begin",
            [
              "retract",
              [
                "work/task",
                ["quote", "speed-inner-loop-policy"],
                ["quote", String(r.title)],
                ["quote", String(r.mag)],
                ["quote", String(r.status)],
                Number(r.at),
              ],
            ],
            [
              "fact",
              [
                "work/task",
                ["quote", "speed-inner-loop-policy"],
                ["quote", String(r.title)],
                ["quote", String(r.mag)],
                ["quote", "done"],
                t0 + 12_000,
              ],
            ],
          ])
        );

        // Sub-floor (<1000ms) session completion is skipped:fast
        const fastComp = recordCoordSessionCompletion(storePath, {
          branch: br,
          completedAtMs: t0 + 15_000,
          explicitPhases: [
            {
              durationMs: MIN_SESSION_BOTTLENECK_MS - 200,
              loopKind: "inner_loop",
              phase: "policy",
            },
          ],
          sessionId: "fast-noop",
          sessionKind: "interactive_session",
        });
        expect(fastComp).toBeDefined();
        const fastDrain = await drainPendingSessionBottlenecksOnSession(
          h.session,
          storePath
        );
        expect(fastDrain.skippedFast).toBe(1);
        expect(fastDrain.enqueuedTaskIds).toEqual([]);
      } finally {
        h.close();
      }

      // Fresh post-done session where inner_loop:policy is STILL slowest -> finalizeAndQueueSessionSlowestAspect spawns -r2!
      const fin = await finalizeAndQueueSessionSlowestAspect(REPO, storePath, {
        branch: br,
        completedAtMs: t0 + 25_000,
        explicitPhases: [
          { durationMs: 3200, loopKind: "inner_loop", phase: "policy" },
          { durationMs: 900, loopKind: "inner_loop", phase: "lint" },
        ],
        sessionId: "research-run-99",
        sessionKind: "research_session",
      });
      expect(fin.drain.enqueuedTaskIds).toEqual(["speed-inner-loop-policy-r2"]);

      // Verify Mission Control snapshot + dashboard UI renders ops-session-bottlenecks-table with 0 errors
      const afterSnap = await collectOpsSnapshot({ repoRoot: REPO, storePath });
      expect(
        (afterSnap.autonomyData?.sessionCompletions ?? []).length
      ).toBeGreaterThanOrEqual(4);
      const uiTree = buildOpsDashboardUi(
        afterSnap,
        createDefaultOpsUiState(),
        []
      );
      expect(JSON.stringify(uiTree)).toContain("ops-session-bottlenecks-table");
    } finally {
      rmSync(tmp, { force: true, recursive: true });
    }
  });

  it("verifies all 5 enumerated session completion boundaries, 10 live formal + TLA+ proofs, and 0 AST policy violations", () => {
    expect(ENUMERATED_SESSION_COMPLETION_BOUNDARIES).toEqual([
      "conductor_drain",
      "interactive_hook",
      "merge_queue_session",
      "research_session",
      "worker_session",
    ]);

    const atoms = collectSessionBottleneckAutonomyAtoms(REPO);
    expect(atoms).toEqual([]);

    const checks = runOpsFormalVerification(REPO);
    const sbChecks = checks.filter(
      (c) =>
        c.name.startsWith("session_bottleneck:") ||
        c.name.startsWith("tla:session_bottleneck_")
    );
    expect(sbChecks.length).toBe(10);
    for (const c of sbChecks) {
      expect(c.holds, `Proof ${c.name} should hold`).toBe(true);
      expect(c.valid, `Proof ${c.name} should be kernel-valid`).toBe(true);
    }
  });

  it("verifies live record-iteration --finalize-session CLI, Mission Control Overview bottleneck table in headless Chromium, and passing QA walkthrough video capture + HTTP 206 playback", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "lion-sb-live-qa-"));
    const storePath = join(tmp, "lion-project.sqlite");
    try {
      const recordExit = await runRecordIterationCli([
        "--store",
        storePath,
        "--loop",
        "inner_loop",
        "--phases",
        "policy:2450,lint:650,total:3100",
        "--branch",
        "qa/session-bottleneck-live",
      ]);
      expect(recordExit).toBe(0);

      const finalizeExit = await runRecordIterationCli([
        "--store",
        storePath,
        "--finalize-session",
        "--session-id",
        "qa-live-cli-session",
        "--session-kind",
        "interactive_session",
        "--branch",
        "qa/session-bottleneck-live",
        "--json",
      ]);
      expect(finalizeExit).toBe(0);

      const completions = readCoordSessionCompletions(storePath, 10, false);
      expect(completions.length).toBe(1);
      expect(completions[0]?.sessionId).toBe("qa-live-cli-session");
      expect(completions[0]?.slowestLoop).toBe("inner_loop");
      expect(completions[0]?.slowestPhase).toBe("policy");
      expect(completions[0]?.slowestDurationMs).toBe(2450);
      expect(completions[0]?.enqueuedTaskId).toBe("speed-inner-loop-policy");

      const srv = await startOpsServer({
        authToken: "sb-live-qa-token",
        autoDrainWorkers: false,
        autoLandBranches: false,
        autoPushMain: false,
        autoUpgradeOnCodeChange: false,
        includeInitialRoadmap: false,
        passiveMirror: true,
        pollIntervalMs: 0,
        port: 0,
        repoRoot: REPO,
        researchIntervalMin: 0,
        storePath,
      });
      try {
        const h = await openSharedQueueSession(REPO, storePath);
        try {
          const qaRes = await captureQaVideoForTask(h.session, {
            authToken: srv.authToken,
            commitSha: "cb5339aa3cd8b1a5f697b318411a5f5337a6f4e0",
            epoch: 1,
            opsBaseUrl: srv.url,
            repoRoot: REPO,
            storePath,
            surface: "ops",
            taskId: "branch-session-slowest-bottleneck-queue",
            touchedSummary:
              "packages/metrics/ops/app.lion.json packages/metrics/record-iteration.ts",
          });
          expect(qaRes.passed).toBe(true);
          expect(qaRes.oraclePassed).toBe(true);
          expect(qaRes.oracleViolations).toBe(0);
          expect(qaRes.consoleErrors).toEqual([]);
          expect(qaRes.pageErrors).toEqual([]);
          expect(qaRes.videoFile).toBeTruthy();
          expect(qaRes.posterFile).toBeTruthy();
          expect(
            existsSync(join(tmp, "lion-qa-media", qaRes.videoFile ?? ""))
          ).toBe(true);
          expect(
            existsSync(join(tmp, "lion-qa-media", qaRes.posterFile ?? ""))
          ).toBe(true);

          const arts = await queryWorkQaArtifacts(h.session);
          expect(
            arts.some(
              (a) =>
                a.taskId === "branch-session-slowest-bottleneck-queue" &&
                a.kind === "video" &&
                a.passed
            )
          ).toBe(true);
          expect(
            arts.some(
              (a) =>
                a.taskId === "branch-session-slowest-bottleneck-queue" &&
                a.kind === "poster" &&
                a.passed
            )
          ).toBe(true);

          const mediaResp = await fetch(
            `${srv.url}/api/ops/qa-media/${encodeURIComponent(qaRes.videoFile ?? "")}`,
            {
              headers: {
                Authorization: `Bearer ${srv.authToken}`,
                Range: "bytes=0-1023",
              },
            }
          );
          expect(mediaResp.status).toBe(206);
          expect(mediaResp.headers.get("content-range")).toContain("bytes 0-");
        } finally {
          h.close();
        }

        const pw = await import("playwright");
        const browser = await pw.chromium.launch({ headless: true });
        try {
          const ctx = await browser.newContext({
            extraHTTPHeaders: { Authorization: `Bearer ${srv.authToken}` },
            viewport: { height: 720, width: 1280 },
          });
          const page = await ctx.newPage();
          const consoleErrors: string[] = [];
          const pageErrors: string[] = [];
          page.on("console", (msg) => {
            if (msg.type() === "error") {
              consoleErrors.push(msg.text());
            }
          });
          page.on("pageerror", (err) => {
            pageErrors.push(String(err));
          });

          const resp = await page.goto(`${srv.url}/?tab=overview`, {
            waitUntil: "domcontentloaded",
          });
          expect(resp?.status() ?? 200).toBeLessThan(400);
          await page.waitForTimeout(300);
          // Secondary telemetry sits in collapsed accordions; open them as an operator would.
          await page.evaluate(
            'for (const d of document.querySelectorAll("details")) { d.open = true; }'
          );

          const bodyText = await page.locator("body").innerText();
          expect(bodyText).toContain("qa-live-cli-session");
          expect(bodyText).toContain("inner_loop:policy");
          expect(bodyText).toContain("speed-inner-loop-policy");

          const uiSnap = (await page.evaluate(
            `(${BROWSER_SNAPSHOT_SCRIPT})("qa-session-bottleneck-overview")`
          )) as {
            readonly horizontalOverflow?: boolean;
            readonly nodes?: readonly {
              readonly occluded?: boolean;
              readonly overflowsContainer?: boolean;
              readonly visible?: boolean;
            }[];
          };
          const badNodes = (uiSnap.nodes ?? []).filter(
            (n) =>
              n.visible === true &&
              (n.overflowsContainer === true || n.occluded === true)
          );
          expect(uiSnap.horizontalOverflow).toBe(false);
          expect(badNodes).toEqual([]);
          expect(consoleErrors).toEqual([]);
          expect(pageErrors).toEqual([]);
          await ctx.close();
        } finally {
          await browser.close();
        }
      } finally {
        await srv.close();
      }
    } finally {
      rmSync(tmp, { force: true, recursive: true });
    }
  });
});
