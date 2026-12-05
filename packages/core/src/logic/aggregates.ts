// Generated from specs/aggregates.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Aggregates combine values a rule body matches into one value per group (and back the `aggregate` module on plain lists).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] anyValues unconditionally accepts any list of values (returning null/undefined) (proved: true, proof/valid?: true)
 */

import { Effect, Exit, Option } from "effect";
import { asLogicFailure, expectsSuffix } from "@/errors/evaluation";
import { medianLowerIndex, medianUpperIndex, prefersByKey, prefersShortest } from "@/logic/aggregate-kernel";
import { isBuiltinLatticeAggregate } from "@/logic/calm-kernel";
import { compareValues, type CustomMerge, DeferredCall, invoke, type LionFunction, type MergeKind, show, valueKey } from "@/logic/terms";
import { compareNumbers, isNumber, type LionNumber, quotient, sum as add } from "@/numbers/exact";

export interface Aggregator {
  /** Describes why the values cannot be combined, or undefined when they can. */
  readonly check: (values: readonly unknown[]) => string | undefined;
  /** Combines the values. Runs only after `check` accepts them. */
  readonly fold: (values: readonly unknown[]) => unknown;
  /**
   * Lattice aggregates combine one more value into a result that only moves
   * one way, so a recursive rule can aggregate with them and still settle.
   * `join(fold(values), value)` equals `fold([...values, value])`.
   */
  readonly join?: (current: unknown, value: unknown) => unknown;
  /**
   * The result is one of the values, so the match that produced it explains
   * the result on its own.
   */
  readonly selects: boolean;
}

const ON_LIST = new Map<string, unknown>();

const anyValues = (): undefined =>
  undefined;

const onlyNumbers = (values: readonly unknown[]): string | undefined => {
  const bad = (values).find(((value) => !(isNumber(value))));
  return bad === undefined ? undefined : expectsSuffix("numbers", bad);
};

/** Numbers and strings both have a natural order; mixing them does not. */
const onlyComparable = (values: readonly unknown[]): string | undefined => {
  const first = values[0];
  if (first === undefined) {
    return;
  }
  const numbers = isNumber(first);
  const bad = (values).find(((value) => numbers ? !(isNumber(value)) : ((typeof value) !== "string")));
  return bad === undefined ? undefined : `expects all numbers or all strings, but found ${show(first)} and ${show(bad)}`;
};

const onlyLists = (values: readonly unknown[]): string | undefined => {
  const bad = (values).find(((value) => !((Array.isArray(value) || ((typeof value) === "string")))));
  return bad === undefined ? undefined : expectsSuffix("lists or strings", bad);
};

const onlyArrays = (values: readonly unknown[]): string | undefined => {
  const bad = (values).find(((value) => !(Array.isArray(value))));
  return bad === undefined ? undefined : expectsSuffix("lists", bad);
};

/** `[key, value]` pairs whose keys are all numbers or all strings. */
const onlyPairs = (values: readonly unknown[]): string | undefined => {
  const bad = (values).find(((value) => !((Array.isArray(value) && ((value).length === 2)))));
  if (bad !== undefined) {
    return expectsSuffix("[key, value] pairs", bad);
  }
  return onlyComparable(((values as readonly [unknown, unknown][])).map(((pair) => pair[0])));
};

/** The exact middle number, or the exact mean of the two middle numbers. */
const median = (values: readonly unknown[]): unknown => {
  if ((values).length === 0) {
    return null;
  }
  const ordered = [...((values as readonly LionNumber[]))].sort(compareNumbers);
  const lo = medianLowerIndex((ordered).length);
  const hi = medianUpperIndex((ordered).length);
  return lo === hi ? ordered[lo] : quotient(add((ordered[lo] as LionNumber), (ordered[hi] as LionNumber)), 2);
};

/** The value of the `[key, value]` pair with the least or greatest key; ties go to the smaller value. */
const byKey = (descending: boolean): (values: readonly unknown[]) => unknown =>
  (values: readonly unknown[]) => {
  if ((values).length === 0) {
    return null;
  }
  const pairs = values as readonly [unknown, unknown][];
  let best = pairs[0] as [unknown, unknown];
  for (let at = 1; at < (pairs).length; at += 1) {
    const pair = pairs[at] as [unknown, unknown];
    const order = compareValues(pair[0], best[0]);
    if (prefersByKey(descending, order, (order === 0 ? compareValues(pair[1], best[1]) : 0))) {
      best = pair;
    }
  }
  return best[1];
};

/** The exact sum of numbers. */
const sum = (values: readonly unknown[]): LionNumber =>
  ((values as readonly LionNumber[])).reduce<LionNumber>(add, 0);

const distinct = (values: readonly unknown[]): unknown[] => {
  const unique = new Map<string, unknown>();
  for (const value of values) {
    (unique).set(valueKey(value), value);
  }
  return [...(unique).values()];
};

const sorted = (values: readonly unknown[]): unknown[] =>
  [...(values)].sort(compareValues);

/** A lattice aggregate that keeps whichever value `better` prefers. */
const selecting = (check: Aggregator["check"], better: (value: unknown, current: unknown) => boolean): Aggregator => {
  const join = (current: unknown, value: unknown) => better(value, current) ? value : current;
  return { check, "fold": ((values) => (values).length === 0 ? null : values.reduce(join)), join, "selects": true };
};

const length = (value: unknown): number =>
  ((value as string | unknown[])).length;

const union = (values: readonly unknown[]): unknown[] =>
  sorted(distinct(((values as readonly unknown[][])).flat()));

/** Registers the function an aggregate of a kind calls on a list. */
export const registerAggregate = (kind: string, onList: unknown): void => {
  (ON_LIST).set(kind, onList);
};

/** An aggregate of a kind over a term, as a rule head holds one. */
export const aggregateCall = (kind: MergeKind, term: unknown): DeferredCall =>
  (typeof kind) === "string" ? new DeferredCall((ON_LIST).get(kind), `aggregate/${kind}`, [term], kind) : new DeferredCall(kind.fn, kind.written, [term], kind);

/** True when a built-in aggregate or solver-certified custom merge forms a join-semilattice. */
export const isLatticeMerge = (kind: MergeKind): boolean =>
  (typeof kind) === "string" ? isBuiltinLatticeAggregate(kind) : kind.aci;

/** Runs a user-defined two-argument merge lambda synchronously inside aggregation. */
const runCustomJoin = (custom: CustomMerge, current: unknown, value: unknown): unknown => {
  const exit = Effect.runSyncExit((invoke((custom.fn as LionFunction), [current, value]) as Effect.Effect<unknown, unknown>));
  if (Exit.isSuccess(exit)) {
    return exit.value;
  }
  const error = Option.getOrUndefined(Exit.findErrorOption(exit));
  throw asLogicFailure((error ?? "merge failed"));
};

const customAggregator = (custom: CustomMerge): Aggregator => {
  const join = (current: unknown, value: unknown) => runCustomJoin(custom, current, value);
  return { "check": anyValues, "fold": (values) => (values).length === 0 ? null : values.reduce(join), ...(custom.aci ? { join } : {}), "selects": false };
};

/** Resolves a built-in aggregate name or custom merge descriptor into an `Aggregator`. */
export const aggregator = (kind: MergeKind): Aggregator => {
  if ((typeof kind) !== "string") {
    return customAggregator(kind);
  }
  const found = AGGREGATORS[kind];
  if (found === undefined) {
    throw new Error(`Unknown aggregate "${kind}".`);
  }
  return found;
};

/** Canonical [aggregates] hint for nested aggregate calls inside a rule head. */
export const aggregateWholeArgHint = (kind: string): string =>
  ` As a whole argument of a rule head, aggregate/${kind} combines one value from every match. To combine each match's own list, do it in the body, as in ["=", "?result", ["aggregate/${kind}", "?list"]].`;

/** Canonical [aggregates] error when an aggregate is called on a non-list in plain code. */
export const aggregatePlainListMsg = (kind: string, shownList: string): string =>
  `aggregate/${kind} expects a list, but found ${shownList}. An aggregate combines a rule's matches only as a whole argument of the rule's head.`;

/** Canonical [aggregates] lint warning when a relation mixes aggregating and non-aggregating rules. */
export const aggregateMixedRelationMsg = (rel: string): string =>
  `Relation "${rel}" mixes an aggregating rule with a non-aggregating rule; compute the aggregate in a separate helper relation.`;

/** Canonical [aggregates] lint warning for non-unique join fanout inflating an aggregate. */
export const aggregateJoinFanoutMsg = (aggName: string, measuredName: string, detail: string, colList: string): string =>
  `${aggName} over "${measuredName}" may be inflated by joining "${detail}" on non-unique column ${colList}: each "${measuredName}" row is counted once per matching "${detail}" row. Pre-aggregate "${detail}" in a separate rule grouped by ${colList} before joining, or use aggregate/countUnique.`;

export const AGGREGATORS: Readonly<Record<string, Aggregator>> = { "count": { "check": anyValues, "fold": ((values) => (values).length), "selects": false }, "countUnique": { "check": anyValues, "fold": ((values) => (distinct(values)).length), "selects": false }, "sum": { "check": onlyNumbers, "fold": sum, "selects": false }, "mean": { "check": onlyNumbers, "fold": ((values) => (values).length === 0 ? null : quotient(sum(values), (values).length)), "selects": false }, "median": { "check": onlyNumbers, "fold": median, "selects": false }, "argMin": { "check": onlyPairs, "fold": byKey(false), "selects": false }, "argMax": { "check": onlyPairs, "fold": byKey(true), "selects": false }, "min": selecting(onlyComparable, ((value, current) => compareValues(value, current) < 0)), "max": selecting(onlyComparable, ((value, current) => 0 < compareValues(value, current))), "shortest": selecting(onlyLists, ((value, current) => {
  const la = length(value);
  const lb = length(current);
  return prefersShortest(la, lb, (la === lb ? compareValues(value, current) : 0));
})), "union": { "check": onlyArrays, "fold": union, "join": ((current, value) => union([current, value])), "selects": false }, "collect": { "check": anyValues, "fold": sorted, "selects": false }, "unique": { "check": anyValues, "fold": ((values) => sorted(distinct(values))), "selects": false } };

/** Aggregates that can go through recursion. */
export const LATTICE_AGGREGATES: readonly string[] = (Object.keys(AGGREGATORS)).filter(((kind) => AGGREGATORS[kind]?.join !== undefined));
