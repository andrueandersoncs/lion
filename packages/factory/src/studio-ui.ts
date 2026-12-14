/**
 * Evaluates the 3-tab operational Lion `@lionlang/ui` console (`src/lion/factory-ui.json`),
 * handles live-shell `POST /api/ops/action` dispatches (clickable status jumps, two-step
 * delete/disable confirmations, guardrail restore, output view modes, automation triggers,
 * and live config reload), and verifies rendered UiNode trees with `@lionlang/ui/verify`.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evalLion, safeStdlib } from "@lionlang/core";
import { makeUiBindings } from "@lionlang/ui/bindings";
import type { UiNode } from "@lionlang/ui/types";
import { type UiUxVerificationResult, verifyUiTree } from "@lionlang/ui/verify";
import { Effect } from "effect";
import type {
  FactoryOrchestrator,
  LiveFactoryTask,
} from "./factory-orchestrator.ts";
import { openIntentDatabase } from "./intent-db.ts";
import {
  type IntentPolarity,
  type IntentScope,
  isSecretBearingText,
} from "./intent-kernel.ts";
import type {
  FactoryConfigSnapshot,
  FactoryRuntimeTelemetry,
} from "./studio-types.ts";
import {
  buildFactoryVm,
  buildGuardrailsVm,
  buildRunsVm,
  type FactoryUiSessionState,
  type FactoryUiTab,
  type OutputViewMode,
  type RunQueueFilter,
} from "./studio-ui-vm.ts";

export {
  createInitialUiState,
  type FactoryUiSessionState,
  type FactoryUiTab,
  type OutputViewMode,
  type RunQueueFilter,
} from "./studio-ui-vm.ts";

const FACTORY_UI_PATH = join(import.meta.dirname, "lion", "factory-ui.json");
const FACTORY_UI_PROGRAM = JSON.parse(
  readFileSync(FACTORY_UI_PATH, "utf8")
) as unknown;
const UI_BINDINGS = makeUiBindings();

const VALID_TABS = new Set<FactoryUiTab>(["runs", "guardrails", "factory"]);
const VALID_RUN_FILTERS = new Set<RunQueueFilter>([
  "all",
  "active",
  "gate",
  "merge",
  "done",
]);
const VALID_OUTPUT_VIEWS = new Set<OutputViewMode>([
  "summary",
  "trace",
  "prompt",
]);

const EMPTY_TELEMETRY: FactoryRuntimeTelemetry = {
  automationRuns: {},
  secretPresence: {},
  webhookDeliveries: {},
};

/** Evaluates `packages/factory/src/lion/factory-ui.json` and returns the canonical @lionlang/ui UiNode tree. */
export const evaluateFactoryUiTree = async (
  config: FactoryConfigSnapshot,
  tasks: readonly LiveFactoryTask[],
  ui: FactoryUiSessionState,
  telemetry: FactoryRuntimeTelemetry = EMPTY_TELEMETRY
): Promise<UiNode> => {
  const runningCount = tasks.filter(
    (t) => t.status === "running" || t.activeStageRunning
  ).length;
  const gateCount = tasks.filter((t) => t.status === "waiting_gate").length;
  const mergeCount = tasks.filter(
    (t) => t.mergeAuthorized && t.mergedAt === null
  ).length;
  const configOk = config.ofsReport.ok && (config.intentReport?.ok ?? true);

  const uiVm = {
    activeTab: ui.activeTab,
    factory: buildFactoryVm(config, telemetry),
    guardrails: buildGuardrailsVm(config, ui),
    guardrailsTabLabel: `Guardrails (${config.guardrails.length})`,
    hasToast: ui.toast !== null,
    runs: buildRunsVm(config, tasks, ui),
    runsTabLabel: `Runs (${tasks.length})`,
    statusPills: [
      {
        action: { filter: "active", tab: "runs", type: "jump-status" },
        id: "running",
        label: `${runningCount} Running`,
        tone: runningCount > 0 ? "accent" : "neutral",
      },
      {
        action: { filter: "gate", tab: "runs", type: "jump-status" },
        id: "gate",
        label: `${gateCount} Needs Approval`,
        tone: gateCount > 0 ? "warn" : "neutral",
      },
      {
        action: { filter: "merge", tab: "runs", type: "jump-status" },
        id: "merge",
        label: `${mergeCount} Ready to Merge`,
        tone: mergeCount > 0 ? "ok" : "neutral",
      },
      {
        action: { tab: "factory", type: "jump-status" },
        id: "config",
        label: configOk
          ? "Config Valid"
          : `${config.ofsReport.violations.length} Config Error(s)`,
        tone: configOk ? "ok" : "error",
      },
    ],
    toastMessage: ui.toast?.message ?? "",
    toastTitle: ui.toast?.title ?? "",
    toastTone: ui.toast?.tone ?? "ok",
  };

  return (await evalLion(FACTORY_UI_PROGRAM, {
    environment: { ...safeStdlib, ...UI_BINDINGS, ui_vm: uiVm },
  })) as UiNode;
};

/** Formally verifies a rendered Factory UiNode tree via @lionlang/ui/verify. */
export const verifyFactoryUiTree = (
  tree: UiNode
): Promise<UiUxVerificationResult> => Effect.runPromise(verifyUiTree(tree));

const resolveTargetTaskId = (
  ui: FactoryUiSessionState,
  orchestrator: FactoryOrchestrator
): string => ui.selectedTaskId || orchestrator.listTasks()[0]?.id || "";

/** Dispatches a live-shell `POST /api/ops/action` event against the orchestrator, Intent DB, and live config. */
export const dispatchFactoryUiAction = async (params: {
  readonly action: unknown;
  readonly getConfig: () => FactoryConfigSnapshot;
  readonly intentDbPath?: string;
  readonly orchestrator: FactoryOrchestrator;
  readonly reloadConfig: () => Promise<FactoryConfigSnapshot>;
  readonly reloadGuardrails?: () => Promise<FactoryConfigSnapshot>;
  readonly triggerAutomation: (
    name: string
  ) => Promise<LiveFactoryTask | undefined>;
  readonly ui: FactoryUiSessionState;
  readonly value: unknown;
}): Promise<void> => {
  const {
    action,
    getConfig,
    intentDbPath,
    orchestrator,
    reloadConfig,
    reloadGuardrails = reloadConfig,
    triggerAutomation,
    ui,
    value,
  } = params;
  const act =
    typeof action === "object" && action !== null
      ? (action as Record<string, unknown>)
      : {};
  const type = String(act.type ?? "");
  ui.toast = null;
  if (type !== "confirm-delete-task" && type !== "delete-task") {
    ui.confirmDeleteTaskId = "";
  }
  if (type !== "confirm-disable-guardrail" && type !== "disable-guardrail") {
    ui.confirmDisableIntentId = "";
  }

  switch (type) {
    case "set-tab": {
      const next = String(act.tab ?? value ?? "runs") as FactoryUiTab;
      if (VALID_TABS.has(next)) {
        ui.activeTab = next;
      }
      return;
    }
    case "jump-status": {
      const nextTab = String(act.tab ?? "runs") as FactoryUiTab;
      if (VALID_TABS.has(nextTab)) {
        ui.activeTab = nextTab;
      }
      if (typeof act.filter === "string") {
        const nextFilter = act.filter as RunQueueFilter;
        if (VALID_RUN_FILTERS.has(nextFilter)) {
          ui.runFilter = nextFilter;
        }
      }
      return;
    }
    case "set-run-filter": {
      const next = String(act.filter ?? "all") as RunQueueFilter;
      if (VALID_RUN_FILTERS.has(next)) {
        ui.runFilter = next;
      }
      return;
    }
    case "toggle-new-task":
      ui.showNewTaskForm = !ui.showNewTaskForm;
      return;
    case "toggle-add-guardrail":
      ui.showAddGuardrailForm = !ui.showAddGuardrailForm;
      return;
    case "toggle-disabled-guardrails":
      ui.showDisabledGuardrails = !ui.showDisabledGuardrails;
      return;
    case "set-output-view": {
      const mode = String(act.view ?? "summary") as OutputViewMode;
      if (VALID_OUTPUT_VIEWS.has(mode)) {
        ui.outputView = mode;
      }
      return;
    }
    case "update-draft": {
      const field = String(act.field ?? "");
      const text = String(value ?? "");
      if (field === "title") {
        ui.draftTitle = text;
      } else if (field === "goal") {
        ui.draftGoal = text;
      } else if (field === "gateFeedback") {
        ui.gateFeedback = text;
      } else if (field === "intentSearch") {
        ui.intentSearch = text;
      } else if (field === "guardrailStatement") {
        ui.draftGuardrailStatement = text;
      }
      return;
    }
    case "toggle-record-intent":
      ui.draftRecordIntent = value === true;
      return;
    case "toggle-gate-record-intent":
      ui.gateRecordIntent = value === true;
      return;
    case "set-guardrail-polarity":
      ui.draftGuardrailPolarity = String(value ?? "must") as IntentPolarity;
      return;
    case "set-guardrail-scope":
      ui.draftGuardrailScope = String(value ?? "factory") as IntentScope;
      return;
    case "enqueue-task": {
      if (
        ui.draftTitle.trim().length === 0 ||
        ui.draftGoal.trim().length === 0
      ) {
        ui.toast = {
          message: "Enter both a Title and Instructions.",
          title: "Missing Task Details",
          tone: "warn",
        };
        return;
      }
      const created = await orchestrator.createTask({
        autoStart: true,
        goal: ui.draftGoal.trim(),
        recordIntent: ui.draftRecordIntent,
        title: ui.draftTitle.trim(),
      });
      ui.selectedTaskId = created.id;
      ui.selectedRunIdx = -1;
      ui.draftTitle = "";
      ui.draftGoal = "";
      ui.showNewTaskForm = false;
      ui.runFilter = "all";
      if (ui.draftRecordIntent) {
        await reloadConfig();
      }
      ui.toast = {
        message: `Started ${created.id} on branch ${created.branch ?? "local"}.`,
        title: "Run Started",
        tone: "ok",
      };
      return;
    }
    case "select-task":
      ui.selectedTaskId = String(value ?? "");
      ui.selectedRunIdx = -1;
      ui.outputView = "summary";
      return;
    case "stop-task": {
      const tid = resolveTargetTaskId(ui, orchestrator);
      if (tid.length > 0) {
        orchestrator.stopTask(tid);
      }
      return;
    }
    case "retry-task": {
      const tid = resolveTargetTaskId(ui, orchestrator);
      if (tid.length > 0) {
        orchestrator.retryTask(tid).catch(() => undefined);
      }
      return;
    }
    case "merge-branch": {
      const tid = resolveTargetTaskId(ui, orchestrator);
      if (tid.length > 0) {
        const merged = await orchestrator.mergeTaskBranch(tid);
        ui.toast = {
          message: `Merged ${merged.branch ?? tid} at ${merged.mergedSha?.slice(0, 10) ?? "HEAD"}.`,
          title: "Branch Merged",
          tone: "ok",
        };
      }
      return;
    }
    case "request-delete-task": {
      const tid = resolveTargetTaskId(ui, orchestrator);
      if (tid.length > 0) {
        ui.confirmDeleteTaskId = tid;
      }
      return;
    }
    case "cancel-delete-task":
      ui.confirmDeleteTaskId = "";
      return;
    case "confirm-delete-task":
    case "delete-task": {
      const tid = resolveTargetTaskId(ui, orchestrator);
      if (tid.length > 0) {
        await orchestrator.deleteTask(tid);
        ui.confirmDeleteTaskId = "";
        ui.selectedTaskId = orchestrator.listTasks()[0]?.id ?? "";
        ui.selectedRunIdx = -1;
        ui.toast = {
          message: `Removed ${tid} and cleaned up its worktree and branch.`,
          title: "Run Deleted",
          tone: "ok",
        };
      }
      return;
    }
    case "select-run":
      ui.selectedRunIdx = Number(act.idx ?? -1);
      return;
    case "decide-gate": {
      const tid = resolveTargetTaskId(ui, orchestrator);
      const { decision, id, option } = act;
      if (decision === "answer") {
        if (typeof id !== "string" || typeof option !== "number") {
          throw new Error("Expected policy ID and option");
        }
        await orchestrator.decideGate(tid, { decision, id, option });
        await reloadConfig();

        return;
      }
      if (decision !== "revise" && decision !== "approved") {
        throw new Error("Expected an explicit gate decision");
      }
      if (tid.length > 0) {
        await orchestrator.decideGate(tid, {
          decision,
          ...(ui.gateFeedback.trim().length > 0
            ? { feedback: ui.gateFeedback }
            : {}),
          recordIntent: ui.gateRecordIntent,
        });
        if (ui.gateRecordIntent && ui.gateFeedback.trim().length > 0) {
          await reloadConfig();
        }
        ui.gateFeedback = "";
        ui.gateRecordIntent = false;
      }
      return;
    }
    case "add-guardrail": {
      const stmt = ui.draftGuardrailStatement.trim();
      if (stmt.length < 8) {
        ui.toast = {
          message: "Enter a guardrail statement (at least 8 characters).",
          title: "Guardrail Too Short",
          tone: "warn",
        };
        return;
      }
      if (isSecretBearingText(stmt)) {
        ui.toast = {
          message: "Rejected secret-bearing text.",
          title: "Secret Hygiene Guard",
          tone: "error",
        };
        return;
      }
      if (intentDbPath === undefined) {
        throw new Error("No intent-db.json configured for this factory.");
      }
      const handle = await openIntentDatabase(intentDbPath);
      const now = new Date().toISOString();
      const id = await handle.recordIntent(
        {
          cwd: "lion",
          gitBranch: "operator",
          sessionId: "operator:ui",
          sourcePath: "operator:ui",
          sourceTool: "factory",
          startedAt: now,
        },
        {
          excerpt: stmt,
          locator: `ui:${now}`,
          polarity: ui.draftGuardrailPolarity,
          recordedAt: now,
          revision: 1,
          scope: ui.draftGuardrailScope,
          sessionId: "operator:ui",
          sourceFile: "operator:ui",
          sourceKind: "user_explicit",
          statement: stmt,
          tags: ["operator", ui.draftGuardrailScope, ui.draftGuardrailPolarity],
          topic: `operator:${ui.draftGuardrailScope}:${Date.now().toString(36)}`,
        }
      );
      handle.saveToFile(intentDbPath);
      ui.draftGuardrailStatement = "";
      ui.showAddGuardrailForm = false;
      ui.selectedIntentId = id;
      await reloadGuardrails();
      ui.toast = {
        message: "Guardrail saved to factory/intent/intent-db.json.",
        title: "Guardrail Added",
        tone: "ok",
      };
      return;
    }
    case "request-disable-guardrail": {
      const targetId =
        ui.selectedIntentId || getConfig().guardrails[0]?.id || "";
      if (targetId.length > 0) {
        ui.confirmDisableIntentId = targetId;
      }
      return;
    }
    case "cancel-disable-guardrail":
      ui.confirmDisableIntentId = "";
      return;
    case "confirm-disable-guardrail":
    case "disable-guardrail": {
      if (intentDbPath === undefined) {
        throw new Error("No intent-db.json configured for this factory.");
      }
      const targetId =
        ui.selectedIntentId || getConfig().guardrails[0]?.id || "";
      if (targetId.length > 0) {
        const handle = await openIntentDatabase(intentDbPath);
        await handle.disableIntent(targetId, "Disabled from Factory Console");
        handle.saveToFile(intentDbPath);
        ui.confirmDisableIntentId = "";
        const reloaded = await reloadGuardrails();
        ui.selectedIntentId = reloaded.guardrails[0]?.id ?? "";
        ui.toast = {
          message: `Disabled guardrail ${targetId}. Toggle "Show Disabled" to restore it anytime.`,
          title: "Guardrail Disabled",
          tone: "ok",
        };
      }
      return;
    }
    case "restore-guardrail": {
      if (intentDbPath === undefined) {
        throw new Error("No intent-db.json configured for this factory.");
      }
      const targetId = ui.selectedIntentId;
      if (targetId.length > 0) {
        const handle = await openIntentDatabase(intentDbPath);
        await handle.restoreIntent(targetId);
        handle.saveToFile(intentDbPath);
        await reloadGuardrails();
        ui.toast = {
          message: `Re-enabled guardrail ${targetId}.`,
          title: "Guardrail Restored",
          tone: "ok",
        };
      }
      return;
    }
    case "set-intent-pol":
      ui.intentPol = String(
        act.pol ?? "all"
      ) as FactoryUiSessionState["intentPol"];
      return;
    case "select-intent":
      ui.selectedIntentId = String(value ?? "");
      return;
    case "reload-config": {
      const reloaded = await reloadConfig();
      ui.toast = {
        message: reloaded.ofsReport.ok
          ? `Reloaded ${reloaded.stages.length} stages, ${reloaded.workers.length} workers, and ${reloaded.guardrails.length} guardrails.`
          : `Reloaded with ${reloaded.ofsReport.violations.length} config violation(s).`,
        title: "Config Reloaded",
        tone: reloaded.ofsReport.ok ? "ok" : "error",
      };
      return;
    }
    case "trigger-automation": {
      const name = String(act.name ?? "");
      if (name.length > 0) {
        const created = await triggerAutomation(name);
        if (!created) {
          ui.toast = {
            message:
              "No eligible repair was queued. Review the latest scout observation for details.",
            title: "Health scout",
            tone: "ok",
          };
          return;
        }
        ui.selectedTaskId = created.id;
        ui.selectedRunIdx = -1;
        ui.activeTab = "runs";
        ui.runFilter = "all";
        ui.toast = {
          message: `Triggered automation "${name}" as ${created.id}.`,
          title: "Automation Started",
          tone: "ok",
        };
      }
      return;
    }
    default:
      return;
  }
};
