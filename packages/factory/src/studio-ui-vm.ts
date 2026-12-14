/**
 * Operational `Runs` view-model builder and UI session state for the 3-tab Lion
 * `@lionlang/ui` Factory console.
 */

import type { UiNode } from "@lionlang/ui/types";
import type { LiveFactoryTask, LiveStageRun } from "./factory-orchestrator.ts";
import type { IntentPolarity, IntentScope } from "./intent-kernel.ts";
import type { FactoryConfigSnapshot } from "./studio-types.ts";
import { makeBadgeNode, truncateWords } from "./studio-ui-tabs-vm.ts";

export { buildFactoryVm, buildGuardrailsVm } from "./studio-ui-tabs-vm.ts";

export type FactoryUiTab = "factory" | "guardrails" | "runs";
export type RunQueueFilter = "active" | "all" | "done" | "gate" | "merge";
export type OutputViewMode = "prompt" | "summary" | "trace";

export interface FactoryUiSessionState {
  activeTab: FactoryUiTab;
  confirmDeleteTaskId: string;
  confirmDisableIntentId: string;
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
  outputView: OutputViewMode;
  runFilter: RunQueueFilter;
  selectedIntentId: string;
  selectedRunIdx: number;
  selectedTaskId: string;
  showAddGuardrailForm: boolean;
  showDisabledGuardrails: boolean;
  showNewTaskForm: boolean;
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
  confirmDeleteTaskId: "",
  confirmDisableIntentId: "",
  draftGoal: "",
  draftGuardrailPolarity: "must",
  draftGuardrailScope: "factory",
  draftGuardrailStatement: "",
  draftRecordIntent: false,
  draftTitle: "",
  gateFeedback: "",
  gateRecordIntent: false,
  intentPol: "all",
  intentSearch: "",
  outputView: "summary",
  runFilter: "all",
  selectedIntentId: config.guardrails[0]?.id ?? "",
  selectedRunIdx: -1,
  selectedTaskId: "",
  showAddGuardrailForm: false,
  showDisabledGuardrails: false,
  showNewTaskForm: false,
  toast: null,
});

const formatTokens = (tokens: number): string => {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1)}M tok`;
  }
  if (tokens >= 1000) {
    return `${(tokens / 1000).toFixed(1)}k tok`;
  }
  return `${tokens} tok`;
};

const formatDuration = (ms: number): string => {
  const secs = Math.max(0, Math.round(ms / 1000));
  if (secs < 60) {
    return `${secs}s`;
  }
  const mins = Math.floor(secs / 60);
  return `${mins}m ${secs % 60}s`;
};

const extractRunTokens = (run: LiveStageRun): number => {
  if (run.totalTokens !== undefined && run.totalTokens > 0) {
    return run.totalTokens;
  }
  const match = run.output.match(/\[acp:result\][^\n]*tokens=(\d+)/);
  return match?.[1] === undefined ? 0 : Number(match[1]);
};

const extractRunDurationMs = (run: LiveStageRun): number => {
  if (run.durationMs !== undefined && run.durationMs >= 0) {
    return run.durationMs;
  }
  if (run.finishedAt !== null) {
    const delta = Date.parse(run.finishedAt) - Date.parse(run.startedAt);
    return Number.isFinite(delta) && delta >= 0 ? delta : 0;
  }
  return 0;
};

const WORKTREE_PREFIX_RE = /\/[^\s]+\/\.lion\/factory\/worktrees\/[^/\s]+\//g;
const FILE_MD_LINK_RE = /\[(`?[^\]`]+`?)\]\(file:\/\/[^)]+\)/g;

const countUnescapedQuote = (line: string, quote: "'" | '"'): number => {
  let count = 0;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === quote && line[i - 1] !== "\\") {
      count += 1;
    }
  }
  return count;
};

const formatSummaryParagraphs = (raw: string): readonly string[] => {
  const cleanedLinks = raw.replaceAll(FILE_MD_LINK_RE, (_m, label: string) =>
    label.startsWith("`") ? label : `\`${label}\``
  );
  const paragraphs: string[] = [];
  let pending: string[] = [];

  const flushPending = (): void => {
    if (pending.length > 0) {
      paragraphs.push(pending.join(" "));
      pending = [];
    }
  };

  for (const rawLine of cleanedLinks.split("\n")) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      flushPending();
      continue;
    }
    const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch?.[1] !== undefined) {
      flushPending();
      paragraphs.push(`**${headingMatch[1].trim()}**`);
      continue;
    }
    const bulletMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (bulletMatch?.[1] !== undefined) {
      flushPending();
      paragraphs.push(`• ${bulletMatch[1].trim()}`);
      continue;
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      flushPending();
      paragraphs.push(trimmed);
      continue;
    }
    pending.push(trimmed);
  }
  flushPending();
  return paragraphs;
};

const splitStageOutput = (
  rawOutput: string,
  worktreePath: string | null
): {
  readonly summaryParagraphs: readonly string[];
  readonly toolCount: number;
  readonly traceText: string;
} => {
  const normalized =
    worktreePath !== null && worktreePath.length > 0
      ? rawOutput.replaceAll(`${worktreePath}/`, "")
      : rawOutput;
  const cleaned = normalized.replaceAll(WORKTREE_PREFIX_RE, "");

  const traceLines: string[] = [];
  const allSummaryLines: string[] = [];
  let postToolSummaryLines: string[] = [];
  let sawTool = false;
  let toolCount = 0;
  let openQuote: "'" | '"' | null = null;
  let continuedBackslash = false;

  for (const line of cleaned.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("[acp:")) {
      openQuote = null;
      continuedBackslash = false;
      traceLines.push(trimmed);
      if (trimmed.startsWith("[acp:tool:")) {
        toolCount += 1;
        sawTool = true;
        postToolSummaryLines = [];
        if (countUnescapedQuote(trimmed, "'") % 2 === 1) {
          openQuote = "'";
        } else if (countUnescapedQuote(trimmed, '"') % 2 === 1) {
          openQuote = '"';
        } else if (trimmed.endsWith("\\")) {
          continuedBackslash = true;
        }
      } else if (trimmed.startsWith("[acp:init]")) {
        postToolSummaryLines = [];
      }
      continue;
    }
    if (openQuote !== null) {
      traceLines.push(line);
      if (countUnescapedQuote(line, openQuote) % 2 === 1) {
        openQuote = null;
      }
      continue;
    }
    if (continuedBackslash) {
      traceLines.push(line);
      continuedBackslash = trimmed.endsWith("\\");
      continue;
    }
    if (trimmed.length > 0 || allSummaryLines.length > 0) {
      allSummaryLines.push(line);
    }
    if (sawTool && (trimmed.length > 0 || postToolSummaryLines.length > 0)) {
      postToolSummaryLines.push(line);
    }
  }

  const postSummaryRaw = postToolSummaryLines.join("\n").trim();
  const rawSummary =
    postSummaryRaw.length > 0
      ? postSummaryRaw
      : allSummaryLines.join("\n").trim();
  const paragraphs =
    rawSummary.length > 0 ? formatSummaryParagraphs(rawSummary) : [];

  return {
    summaryParagraphs: paragraphs.slice(0, 40),
    toolCount,
    traceText:
      traceLines.length > 0
        ? traceLines.join("\n")
        : cleaned.trim() || "(streaming ACP output...)",
  };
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

const taskPriority = (t: LiveFactoryTask): number => {
  if (t.status === "waiting_gate") {
    return 0;
  }
  if (t.activeStageRunning || t.status === "running") {
    return 1;
  }
  if (t.mergeAuthorized && t.mergedAt === null) {
    return 2;
  }
  if (t.status === "failed") {
    return 3;
  }
  return 4;
};

const taskStatusBadge = (t: LiveFactoryTask): UiNode => {
  if (t.activeStageRunning) {
    return makeBadgeNode(`qs-${t.id}`, "running", "accent");
  }
  if (t.status === "waiting_gate") {
    return makeBadgeNode(`qs-${t.id}`, "needs approval", "warn");
  }
  if (t.mergedAt !== null) {
    return makeBadgeNode(`qs-${t.id}`, "merged", "ok");
  }
  if (t.mergeAuthorized) {
    return makeBadgeNode(`qs-${t.id}`, "ready to merge", "ok");
  }
  if (t.status === "failed") {
    return makeBadgeNode(`qs-${t.id}`, "failed", "error");
  }
  return makeBadgeNode(`qs-${t.id}`, t.status, "neutral");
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
  const sortedTasks = [...tasks].sort(
    (a, b) =>
      taskPriority(a) - taskPriority(b) ||
      b.updatedAt.localeCompare(a.updatedAt)
  );
  const filteredTasks = sortedTasks.filter((t) =>
    matchesRunFilter(t, ui.runFilter)
  );
  const sel =
    filteredTasks.find((t) => t.id === ui.selectedTaskId) ??
    sortedTasks.find((t) => t.id === ui.selectedTaskId) ??
    filteredTasks[0] ??
    sortedTasks[0] ??
    null;

  const activeRun =
    sel !== null && sel.stageRuns.length > 0
      ? ((ui.selectedRunIdx >= 0 && ui.selectedRunIdx < sel.stageRuns.length
          ? sel.stageRuns[ui.selectedRunIdx]
          : sel.stageRuns.at(-1)) ?? null)
      : null;

  const totalTokens =
    sel?.stageRuns.reduce((sum, r) => sum + extractRunTokens(r), 0) ?? 0;
  const totalDurationMs =
    sel?.stageRuns.reduce((sum, r) => sum + extractRunDurationMs(r), 0) ?? 0;
  const usageLabel =
    totalTokens > 0 && totalDurationMs > 0
      ? `${formatTokens(totalTokens)} · ${formatDuration(totalDurationMs)}`
      : totalTokens > 0
        ? formatTokens(totalTokens)
        : totalDurationMs > 0
          ? formatDuration(totalDurationMs)
          : "—";

  const parsedActive =
    activeRun === null
      ? {
          summaryParagraphs: [] as readonly string[],
          toolCount: 0,
          traceText: "",
        }
      : splitStageOutput(activeRun.output, sel?.worktreePath ?? null);

  const effectiveView: OutputViewMode =
    ui.outputView === "summary" && parsedActive.summaryParagraphs.length === 0
      ? "trace"
      : ui.outputView;

  const diffLines =
    sel === null
      ? { added: [], removed: [] }
      : parseUnifiedDiffLines(sel.gitDiff);
  const hasDiff =
    sel !== null &&
    (diffLines.added.length > 0 || diffLines.removed.length > 0);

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

  const runTok = activeRun === null ? 0 : extractRunTokens(activeRun);
  const runDur = activeRun === null ? 0 : extractRunDurationMs(activeRun);
  const showNewTask = ui.showNewTaskForm || tasks.length === 0;
  const policy = sel?.gate?.intent;
  const latest = sel?.stageRuns.at(-1);
  const ready =
    policy === undefined ||
    (policy !== "invalid" && policy.selected !== undefined);
  const summary = latest
    ? splitStageOutput(latest.output, sel?.worktreePath ?? null)
        .summaryParagraphs
    : [];
  const gateBriefParagraphs = [
    ...(policy === "invalid"
      ? [
          "This policy brief could not be verified. Request changes or check the intent database.",
        ]
      : policy
        ? [
            ...policy.paragraphs,
            policy.selected
              ? `Saved policy · ${policy.selected}`
              : "Save one policy or request changes to the question. Saving does not approve the run.",
          ]
        : []),
    ...(policy &&
    sel?.gate?.feedback &&
    !sel.gate.feedback.trim().startsWith("INTENT ")
      ? [`Revision feedback · ${sel.gate.feedback}`]
      : []),
    `Run goal · ${sel?.goal ?? ""}`,
    "Current gate · " +
      (sel?.gate?.gateName ?? "") +
      " at " +
      (sel?.gate?.requiredSha ?? ""),
    ...summary.filter((p) => !p.trimStart().startsWith("INTENT ")),
    "Approve and continue · Releases this stage and allows further work. A mistaken approval can require rework.",
    policy
      ? "Request changes · To replace this question, put one corrected INTENT line in Feedback, leave the guardrail box clear and resume the run. This costs another review."
      : "Request changes · Allows a correction before proceeding and costs another review.",
    "Leave pending · Keeps this revision on hold while you gather evidence and delays the run.",
    "Evidence · Check the latest worker report, diff and tool trace for this revision.",
    ready
      ? "Recommendation · Approve only if the evidence covers the goal and the proposed scope. Otherwise request changes to prevent unintended work."
      : "Recommendation · Resolve the question or request changes before releasing this stage.",
    "Reversibility · Request changes before approval. After release, stop the run and review its changes separately. Disabling a saved policy affects future checks.",
  ];
  const confirmingDelete = sel !== null && ui.confirmDeleteTaskId === sel.id;

  return {
    activeRunSubtitle:
      activeRun === null
        ? "Waiting for first stage run"
        : `${activeRun.worker} · ${[activeRun.provider, activeRun.modelId ?? "default", activeRun.reasoningLevel].filter(Boolean).join(" · ")}${runTok > 0 ? ` · ${formatTokens(runTok)}` : ""}${runDur > 0 ? ` · ${formatDuration(runDur)}` : ""} · ${activeRun.stopReason ?? "running"}`,
    confirmingDelete,
    draftGoal: ui.draftGoal,
    draftRecordIntent: ui.draftRecordIntent,
    draftTitle: ui.draftTitle,
    filterButtons: (
      [
        ["all", `All (${tasks.length})`],
        [
          "gate",
          `Needs Approval (${tasks.filter((t) => matchesRunFilter(t, "gate")).length})`,
        ],
        [
          "active",
          `Running (${tasks.filter((t) => matchesRunFilter(t, "active")).length})`,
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
    gateBriefParagraphs,
    gateReady: ready,
    gateOptions:
      policy && policy !== "invalid" && !policy.selected
        ? policy.brief.options.map((option, i) => ({
            id: policy.id,
            key: `save-${i}`,
            label: `Save policy · ${option.name}`,
            option: i + 1,
          }))
        : [],
    gateFeedback: ui.gateFeedback,
    gateRecordIntent: ui.gateRecordIntent,
    hasActiveRun: activeRun !== null,
    hasSelected: sel !== null,
    newTaskToggleLabel: showNewTask ? "Close Form" : "+ New Task",
    outputCodeText:
      effectiveView === "prompt"
        ? (activeRun?.promptPreview ?? "")
        : parsedActive.traceText,
    outputIsSummary: effectiveView === "summary",
    outputModeButtons: [
      { active: effectiveView === "summary", id: "summary", label: "Summary" },
      {
        active: effectiveView === "trace",
        id: "trace",
        label: `Tool Trace (${parsedActive.toolCount})`,
      },
      { active: effectiveView === "prompt", id: "prompt", label: "Prompt" },
    ],
    outputSummaryParagraphs: parsedActive.summaryParagraphs,
    queueTitle: `Runs (${filteredTasks.length})`,
    selected:
      sel === null
        ? null
        : {
            diffAdded: diffLines.added,
            diffRemoved: diffLines.removed,
            diffTitle: `git diff ${sel.baseSha.slice(0, 8)}..HEAD`,
            gateSubtitle: `Stage: ${sel.gate?.stage ?? sel.stage} · Pinned SHA: ${(sel.gate?.requiredSha ?? sel.headSha).slice(0, 10)}`,
            gateTitle: `Approval Gate: ${sel.gate?.gateName ?? "No pending gate"}`,
            gitStatusSummary:
              sel.gitStatus.length > 0
                ? sel.gitStatus
                : `Branch ${sel.branch ?? "local"} · 0 files modified`,
            goal: sel.goal,
            kvItems: [
              {
                label: "Status",
                value: sel.activeStageRunning
                  ? `RUNNING (${sel.stage})`
                  : sel.mergedAt === null
                    ? sel.status === "waiting_gate"
                      ? "NEEDS APPROVAL"
                      : sel.status.toUpperCase()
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
    showNewTask,
    taskRows: filteredTasks.map((t) => {
      const tok = t.stageRuns.reduce((sum, r) => sum + extractRunTokens(r), 0);
      return {
        id: t.id,
        stage: t.stage,
        status: taskStatusBadge(t),
        title: truncateWords(t.title, 64),
        usage: tok > 0 ? formatTokens(tok) : "—",
      };
    }),
  };
};
