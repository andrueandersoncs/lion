/**
 * Static cost-based query planner (`lion explain` and MCP `lion_query(explain:true)`)
 * over `@lionlang/core`'s `DatalogEngine`.
 */

import {
  DatalogEngine,
  type JsonExpr,
  keyCmp,
  type Val,
  valKey,
  type WfsSnapshot,
} from "@lionlang/core";
import { liftWireExpr } from "@lionlang/server";
import type { CliCommandDef } from "./cli-parser.ts";
import {
  parseLionSourceText,
  readDatabaseOrEmpty,
  readTextOrStdin,
} from "./eval-helpers.ts";

export interface ExplainPlanStep {
  readonly boundIn: readonly string[];
  readonly clause: string;
  readonly estimatedCost: number;
  readonly estimatedRows: number;
  readonly indexUsed?: string;
  readonly operator:
    | "anti-join"
    | "compute"
    | "filter"
    | "index-lookup"
    | "relation-scan"
    | "unify";
  readonly outputVars: readonly string[];
}

export interface ExplainPlanBranch {
  readonly branchIndex: number;
  readonly estimatedCost: number;
  readonly estimatedRows: number;
  readonly steps: readonly ExplainPlanStep[];
}

export interface QueryExplainPlan {
  readonly branches: readonly ExplainPlanBranch[];
  readonly calmMonotone: boolean;
  readonly outputs: readonly string[];
  readonly totalEstimatedCost: number;
  readonly totalEstimatedRows: number;
  readonly warnings: readonly string[];
}

interface ParsedPlanGoal {
  readonly boundArgs: readonly {
    readonly col: number;
    readonly isConst: boolean;
    readonly varName?: string;
  }[];
  readonly clause: string;
  readonly kind: "compute" | "eq" | "filter" | "neg" | "pos";
  readonly rel?: string;
  readonly requiredVars: readonly string[];
  readonly targetVar?: string;
  readonly vars: readonly string[];
}

const isLogicVar = (x: unknown): x is string =>
  typeof x === "string" && x.startsWith("?") && x !== "?_";

const collectExprVars = (expr: unknown, out: Set<string>): void => {
  if (isLogicVar(expr)) {
    out.add(expr);
    return;
  }
  if (Array.isArray(expr)) {
    if (expr[0] === "quote") {
      return;
    }
    for (const item of expr) {
      collectExprVars(item, out);
    }
    return;
  }
  if (expr !== null && typeof expr === "object") {
    for (const v of Object.values(expr)) {
      collectExprVars(v, out);
    }
  }
};

const parseGoalForPlan = (spec: JsonExpr): ParsedPlanGoal => {
  if (!Array.isArray(spec) || typeof spec[0] !== "string") {
    throw new Error(
      `Invalid query goal for explain: expected array [rel, ...args], got ${JSON.stringify(spec)}`
    );
  }
  const head = spec[0];
  const clause = JSON.stringify(spec);

  if (head === "not") {
    if (
      spec.length !== 2 ||
      !Array.isArray(spec[1]) ||
      typeof spec[1][0] !== "string"
    ) {
      throw new Error(`Invalid negated goal: ${clause}`);
    }
    const vars = new Set<string>();
    collectExprVars(spec[1], vars);
    const sorted = [...vars].sort(keyCmp);
    return {
      boundArgs: [],
      clause,
      kind: "neg",
      rel: spec[1][0],
      requiredVars: sorted,
      vars: sorted,
    };
  }
  if (head === "=") {
    if (spec.length !== 3) {
      throw new Error(`Invalid equality goal: ${clause}`);
    }
    const vars = new Set<string>();
    collectExprVars(spec[1], vars);
    collectExprVars(spec[2], vars);
    return {
      boundArgs: [],
      clause,
      kind: "eq",
      requiredVars: [],
      vars: [...vars].sort(keyCmp),
    };
  }
  if (head === "when") {
    if (spec.length !== 2) {
      throw new Error(`Invalid when goal: ${clause}`);
    }
    const vars = new Set<string>();
    collectExprVars(spec[1], vars);
    const sorted = [...vars].sort(keyCmp);
    return {
      boundArgs: [],
      clause,
      kind: "filter",
      requiredVars: sorted,
      vars: sorted,
    };
  }
  if (head === "bind") {
    if (spec.length !== 3 || !isLogicVar(spec[1])) {
      throw new Error(`Invalid bind goal: ${clause}`);
    }
    const vars = new Set<string>();
    collectExprVars(spec[2], vars);
    vars.delete(spec[1]);
    const req = [...vars].sort(keyCmp);
    return {
      boundArgs: [],
      clause,
      kind: "compute",
      requiredVars: req,
      targetVar: spec[1],
      vars: [...new Set([...req, spec[1]])].sort(keyCmp),
    };
  }

  const vars = new Set<string>();
  const boundArgs: {
    readonly col: number;
    readonly isConst: boolean;
    readonly varName?: string;
  }[] = [];
  for (let i = 1; i < spec.length; i += 1) {
    const arg = spec[i];
    if (isLogicVar(arg)) {
      vars.add(arg);
      boundArgs.push({ col: i - 1, isConst: false, varName: arg });
    } else if (arg !== "?_") {
      boundArgs.push({ col: i - 1, isConst: true });
    }
  }
  return {
    boundArgs,
    clause,
    kind: "pos",
    rel: head,
    requiredVars: [],
    vars: [...vars].sort(keyCmp),
  };
};

interface RelationStats {
  readonly colNdv: readonly number[];
  readonly count: number;
}

const collectDbStats = (
  snap: WfsSnapshot
): ReadonlyMap<string, RelationStats> => {
  const counts = new Map<string, number>();
  const colDistinct = new Map<string, Set<string>[]>();
  for (const k of snap.loKeys) {
    const atom = snap.atomsByKey.get(k);
    if (atom === undefined) {
      continue;
    }
    counts.set(atom.rel, (counts.get(atom.rel) ?? 0) + 1);
    let sets = colDistinct.get(atom.rel);
    if (sets === undefined) {
      sets = atom.args.map(() => new Set<string>());
      colDistinct.set(atom.rel, sets);
    }
    for (let i = 0; i < atom.args.length; i += 1) {
      const s = sets[i];
      if (s !== undefined) {
        s.add(valKey(atom.args[i] as Val));
      }
    }
  }
  const out = new Map<string, RelationStats>();
  for (const [rel, count] of counts) {
    const sets = colDistinct.get(rel) ?? [];
    out.set(rel, { colNdv: sets.map((s) => Math.max(1, s.size)), count });
  }
  return out;
};

const estimateStep = (
  goal: ParsedPlanGoal,
  boundVars: ReadonlySet<string>,
  curRows: number,
  stats: ReadonlyMap<string, RelationStats>
): {
  readonly cost: number;
  readonly indexUsed?: string;
  readonly nextRows: number;
  readonly operator: ExplainPlanStep["operator"];
  readonly ready: boolean;
} => {
  if (goal.kind === "neg") {
    const ready = goal.requiredVars.every((v) => boundVars.has(v));
    const relCount = stats.get(goal.rel ?? "")?.count ?? 1;
    return {
      cost: Math.max(1, curRows * Math.log2(relCount + 2)),
      nextRows: Math.max(0.5, curRows * 0.7),
      operator: "anti-join",
      ready,
    };
  }
  if (goal.kind === "filter") {
    const ready = goal.requiredVars.every((v) => boundVars.has(v));
    return {
      cost: Math.max(1, curRows),
      nextRows: Math.max(0.5, curRows * 0.5),
      operator: "filter",
      ready,
    };
  }
  if (goal.kind === "compute") {
    const ready = goal.requiredVars.every((v) => boundVars.has(v));
    return {
      cost: Math.max(1, curRows),
      nextRows: curRows,
      operator: "compute",
      ready,
    };
  }
  if (goal.kind === "eq") {
    return {
      cost: Math.max(1, curRows),
      nextRows: curRows,
      operator: "unify",
      ready: true,
    };
  }

  const relName = goal.rel ?? "";
  const relStat = stats.get(relName);
  const relRows = Math.max(1, relStat?.count ?? 1);
  let selectivity = 1;
  let bestCol: number | undefined;
  let bestNdv = 0;

  for (const arg of goal.boundArgs) {
    const isBound =
      arg.isConst || (arg.varName !== undefined && boundVars.has(arg.varName));
    if (isBound) {
      const ndv = relStat?.colNdv[arg.col] ?? Math.max(2, Math.sqrt(relRows));
      selectivity /= ndv;
      if (ndv > bestNdv) {
        bestNdv = ndv;
        bestCol = arg.col;
      }
    }
  }

  if (bestCol !== undefined) {
    const matchedPerRow = Math.max(0.5, relRows * selectivity);
    return {
      cost: Math.max(1, curRows * Math.max(1, matchedPerRow)),
      indexUsed: `${relName}#${bestCol}`,
      nextRows: Math.max(1, curRows * matchedPerRow),
      operator: "index-lookup",
      ready: true,
    };
  }
  return {
    cost: Math.max(1, curRows * relRows),
    nextRows: Math.max(1, curRows * relRows),
    operator: "relation-scan",
    ready: true,
  };
};

/** Builds a cost-based static EXPLAIN query plan for a Lion query or relation goal. */
export const buildExplainPlan = (
  db: DatalogEngine,
  rawQuery: unknown
): QueryExplainPlan => {
  const lifted = liftWireExpr(rawQuery);
  const warnings: string[] = [];

  if (typeof lifted === "boolean") {
    const rows = lifted ? 1 : 0;
    return {
      branches: [
        { branchIndex: 0, estimatedCost: 1, estimatedRows: rows, steps: [] },
      ],
      calmMonotone: db.isCalmMonotone(),
      outputs: [],
      totalEstimatedCost: 1,
      totalEstimatedRows: rows,
      warnings,
    };
  }

  if (!Array.isArray(lifted) || lifted.length === 0) {
    throw new Error(
      'Explain expects a ["query", goal, ...] form or a relation goal [rel, ...args].'
    );
  }

  const rawGoals: readonly JsonExpr[] =
    lifted[0] === "query" ? lifted.slice(1) : [lifted];
  if (rawGoals.length === 0) {
    throw new Error('query requires at least one goal: ["query", goal, ...]');
  }

  const goals = rawGoals.map(parseGoalForPlan);
  const snap = db.evaluateWFS();
  const stats = collectDbStats(snap);

  for (const g of goals) {
    if (
      (g.kind === "pos" || g.kind === "neg") &&
      g.rel !== undefined &&
      !db.schemas.has(g.rel) &&
      !stats.has(g.rel)
    ) {
      warnings.push(`Relation "${g.rel}" is not declared in the database.`);
    }
  }

  const remaining = [...goals];
  const boundVars = new Set<string>();
  const steps: ExplainPlanStep[] = [];
  let curRows = 1;
  let totalCost = 0;

  while (remaining.length > 0) {
    let bestIdx = -1;
    let bestEst: ReturnType<typeof estimateStep> | undefined;

    for (let i = 0; i < remaining.length; i += 1) {
      const g = remaining[i] as ParsedPlanGoal;
      const est = estimateStep(g, boundVars, curRows, stats);
      if (!est.ready) {
        continue;
      }
      if (bestEst === undefined || est.cost < bestEst.cost) {
        bestIdx = i;
        bestEst = est;
      }
    }

    if (bestIdx === -1 || bestEst === undefined) {
      const stuck = remaining.shift() as ParsedPlanGoal;
      const missing = stuck.requiredVars.filter((v) => !boundVars.has(v));
      warnings.push(
        `Goal ${stuck.clause} has unbound required variable(s): ${missing.join(", ")}.`
      );
      const fallback = estimateStep(stuck, boundVars, curRows, stats);
      const before = [...boundVars].sort(keyCmp);
      for (const v of stuck.vars) {
        boundVars.add(v);
      }
      steps.push({
        boundIn: before,
        clause: stuck.clause,
        estimatedCost: fallback.cost,
        estimatedRows: fallback.nextRows,
        ...(fallback.indexUsed === undefined
          ? {}
          : { indexUsed: fallback.indexUsed }),
        operator: fallback.operator,
        outputVars: [...boundVars].sort(keyCmp),
      });
      totalCost += fallback.cost;
      curRows = fallback.nextRows;
      continue;
    }

    const picked = remaining.splice(bestIdx, 1)[0] as ParsedPlanGoal;
    if (
      picked.kind === "pos" &&
      boundVars.size > 0 &&
      bestEst.operator === "relation-scan"
    ) {
      warnings.push(
        `Cartesian join on ${picked.clause}: no shared variable with preceding goals.`
      );
    }
    const before = [...boundVars].sort(keyCmp);
    for (const v of picked.vars) {
      boundVars.add(v);
    }
    steps.push({
      boundIn: before,
      clause: picked.clause,
      estimatedCost: bestEst.cost,
      estimatedRows: bestEst.nextRows,
      ...(bestEst.indexUsed === undefined
        ? {}
        : { indexUsed: bestEst.indexUsed }),
      operator: bestEst.operator,
      outputVars: [...boundVars].sort(keyCmp),
    });
    totalCost += bestEst.cost;
    curRows = bestEst.nextRows;
  }

  const outputs = [...boundVars].sort(keyCmp);
  return {
    branches: [
      {
        branchIndex: 0,
        estimatedCost: totalCost,
        estimatedRows: curRows,
        steps,
      },
    ],
    calmMonotone: db.isCalmMonotone(),
    outputs,
    totalEstimatedCost: totalCost,
    totalEstimatedRows: curRows,
    warnings,
  };
};

/** Formats a static `QueryExplainPlan` into a readable multi-line operator plan. */
export const formatExplainPlanText = (plan: QueryExplainPlan): string => {
  const lines: string[] = [
    `EXPLAIN outputs=[${plan.outputs.join(", ")}] estRows=${plan.totalEstimatedRows.toFixed(1)} estCost=${plan.totalEstimatedCost.toFixed(1)} calmMonotone=${plan.calmMonotone}`,
  ];
  for (const branch of plan.branches) {
    lines.push(
      `  Branch #${branch.branchIndex} (estRows=${branch.estimatedRows.toFixed(1)}, estCost=${branch.estimatedCost.toFixed(1)}):`
    );
    for (const [idx, step] of branch.steps.entries()) {
      const idxLabel =
        step.indexUsed === undefined ? "" : ` index=${step.indexUsed}`;
      lines.push(
        `    ${idx + 1}. ${step.operator}${idxLabel}  ${step.clause}  (rows≈${step.estimatedRows.toFixed(1)}, cost≈${step.estimatedCost.toFixed(1)}, out=[${step.outputVars.join(", ")}])`
      );
    }
  }
  for (const warning of plan.warnings) {
    lines.push(`  WARN: ${warning}`);
  }
  return lines.join("\n");
};

export const explainCommand: CliCommandDef = {
  args: [
    {
      description: "Path to a Lion query JSON file, or - for stdin",
      name: "file",
      optional: true,
    },
  ],
  description:
    "Print the static cost-based EXPLAIN plan for a Lion query or relation goal without executing it",
  flags: [
    {
      description: "Path to a saved Lion JSON database file",
      kind: "string",
      name: "database",
      valueName: "path",
    },
    {
      alias: "e",
      description: "Inline Lion JSON query expression",
      kind: "string",
      name: "eval",
      valueName: "json",
    },
    {
      default: "text",
      description: "Output format: text or json (default: text)",
      kind: "string",
      name: "format",
      valueName: "text|json",
    },
  ],
  name: "explain",
  run: async ({ args, flags }) => {
    const format = (flags.format as string) ?? "text";
    if (format !== "text" && format !== "json") {
      throw new Error(
        `Invalid --format "${format}". Expected "text" or "json".`
      );
    }
    const filePath = args[0];
    const inlineExpr = flags.eval as string | undefined;
    if (filePath === undefined && inlineExpr === undefined) {
      throw new Error(
        'Give a query file or -e/--eval expression, e.g. `lion explain --database db.json -e \'["edge","?a","?b"]\'`.'
      );
    }
    if (filePath !== undefined && inlineExpr !== undefined) {
      throw new Error("Give either a query file or --eval, not both.");
    }
    const dbPath = flags.database as string | undefined;
    const db =
      dbPath === undefined
        ? new DatalogEngine()
        : (await readDatabaseOrEmpty(dbPath)).store;
    const text = inlineExpr ?? (await readTextOrStdin(filePath as string));
    const parsed = parseLionSourceText(
      text,
      filePath === "-" ? undefined : filePath
    );
    const plan = buildExplainPlan(db, parsed);
    const output =
      format === "json"
        ? JSON.stringify(plan, null, 2)
        : formatExplainPlanText(plan);
    process.stdout.write(`${output}\n`);
  },
};
