/**
 * Pure `@lionlang/ui` interactive DP Query Plan Explorer for `query(..., { explain: true })` outputs in `@lionlang/repl`.
 */

import { isRecord, type UiNode } from "@lionlang/ui/types";
import { ui } from "./ui-helpers";

export interface ExplainStepInspection {
  readonly boundVars: readonly string[];
  readonly clause: string;
  readonly estimatedCost: number;
  readonly estimatedRows: number;
  readonly indexUsed: string | undefined;
  readonly keyLookup: boolean;
  readonly operator: string;
  readonly outputVars: readonly string[];
  readonly relation: string | undefined;
}

export interface ExplainBranchInspection {
  readonly branchIndex: number;
  readonly estimatedCost: number;
  readonly estimatedRows: number;
  readonly steps: readonly ExplainStepInspection[];
}

export interface ExplainPlanInspection {
  readonly branches: readonly ExplainBranchInspection[];
  readonly outputs: readonly string[];
  readonly totalEstimatedCost: number;
  readonly totalEstimatedRows: number;
  readonly usesMagicSets: boolean;
  readonly warnings: readonly string[];
}

export interface ExplainDemoPreset {
  readonly description: string;
  readonly id: string;
  readonly label: string;
  readonly source: string;
}

export const EXPLAIN_DEMO_PRESETS: readonly ExplainDemoPreset[] = [
  {
    description:
      "Static DP query plan over a multi-clause join (`explain: true`) — opens the interactive DP Query Plan Explorer without executing the join",
    id: "explain-dp-query-plan",
    label: "Explain: DP Query Plan",
    source: `${JSON.stringify(
      [
        "begin",
        ["relation", "user", ["id", "name", "dept"], { key: ["id"] }],
        ["relation", "salary", ["user_id", "amount"], { key: ["user_id"] }],
        ["relation", "dept_budget", ["dept", "cap"], { key: ["dept"] }],
        [
          "fact",
          ["user", 1, "Ada", "eng"],
          ["user", 2, "Grace", "eng"],
          ["user", 3, "Linus", "infra"],
          ["salary", 1, 185_000],
          ["salary", 2, 195_000],
          ["salary", 3, 170_000],
          ["dept_budget", "eng", 500_000],
          ["dept_budget", "infra", 300_000],
        ],
        [
          "query",
          [
            "and",
            ["dept_budget", "?d", "?cap"],
            ["salary", "?u", "?amt"],
            ["user", "?u", "Ada", "?d"],
          ],
          { explain: true },
        ],
      ],
      null,
      2
    )}\n`,
  },
];

const toStringList = (value: unknown): readonly string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const parseExplainStep = (raw: unknown): ExplainStepInspection | null => {
  if (
    !isRecord(raw) ||
    typeof raw.operator !== "string" ||
    typeof raw.clause !== "string" ||
    !isFiniteNumber(raw.estimatedCost) ||
    !isFiniteNumber(raw.estimatedRows)
  ) {
    return null;
  }
  return {
    boundVars: toStringList(raw.boundVars),
    clause: raw.clause,
    estimatedCost: raw.estimatedCost,
    estimatedRows: raw.estimatedRows,
    indexUsed: typeof raw.indexUsed === "string" ? raw.indexUsed : undefined,
    keyLookup: raw.keyLookup === true,
    operator: raw.operator,
    outputVars: toStringList(raw.outputVars),
    relation: typeof raw.relation === "string" ? raw.relation : undefined,
  };
};

const parseExplainBranch = (raw: unknown): ExplainBranchInspection | null => {
  if (
    !(
      isRecord(raw) &&
      isFiniteNumber(raw.branchIndex) &&
      isFiniteNumber(raw.estimatedCost) &&
      isFiniteNumber(raw.estimatedRows) &&
      Array.isArray(raw.steps)
    )
  ) {
    return null;
  }
  const steps: ExplainStepInspection[] = [];
  for (const rawStep of raw.steps) {
    const parsed = parseExplainStep(rawStep);
    if (parsed === null) {
      return null;
    }
    steps.push(parsed);
  }
  return {
    branchIndex: raw.branchIndex,
    estimatedCost: raw.estimatedCost,
    estimatedRows: raw.estimatedRows,
    steps,
  };
};

/** Detects a Lion `QueryExplainPlan` object returned by `query(..., { explain: true })`. */
export const extractExplainPlan = (
  value: unknown
): ExplainPlanInspection | null => {
  if (
    !(
      isRecord(value) &&
      Array.isArray(value.branches) &&
      Array.isArray(value.outputs) &&
      isFiniteNumber(value.totalEstimatedCost) &&
      isFiniteNumber(value.totalEstimatedRows)
    ) ||
    typeof value.usesMagicSets !== "boolean" ||
    !Array.isArray(value.warnings)
  ) {
    return null;
  }
  const branches: ExplainBranchInspection[] = [];
  for (const rawBranch of value.branches) {
    const parsed = parseExplainBranch(rawBranch);
    if (parsed === null) {
      return null;
    }
    branches.push(parsed);
  }
  return {
    branches,
    outputs: toStringList(value.outputs),
    totalEstimatedCost: value.totalEstimatedCost,
    totalEstimatedRows: value.totalEstimatedRows,
    usesMagicSets: value.usesMagicSets,
    warnings: toStringList(value.warnings),
  };
};

const buildBranchCard = (
  branch: ExplainBranchInspection,
  branchIdx: number,
  maxStepCost: number
): UiNode => {
  const bId = `explain-b-${branchIdx}`;
  const costBars = branch.steps.map((step, idx) => {
    const pct =
      maxStepCost > 0
        ? Math.max(0, Math.min(100, (step.estimatedCost / maxStepCost) * 100))
        : 0;
    const tag = step.keyLookup ? `${step.operator} (key)` : step.operator;
    return ui("progress", {
      display: `cost ${step.estimatedCost} · ~${step.estimatedRows} rows`,
      id: `${bId}-bar-${idx}`,
      label: `#${idx + 1} ${tag} ${step.relation ?? step.clause.slice(0, 36)}`,
      max: 100,
      value: pct,
    });
  });
  return ui(
    "card",
    {
      id: bId,
      subtitle: `${branch.steps.length} step(s) · cost ${branch.estimatedCost} · ~${branch.estimatedRows} rows`,
      title: `Branch #${branch.branchIndex + 1}`,
    },
    branch.steps.length === 0
      ? ui("text", { id: `${bId}-empty`, tone: "muted" }, "Empty branch.")
      : ui("table", {
          columns: [
            { key: "step", label: "#" },
            { key: "operator", label: "Operator" },
            { key: "clause", label: "Clause" },
            { key: "index", label: "Index" },
            { key: "bound", label: "Bound" },
            { key: "outputs", label: "Binds" },
            { key: "rows", label: "Est. Rows" },
            { key: "cost", label: "Cost" },
          ],
          id: `${bId}-table`,
          rowKey: "step",
          rows: branch.steps.map((step, idx) => ({
            bound: step.boundVars.join(", ") || "—",
            clause: step.clause,
            cost: String(step.estimatedCost),
            index: step.indexUsed ?? (step.keyLookup ? "key" : "scan"),
            operator: step.operator,
            outputs: step.outputVars.join(", ") || "—",
            rows: String(step.estimatedRows),
            step: String(idx + 1),
          })),
        }),
    ...costBars
  );
};

/** Renders a formally verified `@lionlang/ui` DP Query Plan Explorer tree for `explain: true` outputs. */
export const buildExplainPlanResultUi = (
  plan: ExplainPlanInspection,
  raw: string
): UiNode => {
  let maxStepCost = 1;
  for (const branch of plan.branches) {
    for (const step of branch.steps) {
      if (step.estimatedCost > maxStepCost) {
        maxStepCost = step.estimatedCost;
      }
    }
  }
  const items: (UiNode | null)[] = [
    ui(
      "row",
      { gap: "sm", id: "explain-summary-row" },
      ui("metric", {
        id: "explain-metric-cost",
        label: "Total Est. Cost",
        value: String(plan.totalEstimatedCost),
      }),
      ui("metric", {
        id: "explain-metric-rows",
        label: "Est. Rows",
        value: String(plan.totalEstimatedRows),
      }),
      ui("metric", {
        id: "explain-metric-branches",
        label: "Branches",
        value: String(plan.branches.length),
      }),
      ui(
        "badge",
        {
          id: "explain-magic-badge",
          tone: plan.usesMagicSets ? "accent" : "muted",
        },
        plan.usesMagicSets ? "Magic Sets: ON" : "Magic Sets: off"
      )
    ),
    ui("kv", {
      columns: 1,
      id: "explain-outputs-kv",
      items: [
        {
          label: "Projected Outputs",
          mono: true,
          value: plan.outputs.map((o) => `?${o}`).join(", ") || "(ground)",
        },
      ],
      title: "DP Query Plan",
    }),
    plan.warnings.length > 0
      ? ui(
          "alert",
          {
            id: "explain-warnings-alert",
            title: `${plan.warnings.length} planner warning(s)`,
            tone: "warn",
          },
          plan.warnings.join(" · ")
        )
      : null,
    ...plan.branches.map((branch, idx) =>
      buildBranchCard(branch, idx, maxStepCost)
    ),
    ui(
      "accordion",
      { id: "explain-raw-json", open: false, title: "Raw Plan JSON" },
      ui("code", { className: "result-code", id: "explain-raw-code" }, raw)
    ),
  ];
  return ui("stack", { gap: "sm", id: "explain-plan-root" }, ...items);
};
