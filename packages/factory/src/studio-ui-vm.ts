/**
 * View-model builders for the declarative Lion `@lionlang/ui` Factory Studio
 * (`src/lion/factory-ui.json`).
 */

import type { LiveFactoryTask } from "./factory-orchestrator.ts";
import type { WorkerHarnessKind } from "./runtime-kernel.ts";
import type { StudioBreakScenario, StudioSnapshot } from "./studio-types.ts";

export type FactoryUiTab =
  | "blueprint"
  | "intent"
  | "proofs"
  | "workers"
  | "workbench";

export interface FactoryUiSessionState {
  activeTab: FactoryUiTab;
  customScenario: StudioBreakScenario | null;
  draftGoal: string;
  draftHarness: WorkerHarnessKind;
  draftRecordIntent: boolean;
  draftTitle: string;
  gateFeedback: string;
  gateRecordIntent: boolean;
  intentEnforcedOnly: boolean;
  intentPol: "all" | "must" | "must_not" | "prefer";
  intentSearch: string;
  mutA: string;
  mutB: string;
  mutKind: "add_edge" | "grant_secret" | "remove_edge";
  proofFilter: "all" | "intent" | "kernel" | "ofs";
  scenario: string;
  selectedIntentId: string;
  selectedProofId: string;
  selectedRunIdx: number;
  selectedStage: string;
  selectedTaskId: string;
  selectedWhyKey: string;
  showPromptPreview: boolean;
  toast: {
    readonly message: string;
    readonly title: string;
    readonly tone: "error" | "ok" | "warn";
  } | null;
}

/** Creates initial default UI session state for a Factory Studio instance. */
export const createInitialUiState = (
  snapshot: StudioSnapshot
): FactoryUiSessionState => ({
  activeTab: "workbench",
  customScenario: null,
  draftGoal: "",
  draftHarness: "agy",
  draftRecordIntent: false,
  draftTitle: "",
  gateFeedback: "",
  gateRecordIntent: true,
  intentEnforcedOnly: false,
  intentPol: "all",
  intentSearch: "",
  mutA: "triage",
  mutB: "handoff",
  mutKind: "add_edge",
  proofFilter: "all",
  scenario: "clean",
  selectedIntentId: snapshot.intent?.intents[0]?.id ?? "",
  selectedProofId: "kernel:0",
  selectedRunIdx: -1,
  selectedStage:
    snapshot.ofs.stages[1]?.stage ?? snapshot.ofs.stages[0]?.stage ?? "triage",
  selectedTaskId: "",
  selectedWhyKey:
    Object.keys(snapshot.ofs.whySamples)[0] ?? "reviewerNoGithubToken",
  showPromptPreview: false,
  toast: null,
});

const parseUnifiedDiffLines = (
  diffText: string
): {
  readonly added: readonly string[];
  readonly removed: readonly string[];
} => {
  const added: string[] = [];
  const removed: string[] = [];
  for (const line of diffText.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) {
      added.push(line.slice(1));
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      removed.push(line.slice(1));
    }
  }
  return { added: added.slice(0, 60), removed: removed.slice(0, 60) };
};

export const buildWorkbenchVm = (
  snapshot: StudioSnapshot,
  tasks: readonly LiveFactoryTask[],
  ui: FactoryUiSessionState
) => {
  const sel = tasks.find((t) => t.id === ui.selectedTaskId) ?? tasks[0] ?? null;
  const activeRun =
    sel !== null && sel.stageRuns.length > 0
      ? ((ui.selectedRunIdx >= 0 && ui.selectedRunIdx < sel.stageRuns.length
          ? sel.stageRuns[ui.selectedRunIdx]
          : sel.stageRuns.at(-1)) ?? null)
      : null;
  const diffLines =
    sel === null
      ? { added: [], removed: [] }
      : parseUnifiedDiffLines(sel.gitDiff);
  const pipelineNodes = snapshot.ofs.stages.map((st) => {
    const runs = sel?.stageRuns.filter((r) => r.stage === st.stage) ?? [];
    const last = runs.at(-1);
    const isCur = sel?.stage === st.stage;
    const isGate = isCur && sel?.status === "waiting_gate";
    const isDone = last?.ok === true || sel?.status === "completed";
    return {
      id: st.stage,
      label: st.stage,
      subtitle: isGate
        ? `${st.worker} · HUMAN GATE`
        : isCur && sel?.activeStageRunning
          ? `${st.worker} · running...`
          : isDone
            ? `${st.worker} · passed`
            : st.worker,
      tone: isGate ? "warn" : isDone ? "ok" : isCur ? "accent" : "neutral",
    };
  });
  const pipelineEdges = snapshot.ofs.edges
    .filter((e) => e.to !== "end" && e.from !== e.to)
    .map((e) => ({
      from: e.from,
      label: e.to === "implement" ? "loop" : "",
      to: e.to,
      tone: e.to === "implement" ? "warn" : "neutral",
    }));

  return {
    activeRun:
      activeRun === null
        ? null
        : {
            displayText: ui.showPromptPreview
              ? activeRun.promptPreview
              : activeRun.output || "(streaming worker output...)",
          },
    activeRunSubtitle:
      activeRun === null
        ? "Waiting for first stage run"
        : `worker: ${activeRun.worker} · mode: ${activeRun.executionMode} · harness: ${activeRun.harness} · exit: ${activeRun.exitCode ?? "running"}`,
    draftGoal: ui.draftGoal,
    draftHarness: ui.draftHarness,
    draftRecordIntent: ui.draftRecordIntent,
    draftTitle: ui.draftTitle,
    gateFeedback: ui.gateFeedback,
    gateRecordIntent: ui.gateRecordIntent,
    harnessOptions: [
      {
        label:
          "agy — Antigravity CLI (OFS-derived model, headless stream-json)",
        value: "agy",
      },
      { label: "claude-code — Claude Code CLI", value: "claude-code" },
      { label: "codex — OpenAI Codex CLI", value: "codex" },
    ],
    hasActiveRun: activeRun !== null,
    hasSelected: sel !== null,
    hasTraceReport: sel?.traceReport !== null && sel?.traceReport !== undefined,
    promptToggleLabel: ui.showPromptPreview
      ? "Show Live Output"
      : "Inspect OFS Prompt",
    queueTitle: `Live Task Queue (${tasks.length})`,
    selected:
      sel === null
        ? null
        : {
            diffAdded:
              diffLines.added.length > 0
                ? diffLines.added
                : ["(no added lines yet)"],
            diffRemoved: diffLines.removed,
            diffTitle:
              sel.gitDiff.trim().length > 0
                ? `git diff ${sel.baseSha.slice(0, 8)}..HEAD`
                : "Clean worktree — no file edits yet",
            gateSubtitle: `Stage: ${sel.gate?.stage ?? sel.stage} · Pinned SHA: ${(sel.gate?.requiredSha ?? sel.headSha).slice(0, 12)}`,
            gateTitle: `Human Gate Required: ${sel.gate?.gateName ?? "proof_architecture_signoff"}`,
            gitStatusSummary:
              sel.gitStatus.length > 0
                ? sel.gitStatus
                : sel.worktreePath === null
                  ? "No active worktree"
                  : `Isolated worktree active on ${sel.branch ?? "branch"}`,
            goal: sel.goal,
            hasWorktree: sel.worktreePath !== null,
            kvItems: [
              {
                label: "Status",
                value: sel.activeStageRunning
                  ? `RUNNING (${sel.stage})`
                  : sel.status.toUpperCase(),
              },
              {
                label: "Branch",
                mono: true,
                value: sel.branch ?? "in-memory",
              },
              {
                label: "HEAD SHA",
                mono: true,
                value: sel.headSha.slice(0, 10),
              },
              { label: "WAL Rev", mono: true, value: String(sel.revision) },
            ],
            mergeBadgeText:
              sel.mergedAt === null
                ? sel.mergeAuthorized
                  ? "MERGE AUTHORIZED (canMergeOrDismiss = true)"
                  : "MERGE LOCKED (requires gate approval, clean-context review, and proof/trace)"
                : `MERGED (${sel.mergedSha?.slice(0, 10) ?? ""})`,
            mergedSummary: `Merged branch ${sel.branch ?? ""} at commit ${sel.mergedSha?.slice(0, 12) ?? ""} (${sel.mergedAt ?? ""}).`,
            pipelineEdges,
            pipelineNodes,
            proposedActsJson:
              sel.proposedActs.length > 0
                ? JSON.stringify(sel.proposedActs, null, 2)
                : "// Idle — waiting for human gate or task completed",
            runDisabled:
              sel.activeStageRunning ||
              sel.autoRunning ||
              sel.status === "completed" ||
              sel.status === "waiting_gate",
            runTabs: sel.stageRuns.map((r, idx) => ({
              active: activeRun === r,
              idx,
              label: `${idx + 1}. ${r.stage}${r.ok === null ? " ..." : r.ok ? " ✓" : " ✗"}`,
            })),
            stage: sel.stage,
            stepDisabled: sel.activeStageRunning || sel.status === "completed",
            stopDisabled: !(sel.activeStageRunning || sel.autoRunning),
            title: `${sel.title} (${sel.id})`,
            traceCertView:
              sel.traceReport === null
                ? null
                : {
                    envelopeHash: sel.envelopeHash,
                    matchedActions: sel.traceReport.matchedActions,
                    proved: sel.traceReport.proved,
                    steps: sel.traceReport.steps,
                    valid: sel.traceReport.kernelValid,
                  },
          },
    selectedCanMerge:
      sel?.mergeAuthorized === true &&
      sel.mergedAt === null &&
      sel.branch !== null,
    selectedId: sel?.id ?? "",
    selectedMerged: sel !== null && sel.mergedAt !== null,
    selectedWaitingGate: sel !== null && sel.status === "waiting_gate",
    taskRows: tasks.map((t) => ({
      harness: t.harness,
      id: t.id,
      stage: t.stage,
      status: t.activeStageRunning ? `RUNNING (${t.stage})` : t.status,
      title: t.title,
    })),
  };
};

export const buildBlueprintVm = (
  snapshot: StudioSnapshot,
  ui: FactoryUiSessionState
) => {
  const activeSc =
    ui.scenario === "clean"
      ? null
      : ui.scenario === "custom"
        ? ui.customScenario
        : (snapshot.ofs.breakScenarios[ui.scenario] ?? null);
  const obs = activeSc?.obligations ?? snapshot.ofs.report.obligations;
  const brokenNodes = new Set<string>();
  for (const v of activeSc?.violations ?? []) {
    brokenNodes.add(v.subject === "implementer" ? "implement" : v.subject);
    if (v.detail.length > 0) {
      brokenNodes.add(v.detail);
    }
  }
  const st =
    snapshot.ofs.stages.find((s) => s.stage === ui.selectedStage) ??
    snapshot.ofs.stages[0];
  const wName = st?.worker ?? "";
  const m = snapshot.ofs.effModels.find((x) => x.w === wName)?.m ?? "—";
  const r = snapshot.ofs.effRunners.find((x) => x.w === wName)?.r ?? "—";
  const secs = snapshot.ofs.effSecrets
    .filter((x) => x.w === wName)
    .map((x) => x.s);
  const skills = snapshot.ofs.effSkills
    .filter((x) => x.w === wName)
    .map((x) => `${x.skill} (${x.origin})`);
  const domBy = snapshot.ofs.dominators
    .filter((d) => d.node === st?.stage)
    .map((d) => d.dom);
  const gateStages = new Set(snapshot.ofs.gates.map((g) => g.stage));

  const scenarios = [
    {
      active: ui.scenario === "clean",
      id: "clean",
      label: "Verified Clean (8/8)",
      ok: true,
    },
    ...Object.values(snapshot.ofs.breakScenarios).map((s) => ({
      active: ui.scenario === s.id,
      id: s.id,
      label: s.label,
      ok: s.ok,
    })),
    ...(ui.customScenario === null
      ? []
      : [
          {
            active: ui.scenario === "custom",
            id: "custom",
            label: ui.customScenario.label,
            ok: ui.customScenario.ok,
          },
        ]),
  ];

  const deltaAdded = (activeSc?.deltaEntries ?? [])
    .filter((d) => d.weight > 0)
    .map(
      (d) =>
        `${d.relation}(${d.tuple.map((x) => JSON.stringify(x)).join(", ")})`
    );
  const deltaRemoved = (activeSc?.deltaEntries ?? [])
    .filter((d) => d.weight < 0)
    .map(
      (d) =>
        `${d.relation}(${d.tuple.map((x) => JSON.stringify(x)).join(", ")})`
    );
  const firstWhy =
    activeSc?.deltaEntries.find((d) => d.why !== undefined)?.why ?? null;

  return {
    dagTitle:
      activeSc?.description ??
      "Blueprint DAG (factory/factory.yaml) — click a stage to inspect OFS §4 resolution",
    deltaAdded:
      deltaAdded.length > 0 ? deltaAdded : ["0 violations (baseline clean)"],
    deltaRemoved,
    deltaTitle:
      activeSc === null
        ? "Semantic Blast Radius (zsetDelta)"
        : `zsetDelta Blast Radius (${activeSc.violations.length} violation(s))`,
    deltaWhy: firstWhy,
    edges: [
      ...snapshot.ofs.edges
        .filter((e) => e.from !== e.to)
        .map((e) => ({
          from: e.from,
          label: e.to === "implement" ? "loop" : "",
          to: e.to,
          tone:
            ui.scenario === "infiniteLoop" &&
            e.from === "verify" &&
            e.to === "handoff"
              ? "error"
              : e.to === "implement"
                ? "warn"
                : "neutral",
        })),
      ...(ui.scenario === "bypassSpecGate"
        ? [{ from: "triage", label: "BYPASS", to: "implement", tone: "error" }]
        : []),
    ],
    hasDeltaWhy: firstWhy !== null,
    mutA: ui.mutA,
    mutB: ui.mutB,
    mutKind: ui.mutKind,
    nodes: [
      ...snapshot.ofs.stages.map((s) => ({
        id: s.stage,
        label: gateStages.has(s.stage) ? `${s.stage} [GATE]` : s.stage,
        subtitle: s.worker,
        tone: brokenNodes.has(s.stage)
          ? "error"
          : gateStages.has(s.stage)
            ? "warn"
            : "ok",
      })),
      { id: "end", label: "end", subtitle: "terminal", tone: "neutral" },
    ],
    obligationRows: obs.map((o) => ({
      name: o.name,
      nonVacuous: o.vacuous ? "VACUOUS" : "non-vacuous",
      status: o.valid ? "PROVED" : "BROKEN",
    })),
    obligationTitle: `OFS Formal Proof Obligations (${obs.filter((o) => o.valid && !o.vacuous).length}/${obs.length} proved)`,
    scenarios,
    selectedStage: st?.stage ?? "triage",
    stageKv: [
      { label: "Worker", mono: true, value: wName },
      { label: "Prompt", mono: true, value: st?.promptFile ?? "—" },
      { label: "OFS Derived Model", mono: true, value: m },
      { label: "Runner", mono: true, value: r },
      {
        label: "Effective Secrets",
        value: secs.length > 0 ? secs.join(", ") : "0 secrets (cleared)",
      },
      { label: "Effective Skills", value: skills.join(", ") || "—" },
      { label: "Dominated By", mono: true, value: domBy.join(", ") || "entry" },
      {
        label: "CALM Points",
        mono: true,
        value: `${snapshot.ofs.report.calmSummary.confluentCount} confluent / ${snapshot.ofs.report.calmSummary.coordinatedCount} coord`,
      },
    ],
    stageSubtitle: "Derived by packages/factory/src/lion/ofs-rules.json",
    stageTitle: `Stage Inspector: ${st?.stage ?? "—"}`,
  };
};
