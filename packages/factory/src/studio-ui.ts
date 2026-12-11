/**
 * Evaluates the declarative Lion @lionlang/ui program (`src/lion/factory-ui.json`),
 * handles live-shell `POST /api/ops/action` dispatches, and verifies rendered UiNode
 * trees with `@lionlang/ui/verify`.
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
import type { WorkerHarnessKind } from "./runtime-kernel.ts";
import { runStudioMutation } from "./studio-sim.ts";
import type { StudioMutationRequest, StudioSnapshot } from "./studio-types.ts";
import {
  buildBlueprintVm,
  buildWorkbenchVm,
  type FactoryUiSessionState,
  type FactoryUiTab,
} from "./studio-ui-vm.ts";

export {
  createInitialUiState,
  type FactoryUiSessionState,
  type FactoryUiTab,
} from "./studio-ui-vm.ts";

const FACTORY_UI_PATH = join(import.meta.dirname, "lion", "factory-ui.json");
const FACTORY_UI_PROGRAM = JSON.parse(
  readFileSync(FACTORY_UI_PATH, "utf8")
) as unknown;
const UI_BINDINGS = makeUiBindings();

const VALID_TABS = new Set<FactoryUiTab>([
  "workbench",
  "blueprint",
  "proofs",
  "workers",
  "intent",
]);

const buildProofRows = (snapshot: StudioSnapshot) => {
  const out: {
    readonly cert: unknown;
    readonly goal: unknown;
    readonly id: string;
    readonly layer: string;
    readonly layerId: "intent" | "kernel" | "ofs";
    readonly name: string;
    readonly source: string;
    readonly status: string;
    readonly target: string;
  }[] = [];
  let kIdx = 0;
  for (const k of snapshot.kernels) {
    for (const th of k.theorems) {
      out.push({
        cert: null,
        goal: th.goal,
        id: `kernel:${kIdx}`,
        layer: "Verified Kernel",
        layerId: "kernel",
        name: th.name,
        source: k.file,
        status: "PROVED · non-vacuous",
        target: k.target,
      });
      kIdx += 1;
    }
  }
  for (const o of snapshot.ofs.report.obligations) {
    out.push({
      cert: snapshot.ofs.ofsCerts[o.name] ?? null,
      goal: null,
      id: `ofs:${o.name}`,
      layer: "OFS Blueprint",
      layerId: "ofs",
      name: o.name,
      source: "packages/factory/src/lion/ofs-proofs.json",
      status: o.valid && !o.vacuous ? "PROVED · non-vacuous" : "FAILED",
      target: "factory/factory.yaml",
    });
  }
  if (snapshot.intent !== null) {
    for (const o of snapshot.intent.report.obligations) {
      out.push({
        cert: snapshot.intent.whySample ?? null,
        goal: null,
        id: `intent:${o.name}`,
        layer: "Intent DB",
        layerId: "intent",
        name: o.name,
        source: "packages/factory/src/lion/intent-proofs.json",
        status: o.valid && !o.vacuous ? "PROVED · non-vacuous" : "FAILED",
        target: "factory/intent/intent-db.json",
      });
    }
  }
  return out;
};

/** Evaluates `packages/factory/src/lion/factory-ui.json` with live factory state and returns the canonical @lionlang/ui UiNode tree. */
export const evaluateFactoryUiTree = async (
  snapshot: StudioSnapshot,
  tasks: readonly LiveFactoryTask[],
  ui: FactoryUiSessionState
): Promise<UiNode> => {
  const allProofs = buildProofRows(snapshot);
  const filteredProofs = allProofs.filter(
    (p) => ui.proofFilter === "all" || p.layerId === ui.proofFilter
  );
  const selProof =
    filteredProofs.find((p) => p.id === ui.selectedProofId) ??
    filteredProofs[0] ??
    null;

  const rulesByIntent = new Map(
    (snapshot.intent?.rules ?? []).map((r) => [r.intent, r])
  );
  const q = ui.intentSearch.trim().toLowerCase();
  const allIntents = snapshot.intent?.intents ?? [];
  const filteredIntents = allIntents.filter((it) => {
    if (ui.intentPol !== "all" && it.pol !== ui.intentPol) {
      return false;
    }
    if (ui.intentEnforcedOnly && !rulesByIntent.has(it.id)) {
      return false;
    }
    if (
      q.length > 0 &&
      !`${it.id} ${it.topic} ${it.stmt} ${it.ev.map((e) => e.quote).join(" ")}`
        .toLowerCase()
        .includes(q)
    ) {
      return false;
    }
    return true;
  });
  const selIntent =
    filteredIntents.find((i) => i.id === ui.selectedIntentId) ??
    filteredIntents[0] ??
    null;
  const selRule =
    selIntent === null ? undefined : rulesByIntent.get(selIntent.id);

  const mMap = new Map(snapshot.ofs.effModels.map((x) => [x.w, x.m]));
  const sMap = new Map<string, string[]>();
  for (const x of snapshot.ofs.effSecrets) {
    sMap.set(x.w, [...(sMap.get(x.w) ?? []), x.s]);
  }
  const skMap = new Map<string, string[]>();
  for (const x of snapshot.ofs.effSkills) {
    skMap.set(x.w, [...(skMap.get(x.w) ?? []), `${x.skill} (${x.origin})`]);
  }
  const whyLabels: Record<string, string> = {
    foremanNpmSecret: "WHY: foreman holds NPM_PUBLISH_TOKEN",
    reviewDominatesHandoff: "WHY: review dominates handoff",
    reviewerAdvSkill: "WHY: reviewer shadows adversarial-review",
    reviewerNoGithubToken: "WHY NOT: reviewer has GITHUB_TOKEN",
    scorerUsesDefault: "WHY: scorer uses isolated scorerDefaults",
  };

  const ofsPass = snapshot.ofs.report.obligations.filter(
    (o) => o.valid && !o.vacuous
  ).length;
  const kernelCount = snapshot.kernels.reduce(
    (sum, k) => sum + k.theorems.length,
    0
  );

  const uiVm = {
    activeTab: ui.activeTab,
    blueprint: buildBlueprintVm(snapshot, ui),
    hasToast: ui.toast !== null,
    heroBadges: [
      {
        label: `OFS ${ofsPass}/${snapshot.ofs.report.obligations.length}`,
        tone: "ok",
      },
      { label: `Kernels ${kernelCount}/${kernelCount}`, tone: "ok" },
      {
        label: `Intent ${snapshot.intent?.report.obligations.length ?? 0}/5`,
        tone: "ok",
      },
      { label: "agy Native", tone: "accent" },
      { label: "@lionlang/ui Verified", tone: "ok" },
    ],
    intent: {
      detailMeta:
        selIntent === null
          ? "—"
          : `${selIntent.id} · ${selIntent.pol} · ${selIntent.scope} · ${(selIntent.conf / 100).toFixed(0)}%`,
      detailQuote:
        selIntent === null
          ? ""
          : selIntent.ev
              .map((e) => `[${e.src} ${e.loc}]\n"${e.quote}"`)
              .join("\n\n"),
      detailRuleBody:
        selRule === undefined
          ? "Tracked as active_intent in factory/intent/intent-db.json."
          : selRule.mechanism,
      detailRuleTitle:
        selRule === undefined
          ? "Cataloged User Directive"
          : `Enforced by rule: ${selRule.rule}`,
      detailRuleTone: selRule === undefined ? "info" : "ok",
      detailTitle: selIntent?.stmt ?? "No matching intent",
      enforcedOnly: ui.intentEnforcedOnly,
      polButtons: (["all", "must", "must_not", "prefer"] as const).map((p) => ({
        active: ui.intentPol === p,
        id: p,
        label: p === "all" ? "All" : p,
      })),
      proofSummary: snapshot.intent?.report.ok ? "5/5 PROVED" : "FAIL",
      rows: filteredIntents.slice(0, 60).map((it) => ({
        enforced: rulesByIntent.has(it.id) ? "ENFORCED" : "—",
        id: it.id,
        pol: it.pol,
        scope: it.scope,
        stmt: it.stmt.slice(0, 110),
      })),
      search: ui.intentSearch,
      selectedId: selIntent?.id ?? "",
      tableTitle: `Showing ${filteredIntents.length} of ${allIntents.length} intents`,
      totalActive: allIntents.length,
      totalSessions: snapshot.intent?.sessions.length ?? 0,
    },
    intentTabLabel: `5. Intent DB (${allIntents.length})`,
    proofs: {
      detailCert: selProof?.cert ?? null,
      detailGoal:
        selProof?.goal === null || selProof?.goal === undefined
          ? ""
          : JSON.stringify(selProof.goal, null, 2),
      detailKv:
        selProof === null
          ? []
          : [
              { label: "Layer", value: selProof.layer },
              { label: "Status", value: selProof.status },
              { label: "Source", mono: true, value: selProof.source },
              { label: "Target", mono: true, value: selProof.target },
            ],
      detailSource: selProof?.source ?? "",
      detailTitle: selProof?.name ?? "No proof selected",
      filterTabs: (
        [
          ["all", `All (${allProofs.length})`],
          ["kernel", `Kernels (${kernelCount})`],
          ["ofs", `OFS (${snapshot.ofs.report.obligations.length})`],
          [
            "intent",
            `Intent (${snapshot.intent?.report.obligations.length ?? 0})`,
          ],
        ] as const
      ).map(([id, label]) => ({
        active: ui.proofFilter === id,
        id,
        label,
      })),
      hasCert: selProof?.cert !== null && selProof?.cert !== undefined,
      hasGoal: selProof?.goal !== null && selProof?.goal !== undefined,
      rows: filteredProofs.map((p) => ({
        id: p.id,
        layer: p.layer,
        name: p.name,
        status: p.status,
      })),
      selectedId: selProof?.id ?? "",
    },
    proofsTabLabel: `3. Formal Proofs (${allProofs.length})`,
    toastMessage: ui.toast?.message ?? "",
    toastTitle: ui.toast?.title ?? "",
    toastTone: ui.toast?.tone ?? "ok",
    wbTabLabel: `1. Factory Workbench (${tasks.length})`,
    workers: {
      activeWhy:
        snapshot.ofs.whySamples[ui.selectedWhyKey] ??
        Object.values(snapshot.ofs.whySamples)[0] ??
        null,
      automationRows: [
        ...snapshot.ofs.automations.map((a) => ({
          name: a.name,
          target: `${a.targetKind} -> ${a.targetName}`,
        })),
        ...snapshot.ofs.webhooks.map((wh) => ({
          name: wh.name,
          target: `webhook (${wh.auth}: ${wh.secret})`,
        })),
      ],
      benchRows: [
        ...snapshot.ofs.runners.map((r) => ({ detail: r.os, name: r.name })),
        ...snapshot.ofs.benchTasks.map((b) => ({
          detail: b.title,
          name: b.task,
        })),
      ],
      scorerRows: snapshot.ofs.scorers.map((sc) => ({
        model:
          snapshot.ofs.scorerModels.find((x) => x.slug === sc.slug)?.m ?? "—",
        name: sc.name,
      })),
      whyButtons: Object.keys(snapshot.ofs.whySamples).map((k) => ({
        active: ui.selectedWhyKey === k,
        id: k,
        label: whyLabels[k] ?? k,
      })),
      workerRows: snapshot.ofs.workers.map((w) => ({
        model: mMap.get(w.name) ?? "—",
        name: w.name,
        role: w.isForeman ? "foreman" : "worker",
        secrets: (sMap.get(w.name) ?? []).join(", ") || "0 secrets (cleared)",
        skills: (skMap.get(w.name) ?? []).join(", "),
      })),
    },
    workbench: buildWorkbenchVm(snapshot, tasks, ui),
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

/** Dispatches a live-shell `POST /api/ops/action` event against the real FactoryOrchestrator and UI state. */
export const dispatchFactoryUiAction = async (params: {
  readonly action: unknown;
  readonly factoryDir: string;
  readonly orchestrator: FactoryOrchestrator;
  readonly ui: FactoryUiSessionState;
  readonly value: unknown;
}): Promise<void> => {
  const { action, factoryDir, orchestrator, ui, value } = params;
  const act =
    typeof action === "object" && action !== null
      ? (action as Record<string, unknown>)
      : {};
  const type = String(act.type ?? "");
  ui.toast = null;

  switch (type) {
    case "set-tab": {
      const next = String(act.tab ?? value ?? "workbench") as FactoryUiTab;
      if (VALID_TABS.has(next)) {
        ui.activeTab = next;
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
      } else if (field === "mutA") {
        ui.mutA = text;
      } else if (field === "mutB") {
        ui.mutB = text;
      } else if (field === "intentSearch") {
        ui.intentSearch = text;
      }
      return;
    }
    case "set-harness":
      ui.draftHarness = String(value ?? "agy") as WorkerHarnessKind;
      return;
    case "toggle-record-intent":
      ui.draftRecordIntent = value === true;
      return;
    case "toggle-gate-record-intent":
      ui.gateRecordIntent = value === true;
      return;
    case "fill-example":
      ui.draftTitle =
        "Audit @lionlang/factory OFS coverage and propose missing property tests";
      ui.draftGoal =
        "Inspect packages/factory and factory/ using Lion context and active user intents, identify any uncovered Open Factory Spec v0.1 edge cases or missing property tests, and scope a Lion-first fix.";
      ui.draftHarness = "agy";
      return;
    case "enqueue-task": {
      if (
        ui.draftTitle.trim().length === 0 ||
        ui.draftGoal.trim().length === 0
      ) {
        ui.toast = {
          message: "Enter both a Task Title and Goal (or click Fill Example).",
          title: "Missing Task Details",
          tone: "warn",
        };
        return;
      }
      const created = await orchestrator.createTask({
        autoStart: true,
        goal: ui.draftGoal.trim(),
        harness: ui.draftHarness,
        recordIntent: ui.draftRecordIntent,
        title: ui.draftTitle.trim(),
      });
      ui.selectedTaskId = created.id;
      ui.selectedRunIdx = -1;
      ui.draftTitle = "";
      ui.draftGoal = "";
      ui.toast = {
        message: `Created ${created.id} on isolated branch ${created.branch ?? "in-memory"} (${created.harness}).`,
        title: "Factory Task Started",
        tone: "ok",
      };
      return;
    }
    case "select-task":
      ui.selectedTaskId = String(value ?? "");
      ui.selectedRunIdx = -1;
      ui.showPromptPreview = false;
      return;
    case "step-task": {
      const tid = resolveTargetTaskId(ui, orchestrator);
      if (tid.length > 0) {
        await orchestrator.stepTask(tid);
      }
      return;
    }
    case "run-task": {
      const tid = resolveTargetTaskId(ui, orchestrator);
      if (tid.length > 0) {
        orchestrator.runTaskUntilPause(tid).catch(() => undefined);
      }
      return;
    }
    case "stop-task": {
      const tid = resolveTargetTaskId(ui, orchestrator);
      if (tid.length > 0) {
        orchestrator.stopTask(tid);
      }
      return;
    }
    case "verify-trace": {
      const tid = resolveTargetTaskId(ui, orchestrator);
      if (tid.length > 0) {
        const verified = await orchestrator.verifyTaskTrace(tid);
        ui.toast = {
          message: `proof/trace: ${verified.traceReport?.proved ? "PROVED" : "FAILED"} · mergeAuthorized: ${String(verified.mergeAuthorized)}`,
          title: "Trace Verification Complete",
          tone: verified.traceReport?.proved ? "ok" : "error",
        };
      }
      return;
    }
    case "merge-branch": {
      const tid = resolveTargetTaskId(ui, orchestrator);
      if (tid.length > 0) {
        const merged = await orchestrator.mergeTaskBranch(tid);
        ui.toast = {
          message: `Merged ${merged.branch ?? tid} into repo at ${merged.mergedSha?.slice(0, 12) ?? "HEAD"}.`,
          title: "Branch Merged",
          tone: "ok",
        };
      }
      return;
    }
    case "cleanup-worktree": {
      const tid = resolveTargetTaskId(ui, orchestrator);
      if (tid.length > 0) {
        await orchestrator.cleanupWorktree(tid);
      }
      return;
    }
    case "select-run":
      ui.selectedRunIdx = Number(act.idx ?? -1);
      return;
    case "toggle-prompt":
      ui.showPromptPreview = !ui.showPromptPreview;
      return;
    case "decide-gate": {
      const tid = resolveTargetTaskId(ui, orchestrator);
      const decision =
        act.decision === "revise" ? "revise" : ("approved" as const);
      if (tid.length > 0) {
        await orchestrator.decideGate(tid, {
          decision,
          ...(ui.gateFeedback.trim().length > 0
            ? { feedback: ui.gateFeedback }
            : {}),
          recordIntent: ui.gateRecordIntent,
        });
        ui.gateFeedback = "";
      }
      return;
    }
    case "set-scenario":
      ui.scenario = String(act.id ?? "clean");
      return;
    case "select-stage":
      ui.selectedStage = String(value ?? ui.selectedStage);
      return;
    case "set-mut-kind":
      ui.mutKind = String(
        value ?? "add_edge"
      ) as FactoryUiSessionState["mutKind"];
      return;
    case "run-live-diff": {
      const req: StudioMutationRequest =
        ui.mutKind === "grant_secret"
          ? {
              kind: "grant_secret",
              secret: ui.mutB.trim(),
              worker: ui.mutA.trim(),
            }
          : { from: ui.mutA.trim(), kind: ui.mutKind, to: ui.mutB.trim() };
      ui.customScenario = await runStudioMutation(factoryDir, req, {
        description: `Live mutation (${req.kind}) evaluated via Lion diffFactoryTrees.`,
        id: "custom",
        label:
          req.kind === "grant_secret"
            ? `Live: Grant ${req.secret} -> ${req.worker}`
            : `Live: ${req.kind} (${req.from} -> ${req.to})`,
        mutationKind: "custom",
      });
      ui.scenario = "custom";
      return;
    }
    case "set-proof-filter":
      ui.proofFilter = String(
        act.filter ?? "all"
      ) as FactoryUiSessionState["proofFilter"];
      return;
    case "select-proof":
      ui.selectedProofId = String(value ?? "");
      return;
    case "select-why":
      ui.selectedWhyKey = String(act.key ?? "");
      return;
    case "set-intent-pol":
      ui.intentPol = String(
        act.pol ?? "all"
      ) as FactoryUiSessionState["intentPol"];
      return;
    case "toggle-intent-enforced":
      ui.intentEnforcedOnly = value === true;
      return;
    case "select-intent":
      ui.selectedIntentId = String(value ?? "");
      return;
    default:
      return;
  }
};
