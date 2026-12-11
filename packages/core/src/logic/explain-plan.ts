/**
 * Static cost-based query EXPLAIN plan generator (`explainQuery`) exposing physical operators, join order, estimated cardinality/cost, index usage, and warnings without mutating state.
 */

import { Effect } from "effect";
import type { LogicError } from "@/errors/evaluation";
import {
  type CompiledQuery,
  compileQuery,
  compiling,
  type Literal,
  questionPlans,
  wants,
} from "@/logic/compile";
import { detectIeJoinBlock, IEJOIN_THRESHOLD } from "@/logic/iejoin";
import {
  atomInitialCard,
  estimateSampleSelectivity,
  isAtomKeyCovered,
  isUnanchoredCycle,
  orderJoinAtoms,
  type PlanJoinAtom,
  type PlanTupleRows,
} from "@/logic/planner";
import { extractRangeBounds } from "@/logic/range-index";
import {
  Atom,
  DeferredCall,
  isData,
  isForm,
  isPlainObject,
  LogicVariable,
  show,
  termVariables,
} from "@/logic/terms";

export type PhysicalOperator =
  | "anti-probe"
  | "binding"
  | "filter"
  | "full-scan"
  | "hash-probe"
  | "iejoin"
  | "index-lookup"
  | "range-scan"
  | "star-join"
  | "wcoj-generic-join";

export interface QueryPlanStep {
  readonly boundVars: readonly string[];
  readonly clause: string;
  readonly estimatedCost: number;
  readonly estimatedRows: number;
  readonly indexUsed?: string;
  readonly keyLookup: boolean;
  readonly operator: PhysicalOperator;
  readonly outputVars: readonly string[];
  readonly relation?: string;
}

export interface QueryBranchPlan {
  readonly branchIndex: number;
  readonly estimatedCost: number;
  readonly estimatedRows: number;
  readonly steps: readonly QueryPlanStep[];
}

export interface QueryExplainPlan {
  readonly branches: readonly QueryBranchPlan[];
  readonly outputs: readonly string[];
  readonly totalEstimatedCost: number;
  readonly totalEstimatedRows: number;
  readonly usesMagicSets: boolean;
  readonly warnings: readonly string[];
}

export interface ExplainDatabaseView {
  readonly facts: ReadonlyMap<
    string,
    PlanTupleRows & {
      readonly countRange?: (
        bounds: ReturnType<typeof extractRangeBounds> & object
      ) => number | undefined;
    }
  >;
  readonly goalDirected: boolean;
  readonly rules: readonly { readonly head: Atom }[];
}

const compileExplainJoinAtom = (
  atom: Atom,
  rows: PlanTupleRows
): PlanJoinAtom => {
  const constPos: number[] = [];
  const constVals: unknown[] = [];
  const vars = new Map<string, number[]>();
  for (let i = 0; i < atom.args.length; i += 1) {
    const arg = atom.args[i];
    if (arg instanceof LogicVariable) {
      const list = vars.get(arg.name) ?? [];
      list.push(i);
      vars.set(arg.name, list);
    } else {
      constPos.push(i);
      constVals.push(arg);
    }
  }
  return { atom, constPos, constVals, rows, vars };
};

const isPlainJoinable = (lit: Literal | undefined): lit is Atom =>
  lit instanceof Atom &&
  lit.plain &&
  lit.relation.computed === undefined &&
  lit.args.every((arg) => arg instanceof LogicVariable || isData(arg));

const classifyJoinOperator = (
  cyclic: boolean,
  hasRange: boolean,
  rangePos: number | undefined,
  blockLen: number,
  stepIdx: number,
  keyLookup: boolean,
  hasAnchor: boolean
): { readonly indexUsed?: string; readonly operator: PhysicalOperator } => {
  if (cyclic) {
    return { indexUsed: "multi-column-hash", operator: "wcoj-generic-join" };
  }
  if (hasRange && rangePos !== undefined) {
    return { indexUsed: `sorted-col[${rangePos}]`, operator: "range-scan" };
  }
  const hashIdx = keyLookup ? "primary-key-hash" : "hash-index";
  if (blockLen >= 2 && stepIdx > 0) {
    return {
      indexUsed: hashIdx,
      operator: blockLen >= 3 ? "star-join" : "hash-probe",
    };
  }
  if (hasAnchor) {
    return { indexUsed: hashIdx, operator: "index-lookup" };
  }
  return { operator: "full-scan" };
};

const collectJoinBlockAtoms = (
  db: ExplainDatabaseView,
  body: readonly Literal[],
  at: number
): { readonly blockAtoms: PlanJoinAtom[]; readonly end: number } => {
  const blockAtoms: PlanJoinAtom[] = [];
  let end = at;
  while (end < body.length) {
    const lit = body[end];
    if (!isPlainJoinable(lit)) {
      break;
    }
    const rows = db.facts.get(lit.relation.name);
    if (rows === undefined) {
      break;
    }
    blockAtoms.push(compileExplainJoinAtom(lit, rows));
    end += 1;
  }
  return { blockAtoms, end };
};

const estimateExplainAtomRows = (
  entry: PlanJoinAtom,
  boundBefore: readonly string[],
  keyLookup: boolean
): number => {
  const baseCard = atomInitialCard(entry, new Map());
  if (baseCard === 0 || boundBefore.length === 0) {
    return baseCard;
  }
  if (keyLookup) {
    return 1;
  }
  return Math.max(1, Math.ceil(baseCard / Math.max(2, boundBefore.length * 4)));
};

const buildJoinPlanStep = (
  db: ExplainDatabaseView,
  body: readonly Literal[],
  at: number,
  blockLen: number,
  stepIdx: number,
  entry: PlanJoinAtom,
  cyclic: boolean,
  emptyVars: ReadonlyMap<string, unknown>,
  boundVars: Set<string>,
  warnings: string[]
): QueryPlanStep => {
  const boundBefore = [...entry.vars.keys()].filter((v) => boundVars.has(v));
  const newlyBound = [...entry.vars.keys()].filter((v) => !boundVars.has(v));
  const keyLookup = isAtomKeyCovered(entry, boundVars);
  const bounds =
    blockLen === 1
      ? extractRangeBounds(entry.atom, body, at, emptyVars)
      : undefined;
  const rowsObj = db.facts.get(entry.atom.relation.name);
  const rangeCount =
    bounds === undefined ? undefined : rowsObj?.countRange?.(bounds);
  const rawEst =
    rangeCount ?? estimateExplainAtomRows(entry, boundBefore, keyLookup);
  const estRows =
    bounds !== undefined && rangeCount === undefined && rowsObj !== undefined
      ? Math.max(
          1,
          Math.round(
            (rawEst *
              estimateSampleSelectivity(rowsObj.lookup([], []), () => true)) /
              100
          )
        )
      : rawEst;
  const { indexUsed, operator } = classifyJoinOperator(
    cyclic,
    rangeCount !== undefined,
    bounds?.position,
    blockLen,
    stepIdx,
    keyLookup,
    entry.constPos.length > 0 || boundBefore.length > 0
  );
  if (
    stepIdx > 0 &&
    boundBefore.length === 0 &&
    entry.constPos.length === 0 &&
    estRows > 1
  ) {
    warnings.push(
      `Cartesian product introduced at ${show(entry.atom)} (${estRows} rows).`
    );
  }
  for (const v of newlyBound) {
    boundVars.add(v);
  }
  return {
    boundVars: boundBefore,
    clause: show(entry.atom),
    estimatedCost: estRows,
    estimatedRows: estRows,
    ...(indexUsed === undefined ? {} : { indexUsed }),
    keyLookup,
    operator,
    outputVars: newlyBound,
    relation: entry.atom.relation.name,
  };
};

const explainJoinBlock = (
  db: ExplainDatabaseView,
  body: readonly Literal[],
  at: number,
  boundVars: Set<string>,
  steps: QueryPlanStep[],
  warnings: string[]
): { readonly cost: number; readonly end: number; readonly rows: number } => {
  const { blockAtoms, end } = collectJoinBlockAtoms(db, body, at);
  if (blockAtoms.length === 0) {
    return { cost: 0, end: at, rows: 1 };
  }
  const emptyVars = new Map<string, unknown>();
  const plan = orderJoinAtoms(blockAtoms, emptyVars);
  const cyclic = isUnanchoredCycle(blockAtoms, emptyVars);
  for (let stepIdx = 0; stepIdx < plan.order.length; stepIdx += 1) {
    const entry = blockAtoms[plan.order[stepIdx] as number] as PlanJoinAtom;
    steps.push(
      buildJoinPlanStep(
        db,
        body,
        at,
        blockAtoms.length,
        stepIdx,
        entry,
        cyclic,
        emptyVars,
        boundVars,
        warnings
      )
    );
  }
  return { cost: plan.estimatedCost, end, rows: plan.estimatedRows };
};

const explainSingleLiteral = (
  lit: Literal,
  boundVars: Set<string>,
  currentRows: number,
  steps: QueryPlanStep[]
): { readonly cost: number; readonly rows: number } => {
  const vars = [...termVariables(lit)];
  const boundBefore = vars.filter((v) => boundVars.has(v));
  const newlyBound = vars.filter((v) => !boundVars.has(v));
  let operator: PhysicalOperator = "filter";
  let relation: string | undefined;
  let estRows = Math.max(1, Math.floor(currentRows / 2));
  if (isForm(lit, "not")) {
    operator = "anti-probe";
    const inner = lit.parts[0];
    if (inner instanceof Atom) {
      relation = inner.relation.name;
    }
  } else if (isForm(lit, "=", "in", "schema/fits?")) {
    operator = "binding";
    estRows = currentRows;
  } else if (lit instanceof Atom) {
    operator = "index-lookup";
    relation = lit.relation.name;
    estRows = currentRows;
  } else if (lit instanceof DeferredCall) {
    operator = "filter";
  }
  for (const v of newlyBound) {
    boundVars.add(v);
  }
  steps.push({
    boundVars: boundBefore,
    clause: show(lit),
    estimatedCost: currentRows,
    estimatedRows: estRows,
    keyLookup: false,
    operator,
    outputVars: newlyBound,
    ...(relation === undefined ? {} : { relation }),
  });
  return { cost: currentRows, rows: estRows };
};

/** Generates a static cost-based `QueryExplainPlan` from a precompiled query and database view. */
export const explainCompiledQuery = (
  db: ExplainDatabaseView,
  compiled: CompiledQuery
): QueryExplainPlan => {
  const derivedNames = new Set(db.rules.map((r) => r.head.relation.name));
  const warnings: string[] = [];
  const branches: QueryBranchPlan[] = [];
  let usesMagicSets = false;
  let totalCost = 0;
  let totalRows = 0;
  for (let bi = 0; bi < compiled.bodies.length; bi += 1) {
    const body = compiled.bodies[bi] as readonly Literal[];
    const boundVars = new Set<string>();
    const steps: QueryPlanStep[] = [];
    let branchCost = 0;
    let branchRows = 1;
    let at = 0;
    while (at < body.length) {
      const lit = body[at] as Literal;
      if (lit instanceof Atom && derivedNames.has(lit.relation.name)) {
        usesMagicSets = db.goalDirected;
      }
      const ie = detectIeJoinBlock(body, at);
      if (ie !== undefined) {
        const lSize = db.facts.get(ie.leftAtom.relation.name)?.size ?? 0;
        const rSize = db.facts.get(ie.rightAtom.relation.name)?.size ?? 0;
        if (lSize >= IEJOIN_THRESHOLD && rSize >= IEJOIN_THRESHOLD) {
          const est = Math.max(lSize, rSize);
          steps.push({
            boundVars: [...boundVars],
            clause: `${show(ie.leftAtom)} ⋈ ${show(ie.rightAtom)}`,
            estimatedCost: est,
            estimatedRows: est,
            indexUsed: "iejoin-sorted-arrays",
            keyLookup: false,
            operator: "iejoin",
            outputVars: [
              ...termVariables(ie.leftAtom),
              ...termVariables(ie.rightAtom),
            ].filter((v) => !boundVars.has(v)),
          });
          for (const v of termVariables(ie.leftAtom)) {
            boundVars.add(v);
          }
          for (const v of termVariables(ie.rightAtom)) {
            boundVars.add(v);
          }
          branchCost += est;
          branchRows = est;
          at = ie.end;
          continue;
        }
      }
      if (isPlainJoinable(lit) && db.facts.has(lit.relation.name)) {
        const joined = explainJoinBlock(
          db,
          body,
          at,
          boundVars,
          steps,
          warnings
        );
        branchCost += joined.cost;
        branchRows = joined.rows;
        at = joined.end;
        continue;
      }
      const single = explainSingleLiteral(lit, boundVars, branchRows, steps);
      branchCost += single.cost;
      branchRows = single.rows;
      at += 1;
    }
    branches.push({
      branchIndex: bi,
      estimatedCost: branchCost,
      estimatedRows: branchRows,
      steps,
    });
    totalCost += branchCost;
    totalRows += branchRows;
  }
  return {
    branches,
    outputs: compiled.outputs,
    totalEstimatedCost: totalCost,
    totalEstimatedRows: totalRows,
    usesMagicSets,
    warnings,
  };
};

/** Compiles a goal (or a `["find", template, goal]` form when `options` requests `{ explain: true }`) for query/EXPLAIN execution. */
export const compileQueryOrExplainFind = (
  target: unknown,
  options: unknown
): Effect.Effect<CompiledQuery, LogicError> =>
  isPlainObject(options) && options.explain === true
    ? compileExplainTarget(target)
    : compileQuery(target);

/** Compiles a goal or `["find", template, goal]` question for static EXPLAIN, validating `find` template safety identically to `askDatabase` and narrowing `outputs` to variables referenced by `template`. */
const compileExplainTarget = (
  target: unknown
): Effect.Effect<CompiledQuery, LogicError> => {
  if (!isForm(target, "find")) {
    return compileQuery(target);
  }
  return compiling((): CompiledQuery => {
    const plans = questionPlans(target, () => false);
    const allBound = new Set<string>();
    for (const p of plans) {
      for (const name of p.bound) {
        allBound.add(name);
      }
    }
    const needed = new Set(wants(target.parts[0], allBound));
    const outputs = [...new Set(termVariables(target.parts[1]))].filter(
      (name) => needed.has(name)
    );
    return {
      bodies: plans.map(({ body }) => body),
      outputs,
    };
  });
};

/** Compiles `goal` (or a `find` question) and computes its static cost-based `QueryExplainPlan` against `database`. */
export const explainQuery = (
  database: ExplainDatabaseView,
  goal: unknown
): Effect.Effect<QueryExplainPlan, LogicError> =>
  Effect.map(compileExplainTarget(goal), (compiled) =>
    explainCompiledQuery(database, compiled)
  );
