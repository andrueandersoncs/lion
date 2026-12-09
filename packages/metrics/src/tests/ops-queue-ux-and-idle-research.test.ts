import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { BROWSER_SNAPSHOT_SCRIPT } from "@lionlang/ui/oracle";
import type { UiNode } from "@lionlang/ui/types";
import { verifyUiStylesheet, verifyUiTree } from "@lionlang/ui/verify";
import { Effect, Schema } from "effect";
import {
  dismissOpsToast,
  formatOpsProofsBadge,
  isOpsProofsWarming,
  MAX_OPS_TOAST_STACK,
  type OpsToastItem,
  pruneExpiredOpsToasts,
  pushOpsToast,
} from "../ops-kernel.ts";
import { startOpsServer } from "../ops-server.ts";
import {
  applyOpsUiLocalAction,
  runOpsQueueAndInboxActions,
} from "../ops-server-helpers.ts";
import type { OpsTaskItem } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  computeOpsTabFingerprint,
  createDefaultOpsUiState,
  OPS_EXTRA_CSS,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { captureQaVideoForTask } from "../qa-video-capture.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  formatNoPlannedResearchLeadError,
  parseRunnerArgs,
} from "../research-runner.ts";
import { classifyEmptyResearchTick } from "../research-runner-kernel.ts";
import { REPOSITORY } from "../sources.ts";
import { enqueueWorkTask, queryWorkQaArtifacts } from "../work-queue.ts";
import {
  intBetween,
  makeSyntheticSnapshot,
  slugArb,
} from "./ops-control-plane-fixtures.ts";

interface LiveShellExports {
  readonly actionFlightKey: (action: unknown) => string;
  readonly formatOptimisticActionLabel: (
    actType: string,
    originalLabel: string
  ) => string;
  readonly isDeduplicatedActionType: (actType: string) => boolean;
}

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const LIVE_SHELL_URL = pathToFileURL(
  resolve(REPO_ROOT, "packages/ui/src/live-shell.ts")
).href;
const liveShell = (await import(LIVE_SHELL_URL)) as LiveShellExports;
const {
  actionFlightKey,
  formatOptimisticActionLabel,
  isDeduplicatedActionType,
} = liveShell;

const makeTask = (
  id: string,
  overrides: Partial<OpsTaskItem> = {}
): OpsTaskItem => ({
  blockedBy: [],
  createdAt: 1000,
  expedited: false,
  hasExpiredLease: false,
  id,
  isBlocked: false,
  isClaimable: true,
  leaseAgent: undefined,
  leaseEpoch: undefined,
  magnitude: "M",
  status: "open",
  title: `Task ${id}`,
  ...overrides,
});

const findNodeById = (node: UiNode, id: string): UiNode | undefined => {
  if (node.props?.id === id) {
    return node;
  }
  for (const child of node.children ?? []) {
    if (typeof child === "object" && child !== null && "$ui" in child) {
      const hit = findNodeById(child as UiNode, id);
      if (hit) {
        return hit;
      }
    }
  }
  return undefined;
};

const collectNodesByKind = (node: UiNode, kind: string): UiNode[] => {
  const out: UiNode[] = [];
  if (node.$ui === kind) {
    out.push(node);
  }
  for (const child of node.children ?? []) {
    if (typeof child === "object" && child !== null && "$ui" in child) {
      out.push(...collectNodesByKind(child as UiNode, kind));
    }
  }
  return out;
};

const MAG_L_RE = /^L/;

const ALLOWANCE_LIST = [
  "allow",
  "pause_per_run_cap",
  "pause_daily_cap",
  "pause_weekly_cap",
  "pause_yield_circuit_breaker",
] as const;

const ACTION_TYPE_LIST = [
  "start-worker",
  "run-research-cycle",
  "run-inbox-research",
  "run-merge-queue",
  "enqueue-task",
  "verify-models",
  "compact-db",
  "update-draft",
  "set-tab",
  "clear-toast",
] as const;

const TONE_LIST = ["ok", "warn", "error"] as const;

describe("Mission Control UX polish & idle empty-frontier research ticks", () => {
  it.prop(
    "pushOpsToast, dismissOpsToast, and pruneExpiredOpsToasts maintain <= 4 bounded stack, deduplication, and TTL invariants",
    {
      count: intBetween(1, 10),
      nowMs: intBetween(0, 35_000),
      slug: slugArb,
      toneIdx: intBetween(0, 2),
    },
    ({ count, nowMs, slug, toneIdx }) => {
      let stack: readonly OpsToastItem[] = [];
      for (let i = 0; i < count; i++) {
        const tone = TONE_LIST[(toneIdx + i) % TONE_LIST.length] ?? "ok";
        const item: OpsToastItem = {
          createdAtMs: 1000 + i * 2000,
          id: `t-${slug}-${i}`,
          message: `Notice ${slug} #${i % 5}`,
          tone,
        };
        stack = pushOpsToast(stack, item, MAX_OPS_TOAST_STACK);
        expect(stack.length).toBeGreaterThanOrEqual(1);
        expect(stack.length).toBeLessThanOrEqual(MAX_OPS_TOAST_STACK);
        expect(stack[0]?.message).toBe(item.message);
        expect(stack[0]?.tone).toBe(item.tone);
        const keys = stack.map((t) => `${t.tone}::${t.message}`);
        expect(new Set(keys).size).toBe(keys.length);
      }

      const firstId = stack[0]?.id ?? "";
      const afterOne = dismissOpsToast(stack, firstId);
      expect(afterOne.some((t) => t.id === firstId)).toBe(false);
      expect(dismissOpsToast(stack)).toHaveLength(0);
      expect(dismissOpsToast(stack, "")).toHaveLength(0);

      const pruned = pruneExpiredOpsToasts(stack, nowMs, 10_000);
      for (const t of pruned) {
        expect(t.createdAtMs <= 0 || nowMs - t.createdAtMs < 10_000).toBe(true);
      }
    }
  );

  it.prop(
    "formatOpsProofsBadge and isOpsProofsWarming never emit 0/0 when totalCount <= 0",
    {
      a: intBetween(0, 200),
      b: intBetween(0, 200),
    },
    ({ a, b }) => {
      const total = Math.max(a, b);
      const passing = Math.min(a, b);
      expect(isOpsProofsWarming(total)).toBe(total <= 0);
      const badge = formatOpsProofsBadge(passing, total);
      if (total <= 0) {
        expect(badge).toBe("Warming…");
        expect(badge).not.toBe("0/0");
      } else {
        expect(badge).toBe(`${passing}/${total}`);
      }
    }
  );

  it.prop(
    "classifyEmptyResearchTick returns idle_exit_ok iff plannedCount <= 0 and allowance === allow, and charter_blocked on all denials",
    {
      allowanceIdx: intBetween(0, ALLOWANCE_LIST.length - 1),
      plannedCount: intBetween(0, 5),
    },
    ({ allowanceIdx, plannedCount }) => {
      const allowance = ALLOWANCE_LIST[allowanceIdx] ?? "allow";
      const res = classifyEmptyResearchTick(allowance, plannedCount);
      if (plannedCount > 0) {
        expect(res).toBe("execute");
      } else if (allowance === "allow") {
        expect(res).toBe("idle_exit_ok");
      } else {
        expect(res).toBe("charter_blocked");
      }
    }
  );

  it.prop(
    "live-shell actionFlightKey and formatOptimisticActionLabel deduplicate mutating actions and produce crisp optimistic labels",
    {
      actionIdx: intBetween(0, ACTION_TYPE_LIST.length - 1),
      taskId: slugArb,
    },
    ({ actionIdx, taskId }) => {
      const actType = ACTION_TYPE_LIST[actionIdx] ?? "start-worker";
      const dedup = isDeduplicatedActionType(actType);
      const key = actionFlightKey({ taskId, type: actType });
      if (
        actType === "update-draft" ||
        actType === "set-tab" ||
        actType === "clear-toast"
      ) {
        expect(dedup).toBe(false);
        expect(key).toBe("");
      } else {
        expect(dedup).toBe(true);
        expect(key).toBe(`${actType}:${taskId}`);
      }
      const label = formatOptimisticActionLabel(actType, "Run Action");
      expect(label.endsWith("…")).toBe(true);
    }
  );

  it.prop(
    "computeOpsTabFingerprint for #queue changes whenever expediteStreak, expediteMaxStreak, or expediteYielding changes",
    {
      maxStreak: intBetween(1, 6),
      slug: slugArb,
      streak: intBetween(0, 5),
      yielding: Schema.Boolean,
    },
    ({ maxStreak, slug, streak, yielding }) => {
      const uiState = {
        ...createDefaultOpsUiState(),
        activeTab: "queue" as const,
      };
      const baseSnap = makeSyntheticSnapshot(slug, 2, 1);
      const snapA = {
        ...baseSnap,
        expediteMaxStreak: maxStreak,
        expediteStreak: streak,
        expediteYielding: yielding,
      };
      const snapB = {
        ...baseSnap,
        expediteMaxStreak: maxStreak,
        expediteStreak: streak + 1,
        expediteYielding: yielding,
      };
      const snapC = {
        ...baseSnap,
        expediteMaxStreak: maxStreak,
        expediteStreak: streak,
        expediteYielding: !yielding,
      };
      const fpA = computeOpsTabFingerprint(snapA, uiState, [], "queue");
      const fpB = computeOpsTabFingerprint(snapB, uiState, [], "queue");
      const fpC = computeOpsTabFingerprint(snapC, uiState, [], "queue");
      expect(fpA).not.toBe(fpB);
      expect(fpA).not.toBe(fpC);
    }
  );

  it.effect(
    "renders collapsed capped Dependency Graph (<= 24 edges), synchronized FIFO/expedite subtitle, stacked non-overlapping toasts (<= 4), Proofs Warming state, and passes verifyUiTree & verifyUiStylesheet",
    () =>
      Effect.gen(function* () {
        const tasks: OpsTaskItem[] = [
          makeTask("t-0", { expedited: true, isClaimable: true }),
          makeTask("t-1", { expedited: true, isClaimable: true }),
        ];
        for (let i = 2; i < 32; i++) {
          tasks.push(
            makeTask(`t-${i}`, {
              blockedBy: [`t-${i - 1}`],
              isBlocked: true,
              isClaimable: false,
            })
          );
        }

        const snap = {
          ...makeSyntheticSnapshot("opsux", 2, 1),
          claimableCount: 2,
          expediteMaxStreak: 3,
          expediteStreak: 3,
          expediteYielding: true,
          tasks,
        };

        const toasts: OpsToastItem[] = [
          {
            createdAtMs: 1000,
            id: "t-1",
            message: "Started worker",
            tone: "ok",
          },
          {
            createdAtMs: 1100,
            id: "t-2",
            message: "Enqueued task",
            tone: "ok",
          },
          {
            createdAtMs: 1200,
            id: "t-3",
            message: "Queue warming",
            tone: "warn",
          },
          {
            createdAtMs: 1300,
            id: "t-4",
            message: "Retry failed",
            tone: "error",
          },
          {
            createdAtMs: 1400,
            id: "t-5",
            message: "Overflow dropped",
            tone: "ok",
          },
        ];
        const uiState = {
          ...createDefaultOpsUiState(),
          activeTab: "queue" as const,
          toast: { message: "Started worker", tone: "ok" as const },
          toasts,
        };

        // 1. Queue tab with empty proofChecks (startup warming)
        const queueTree = buildOpsDashboardUi(snap, uiState, []);
        const queueReport = yield* verifyUiTree(queueTree, {
          id: "ops-ux-queue",
          viewId: "queue",
        });
        expect(queueReport.hardPassed).toBe(true);
        expect(queueReport.violations).toEqual([]);

        // Collapsed & capped Dependency Graph accordion above Enqueue Task
        const dagAcc = findNodeById(queueTree, "ops-task-dag-accordion");
        expect(dagAcc?.$ui).toBe("accordion");
        expect(dagAcc?.props?.open).toBe(false);
        const dagGraph = findNodeById(queueTree, "ops-task-dag");
        expect(dagGraph?.$ui).toBe("graph");
        const dagEdges = (dagGraph?.props?.edges as readonly unknown[]) ?? [];
        const dagNodes = (dagGraph?.props?.nodes as readonly unknown[]) ?? [];
        expect(dagEdges.length).toBeLessThanOrEqual(24);
        expect(dagNodes.length).toBeLessThanOrEqual(24);

        // Synchronized #queue FIFO subtitle reflects expedited count + streak + yielding
        const tasksCard = findNodeById(queueTree, "ops-tasks-card");
        const tasksSubtitle = String(tasksCard?.props?.subtitle ?? "");
        expect(tasksSubtitle).toContain("2 expedited");
        expect(tasksSubtitle).toContain("FIFO + bounded expedite (3/3");
        expect(tasksSubtitle).toContain("yielding next slot to oldest FIFO");

        // Stacked non-overlapping toasts capped at 4 + Dismiss All
        const toastStack = findNodeById(queueTree, "ops-toast-stack");
        expect(toastStack?.$ui).toBe("stack");
        expect(findNodeById(queueTree, "ops-toast-bar")).toBeDefined();
        expect(findNodeById(queueTree, "ops-toast-dismiss")).toBeDefined();
        expect(findNodeById(queueTree, "ops-toast-dismiss-all")).toBeDefined();
        const toastAlerts = toastStack
          ? collectNodesByKind(toastStack, "alert")
          : [];
        expect(toastAlerts.length).toBe(4);

        // Proofs tab badge shows Warming… instead of 0/0
        const tabsNode = findNodeById(queueTree, "ops-tabs");
        const tabs =
          (tabsNode?.props?.tabs as readonly Record<string, unknown>[]) ?? [];
        const proofsTab = tabs.find((t) => t.id === "proofs");
        expect(proofsTab?.badge).toBe("Warming…");

        // 2. Proofs tab during startup warming
        const proofsTree = buildOpsDashboardUi(
          snap,
          { ...uiState, activeTab: "proofs" },
          []
        );
        const proofsReport = yield* verifyUiTree(proofsTree, {
          id: "ops-ux-proofs-warming",
          viewId: "proofs",
        });
        expect(proofsReport.hardPassed).toBe(true);
        expect(proofsReport.violations).toEqual([]);
        expect(findNodeById(proofsTree, "ops-proofs-warming")).toBeDefined();
        const proofsCard = findNodeById(proofsTree, "ops-proofs-card");
        expect(String(proofsCard?.props?.subtitle ?? "")).toContain("Warming");

        // 3. CSS elevation & stylesheet verification
        const baseCss = readFileSync(
          join(REPOSITORY, "packages/ui/src/styles.css"),
          "utf8"
        );
        const fullCss = `${baseCss}\n${OPS_EXTRA_CSS}`;
        expect(fullCss).toContain(".lion-ui-select-root.is-open");
        expect(fullCss).toContain("z-index: 150");
        expect(fullCss).toContain(".ops-toast-stack");
        expect(fullCss).toContain('[data-ui-key="ops-task-dag"]');
        const cssReport = yield* verifyUiStylesheet(fullCss);
        expect(cssReport.passed).toBe(true);
        expect(cssReport.violations).toEqual([]);
      })
  );

  it("resets all 8 Enqueue Task draft fields on enqueue-task and supports single-toast & clear-all dismissal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lion-ops-ux-enqueue-"));
    try {
      const storePath = join(dir, "work-queue.sqlite");
      const uiState = {
        ...createDefaultOpsUiState(),
        activeTab: "queue" as const,
      };
      const populatedDrafts = {
        ...uiState.drafts,
        taskBlockedBy: "dep-1",
        taskGoalId: "custom-goal-99",
        taskId: "ux-test-task-1",
        taskMagnitude: "L" as const,
        taskOriginKind: "research",
        taskOriginRef: "run-42",
        taskRationale: "Verify full 8-field form reset",
        taskTitle:
          "Test full reset [scope:write:packages/metrics/ops/app.lion.json]",
      };

      const res = await runOpsQueueAndInboxActions(
        {
          drafts: populatedDrafts,
          repoRoot: REPOSITORY,
          storePath,
        },
        "enqueue-task",
        {}
      );
      expect(res).toBeDefined();
      expect(res?.drafts?.taskId).toBe("");
      expect(res?.drafts?.taskTitle).toBe("");
      expect(res?.drafts?.taskBlockedBy).toBe("");
      expect(res?.drafts?.taskMagnitude).toBe("M");
      expect(res?.drafts?.taskOriginKind).toBe("human");
      expect(res?.drafts?.taskOriginRef).toBe("");
      expect(res?.drafts?.taskGoalId).toBe("aligned-autonomy-100");
      expect(res?.drafts?.taskRationale).toBe("");

      // Single-toast dismiss and clear-all via applyOpsUiLocalAction
      const withToasts = {
        ...uiState,
        toast: { message: "First", tone: "ok" as const },
        toasts: [
          {
            createdAtMs: 1000,
            id: "t-1",
            message: "First",
            tone: "ok" as const,
          },
          {
            createdAtMs: 2000,
            id: "t-2",
            message: "Second",
            tone: "warn" as const,
          },
        ],
      };
      const dismissedOne = applyOpsUiLocalAction(
        withToasts,
        "clear-toast",
        undefined,
        {
          toastId: "t-1",
          type: "clear-toast",
        }
      );
      expect(dismissedOne.handled).toBe(true);
      expect(dismissedOne.uiState.toasts?.map((t) => t.id)).toEqual(["t-2"]);
      expect(dismissedOne.uiState.toast?.message).toBe("Second");
      expect(dismissedOne.clearToastTimer).toBe(false);

      const dismissedAll = applyOpsUiLocalAction(
        dismissedOne.uiState,
        "clear-toast",
        undefined,
        { type: "clear-toast" }
      );
      expect(dismissedAll.uiState.toasts).toEqual([]);
      expect(dismissedAll.uiState.toast).toBeUndefined();
      expect(dismissedAll.clearToastTimer).toBe(true);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("verifies all 9 modular formal/SMT and TLA+ proofs in ops-queue-ux-and-idle-research.{formal,tla}.lion.json", () => {
    const checks = runOpsFormalVerification(REPOSITORY, true);
    const expectedNames = [
      "ops_ux:dag_edge_cap_bounded",
      "ops_ux:select_zindex_dominates_sticky",
      "ops_ux:toast_stack_capacity_bounded",
      "ops_ux:proofs_warming_iff_empty",
      "ops_ux:empty_frontier_idle_vs_charter_block",
      "tla:ops_ux_launch_toast_warming_safety",
      "tla:buggy_enabled_run_inflight_counterexample",
      "tla:ops_ux_launch_and_warmup_liveness",
      "tla:ops_ux_protocol_refines",
    ];
    for (const name of expectedNames) {
      const hit = checks.find((c) => c.name === name);
      expect(hit, `Missing proof check ${name}`).toBeDefined();
      expect(hit?.holds, `Proof ${name} did not hold`).toBe(true);
      expect(hit?.valid, `Proof ${name} failed proof/valid?`).toBe(true);
    }
  });

  it("verifies live #queue/#proofs UX in headless Chromium, optimistic launch lock, 8-field reset, non-overlapping toasts, research-runner idle classification, and QA walkthrough video + HTTP 206 playback (6f0075a2)", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "lion-ops-ux-live-qa-"));
    const storePath = join(tmp, "lion-project.sqlite");
    try {
      // 1. Verify research-runner CLI arg parsing + empty-frontier vs charter-block messaging
      const parsedExec = parseRunnerArgs(["execute", "--json"]);
      expect(parsedExec.command).toBe("execute");
      expect(parsedExec.json).toBe(true);
      expect(classifyEmptyResearchTick("allow", 0)).toBe("idle_exit_ok");
      expect(formatNoPlannedResearchLeadError("allow", 0, 0, 1)).toContain(
        "No eligible research lead"
      );
      expect(classifyEmptyResearchTick("pause_yield_circuit_breaker", 0)).toBe(
        "charter_blocked"
      );
      expect(
        formatNoPlannedResearchLeadError("pause_yield_circuit_breaker", 0, 0, 0)
      ).toContain("pause_yield_circuit_breaker");

      // 2. Seed isolated SQLite queue with 2 expedited claimable tasks + >24 blocked DAG edges
      const seedHandle = await openSharedQueueSession(REPOSITORY, storePath);
      try {
        await enqueueWorkTask(seedHandle.session, {
          createdAtMs: 1000,
          expedited: true,
          id: "qa-exp-1",
          magnitude: "S",
          title: "Expedited QA task 1 [qa:auto]",
        });
        await enqueueWorkTask(seedHandle.session, {
          createdAtMs: 2000,
          expedited: true,
          id: "qa-exp-2",
          magnitude: "S",
          title: "Expedited QA task 2 [qa:auto]",
        });
        for (let i = 2; i < 28; i++) {
          await enqueueWorkTask(seedHandle.session, {
            blockedBy: [i === 2 ? "qa-exp-1" : `qa-dep-${i - 1}`],
            createdAtMs: 3000 + i,
            id: `qa-dep-${i}`,
            magnitude: "S",
            title: `Blocked DAG task ${i} [qa:auto]`,
          });
        }
      } finally {
        seedHandle.close();
      }

      // 3. Boot real Mission Control server on loopback ephemeral port
      const srv = await startOpsServer({
        authToken: "ops-ux-live-qa-token",
        autoDrainWorkers: false,
        autoLandBranches: false,
        autoPushMain: false,
        autoUpgradeOnCodeChange: false,
        includeInitialRoadmap: false,
        passiveMirror: true,
        pollIntervalMs: 0,
        port: 0,
        repoRoot: REPOSITORY,
        researchIntervalMin: 0,
        storePath,
      });
      try {
        // 4. Capture real Playwright QA walkthrough .webm video + .png poster and verify HTTP 206 playback
        const qaHandle = await openSharedQueueSession(REPOSITORY, storePath);
        try {
          const qaRes = await captureQaVideoForTask(qaHandle.session, {
            authToken: srv.authToken,
            commitSha: "6f0075a28cdc3bd746e691cb128fe7100f121bb0",
            epoch: 1,
            opsBaseUrl: srv.url,
            repoRoot: REPOSITORY,
            storePath,
            surface: "ops",
            targetUrl: `${srv.url}/#queue`,
            taskId:
              "auto-fix-ops-queue-layout-launch-ux-and-idle-research-exit",
            touchedSummary:
              "packages/metrics/ops/app.lion.json packages/ui/src/live-shell.ts packages/metrics/src/ops-ui.ts",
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

          const arts = await queryWorkQaArtifacts(qaHandle.session);
          expect(
            arts.some(
              (a) =>
                a.taskId ===
                  "auto-fix-ops-queue-layout-launch-ux-and-idle-research-exit" &&
                a.kind === "video" &&
                a.passed
            )
          ).toBe(true);
          expect(
            arts.some(
              (a) =>
                a.taskId ===
                  "auto-fix-ops-queue-layout-launch-ux-and-idle-research-exit" &&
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
          qaHandle.close();
        }

        // 5. Interactive live Chromium walkthrough of all 6 Mission Control UI fixes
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

          const resp = await page.goto(`${srv.url}/#queue`, {
            waitUntil: "domcontentloaded",
          });
          expect(resp?.status() ?? 200).toBeLessThan(400);
          await page.waitForSelector('[data-ui-key="ops-tasks-card"]', {
            timeout: 10_000,
          });
          await page.waitForTimeout(250);

          // 5a. Collapsed Dependency Graph above Enqueue Task
          const dagState = (await page.evaluate(`(() => {
            const acc = document.querySelector('[data-ui-key="ops-task-dag-accordion"]');
            const det = acc && acc.tagName === "DETAILS" ? acc : acc ? acc.querySelector("details") : null;
            const enqueueCard =
              document.querySelector('[data-ui-key="ops-enqueue-drawer"]') ||
              document.querySelector('[data-ui-key="ops-enqueue-card"]');
            const accRect = acc ? acc.getBoundingClientRect() : null;
            const enqRect = enqueueCard ? enqueueCard.getBoundingClientRect() : null;
            return {
              dagExists: acc !== null,
              dagOpen: det ? Boolean(det.open) : null,
              enqueueAboveDagBottom: accRect !== null && enqRect !== null ? accRect.top < enqRect.top : false,
            };
          })()`)) as {
            readonly dagExists: boolean;
            readonly dagOpen: boolean | null;
            readonly enqueueAboveDagBottom: boolean;
          };
          expect(dagState.dagExists).toBe(true);
          expect(dagState.dagOpen).toBe(false);
          expect(dagState.enqueueAboveDagBottom).toBe(true);

          // 5b. Synchronized #queue FIFO/expedite subtitle
          const tasksCardText = await page
            .locator('[data-ui-key="ops-tasks-card"]')
            .innerText();
          expect(tasksCardText).toContain("2 expedited");
          expect(tasksCardText).toContain("FIFO + bounded expedite");

          // 5c. Proofs tab badge shows Warming… (never 0/0) before proof warmup completes
          const tabsText = await page
            .locator('[data-ui-key="ops-tabs"]')
            .innerText();
          expect(tabsText).not.toContain("0/0");

          // 5d. Select dropdown elevation above sticky bars (z-index 150 / 140 / 130 > 100 > 60)
          const enqueueDrawerSummary = page
            .locator('[data-ui-key="ops-enqueue-drawer"] > summary')
            .first();
          if ((await enqueueDrawerSummary.count()) > 0) {
            await enqueueDrawerSummary.click();
          }
          const magTrigger = page
            .locator('[data-ui-key="ops-enqueue-card"] .lion-ui-select-trigger')
            .first();
          await magTrigger.click();
          await page.waitForSelector(
            '[data-ui-key="ops-enqueue-card"] .lion-ui-select-root.is-open .lion-ui-select-menu',
            { timeout: 5000 }
          );
          const selectZ = (await page.evaluate(`(() => {
            const rootEl = document.querySelector('[data-ui-key="ops-enqueue-card"] .lion-ui-select-root.is-open');
            const menuEl = rootEl ? rootEl.querySelector(".lion-ui-select-menu") : null;
            const cardEl = document.querySelector('[data-ui-key="ops-enqueue-card"]');
            return {
              cardOverflow: cardEl ? getComputedStyle(cardEl).overflow : "none",
              cardZ: cardEl ? Number(getComputedStyle(cardEl).zIndex) : 0,
              menuZ: menuEl ? Number(getComputedStyle(menuEl).zIndex) : 0,
              rootZ: rootEl ? Number(getComputedStyle(rootEl).zIndex) : 0,
            };
          })()`)) as {
            readonly cardOverflow: string;
            readonly cardZ: number;
            readonly menuZ: number;
            readonly rootZ: number;
          };
          expect(selectZ.menuZ).toBeGreaterThanOrEqual(150);
          expect(selectZ.rootZ).toBeGreaterThanOrEqual(140);
          expect(selectZ.cardZ).toBeGreaterThanOrEqual(130);
          expect(selectZ.cardOverflow).toBe("visible");

          // Pick Magnitude "L" from open select menu
          await page
            .locator(
              '[data-ui-key="ops-enqueue-card"] .lion-ui-select-root.is-open .lion-ui-select-option'
            )
            .filter({ hasText: MAG_L_RE })
            .first()
            .click();
          await page.waitForTimeout(200);

          // 5e. Fill Enqueue Task inputs, verify optimistic launch locking + duplicate suppression + 8-field reset
          const inputs = page.locator(
            '[data-ui-key="ops-enqueue-card"] input[type="text"], [data-ui-key="ops-enqueue-card"] input:not([type])'
          );
          const inputCount = await inputs.count();
          expect(inputCount).toBeGreaterThanOrEqual(4);
          await inputs.nth(0).fill("live-ux-task-1");
          await inputs.nth(1).fill("Live QA verified enqueue task [qa:auto]");
          await page.waitForTimeout(300);

          let enqueuePostCount = 0;
          let releaseFirstEnqueue: () => void = () => undefined;
          const firstEnqueueGate = new Promise<void>((r) => {
            releaseFirstEnqueue = r;
          });
          await page.route("**/api/ops/action*", async (route) => {
            const req = route.request();
            const postData = req.postData() ?? "";
            if (postData.includes('"enqueue-task"')) {
              enqueuePostCount += 1;
              if (enqueuePostCount === 1) {
                await firstEnqueueGate;
              }
            }
            await route.continue();
          });

          const enqueueBtn = page.locator('[data-ui-key="ops-btn-enqueue"]');
          const enqueueRespPromise = page.waitForResponse(
            (r) =>
              r.url().includes("/api/ops/action") &&
              (r.request().postData() ?? "").includes('"enqueue-task"')
          );
          const clickPromise = enqueueBtn.click();
          await page.waitForFunction(
            `(() => {
              const btn = document.querySelector('[data-ui-key="ops-btn-enqueue"]');
              return btn !== null && btn.getAttribute("data-lion-launching") === "true";
            })()`
          );
          const launchingState = (await page.evaluate(`(() => {
            const btn = document.querySelector('[data-ui-key="ops-btn-enqueue"]');
            return {
              ariaBusy: btn ? btn.getAttribute("aria-busy") : null,
              disabled: btn ? Boolean(btn.disabled) : false,
              launchingAttr: btn ? btn.getAttribute("data-lion-launching") : null,
              text: btn && btn.textContent ? btn.textContent.trim() : "",
            };
          })()`)) as {
            readonly ariaBusy: string | null;
            readonly disabled: boolean;
            readonly launchingAttr: string | null;
            readonly text: string;
          };
          expect(launchingState.disabled).toBe(true);
          expect(launchingState.ariaBusy).toBe("true");
          expect(launchingState.launchingAttr).toBe("true");
          expect(launchingState.text).toBe("Queueing…");
          // Attempt forced duplicate click while in-flight
          await enqueueBtn.click({ force: true }).catch(() => undefined);
          releaseFirstEnqueue();
          await clickPromise;
          const enqueueResp = await enqueueRespPromise;
          expect(enqueueResp.status()).toBe(200);
          await page.waitForFunction(
            `(() => {
              const btn = document.querySelector('[data-ui-key="ops-btn-enqueue"]');
              return btn !== null && btn.getAttribute("data-lion-launching") !== "true" && !btn.disabled;
            })()`,
            undefined,
            { timeout: 10_000 }
          );
          expect(enqueuePostCount).toBe(1);

          // Verify 8-field form reset after enqueue-task settled
          const resetValues = (await page.evaluate(`(() => {
            const card = document.querySelector('[data-ui-key="ops-enqueue-card"]');
            const vals = Array.from(card ? card.querySelectorAll("input") : []).map((el) => el.value);
            const selects = Array.from(card ? card.querySelectorAll(".lion-ui-select-trigger") : []).map((el) => (el.textContent || "").trim());
            return { selects, vals };
          })()`)) as {
            readonly selects: readonly string[];
            readonly vals: readonly string[];
          };
          expect(resetValues.vals[0]).toBe("");
          expect(resetValues.vals[1]).toBe("");
          expect(resetValues.vals[2]).toBe("");
          expect(resetValues.selects[0]).toContain("M");
          expect(resetValues.selects[1]?.toLowerCase()).toContain("human");

          await page.unroute("**/api/ops/action*");

          // 5f. Trigger a second enqueue to stack >= 2 non-overlapping toasts, verify geometry + dismiss
          if (
            (await page
              .locator('[data-ui-key="ops-enqueue-drawer"][open]')
              .count()) === 0 &&
            (await enqueueDrawerSummary.count()) > 0
          ) {
            await enqueueDrawerSummary.click();
          }
          await inputs.nth(0).fill("live-ux-task-2");
          await inputs.nth(1).fill("Second stacked toast task [qa:auto]");
          await page.waitForTimeout(300);
          const secondRespPromise = page.waitForResponse(
            (r) =>
              r.url().includes("/api/ops/action") &&
              (r.request().postData() ?? "").includes('"enqueue-task"')
          );
          await enqueueBtn.click();
          const secondResp = await secondRespPromise;
          expect(secondResp.status()).toBe(200);
          await page.waitForFunction(
            `document.querySelectorAll(".ops-toast-stack .ops-toast-bar").length >= 2`,
            undefined,
            { timeout: 10_000 }
          );

          const toastRects = (await page.evaluate(`(() => {
            const bars = Array.from(document.querySelectorAll(".ops-toast-stack .ops-toast-bar"));
            return bars.map((el) => {
              const r = el.getBoundingClientRect();
              return { bottom: r.bottom, height: r.height, top: r.top };
            });
          })()`)) as readonly {
            readonly bottom: number;
            readonly height: number;
            readonly top: number;
          }[];
          expect(toastRects.length).toBeGreaterThanOrEqual(2);
          expect(toastRects.length).toBeLessThanOrEqual(4);
          for (let i = 0; i + 1 < toastRects.length; i++) {
            const curr = toastRects[i];
            const next = toastRects[i + 1];
            if (curr && next) {
              expect(curr.bottom).toBeLessThanOrEqual(next.top + 1);
            }
          }

          // Dismiss one toast, then Dismiss All
          const beforeCount = toastRects.length;
          await page
            .locator('[data-ui-key="ops-toast-dismiss"]')
            .first()
            .click();
          await page.waitForTimeout(250);
          const afterOneCount = await page
            .locator(".ops-toast-stack .ops-toast-bar")
            .count();
          expect(afterOneCount).toBe(beforeCount - 1);

          const dismissAllBtn = page.locator(
            '[data-ui-key="ops-toast-dismiss-all"]'
          );
          if ((await dismissAllBtn.count()) > 0) {
            await dismissAllBtn.first().click();
          } else {
            await page
              .locator('[data-ui-key="ops-toast-dismiss"]')
              .first()
              .click();
          }
          await page.waitForTimeout(250);
          expect(
            await page.locator(".ops-toast-stack .ops-toast-bar").count()
          ).toBe(0);

          // 5g. Oracle layout check on live #queue DOM
          const uiSnap = (await page.evaluate(
            `(${BROWSER_SNAPSHOT_SCRIPT})("qa-ops-queue-ux-live")`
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
