/**
 * Fast synchronous Datalog execution operators: DP-ordered nested-probe join with canonical slot order, single-atom `not` anti-probe, and comparison filter pushdown.
 */

import type { ResourceLimitError } from "@/errors/evaluation";
import type { PlanJoinAtom, PlanTupleRows } from "@/logic/planner";
import type { ResourceAccount } from "@/logic/resource";
import {
  type Atom,
  DeferredCall,
  isData,
  LogicForm,
  LogicVariable,
  nameOf,
  sameValue,
} from "@/logic/terms";
import { compareNumbers, isNumber } from "@/numbers/exact";

export interface FastProbeOutcome {
  readonly error?: ResourceLimitError;
  readonly rows: readonly ReadonlyMap<string, unknown>[];
}

export interface CompiledProbeStep {
  readonly atomIndex: number;
  readonly boundConstPos: readonly number[];
  readonly boundConstVals: readonly unknown[];
  readonly boundVarNames: readonly string[];
  readonly boundVarPos: readonly number[];
  readonly freeBindings: readonly (readonly [number, string])[];
  readonly rows: PlanTupleRows;
  readonly selfChecks: readonly (readonly [number, number])[];
}

interface MatchedRowRecord {
  readonly tuples: readonly (readonly unknown[])[];
  readonly vars: ReadonlyMap<string, unknown>;
}

export const compileProbeSteps = (
  atoms: readonly PlanJoinAtom[],
  order: readonly number[],
  startVars: ReadonlyMap<string, unknown>
): readonly CompiledProbeStep[] => {
  const bound = new Set<string>(startVars.keys());
  const steps: CompiledProbeStep[] = [];
  for (const atomIndex of order) {
    const entry = atoms[atomIndex] as PlanJoinAtom;
    const boundVarPos: number[] = [];
    const boundVarNames: string[] = [];
    const freeBindings: [number, string][] = [];
    const selfChecks: [number, number][] = [];
    const firstPos = new Map<string, number>();
    for (const [name, positions] of entry.vars) {
      if (bound.has(name)) {
        for (const p of positions) {
          boundVarPos.push(p);
          boundVarNames.push(name);
        }
      } else {
        const primary = positions[0] as number;
        firstPos.set(name, primary);
        freeBindings.push([primary, name]);
        for (let k = 1; k < positions.length; k += 1) {
          selfChecks.push([primary, positions[k] as number]);
        }
      }
    }
    for (const name of firstPos.keys()) {
      bound.add(name);
    }
    steps.push({
      atomIndex,
      boundConstPos: entry.constPos,
      boundConstVals: entry.constVals,
      boundVarNames,
      boundVarPos,
      freeBindings,
      rows: entry.rows,
      selfChecks,
    });
  }
  return steps;
};

const tuplePassesSelfChecks = (
  tuple: readonly unknown[],
  checks: readonly (readonly [number, number])[]
): boolean => {
  for (const [p0, p1] of checks) {
    if (!sameValue(tuple[p0], tuple[p1])) {
      return false;
    }
  }
  return true;
};

export interface ProbeScratch {
  readonly pos: readonly (readonly number[])[];
  readonly vals: unknown[][];
}

export const makeProbeScratch = (
  steps: readonly CompiledProbeStep[]
): ProbeScratch => {
  const pos = steps.map((step) => [...step.boundConstPos, ...step.boundVarPos]);
  const vals = steps.map((step) => {
    const arr = new Array<unknown>(
      step.boundConstPos.length + step.boundVarPos.length
    );
    for (let i = 0; i < step.boundConstPos.length; i += 1) {
      arr[i] = step.boundConstVals[i];
    }
    return arr;
  });
  return { pos, vals };
};

const fillProbeVals = (
  step: CompiledProbeStep,
  vals: unknown[],
  current: ReadonlyMap<string, unknown>
): void => {
  const offset = step.boundConstPos.length;
  for (let i = 0; i < step.boundVarPos.length; i += 1) {
    vals[offset + i] = current.get(step.boundVarNames[i] as string);
  }
};

const applyStepBindings = (
  step: CompiledProbeStep,
  tuple: readonly unknown[],
  current: Map<string, unknown>,
  matchedTuples?: (readonly unknown[])[]
): void => {
  if (matchedTuples !== undefined) {
    matchedTuples[step.atomIndex] = tuple;
  }
  for (const [col, name] of step.freeBindings) {
    current.set(name, tuple[col]);
  }
};

const clearStepBindings = (
  step: CompiledProbeStep,
  current: Map<string, unknown>
): void => {
  for (const [, name] of step.freeBindings) {
    current.delete(name);
  }
};

/** Walks compiled probe `steps` synchronously, invoking `onLeaf` at each complete match (`"stop"` exits early, `ResourceLimitError` aborts). */
export const walkCompiledProbeSteps = (
  steps: readonly CompiledProbeStep[],
  scratch: ProbeScratch,
  current: Map<string, unknown>,
  onLeaf: () => ResourceLimitError | "stop" | undefined,
  matchedTuples?: (readonly unknown[])[],
  budget?: ResourceAccount
): ResourceLimitError | undefined => {
  let limitErr: ResourceLimitError | undefined;
  let stopped = false;

  const finishLeaf = (): void => {
    const outcome = onLeaf();
    if (outcome === "stop") {
      stopped = true;
    } else if (outcome !== undefined) {
      limitErr = outcome;
    }
  };

  const recurse = (depth: number): void => {
    if (stopped || limitErr !== undefined) {
      return;
    }
    if (depth === steps.length) {
      finishLeaf();
      return;
    }
    const step = steps[depth] as CompiledProbeStep;
    const pos = scratch.pos[depth] as readonly number[];
    const vals = scratch.vals[depth] as unknown[];
    fillProbeVals(step, vals, current);
    for (const tuple of step.rows.lookup(pos, vals)) {
      const tickErr = budget?.tick(1);
      if (tickErr !== undefined) {
        limitErr = tickErr;
        return;
      }
      if (
        step.selfChecks.length > 0 &&
        !tuplePassesSelfChecks(tuple, step.selfChecks)
      ) {
        continue;
      }
      applyStepBindings(step, tuple, current, matchedTuples);
      recurse(depth + 1);
      clearStepBindings(step, current);
      if (stopped || limitErr !== undefined) {
        return;
      }
    }
  };

  recurse(0);
  return limitErr;
};

const compareMatchedBySlots = (
  atoms: readonly PlanJoinAtom[],
  a: MatchedRowRecord,
  b: MatchedRowRecord
): number => {
  for (let i = 0; i < atoms.length; i += 1) {
    const rows = (atoms[i] as PlanJoinAtom).rows;
    const diff =
      rows.slotOf(a.tuples[i] as readonly unknown[]) -
      rows.slotOf(b.tuples[i] as readonly unknown[]);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
};

/** Executes a DP-ordered nested-probe join synchronously with exact canonical slot ordering. */
export const executeOrderedProbeJoin = (
  atoms: readonly PlanJoinAtom[],
  order: readonly number[],
  startVars: ReadonlyMap<string, unknown>,
  budget?: ResourceAccount
): FastProbeOutcome => {
  const steps = compileProbeSteps(atoms, order, startVars);
  const current = new Map<string, unknown>(startVars);
  const matchedTuples = new Array<readonly unknown[]>(atoms.length);
  const isIdentityOrder = order.every((idx, pos) => idx === pos);
  const plainOut: ReadonlyMap<string, unknown>[] = [];
  const keyedOut: MatchedRowRecord[] = [];
  const limitErr = walkCompiledProbeSteps(
    steps,
    makeProbeScratch(steps),
    current,
    () => {
      const snapshot = new Map(current);
      if (isIdentityOrder) {
        plainOut.push(snapshot);
      } else {
        keyedOut.push({ tuples: [...matchedTuples], vars: snapshot });
      }
      return budget?.chargeSlots(current.size || 1, 1);
    },
    isIdentityOrder ? undefined : matchedTuples,
    budget
  );
  if (limitErr !== undefined) {
    return { error: limitErr, rows: [] };
  }
  if (isIdentityOrder) {
    return { rows: plainOut };
  }
  if (keyedOut.length > 1) {
    const rows0 = (atoms[0] as PlanJoinAtom).rows;
    const decorated = keyedOut.map((rec) => ({
      rec,
      slot0: rows0.slotOf(rec.tuples[0] as readonly unknown[]),
    }));
    decorated.sort((a, b) =>
      a.slot0 === b.slot0
        ? compareMatchedBySlots(atoms, a.rec, b.rec)
        : a.slot0 - b.slot0
    );
    return { rows: decorated.map((d) => d.rec.vars) };
  }
  return { rows: keyedOut.map((r) => r.vars) };
};

interface CountableRows {
  readonly count?: (
    positions: readonly number[],
    values: readonly unknown[]
  ) => number;
}

interface CompiledAntiProbe {
  readonly constPos: readonly number[];
  readonly constVals: readonly unknown[];
  readonly count: (
    positions: readonly number[],
    values: readonly unknown[]
  ) => number;
  readonly hasDupVar: boolean;
  readonly varNames: readonly string[];
  readonly varPos: readonly number[];
}

const compileAntiProbe = (
  literal: unknown,
  getReadableRows: (name: string) => CountableRows | undefined
): CompiledAntiProbe | undefined => {
  if (!(literal instanceof LogicForm) || literal.form !== "not") {
    return undefined;
  }
  const inner = literal.parts[0];
  if (
    !(
      inner instanceof Object &&
      "relation" in inner &&
      "plain" in inner &&
      (inner as Atom).plain
    ) ||
    (inner as Atom).relation.computed !== undefined
  ) {
    return undefined;
  }
  const atom = inner as Atom;
  const rows = getReadableRows(atom.relation.name);
  if (rows?.count === undefined) {
    return undefined;
  }
  const count = (positions: readonly number[], values: readonly unknown[]) =>
    (rows.count as NonNullable<CountableRows["count"]>)(positions, values);
  const constPos: number[] = [];
  const constVals: unknown[] = [];
  const varPos: number[] = [];
  const varNames: string[] = [];
  const seenVar = new Set<string>();
  let hasDupVar = false;
  for (let i = 0; i < atom.args.length; i += 1) {
    const arg = atom.args[i];
    if (arg instanceof LogicVariable) {
      if (seenVar.has(arg.name)) {
        hasDupVar = true;
      }
      seenVar.add(arg.name);
      varPos.push(i);
      varNames.push(arg.name);
    } else if (isData(arg)) {
      constPos.push(i);
      constVals.push(arg);
    } else {
      return undefined;
    }
  }
  return { constPos, constVals, count, hasDupVar, varNames, varPos };
};

/** Fast synchronous anti-probe for single-atom `["not", Atom]` over a readable `Rows` table. Returns `undefined` to fall back. */
const tryFastNegationFilter = (
  literal: unknown,
  answers: readonly ReadonlyMap<string, unknown>[],
  getReadableRows: (name: string) => CountableRows | undefined,
  budget?: ResourceAccount
): FastProbeOutcome | undefined => {
  const compiled = compileAntiProbe(literal, getReadableRows);
  if (compiled === undefined) {
    return undefined;
  }
  const out: ReadonlyMap<string, unknown>[] = [];
  const scratchPos = new Array<number>(
    compiled.constPos.length + compiled.varPos.length
  );
  const scratchVals = new Array<unknown>(
    compiled.constPos.length + compiled.varPos.length
  );
  for (let i = 0; i < compiled.constPos.length; i += 1) {
    scratchPos[i] = compiled.constPos[i] as number;
    scratchVals[i] = compiled.constVals[i];
  }
  for (const vars of answers) {
    if (budget !== undefined) {
      const err = budget.tick(1);
      if (err !== undefined) {
        return { error: err, rows: [] };
      }
    }
    let len = compiled.constPos.length;
    for (let i = 0; i < compiled.varPos.length; i += 1) {
      const name = compiled.varNames[i] as string;
      if (!vars.has(name)) {
        if (compiled.hasDupVar) {
          return undefined;
        }
        continue;
      }
      const val = vars.get(name);
      if (!isData(val)) {
        return undefined;
      }
      scratchPos[len] = compiled.varPos[i] as number;
      scratchVals[len] = val;
      len += 1;
    }
    const pos =
      len === scratchPos.length ? scratchPos : scratchPos.slice(0, len);
    const vals =
      len === scratchVals.length ? scratchVals : scratchVals.slice(0, len);
    if (compiled.count(pos, vals) === 0) {
      out.push(vars);
    }
  }
  return { rows: out };
};

const FAST_CMP_OPS = new Set([
  "number/greaterThan",
  "number/greaterThanOrEqualTo",
  "number/lessThan",
  "number/lessThanOrEqualTo",
  "number/equals?",
  "string/lessThan",
  "string/greaterThan",
  "value/equals?",
]);

const evalFastCmp = (
  op: string,
  a: unknown,
  b: unknown
): boolean | undefined => {
  if (op === "value/equals?") {
    return sameValue(a, b);
  }
  if (op.startsWith("number/")) {
    if (!(isNumber(a) && isNumber(b))) {
      return undefined;
    }
    const cmp = compareNumbers(a, b);
    if (op === "number/greaterThan") {
      return cmp > 0;
    }
    if (op === "number/greaterThanOrEqualTo") {
      return cmp >= 0;
    }
    if (op === "number/lessThan") {
      return cmp < 0;
    }
    if (op === "number/lessThanOrEqualTo") {
      return cmp <= 0;
    }
    return cmp === 0;
  }
  if (typeof a !== "string" || typeof b !== "string") {
    return undefined;
  }
  return op === "string/lessThan" ? a < b : a > b;
};

interface ParsedCompareSpec {
  readonly a0: unknown;
  readonly a1: unknown;
  readonly op: string;
  readonly var0: string | undefined;
  readonly var1: string | undefined;
}

const parseFastCompareSpec = (
  literal: unknown
): ParsedCompareSpec | undefined => {
  if (!(literal instanceof DeferredCall) || literal.args.length !== 2) {
    return undefined;
  }
  const op = nameOf(literal.fn);
  if (op === undefined || !FAST_CMP_OPS.has(op)) {
    return undefined;
  }
  const a0 = literal.args[0];
  const a1 = literal.args[1];
  const var0 = a0 instanceof LogicVariable ? a0.name : undefined;
  const var1 = a1 instanceof LogicVariable ? a1.name : undefined;
  if (
    (var0 === undefined && !isData(a0)) ||
    (var1 === undefined && !isData(a1))
  ) {
    return undefined;
  }
  return { a0, a1, op, var0, var1 };
};

/** Fast synchronous filter for groundable numeric/string comparison `DeferredCall`s. Returns `undefined` to fall back. */
const tryFastCompareFilter = (
  literal: unknown,
  answers: readonly ReadonlyMap<string, unknown>[],
  budget?: ResourceAccount
): FastProbeOutcome | undefined => {
  const spec = parseFastCompareSpec(literal);
  if (spec === undefined) {
    return undefined;
  }
  const out: ReadonlyMap<string, unknown>[] = [];
  for (const vars of answers) {
    const tickErr = budget?.tick(1);
    if (tickErr !== undefined) {
      return { error: tickErr, rows: [] };
    }
    if (
      (spec.var0 !== undefined && !vars.has(spec.var0)) ||
      (spec.var1 !== undefined && !vars.has(spec.var1))
    ) {
      return undefined;
    }
    const ok = evalFastCmp(
      spec.op,
      spec.var0 === undefined ? spec.a0 : vars.get(spec.var0),
      spec.var1 === undefined ? spec.a1 : vars.get(spec.var1)
    );
    if (ok === undefined) {
      return undefined;
    }
    if (ok) {
      out.push(vars);
    }
  }
  return { rows: out };
};

/** Unified synchronous fast-path filter (numeric/string compare + anti-probe negation) with cooperative budget checks. */
export const tryFastFilter = (
  literal: unknown,
  answers: readonly ReadonlyMap<string, unknown>[],
  allowNegation: boolean,
  getReadableRows: (name: string) => CountableRows | undefined,
  budget?: ResourceAccount
): FastProbeOutcome | undefined => {
  const cmp = tryFastCompareFilter(literal, answers, budget);
  if (cmp !== undefined) {
    return cmp;
  }
  return allowNegation
    ? tryFastNegationFilter(literal, answers, getReadableRows, budget)
    : undefined;
};
