/**
 * Pure `@lionlang/ui` interactive DP Query Plan Explorer and cost-based Datalog
 * join planner for `@lionlang/repl`.
 */

import type { DatalogEngine, JsonExpr } from "@lionlang/core";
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
      "Cost-based DP join plan over a multi-clause Datalog query — opens the interactive DP Query Plan Explorer",
    id: "explain-dp-query-plan",
    label: "Explain: DP Query Plan",
    source: `${JSON.stringify(
      [
        "begin",
        ["rel", "user", ["quote", ["int", "str", "str"]]],
        ["rel", "salary", ["quote", ["int", "int"]]],
        ["rel", "dept_budget", ["quote", ["str", "int"]]],
        ["fact", "user", 1, ["quote", "Ada"], ["quote", "eng"]],
        ["fact", "user", 2, ["quote", "Grace"], ["quote", "eng"]],
        ["fact", "user", 3, ["quote", "Linus"], ["quote", "infra"]],
        ["fact", "salary", 1, 185_000],
        ["fact", "salary", 2, 195_000],
        ["fact", "salary", 3, 170_000],
        ["fact", "dept_budget", ["quote", "eng"], 500_000],
        ["fact", "dept_budget", ["quote", "infra"], 300_000],
        [
          "repl/explain-plan",
          [
            "quote",
            [
              ["dept_budget", "?d", "?cap"],
              ["salary", "?u", "?amt"],
              ["user", "?u", "Ada", "?d"],
            ],
          ],
        ],
      ],
      null,
      2
    )}\n`,
  },
];

interface GoalInfo {
  readonly clause: string;
  readonly constCount: number;
  readonly relation: string;
  readonly rowEstimate: number;
  readonly vars: readonly string[];
}

const stripVarPrefix = (name: string): string =>
  name.startsWith("?") ? name.slice(1) : name;

const countFactsByRelation = (
  db: DatalogEngine
): ReadonlyMap<string, number> => {
  const snap = db.evaluateWFS();
  const counts = new Map<string, number>();
  for (const [key, weight] of db.baseFacts) {
    if (weight <= 0n) {
      continue;
    }
    const atom = snap.atomsByKey.get(key);
    if (atom !== undefined) {
      counts.set(atom.rel, (counts.get(atom.rel) ?? 0) + 1);
    }
  }
  return counts;
};

const inspectGoal = (
  goal: JsonExpr,
  db: DatalogEngine,
  factCounts: ReadonlyMap<string, number>
): GoalInfo => {
  if (!Array.isArray(goal) || typeof goal[0] !== "string") {
    return {
      clause: JSON.stringify(goal),
      constCount: 0,
      relation: "",
      rowEstimate: 1,
      vars: [],
    };
  }
  const relation = goal[0];
  const vars: string[] = [];
  let constCount = 0;
  for (let i = 1; i < goal.length; i += 1) {
    const arg = goal[i];
    if (typeof arg === "string" && arg.startsWith("?") && arg !== "?_") {
      const bare = stripVarPrefix(arg);
      if (!vars.includes(bare)) {
        vars.push(bare);
      }
    } else {
      constCount += 1;
    }
  }
  const baseRows = factCounts.get(relation) ?? 0;
  const derivedRows = db.rules.some((r) => r.head?.rel === relation)
    ? Math.max(baseRows, 4)
    : baseRows;
  return {
    clause: JSON.stringify(goal),
    constCount,
    relation,
    rowEstimate: Math.max(1, derivedRows),
    vars,
  };
};

/** Computes a cost-based greedy-DP join plan over live Datalog relation cardinalities in `db`. */
export const planDatalogQuery = (
  goals: readonly JsonExpr[],
  db: DatalogEngine
): ExplainPlanInspection => {
  const factCounts = countFactsByRelation(db);
  const remaining = goals.map((g) => inspectGoal(g, db, factCounts));
  const warnings: string[] = [];
  for (const g of remaining) {
    if (g.relation !== "" && !db.schemas.has(g.relation)) {
      warnings.push(
        `Relation "${g.relation}" is not declared in the database.`
      );
    }
  }

  const bound = new Set<string>();
  const ordered: ExplainStepInspection[] = [];
  const allOutputs: string[] = [];
  let runningRows = 1;
  let totalCost = 0;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let i = 0; i < remaining.length; i += 1) {
      const g = remaining[i] as GoalInfo;
      const boundMatches = g.vars.filter((v) => bound.has(v)).length;
      const selectivity =
        1 / Math.max(1, g.constCount * 3 + boundMatches * 2 + 1);
      const stepRows = Math.max(1, Math.round(g.rowEstimate * selectivity));
      const score = runningRows * stepRows;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    const chosen = remaining.splice(bestIdx, 1)[0] as GoalInfo;
    const boundVars = chosen.vars.filter((v) => bound.has(v));
    const outputVars = chosen.vars.filter((v) => !bound.has(v));
    const hasFilter = chosen.constCount > 0 || boundVars.length > 0;
    const keyLookup = boundVars.length > 0 || chosen.constCount > 0;
    const selectivity =
      1 / Math.max(1, chosen.constCount * 3 + boundVars.length * 2 + 1);
    const estRows = Math.max(
      1,
      Math.round(runningRows * chosen.rowEstimate * selectivity)
    );
    const estCost = Math.max(
      1,
      Math.round(
        runningRows *
          (keyLookup
            ? Math.log2(chosen.rowEstimate + 1) + 1
            : chosen.rowEstimate)
      )
    );
    for (const v of chosen.vars) {
      bound.add(v);
      if (!allOutputs.includes(v)) {
        allOutputs.push(v);
      }
    }
    runningRows = estRows;
    totalCost += estCost;
    ordered.push({
      boundVars,
      clause: chosen.clause,
      estimatedCost: estCost,
      estimatedRows: estRows,
      indexUsed: keyLookup
        ? `${chosen.relation}(${boundVars.length > 0 ? boundVars.join(",") : "const"})`
        : undefined,
      keyLookup,
      operator: hasFilter ? "index-join" : "relation-scan",
      outputVars,
      relation: chosen.relation || undefined,
    });
  }

  const usesMagicSets =
    ordered.some((s) => s.keyLookup) &&
    ordered.some(
      (s) =>
        s.relation !== undefined &&
        db.rules.some((r) => r.head?.rel === s.relation)
    );

  return {
    branches: [
      {
        branchIndex: 0,
        estimatedCost: totalCost,
        estimatedRows: ordered.length > 0 ? runningRows : 0,
        steps: ordered,
      },
    ],
    outputs: allOutputs,
    totalEstimatedCost: totalCost,
    totalEstimatedRows: ordered.length > 0 ? runningRows : 0,
    usesMagicSets,
    warnings,
  };
};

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

/** Detects a Lion `ExplainPlanInspection` object returned by `repl/explain-plan` or `planDatalogQuery`. */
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

/** Renders a formally verified `@lionlang/ui` DP Query Plan Explorer tree. */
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
