// Generated from specs/self-join-aggregate.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Semantics-preserving SelfJoinAggregate Datalog optimizer pass turning key-grouped self-join inequalities (`v1 < v2`) into O(N) single-pass `min != max` scans while preserving lazy canonical `why` provenance.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] selfJoinSpanHasWitness is sound and complete: lo == hi makes v1 < v2 unsatisfiable and lo < hi supplies witness (lo, hi) (proved: true, proof/valid?: true)
 * - [prove] isStrictSelfJoinOp and selfJoinOpKind classify strict numeric and string inequalities and reject inclusive or equality ops (proved: true, proof/valid?: true)
 */

import { Atom, compareValues, DeferredCall, isData, LogicVariable, nameOf, sameValue, valueKey } from "@/logic/terms";
import { isNumber } from "@/numbers/exact";

export interface SelfJoinRowsLike {
  readonly size: number;
  readonly values: () => Iterable<readonly unknown[]>;
}

export interface SelfJoinHeadArg {
  readonly col: number;
  readonly isConst: boolean;
  readonly value: unknown;
}

export interface SelfJoinAggregatePlan {
  readonly constChecks: readonly (readonly [number, unknown])[];
  readonly dupChecks: readonly (readonly [number, number])[];
  readonly groupCols: readonly number[];
  readonly headArgs: readonly SelfJoinHeadArg[];
  readonly kind: "number" | "string";
  readonly relation: string;
  readonly valueCol: number;
}

interface GroupExtremes {
  max: unknown;
  min: unknown;
  readonly sample: readonly unknown[];
}

interface MatchedAtoms {
  readonly constChecks: readonly (readonly [number, unknown])[];
  readonly dupChecks: readonly (readonly [number, number])[];
  readonly groupCols: readonly number[];
  readonly sharedVarPos: ReadonlyMap<string, number>;
  readonly valueCol: number;
}

/** True when `op` is a strict total-order inequality eligible for single-pass `min < max` self-join aggregation. */
export const isStrictSelfJoinOp = (op: string): boolean =>
  (op === "number/lessThan") || (op === "number/greaterThan") || (op === "string/lessThan") || (op === "string/greaterThan");

/** Returns the homogeneous value domain (`"number"` or `"string"`) required by strict self-join comparison `op`, or `""` if unsupported. */
export const selfJoinOpKind = (op: string): string => {
  if ((op === "number/lessThan") || (op === "number/greaterThan")) {
    return "number";
  }
  if ((op === "string/lessThan") || (op === "string/greaterThan")) {
    return "string";
  }
  return "";
};

/** True iff a group's observed `[minVal, maxVal]` span contains an ordered distinct pair `v1 < v2`. */
export const selfJoinSpanHasWitness = (minVal: number, maxVal: number): boolean =>
  minVal < maxVal;

const parseSelfJoinCmp = (cmp: unknown): { readonly kind: "number" | "string"; readonly v1: string; readonly v2: string } | undefined => {
  if (!((cmp instanceof DeferredCall)) || (cmp.args.length !== 2)) {
    return undefined;
  }
  const op = nameOf(cmp.fn);
  if ((op === undefined) || !(isStrictSelfJoinOp(op))) {
    return undefined;
  }
  const a0 = cmp.args[0];
  const a1 = cmp.args[1];
  if (!((a0 instanceof LogicVariable)) || !((a1 instanceof LogicVariable)) || (a0.name === a1.name)) {
    return undefined;
  }
  return { "kind": (selfJoinOpKind(op) as "number" | "string"), "v1": a0.name, "v2": a1.name };
};

const countAtomVars = (atom: Atom): ReadonlyMap<string, number> => {
  const counts = new Map(([] as readonly (readonly [string, number])[]));
  for (const arg of atom.args) {
    if (arg instanceof LogicVariable) {
      counts.set(arg.name, ((counts.get(arg.name) ?? 0) + 1));
    }
  }
  return counts;
};

const isIndependentPrivateVarPair = (n1: string, n2: string, c1: ReadonlyMap<string, number>, c2: ReadonlyMap<string, number>): boolean =>
  (c1.get(n1) === 1) && !(c2.has(n1)) && (c2.get(n2) === 1) && !(c1.has(n2));

const isValueVarPair = (n1: string, n2: string, v1: string, v2: string): boolean =>
  ((n1 === v1) && (n2 === v2)) || ((n1 === v2) && (n2 === v1));

const mentionsEitherVar = (n1: string, n2: string, v1: string, v2: string): boolean =>
  (n1 === v1) || (n1 === v2) || (n2 === v1) || (n2 === v2);

const isCompatibleSelfJoinPair = (a1: Atom, a2: Atom): boolean =>
  a1.plain && a2.plain && (a1.relation.computed === undefined) && (a1.relation.name === a2.relation.name) && (a1.args.length === a2.args.length);

const recordSharedVar = (name: string, col: number, sharedVarPos: Map<string, number>, groupCols: number[], dupChecks: (readonly [number, number])[]): void => {
  const prev = sharedVarPos.get(name);
  if (prev !== undefined) {
    dupChecks.push([prev, col]);
  } else {
    {
      sharedVarPos.set(name, col);
      groupCols.push(col);
    }
  }
};

const matchSelfJoinAtoms = (a1: Atom, a2: Atom, v1: string, v2: string): MatchedAtoms | undefined => {
  if (!(isCompatibleSelfJoinPair(a1, a2))) {
    return undefined;
  }
  const c1 = countAtomVars(a1);
  const c2 = countAtomVars(a2);
  const constChecks = [] as (readonly [number, unknown])[];
  const dupChecks = [] as (readonly [number, number])[];
  const groupCols = [] as number[];
  const sharedVarPos = new Map(([] as readonly (readonly [string, number])[]));
  let valueCol = -1;
  for (let i = 0; i < a1.args.length; i += 1) {
    const arg1 = a1.args[i];
    const arg2 = a2.args[i];
    if ((arg1 instanceof LogicVariable) && (arg2 instanceof LogicVariable)) {
      {
        const n1 = arg1.name;
        const n2 = arg2.name;
        if (isValueVarPair(n1, n2, v1, v2)) {
          {
            if (valueCol !== -1) {
              return undefined;
            }
            valueCol = i;
            continue;
          }
        }
        if (mentionsEitherVar(n1, n2, v1, v2)) {
          return undefined;
        }
        if (n1 === n2) {
          {
            recordSharedVar(n1, i, sharedVarPos, groupCols, dupChecks);
            continue;
          }
        }
        if (isIndependentPrivateVarPair(n1, n2, c1, c2)) {
          continue;
        }
        return undefined;
      }
    }
    if (isData(arg1) && isData(arg2) && sameValue(arg1, arg2)) {
      {
        constChecks.push([i, arg1]);
        continue;
      }
    }
    return undefined;
  }
  if (valueCol === -1) {
    return undefined;
  }
  return { constChecks, dupChecks, groupCols, sharedVarPos, valueCol };
};

const buildSelfJoinHeadArgs = (head: Atom, sharedVarPos: ReadonlyMap<string, number>): readonly SelfJoinHeadArg[] | undefined => {
  if (!(head.plain)) {
    return undefined;
  }
  const out = [] as SelfJoinHeadArg[];
  for (const arg of head.args) {
    if (arg instanceof LogicVariable) {
      {
        const col = sharedVarPos.get(arg.name);
        if (col === undefined) {
          return undefined;
        }
        out.push({ col, "isConst": false, "value": undefined });
        continue;
      }
    }
    if (isData(arg)) {
      {
        out.push({ "col": -1, "isConst": true, "value": arg });
        continue;
      }
    }
    return undefined;
  }
  return out;
};

/** Detects a pure, non-recursive key-grouped self-join inequality (`R(g, v1), R(g, v2), v1 < v2`) whose inequality variables are projected away from `head`, returning a single-pass `min != max` execution plan. */
export const detectSelfJoinAggregate = (head: Atom, body: readonly unknown[]): SelfJoinAggregatePlan | undefined => {
  if (body.length !== 3) {
    return undefined;
  }
  const a1 = body[0];
  const a2 = body[1];
  const cmp = body[2];
  if (!((a1 instanceof Atom)) || !((a2 instanceof Atom))) {
    return undefined;
  }
  if (a1.relation.name === head.relation.name) {
    return undefined;
  }
  const parsedCmp = parseSelfJoinCmp(cmp);
  if (parsedCmp === undefined) {
    return undefined;
  }
  const matched = matchSelfJoinAtoms(a1, a2, parsedCmp.v1, parsedCmp.v2);
  if (matched === undefined) {
    return undefined;
  }
  const headArgs = buildSelfJoinHeadArgs(head, matched.sharedVarPos);
  if (headArgs === undefined) {
    return undefined;
  }
  return { "constChecks": matched.constChecks, "dupChecks": matched.dupChecks, "groupCols": matched.groupCols, headArgs, "kind": parsedCmp.kind, "relation": a1.relation.name, "valueCol": matched.valueCol };
};

const tupleMatchesPlanFilters = (tuple: readonly unknown[], plan: SelfJoinAggregatePlan): boolean => {
  for (const [col, val] of plan.constChecks) {
    if (!(sameValue(tuple[col], val))) {
      return false;
    }
  }
  for (const [c1, c2] of plan.dupChecks) {
    if (!(sameValue(tuple[c1], tuple[c2]))) {
      return false;
    }
  }
  return true;
};

const groupKeyForTuple = (tuple: readonly unknown[], groupCols: readonly number[]): string => {
  if (groupCols.length === 0) {
    return "";
  }
  if (groupCols.length === 1) {
    return valueKey(tuple[(groupCols[0] as number)]);
  }
  return valueKey(groupCols.map(((c) => tuple[c])));
};

const projectSelfJoinHead = (headArgs: readonly SelfJoinHeadArg[], sample: readonly unknown[]): readonly unknown[] =>
  headArgs.map(((spec) => spec.isConst ? spec.value : sample[spec.col]));

const valueMatchesKind = (val: unknown, kind: "number" | "string"): boolean =>
  kind === "number" ? isNumber(val) : ((typeof val) === "string");

/** Executes a compiled `SelfJoinAggregatePlan` in O(N) single-pass grouped `min < max` time. Returns `undefined` to fall back if the rule body was augmented (e.g., by demand guards) or contains non-homogeneous values. */
export const trySelfJoinAggregateRule = (plan: SelfJoinAggregatePlan | undefined, bodyLength: number, getRows: (name: string) => SelfJoinRowsLike | undefined): readonly (readonly unknown[])[] | undefined => {
  if ((plan === undefined) || (bodyLength !== 3)) {
    return undefined;
  }
  const rows = getRows(plan.relation);
  if (rows === undefined) {
    return undefined;
  }
  const groups = new Map(([] as readonly (readonly [string, GroupExtremes])[]));
  for (const tuple of rows.values()) {
    if (!(tupleMatchesPlanFilters(tuple, plan))) {
      continue;
    }
    const val = tuple[plan.valueCol];
    if (!(valueMatchesKind(val, plan.kind))) {
      return undefined;
    }
    const gKey = groupKeyForTuple(tuple, plan.groupCols);
    const state = groups.get(gKey);
    if (state === undefined) {
      {
        groups.set(gKey, { "max": val, "min": val, "sample": tuple });
        continue;
      }
    }
    if (compareValues(val, state.min) < 0) {
      state.min = val;
    }
    if (compareValues(val, state.max) > 0) {
      state.max = val;
    }
  }
  const out = [] as (readonly unknown[])[];
  const seen = new Set(([] as readonly string[]));
  for (const state of groups.values()) {
    if (compareValues(state.min, state.max) < 0) {
      {
        const row = projectSelfJoinHead(plan.headArgs, state.sample);
        const rk = valueKey(row);
        if (!(seen.has(rk))) {
          {
            seen.add(rk);
            out.push(row);
          }
        }
      }
    }
  }
  return out;
};
