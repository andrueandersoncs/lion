/**
 * Operational view-model builders for the 3-tab Lion `@lionlang/ui` Factory console
 * (`Runs`, `Guardrails`, `Factory`).
 */

import type { LiveFactoryTask } from "./factory-orchestrator.ts";
import type { IntentPolarity, IntentScope } from "./intent-kernel.ts";
import type { FactoryConfigSnapshot } from "./studio-types.ts";

export type FactoryUiTab = "factory" | "guardrails" | "runs";
export type RunQueueFilter = "active" | "all" | "done" | "gate" | "merge";

export interface FactoryUiSessionState {
  activeTab: FactoryUiTab;
  draftGoal: string;
  draftGuardrailPolarity: IntentPolarity;
  draftGuardrailScope: IntentScope;
  draftGuardrailStatement: string;
  draftRecordIntent: boolean;
  draftTitle: string;
  gateFeedback: string;
  gateRecordIntent: boolean;
  intentPol: "all" | "must" | "must_not" | "prefer";
  intentSearch: string;
  runFilter: RunQueueFilter;
  selectedIntentId: string;
  selectedRunIdx: number;
  selectedTaskId: string;
  showPromptPreview: boolean;
  toast: {
    readonly message: string;
    readonly title: string;
    readonly tone: "error" | "ok" | "warn";
  } | null;
}

/** Creates initial default UI session state for the Factory console. */
export const createInitialUiState = (
  config: FactoryConfigSnapshot
): FactoryUiSessionState => ({
  activeTab: "runs",
  draftGoal: "",
  draftGuardrailPolarity: "must",
  draftGuardrailScope: "factory",
  draftGuardrailStatement: "",
  draftRecordIntent: false,
  draftTitle: "",
  gateFeedback: "",
  gateRecordIntent: true,
  intentPol: "all",
  intentSearch: "",
  runFilter: "all",
  selectedIntentId: config.guardrails[0]?.id ?? "",
  selectedRunIdx: -1,
  selectedTaskId: "",
  showPromptPreview: false,
  toast: null,
});

const formatTokens = (tokens: number): string =>
  tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k tok` : `${tokens} tok`;

const formatDuration = (ms: number): string => {
  const secs = Math.max(0, Math.round(ms / 1000));
  if (secs < 60) {
    return `${secs}s`;
  }
  const mins = Math.floor(secs / 60);
  return `${mins}m ${secs % 60}s`;
};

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
  return { added: added.slice(0, 80), removed: removed.slice(0, 80) };
};

const matchesRunFilter = (
  t: LiveFactoryTask,
  filter: RunQueueFilter
): boolean => {
  switch (filter) {
    case "active":
      return t.status === "running" || t.activeStageRunning;
    case "gate":
      return t.status === "waiting_gate";
    case "merge":
      return t.mergeAuthorized && t.mergedAt === null;
    case "done":
      return t.status === "completed" || t.mergedAt !== null;
    default:
      return true;
  }
};

export const buildRunsVm = (
  config: FactoryConfigSnapshot,
  tasks: readonly LiveFactoryTask[],
  ui: FactoryUiSessionState
) => {
  const filteredTasks = tasks.filter((t) => matchesRunFilter(t, ui.runFilter));
  const sel =
    filteredTasks.find((t) => t.id === ui.selectedTaskId) ??
    tasks.find((t) => t.id === ui.selectedTaskId) ??
    filteredTasks[0] ??
    tasks[0] ??
    null;

  const activeRun =
    sel !== null && sel.stageRuns.length > 0
      ? ((ui.selectedRunIdx >= 0 && ui.selectedRunIdx < sel.stageRuns.length
          ? sel.stageRuns[ui.selectedRunIdx]
          : sel.stageRuns.at(-1)) ?? null)
      : null;

  const totalTokens =
    sel?.stageRuns.reduce((sum, r) => sum + (r.totalTokens ?? 0), 0) ?? 0;
  const totalDurationMs =
    sel?.stageRuns.reduce((sum, r) => sum + (r.durationMs ?? 0), 0) ?? 0;
  const usageLabel =
    totalTokens > 0 || totalDurationMs > 0
      ? `${formatTokens(totalTokens)} · ${formatDuration(totalDurationMs)}`
      : "—";

  const diffLines =
    sel === null
      ? { added: [], removed: [] }
      : parseUnifiedDiffLines(sel.gitDiff);
  const hasDiff =
    sel !== null &&
    (diffLines.added.length > 0 ||
      diffLines.removed.length > 0 ||
      sel.gitStatus.length > 0);

  const stagePills = config.stages.map((st) => {
    const runs = sel?.stageRuns.filter((r) => r.stage === st.stage) ?? [];
    const last = runs.at(-1);
    const isCur = sel?.stage === st.stage;
    const isGate = isCur && sel?.status === "waiting_gate";
    const isDone = last?.ok === true || sel?.status === "completed";
    const isFail = last?.ok === false && !sel?.activeStageRunning;
    return {
      id: st.stage,
      label: isGate
        ? `${st.stage} · GATE`
        : isCur && sel?.activeStageRunning
          ? `${st.stage} ...`
          : isDone
            ? `${st.stage} ✓`
            : isFail
              ? `${st.stage} ✗`
              : st.stage,
      tone: isGate
        ? "warn"
        : isFail
          ? "error"
          : isDone
            ? "ok"
            : isCur
              ? "accent"
              : "neutral",
    };
  });

  const runTokensText =
    activeRun?.totalTokens === undefined
      ? ""
      : ` · ${formatTokens(activeRun.totalTokens)}`;
  const runDurText =
    activeRun?.durationMs === undefined
      ? ""
      : ` · ${formatDuration(activeRun.durationMs)}`;

  return {
    activeRun:
      activeRun === null
        ? null
        : {
            displayText: ui.showPromptPreview
              ? activeRun.promptPreview
              : activeRun.output || "(streaming Antigravity ACP output...)",
          },
    activeRunSubtitle:
      activeRun === null
        ? "Waiting for first stage run"
        : `${activeRun.worker} · ${activeRun.modelId ?? "default"}${runTokensText}${runDurText} · ${activeRun.stopReason ?? "running"}`,
    draftGoal: ui.draftGoal,
    draftRecordIntent: ui.draftRecordIntent,
    draftTitle: ui.draftTitle,
    filterButtons: (
      [
        ["all", `All (${tasks.length})`],
        [
          "active",
          `Running (${tasks.filter((t) => matchesRunFilter(t, "active")).length})`,
        ],
        [
          "gate",
          `Needs Approval (${tasks.filter((t) => matchesRunFilter(t, "gate")).length})`,
        ],
        [
          "merge",
          `Ready (${tasks.filter((t) => matchesRunFilter(t, "merge")).length})`,
        ],
        [
          "done",
          `Done (${tasks.filter((t) => matchesRunFilter(t, "done")).length})`,
        ],
      ] as const
    ).map(([id, label]) => ({
      active: ui.runFilter === id,
      id,
      label,
    })),
    gateFeedback: ui.gateFeedback,
    gateRecordIntent: ui.gateRecordIntent,
    hasActiveRun: activeRun !== null,
    hasSelected: sel !== null,
    promptToggleLabel: ui.showPromptPreview ? "Show Output" : "Inspect Prompt",
    queueTitle: `Queue (${filteredTasks.length})`,
    selected:
      sel === null
        ? null
        : {
            diffAdded:
              diffLines.added.length > 0
                ? diffLines.added
                : ["(untracked or clean worktree)"],
            diffRemoved: diffLines.removed,
            diffTitle: `git diff ${sel.baseSha.slice(0, 8)}..HEAD`,
            gateSubtitle: `Stage: ${sel.gate?.stage ?? sel.stage} · SHA: ${(sel.gate?.requiredSha ?? sel.headSha).slice(0, 10)}`,
            gateTitle: `Approval Gate: ${sel.gate?.gateName ?? "proof_architecture_signoff"}`,
            gitStatusSummary:
              sel.gitStatus.length > 0
                ? sel.gitStatus
                : `Branch ${sel.branch ?? "local"}`,
            goal: sel.goal,
            kvItems: [
              {
                label: "Status",
                value: sel.activeStageRunning
                  ? `RUNNING (${sel.stage})`
                  : sel.mergedAt === null
                    ? sel.status.toUpperCase()
                    : "MERGED",
              },
              { label: "Branch", mono: true, value: sel.branch ?? "local" },
              { label: "HEAD", mono: true, value: sel.headSha.slice(0, 10) },
              { label: "Usage", mono: true, value: usageLabel },
            ],
            mergedSummary: `Merged ${sel.branch ?? ""} at ${sel.mergedSha?.slice(0, 10) ?? ""} (${sel.mergedAt ?? ""}).`,
            runTabs: sel.stageRuns.map((r, idx) => ({
              active: activeRun === r,
              idx,
              label: `${idx + 1}. ${r.stage}${r.ok === null ? " ..." : r.ok ? " ✓" : " ✗"}`,
            })),
            stagePills,
            title: `${sel.title} (${sel.id})`,
          },
    selectedCanMerge:
      sel?.mergeAuthorized === true &&
      sel.mergedAt === null &&
      sel.branch !== null,
    selectedCanRetry:
      sel !== null &&
      !sel.activeStageRunning &&
      !sel.autoRunning &&
      sel.status !== "completed" &&
      sel.status !== "waiting_gate",
    selectedHasDiff: hasDiff,
    selectedId: sel?.id ?? "",
    selectedMerged: sel !== null && sel.mergedAt !== null,
    selectedRunning:
      sel !== null && (sel.activeStageRunning || sel.autoRunning),
    selectedWaitingGate: sel !== null && sel.status === "waiting_gate",
    taskRows: filteredTasks.map((t) => ({
      id: t.id,
      stage: t.stage,
      status: t.activeStageRunning
        ? "running"
        : t.mergedAt === null
          ? t.mergeAuthorized
            ? "ready to merge"
            : t.status
          : "merged",
      title: t.title,
    })),
  };
};

export const buildGuardrailsVm = (
  config: FactoryConfigSnapshot,
  ui: FactoryUiSessionState
) => {
  const q = ui.intentSearch.trim().toLowerCase();
  const filtered = config.guardrails.filter((g) => {
    if (ui.intentPol !== "all" && g.polarity !== ui.intentPol) {
      return false;
    }
    if (
      q.length > 0 &&
      !`${g.topic} ${g.scope} ${g.statement} ${g.evidence.map((e) => e.quote).join(" ")}`
        .toLowerCase()
        .includes(q)
    ) {
      return false;
    }
    return true;
  });
  const sel =
    filtered.find((g) => g.id === ui.selectedIntentId) ?? filtered[0] ?? null;

  return {
    detailMeta:
      sel === null ? "—" : `${sel.polarity} · ${sel.scope} · ${sel.topic}`,
    detailQuote:
      sel === null
        ? ""
        : sel.evidence
            .map((e) => `[${e.src} · ${e.loc}]\n"${e.quote}"`)
            .join("\n\n") || "(operator guardrail)",
    detailRuleBody:
      sel?.enforcedMechanism ??
      "Active directive injected into factory worker prompts.",
    detailRuleTitle:
      sel?.enforcedRule === null || sel?.enforcedRule === undefined
        ? "Active Prompt Guardrail"
        : `Enforced by rule: ${sel.enforcedRule}`,
    detailRuleTone: sel?.enforcedRule ? "ok" : "info",
    detailTitle: sel?.statement ?? "No guardrail selected",
    draftPolarity: ui.draftGuardrailPolarity,
    draftScope: ui.draftGuardrailScope,
    draftStatement: ui.draftGuardrailStatement,
    hasSelected: sel !== null,
    polButtons: (["all", "must", "must_not", "prefer"] as const).map((p) => ({
      active: ui.intentPol === p,
      id: p,
      label: p === "all" ? "All" : p,
    })),
    rows: filtered.map((g) => ({
      enforced: g.enforcedRule === null ? "prompt" : "enforced",
      id: g.id,
      pol: g.polarity,
      scope: g.scope,
      stmt: g.statement.slice(0, 100),
    })),
    search: ui.intentSearch,
    selectedId: sel?.id ?? "",
    tableTitle: `Active Guardrails (${filtered.length}/${config.guardrails.length})`,
  };
};

export const buildFactoryVm = (config: FactoryConfigSnapshot) => {
  const ofsOk = config.ofsReport.ok;
  const intentOk = config.intentReport?.ok ?? true;
  const allOk = ofsOk && intentOk;
  const violationsText =
    config.ofsReport.violations.length > 0
      ? config.ofsReport.violations
          .map((v) => `${v.code} (${v.subject}): ${v.detail}`)
          .join(" · ")
      : "All pipeline, secret-isolation, dominator, and guardrail checks passed.";

  return {
    automations: config.automations.map((a) => ({
      displayName: a.displayName,
      name: a.name,
      triggerSummary: a.triggerSummary,
    })),
    configSubtitle: `${config.factoryDir} · Loaded ${config.loadedAt.slice(11, 19)} UTC`,
    configTitle: `Factory Configuration (${config.factoryName})`,
    healthBody: violationsText,
    healthTitle: allOk
      ? `Config Valid (${config.ofsReport.obligations.length} checks passing)`
      : `Config Invalid (${config.ofsReport.violations.length} violation(s))`,
    healthTone: allOk ? "ok" : "error",
    stageRows: config.stages.map((s) => ({
      gate: s.requiresGate ? s.gateName : "—",
      next: s.nextStages.join(", ") || "end",
      stage: s.stage,
      worker: s.worker,
    })),
    webhookRows: config.webhooks.map((w) => ({
      auth: w.signatureScheme || w.authMode,
      endpoint: `POST /api/webhooks/${w.name}`,
      name: w.name,
      secret: w.secretName,
    })),
    workerRows: config.workers.map((w) => ({
      model: w.model,
      name: w.isForeman ? `${w.name} (foreman)` : w.name,
      secrets: w.secrets.join(", ") || "none",
    })),
  };
};
