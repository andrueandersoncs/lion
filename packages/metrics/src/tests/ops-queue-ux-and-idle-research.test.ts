import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "@effect/vitest";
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
import { classifyEmptyResearchTick } from "../research-runner-kernel.ts";
import { REPOSITORY } from "../sources.ts";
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
});
