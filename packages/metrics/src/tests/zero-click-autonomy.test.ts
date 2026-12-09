import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { appendCoordIterationTimingsBatch } from "@lionlang/cli/runtime";
import { BROWSER_SNAPSHOT_SCRIPT } from "@lionlang/ui/oracle";
import { Effect, Schema } from "effect";
import { scaledVitestTimeout } from "../../../../vitest.shared.ts";
import { cleanGitEnv } from "../git-env.ts";
import { readIterationSpeedSummary } from "../iteration-speed-telemetry.ts";
import { loadOpsAppProgram } from "../ops-app-loader.ts";
import { startOpsServer } from "../ops-server.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import { runOpsFormalVerification } from "../ops-ui.ts";
import {
  AUTONOMOUS_CHORE_BUTTON_ACTIONS,
  classifyOpsButtonActionType,
  DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS,
  HUMAN_INTENT_BUTTON_ACTIONS,
  READONLY_NAV_BUTTON_ACTIONS,
  reconcileOpsZeroClickAutonomyTick,
  resolveEffectiveAutoDrainFailures,
  shouldAutoCaptureQaVideo,
  shouldAutoDispatchInboxResearch,
  shouldAutoHillClimbGoal,
  shouldAutoResetAutoDrainBreaker,
} from "../ops-zero-click-autonomy.ts";
import {
  ALLOWED_UI_BUTTON_ACTIONS,
  collectZeroClickAutonomyAtoms,
  FORBIDDEN_CHORE_BUTTON_ACTIONS,
} from "../policy/zero-click-autonomy.ts";
import {
  enqueueVelocityBottleneckTasksOnSession,
  shouldAutoRequeueVelocityBottleneck,
} from "../post-landing-closure.ts";
import {
  buildQaMediaStem,
  captureQaVideoForTask,
  resolveSharedQaMediaDir,
  selectDefaultQaTargetUrl,
} from "../qa-video-capture.ts";
import { isQaMediaFilenameAllowed } from "../qa-video-kernel.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  parseScenarioSpec,
  type ScenarioCheckRecord,
  validateScenarioResult,
} from "../scenario-qa.ts";
import { queryTaskProvenance } from "../work-provenance.ts";
import {
  enqueueMergeItem,
  ensureDefaultAutonomyGoals,
  queryRows,
  queryWorkQaArtifacts,
} from "../work-queue.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "../../../..");
const ZERO_CLICK_COMMIT_SHA = "ec0af544866b8f03aac1b8b4ca01602e0bc131e2";
const WEBM_EXT_RE = /\.webm$/;
const PNG_EXT_RE = /\.png$/;
const FORBIDDEN_RENDERED_CHORE_LABELS = new Set([
  "Optimize",
  "Hill-Climb",
  "Capture QA Video",
  "Reset & Resume",
  "Compact DB",
  "Run Self-Eval Now",
  "Prune Closed",
  "Drain Queue",
  "Harvest Feeds",
  "Research Now",
  "Start Worker",
  "Run Merge Queue",
  "Run Research Cycle",
  "Run Research Digest",
  "Auto-Resolve",
]);

const intBetween = (min: number, max: number) =>
  Schema.Number.check(
    Schema.isInt(),
    Schema.isGreaterThanOrEqualTo(min),
    Schema.isLessThanOrEqualTo(max)
  );

const slugArb = Schema.String.check(
  Schema.isMinLength(2),
  Schema.isMaxLength(12),
  Schema.isPattern(/^[a-z0-9]+$/)
);

const git = (cwd: string, args: readonly string[]) =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

describe("Zero-Click Autonomous Mission Control: zero chore buttons & 100% autonomous Conductor loops", () => {
  it.prop(
    "kernel predicates enforce zero-click post-done velocity re-triggering, lagging goal hill-climbing, QA auto-capture, breaker auto-recovery, and immediate inbox research dispatch",
    {
      active: Schema.Boolean,
      alreadyTried: Schema.Boolean,
      awaitingQa: Schema.Boolean,
      cur: intBetween(-5, 110),
      elapsedMs: intBetween(0, 600_000),
      fastFails: intBetween(0, 6),
      fresh: Schema.Boolean,
      goalActive: Schema.Boolean,
      hasGoalTask: Schema.Boolean,
      hasVideo: Schema.Boolean,
      inboxCount: intBetween(0, 5),
      p50: intBetween(0, 300_000),
      runningRes: intBetween(0, 2),
      score: intBetween(-5, 105),
      share: intBetween(0, 100),
      spent: intBetween(0, 2000),
      tgt: intBetween(0, 100),
    },
    ({
      active,
      alreadyTried,
      awaitingQa,
      cur,
      elapsedMs,
      fastFails,
      fresh,
      goalActive,
      hasGoalTask,
      hasVideo,
      inboxCount,
      p50,
      runningRes,
      score,
      share,
      spent,
      tgt,
    }) => {
      expect(
        shouldAutoRequeueVelocityBottleneck(score, share, p50, active, fresh)
      ).toBe(
        !active &&
          fresh &&
          score >= 0 &&
          score < 85 &&
          share >= 25 &&
          p50 >= 10_000
      );

      expect(
        shouldAutoHillClimbGoal(goalActive, 1, cur, tgt, hasGoalTask)
      ).toBe(goalActive && !hasGoalTask && cur >= 0 && cur < tgt);
      expect(
        shouldAutoHillClimbGoal(goalActive, -1, cur, tgt, hasGoalTask)
      ).toBe(goalActive && !hasGoalTask && cur >= 0 && cur > tgt);

      expect(shouldAutoCaptureQaVideo(awaitingQa, hasVideo, alreadyTried)).toBe(
        awaitingQa && !hasVideo && !alreadyTried
      );

      const shouldReset = shouldAutoResetAutoDrainBreaker(
        fastFails,
        3,
        elapsedMs,
        DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS
      );
      expect(shouldReset).toBe(
        fastFails >= 3 && elapsedMs >= DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS
      );
      expect(
        resolveEffectiveAutoDrainFailures(
          fastFails,
          3,
          1_000_000,
          1_000_000 + elapsedMs
        )
      ).toBe(shouldReset ? 0 : fastFails);

      expect(
        shouldAutoDispatchInboxResearch(
          inboxCount,
          runningRes,
          spent,
          1200,
          spent,
          5000
        )
      ).toBe(inboxCount > 0 && runningRes <= 0 && spent < 1200 && spent < 5000);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "reconcileOpsZeroClickAutonomyTick automatically re-triggers velocity after completion, hill-climbs lagging goals, queues live orphans, and prunes dead branches & closed merge items with zero clicks",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-zc-${slug}-`));
        const repo = join(tmp, "repo");
        const storePath = join(tmp, "lion-project.sqlite");
        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(repo, "README.md"), "# zero-click\n", "utf8");
          git(repo, ["add", "README.md"]);
          git(repo, ["commit", "-m", "init"]);

          // Create one dead 0-ahead orphan worker branch and one live +1-ahead orphan worker branch
          const deadBranch = `worker/dead-${slug}-e1`;
          const liveBranch = `worker/live-${slug}-e1`;
          git(repo, ["branch", deadBranch, "main"]);
          git(repo, ["checkout", "-b", liveBranch, "main"]);
          writeFileSync(join(repo, `feat-${slug}.txt`), "live work\n", "utf8");
          git(repo, ["add", "."]);
          git(repo, ["commit", "-m", "feat: live orphan"]);
          git(repo, ["checkout", "main"]);

          const t0 = Date.now() - 60_000;
          appendCoordIterationTimingsBatch(storePath, [
            {
              branch: "main",
              detail: "pre-commit",
              durationMs: 310_000,
              loopKind: "pre_commit",
              ok: true,
              phase: "total",
              recordedAtMs: t0,
              source: "pre-commit",
            },
            {
              branch: "main",
              detail: "pre-commit",
              durationMs: 260_000,
              loopKind: "pre_commit",
              ok: true,
              phase: "affected_tests",
              recordedAtMs: t0 + 100,
              source: "pre-commit",
            },
          ]);

          const h = await openSharedQueueSession(repo, storePath);
          try {
            await ensureDefaultAutonomyGoals(h.session);
            // Seed a closed_gone rejected merge item for a deleted branch
            await enqueueMergeItem(h.session, {
              baseSha: "1111111",
              branch: `worker/deleted-${slug}-e1`,
              epoch: 1,
              headSha: "2222222",
              id: `mq-gone-${slug}`,
              status: "rejected",
            });

            // First velocity enqueue creates speed-pre-commit-affected-tests
            const firstSummary = readIterationSpeedSummary(storePath, 500);
            const firstIds = await enqueueVelocityBottleneckTasksOnSession(
              h.session,
              firstSummary
            );
            expect(firstIds).toEqual(["speed-pre-commit-affected-tests"]);

            // Complete that speed task -> done (at t0 + 5000)
            const rows = await queryRows(h.session, [
              "query",
              [
                "work/task",
                ["quote", "speed-pre-commit-affected-tests"],
                "?title",
                "?mag",
                "?status",
                "?at",
              ],
            ]);
            const r = rows[0];
            if (!r) {
              throw new Error("Expected speed task row");
            }
            await Effect.runPromise(
              h.session.commit([
                "begin",
                [
                  "retract",
                  [
                    "work/task",
                    ["quote", "speed-pre-commit-affected-tests"],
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
                    ["quote", "speed-pre-commit-affected-tests"],
                    ["quote", String(r.title)],
                    ["quote", String(r.mag)],
                    ["quote", "done"],
                    t0 + 5000,
                  ],
                ],
              ])
            );

            // Stale sample (before done) must NOT re-trigger
            const staleIds = await enqueueVelocityBottleneckTasksOnSession(
              h.session,
              firstSummary
            );
            expect(staleIds).toEqual([]);
          } finally {
            h.close();
          }

          // Now record a FRESH slow sample AFTER the completed fix -> Conductor MUST auto-requeue -r2 with 0 clicks!
          appendCoordIterationTimingsBatch(storePath, [
            {
              branch: "main",
              detail: "pre-commit",
              durationMs: 300_000,
              loopKind: "pre_commit",
              ok: true,
              phase: "total",
              recordedAtMs: t0 + 20_000,
              source: "pre-commit",
            },
            {
              branch: "main",
              detail: "pre-commit",
              durationMs: 250_000,
              loopKind: "pre_commit",
              ok: true,
              phase: "affected_tests",
              recordedAtMs: t0 + 20_100,
              source: "pre-commit",
            },
          ]);

          const snap = await collectOpsSnapshot({ repoRoot: repo, storePath });
          if (!snap.autonomyData) {
            throw new Error("Expected snap.autonomyData to be populated");
          }
          // Inject a lagging active goal measurement into snap.autonomyData to exercise auto-hill-climbing
          const laggingSnap = {
            ...snap,
            autonomyData: {
              ...snap.autonomyData,
              goals: [
                {
                  currentValue: 60,
                  direction: "up" as const,
                  feedbackCount: 0,
                  goalId: "aligned-autonomy-100",
                  kind: "metric" as const,
                  metricName: "aligned_autonomy_index_pct",
                  status: "active" as const,
                  targetValue: 100,
                  title: "Achieve 100% Perfectly-Aligned Autonomy",
                  updatedMs: Date.now(),
                },
              ],
            },
          };

          const tick = await reconcileOpsZeroClickAutonomyTick(
            repo,
            storePath,
            laggingSnap,
            Date.now(),
            true
          );
          expect(tick.enqueuedVelocityTasks).toEqual([
            "speed-pre-commit-affected-tests-r2",
          ]);
          expect(tick.enqueuedGoalTasks).toEqual(["hill-aligned-autonomy-100"]);
          expect(tick.prunedBranches).toContain(deadBranch);
          expect(tick.enqueuedOrphanBranches).toContain(liveBranch);
          expect(tick.prunedMergeItems).toBe(1);

          // Verify provenance was written for both auto-enqueued tasks
          const verifyH = await openSharedQueueSession(repo, storePath, {
            readOnly: true,
          });
          try {
            const provs = await queryTaskProvenance(verifyH.session);
            expect(
              provs.some(
                (p) =>
                  p.taskId === "speed-pre-commit-affected-tests-r2" &&
                  p.originKind === "metric_hill_climb" &&
                  p.goalId === "iteration-speed-fast"
              )
            ).toBe(true);
            expect(
              provs.some(
                (p) =>
                  p.taskId === "hill-aligned-autonomy-100" &&
                  p.originKind === "goal_optimization" &&
                  p.goalId === "aligned-autonomy-100"
              )
            ).toBe(true);
          } finally {
            verifyH.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it("bijectively verifies 0 chore buttons in app.lion.json, policy/runtime parity, and all 9 formal + TLA+ proofs live in Mission Control", () => {
    // Parity between policy leaf constants and runtime kernel lists
    expect([...FORBIDDEN_CHORE_BUTTON_ACTIONS].sort()).toEqual(
      [...AUTONOMOUS_CHORE_BUTTON_ACTIONS].sort()
    );
    expect([...ALLOWED_UI_BUTTON_ACTIONS].sort()).toEqual(
      [...HUMAN_INTENT_BUTTON_ACTIONS, ...READONLY_NAV_BUTTON_ACTIONS].sort()
    );

    // Exhaustive AST check over every ui/button in Mission Control (shell + sharded tabs)
    const app = loadOpsAppProgram(REPO_ROOT);
    const seenActions: string[] = [];
    const walk = (n: unknown) => {
      if (Array.isArray(n)) {
        if (n[0] === "ui/button" && n[1] && typeof n[1] === "object") {
          const t = (
            (n[1] as Record<string, unknown>).action as
              | Record<string, unknown>
              | undefined
          )?.type;
          const act =
            Array.isArray(t) && t[0] === "quote" ? String(t[1]) : "unknown";
          seenActions.push(act);
        }
        for (const c of n) {
          walk(c);
        }
      } else if (n && typeof n === "object") {
        for (const v of Object.values(n)) {
          walk(v);
        }
      }
    };
    walk(app);
    expect(seenActions.length).toBeGreaterThan(0);
    for (const act of seenActions) {
      const cls = classifyOpsButtonActionType(act);
      expect(
        cls === "human_intent" || cls === "readonly_nav",
        `forbidden or unknown ui/button action in app.lion.json: ${act} (${cls})`
      ).toBe(true);
    }

    // All 9 formal/SMT/comprehensiveness + TLA+ proofs pass live in Mission Control
    const allProofs = runOpsFormalVerification(REPO_ROOT);
    const expected = [
      "zero_click:velocity_post_done_retrigger",
      "zero_click:goal_auto_hill_climb",
      "zero_click:breaker_auto_recovery",
      "zero_click:goal_tick_cap_smt",
      "zero_click:exhaustive_button_classification",
      "tla:zero_click_autonomy_invariant",
      "tla:zero_click_post_done_click_trap_counterexample",
      "tla:zero_click_autonomy_liveness",
      "tla:zero_click_autonomy_refines",
    ];
    for (const name of expected) {
      const row = allProofs.find((r) => r.name === name);
      expect(row, `missing Mission Control proof: ${name}`).toBeDefined();
      expect(row?.holds, `proof holds=false: ${name}`).toBe(true);
      expect(row?.valid, `proof valid=false: ${name}`).toBe(true);
    }

    // Zero policy violations
    expect(collectZeroClickAutonomyAtoms(REPO_ROOT)).toEqual([]);
  });

  it("verifies live Zero-Click Mission Control UI, blog page, zero chore buttons in headless Chromium, auto QA video capture, HTTP 206 playback, and QA scenario validation (ec0af544)", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "lion-zc-live-qa-"));
    const storePath = join(tmp, "lion-project.sqlite");
    const checks: ScenarioCheckRecord[] = [];
    let blogVideoFile = "";
    let opsVideoFile = "";

    try {
      const stem = buildQaMediaStem(
        "branch-zero-click-autonomy",
        1,
        ZERO_CLICK_COMMIT_SHA
      );
      expect(isQaMediaFilenameAllowed(`${stem}.webm`)).toBe(true);
      expect(isQaMediaFilenameAllowed(`${stem}.png`)).toBe(true);
      expect(collectZeroClickAutonomyAtoms(REPO_ROOT)).toEqual([]);
      checks.push({
        evidence: `0 zero-click policy violations; stem=${stem}`,
        id: "policy-zero-click-and-qa-stem-valid",
        status: "pass",
      });

      const mediaDir = resolveSharedQaMediaDir(REPO_ROOT, storePath);

      // 1. Live Playwright walkthrough video + oracle check on the zero-click blog post
      const blogUrl = selectDefaultQaTargetUrl(
        REPO_ROOT,
        "docs",
        "docs/blog/zero-click-autonomous-mission-control.html"
      );
      expect(blogUrl).toBe(
        `file://${join(REPO_ROOT, "docs", "blog", "zero-click-autonomous-mission-control.html")}`
      );

      const seedH = await openSharedQueueSession(REPO_ROOT, storePath);
      try {
        await ensureDefaultAutonomyGoals(seedH.session);
        // Seed a landed live-QA task (done + work/qa_gate live_qa) so the live #queue Landed Change Inspector displays the captured QA video
        await Effect.runPromise(
          seedH.session.commit([
            "begin",
            [
              "fact",
              [
                "work/task",
                ["quote", "branch-zero-click-autonomy"],
                [
                  "quote",
                  "Zero-click autonomous Mission Control eliminating all 25 operational-chore button classes",
                ],
                ["quote", "L"],
                ["quote", "done"],
                Date.now(),
              ],
            ],
            [
              "fact",
              [
                "work/qa_gate",
                ["quote", "branch-zero-click-autonomy"],
                1,
                ["quote", ZERO_CLICK_COMMIT_SHA],
                ["quote", "ui"],
                ["quote", "packages/metrics/ops/app.lion.json"],
                ["quote", "live_qa"],
                Date.now(),
              ],
            ],
            [
              "fact",
              [
                "work/merge_item",
                ["quote", "mq-branch-zero-click-autonomy"],
                ["quote", "branch-zero-click-autonomy"],
                ["quote", "main"],
                ["quote", ZERO_CLICK_COMMIT_SHA],
                1,
                ["quote", "merged"],
              ],
            ],
          ])
        );

        const blogQa = await captureQaVideoForTask(seedH.session, {
          commitSha: ZERO_CLICK_COMMIT_SHA,
          epoch: 1,
          repoRoot: REPO_ROOT,
          storePath,
          surface: "docs",
          targetUrl: blogUrl,
          taskId: "branch-zero-click-autonomy-blog",
        });
        expect(blogQa.passed).toBe(true);
        expect(blogQa.oraclePassed).toBe(true);
        expect(blogQa.oracleViolations).toBe(0);
        expect(blogQa.consoleErrors).toEqual([]);
        expect(blogQa.pageErrors).toEqual([]);
        expect(blogQa.videoFile).toMatch(WEBM_EXT_RE);
        expect(blogQa.posterFile).toMatch(PNG_EXT_RE);
        const blogVidPath = join(mediaDir, blogQa.videoFile as string);
        const blogPosterPath = join(mediaDir, blogQa.posterFile as string);
        expect(existsSync(blogVidPath)).toBe(true);
        expect(statSync(blogVidPath).size).toBeGreaterThan(0);
        expect(existsSync(blogPosterPath)).toBe(true);
        expect(statSync(blogPosterPath).size).toBeGreaterThan(0);
        blogVideoFile = blogQa.videoFile as string;
        checks.push({
          evidence: `${blogQa.summary}; video=${blogVideoFile} (${statSync(blogVidPath).size}B), poster=${blogQa.posterFile} (${statSync(blogPosterPath).size}B)`,
          id: "blog-zero-click-playwright-clean",
          status: "pass",
        });
      } finally {
        seedH.close();
      }

      // 2. Boot real live Mission Control server & capture QA video + verify HTTP 206 playback
      const srv = await startOpsServer({
        authToken: "zc-live-qa-token",
        autoDrainWorkers: false,
        autoLandBranches: false,
        autoPushMain: false,
        autoUpgradeOnCodeChange: false,
        includeInitialRoadmap: false,
        passiveMirror: true,
        pollIntervalMs: 0,
        port: 0,
        repoRoot: REPO_ROOT,
        researchIntervalMin: 0,
        storePath,
        tokenPath: join(tmp, "ops.token"),
      });
      try {
        const qaH = await openSharedQueueSession(REPO_ROOT, storePath);
        try {
          const opsQa = await captureQaVideoForTask(qaH.session, {
            authToken: srv.authToken,
            commitSha: ZERO_CLICK_COMMIT_SHA,
            epoch: 1,
            opsBaseUrl: srv.url,
            repoRoot: REPO_ROOT,
            storePath,
            surface: "ops",
            targetUrl: `${srv.url}/#overview`,
            taskId: "branch-zero-click-autonomy",
            touchedSummary:
              "packages/metrics/ops/app.lion.json packages/metrics/src/ops-zero-click-autonomy.ts",
          });
          expect(opsQa.passed).toBe(true);
          expect(opsQa.oraclePassed).toBe(true);
          expect(opsQa.oracleViolations).toBe(0);
          expect(opsQa.consoleErrors).toEqual([]);
          expect(opsQa.pageErrors).toEqual([]);
          expect(opsQa.videoFile).toMatch(WEBM_EXT_RE);
          expect(opsQa.posterFile).toMatch(PNG_EXT_RE);
          const opsVidPath = join(mediaDir, opsQa.videoFile as string);
          const opsPosterPath = join(mediaDir, opsQa.posterFile as string);
          expect(existsSync(opsVidPath)).toBe(true);
          expect(statSync(opsVidPath).size).toBeGreaterThan(0);
          expect(existsSync(opsPosterPath)).toBe(true);
          expect(statSync(opsPosterPath).size).toBeGreaterThan(0);
          opsVideoFile = opsQa.videoFile as string;

          const arts = await queryWorkQaArtifacts(qaH.session);
          expect(
            arts.some(
              (a) =>
                a.taskId === "branch-zero-click-autonomy" &&
                a.kind === "video" &&
                a.passed
            )
          ).toBe(true);
          expect(
            arts.some(
              (a) =>
                a.taskId === "branch-zero-click-autonomy" &&
                a.kind === "poster" &&
                a.passed
            )
          ).toBe(true);

          const mediaResp = await fetch(
            `${srv.url}/api/ops/qa-media/${encodeURIComponent(opsVideoFile)}`,
            {
              headers: {
                Authorization: `Bearer ${srv.authToken}`,
                Range: "bytes=0-1023",
              },
            }
          );
          expect(mediaResp.status).toBe(206);
          expect(mediaResp.headers.get("content-range")).toContain("bytes 0-");

          checks.push({
            evidence: `${opsQa.summary}; video=${opsVideoFile} (${statSync(opsVidPath).size}B), poster=${opsQa.posterFile} (${statSync(opsPosterPath).size}B), HTTP 206 range verified`,
            id: "ops-server-qa-video-and-http206",
            status: "pass",
          });
        } finally {
          qaH.close();
        }

        // 3. Live headless Chromium walkthrough across Mission Control tabs verifying 0 chore buttons & @lionlang/ui/oracle cleanliness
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

          const tabs = [
            {
              id: "overview",
              label: "Overview",
              waitSelector: '[data-ui-key="ops-tabs"]',
            },
            {
              id: "queue",
              label: "Queue",
              waitSelector: '[data-ui-key="ops-tasks-card"]',
            },
            {
              id: "workers",
              label: "Workers",
              waitSelector: '[data-ui-key="ops-tabs"]',
            },
            {
              id: "researchers",
              label: "Researchers",
              waitSelector: '[data-ui-key="ops-tabs"]',
            },
            {
              id: "proofs",
              label: "Proofs",
              waitSelector: '[data-ui-key="ops-tabs"]',
            },
          ] as const;
          const tabEvidence: string[] = [];
          const initResp = await page.goto(`${srv.url}/#overview`, {
            timeout: scaledVitestTimeout(20_000),
            waitUntil: "domcontentloaded",
          });
          expect(initResp?.status() ?? 200).toBeLessThan(400);
          await page.waitForSelector('[data-ui-key="ops-tabs"]', {
            timeout: 10_000,
          });

          for (const tab of tabs) {
            if (tab.id !== "overview") {
              await page
                .locator('[data-ui-key="ops-tabs"] button')
                .filter({ hasText: tab.label })
                .first()
                .click();
            }
            await page.waitForSelector(tab.waitSelector, { timeout: 10_000 });
            await page.waitForTimeout(300);

            const buttonLabels = (await page.evaluate(`(() =>
              Array.from(document.querySelectorAll("button"))
                .map((b) => (b.textContent || "").trim())
                .filter((s) => s.length > 0)
            )()`)) as readonly string[];
            for (const lbl of buttonLabels) {
              expect(
                FORBIDDEN_RENDERED_CHORE_LABELS.has(lbl),
                `Forbidden operational-chore button "${lbl}" rendered on tab=${tab.id}`
              ).toBe(false);
            }

            if (tab.id === "overview") {
              const bodyText = await page.locator("body").innerText();
              expect(bodyText).toContain("Autonomous Optimization Loops");
              expect(bodyText).toContain("Live Processes & Trace Memory");
            } else if (tab.id === "queue") {
              const bodyText = await page.locator("body").innerText();
              expect(bodyText).toContain("Auto-landing");
              expect(bodyText).toContain("Automated QA Video: PASS");
            }

            const uiSnap = (await page.evaluate(
              `(${BROWSER_SNAPSHOT_SCRIPT})("qa-zero-click-${tab.id}")`
            )) as {
              readonly horizontalOverflow?: boolean;
              readonly nodes?: readonly {
                readonly box?: {
                  readonly height: number;
                  readonly width: number;
                };
                readonly occluded?: boolean;
                readonly overflowsContainer?: boolean;
                readonly tag?: string;
                readonly visible?: boolean;
              }[];
            };
            const hiddenToggleCount = (await page.evaluate(`(() =>
              Array.from(document.querySelectorAll("input.lion-ui-toggle-input")).filter((el) => {
                const cs = getComputedStyle(el);
                const r = el.getBoundingClientRect();
                return cs.opacity === "0" && cs.pointerEvents === "none" && r.width <= 1 && r.height <= 1;
              }).length
            )()`)) as number;
            const badNodes = (uiSnap.nodes ?? []).filter((n) => {
              if (n.visible !== true) {
                return false;
              }
              if (n.overflowsContainer === true) {
                return true;
              }
              if (n.occluded === true) {
                const isSrOnlyToggleInput =
                  n.tag === "input" &&
                  (n.box?.width ?? 0) <= 1 &&
                  (n.box?.height ?? 0) <= 1 &&
                  hiddenToggleCount > 0;
                return !isSrOnlyToggleInput;
              }
              return false;
            });
            expect(uiSnap.horizontalOverflow).toBe(false);
            expect(badNodes).toEqual([]);
            tabEvidence.push(
              `${tab.id}(buttons=${buttonLabels.length},oracle=0)`
            );
          }

          expect(consoleErrors).toEqual([]);
          expect(pageErrors).toEqual([]);
          checks.push({
            evidence: `Chromium verified 5 tabs with 0 console/page errors, 0 chore buttons, 0 oracle violations: ${tabEvidence.join(", ")}`,
            id: "ops-live-chromium-zero-chore-buttons-and-oracle",
            status: "pass",
          });
          await ctx.close();
        } finally {
          await browser.close();
        }
      } finally {
        await srv.close();
      }

      // 4. Verify zero-click Conductor auto-captures QA video for a landed live-QA item missing media
      const snap = await collectOpsSnapshot({ repoRoot: REPO_ROOT, storePath });
      if (!snap.alignment) {
        throw new Error("Expected snap.alignment to be populated");
      }
      const pendingProbeId = "qa-auto-conductor-probe";
      const snapWithPendingQa = {
        ...snap,
        alignment: {
          ...snap.alignment,
          liveQaItems: [
            {
              changedFiles: [
                "docs/blog/zero-click-autonomous-mission-control.html",
              ],
              commitSha: ZERO_CLICK_COMMIT_SHA,
              commitSubject:
                "feat(metrics): zero-click autonomous Mission Control",
              diffPreview: "",
              diffStat: "1 file changed",
              epoch: 1,
              fileStat: "docs/blog/zero-click-autonomous-mission-control.html",
              flagged: false,
              landedMs: Date.now(),
              surface: "docs",
              taskId: pendingProbeId,
              title: "Zero-click conductor auto QA video probe",
              touchedSummary:
                "docs/blog/zero-click-autonomous-mission-control.html",
              verifyTarget:
                "docs/blog/zero-click-autonomous-mission-control.html",
            },
          ],
        },
        autonomyData: snap.autonomyData
          ? {
              ...snap.autonomyData,
              qaMediaByTask: {},
            }
          : undefined,
      };
      const autoTick = await reconcileOpsZeroClickAutonomyTick(
        REPO_ROOT,
        storePath,
        snapWithPendingQa,
        Date.now(),
        true
      );
      expect(autoTick.capturedQaVideos).toContain(pendingProbeId);
      const verifyQaH = await openSharedQueueSession(REPO_ROOT, storePath, {
        readOnly: true,
      });
      try {
        const artsAfter = await queryWorkQaArtifacts(verifyQaH.session);
        expect(
          artsAfter.some(
            (a) => a.taskId === pendingProbeId && a.kind === "video" && a.passed
          )
        ).toBe(true);
      } finally {
        verifyQaH.close();
      }
      checks.push({
        evidence: `reconcileOpsZeroClickAutonomyTick auto-captured QA video for ${pendingProbeId} with 0 clicks`,
        id: "zero-click-conductor-auto-qa-capture",
        status: "pass",
      });

      // 5. Validate all recorded checks and metadata against qa/zero-click-autonomy.md
      const scenarioMd = readFileSync(
        join(REPO_ROOT, "qa", "zero-click-autonomy.md"),
        "utf8"
      );
      const spec = parseScenarioSpec(scenarioMd);
      const validation = validateScenarioResult(spec, {
        checks,
        recorded: {
          "blog-video-file": blogVideoFile,
          "commit-sha": ZERO_CLICK_COMMIT_SHA,
          "ops-video-file": opsVideoFile,
        },
      });
      expect(validation.problems).toEqual([]);
      expect(validation.missingExpectIds).toEqual([]);
      expect(validation.missingRecordIds).toEqual([]);
      expect(validation.ok).toBe(true);
    } finally {
      rmSync(tmp, { force: true, recursive: true });
    }
  });
});
