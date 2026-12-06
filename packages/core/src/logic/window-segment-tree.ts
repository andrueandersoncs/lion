// Generated from specs/window-segment-tree.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Fanout-16 Window Segment Tree for O(log_16 N) associative sliding-window and range-window aggregation with exact rational arithmetic and holistic-aggregate gating.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isAssociativeWindowBuiltin accepts associative aggregates and forbids holistic median/countUnique/unique/collect (proved: true, proof/valid?: true)
 * - [prove] windowLevelSize strictly shrinks any level size greater than 1 (proved: true, proof/valid?: true)
 */

import { aggregator } from "@/logic/aggregates";
import { asofOpKind, binarySearchByKey, collectPlainVars, headBoundByLeft, isHomogeneousOrdered, partitionKeyOf, sharedAsofPartitions } from "@/logic/asof-join";
import type { CompiledRule, Literal } from "@/logic/compile";
import { clampRangeStart } from "@/logic/range-index-kernel";
import { Atom, compareValues, DeferredCall, LogicVariable, nameOf, type MergeKind, valueKey } from "@/logic/terms";
import { isNumber, quotient, sum, type LionNumber } from "@/numbers/exact";

export interface WindowSegmentTree {
  readonly kind: MergeKind;
  readonly length: number;
  readonly levelsFlat: readonly unknown[];
  readonly levelsFlatStart: readonly number[];
}

interface MeanState {
  readonly n: number;
  readonly total: LionNumber;
}

interface WindowRowsLike {
  readonly size: number;
  readonly slotOf: (tuple: readonly unknown[]) => number;
  readonly values: () => IterableIterator<readonly unknown[]>;
}

interface WindowEntry {
  readonly orderValue: unknown;
  readonly value: unknown;
}

interface WindowBound {
  readonly inclusive: boolean;
  readonly isLower: boolean;
  readonly leftCol: number;
  readonly opKind: string;
}

interface WindowPlan {
  readonly aggPos: number;
  readonly kind: MergeKind;
  readonly leftAtom: Atom;
  readonly leftPartitionCols: readonly number[];
  readonly leftVars: ReadonlyMap<string, number>;
  readonly lowerCol: number;
  readonly lowerInclusive: boolean;
  readonly opKind: string;
  readonly rightAtom: Atom;
  readonly rightOrderCol: number;
  readonly rightPartitionCols: readonly number[];
  readonly rightValueCol: number;
  readonly upperCol: number;
  readonly upperInclusive: boolean;
}

/** Branching factor of the flat window segment tree, matching DuckDB `WindowSegmentTreeGlobalState::TREE_FANOUT = 16`. */
export const TREE_FANOUT: number = 16;

/** Minimum partition length before building a fanout-16 Window Segment Tree instead of direct frame folding. */
export const WINDOW_TREE_THRESHOLD: number = 32;

const IS_ASSOCIATIVE_WINDOW_BUILTIN_TABLE: Readonly<Record<string, boolean>> = {
  "argMax": true,
  "argMin": true,
  "count": true,
  "max": true,
  "mean": true,
  "min": true,
  "shortest": true,
  "sum": true,
  "union": true,
};

/** Whether a built-in Lion aggregate is associative and eligible for O(log_16 N) Window Segment Tree execution (forbids holistic `median`, `countUnique`, `unique`, and order-dependent `collect`). */
export const isAssociativeWindowBuiltin = (kind: string): boolean =>
  IS_ASSOCIATIVE_WINDOW_BUILTIN_TABLE[kind] ?? false;

/** Number of parent nodes at the next fanout-16 level for `prevSize` children (`ceil(prevSize / 16)`). */
export const windowLevelSize = (prevSize: number): number =>
  prevSize <= 0 ? 0 : Math.floor(((prevSize + 15) / 16));

/** Whether `kind` (built-in name or solver-certified custom merge) is eligible for fanout-16 Window Segment Tree acceleration. */
export const canUseWindowSegmentTree = (kind: MergeKind): boolean =>
  (typeof kind) === "string" ? isAssociativeWindowBuiltin(kind) : kind.aci;

const liftLeafState = (kind: MergeKind, value: unknown): unknown => {
  if (kind === "count") {
    return 1;
  }
  if (kind === "mean") {
    return { "n": 1, "total": (value as LionNumber) };
  }
  if (kind === "union") {
    return (aggregator("union")).fold([value]);
  }
  return value;
};

const combineStates = (kind: MergeKind, a: unknown, b: unknown): unknown => {
  if (kind === "count") {
    return (a as number) + (b as number);
  }
  if (kind === "sum") {
    return sum((a as LionNumber), (b as LionNumber));
  }
  if (kind === "mean") {
    {
      const ma = a as MeanState;
      const mb = b as MeanState;
      return { "n": (ma.n + mb.n), "total": sum(ma.total, mb.total) };
    }
  }
  if ((kind === "argMax") || (kind === "argMin")) {
    {
      const pa = a as readonly [unknown, unknown];
      const pb = b as readonly [unknown, unknown];
      const keyCmp = compareValues(pb[0], pa[0]);
      const dirCmp = kind === "argMax" ? keyCmp : (-1 * keyCmp);
      const preferB = (dirCmp > 0) || ((dirCmp === 0) && (compareValues(pb[1], pa[1]) < 0));
      return preferB ? pb : pa;
    }
  }
  const agg = aggregator(kind);
  return agg.join !== undefined ? agg.join(a, b) : agg.fold([a, b]);
};

const finalizeState = (kind: MergeKind, state: unknown): unknown => {
  if (kind === "mean") {
    {
      const m = state as MeanState;
      return quotient(m.total, m.n);
    }
  }
  if ((kind === "argMax") || (kind === "argMin")) {
    return ((state as readonly [unknown, unknown]))[1];
  }
  return state;
};

const emptyWindowResult = (kind: MergeKind): unknown =>
  (aggregator(kind)).fold([]);

/** Builds a flat fanout-16 Window Segment Tree over `values` for an associative aggregate `kind`. Returns `undefined` when `kind` is holistic/non-associative or `values` fail the aggregate's type check. */
export const buildWindowSegmentTree = (values: readonly unknown[], kind: MergeKind): WindowSegmentTree | undefined => {
  if (!(canUseWindowSegmentTree(kind))) {
    return undefined;
  }
  const problem = (aggregator(kind)).check(values);
  if (problem !== undefined) {
    return undefined;
  }
  const n = values.length;
  const levelsFlat = [] as unknown[];
  const levelsFlatStart = [0] as number[];
  for (let i = 0; i < n; i += 1) {
    levelsFlat.push(liftLeafState(kind, values[i]));
  }
  let levelStart = 0;
  let levelSize = n;
  while (levelSize > 1) {
    const nextStart = levelsFlat.length;
    levelsFlatStart.push(nextStart);
    const nextSize = windowLevelSize(levelSize);
    for (let p = 0; p < nextSize; p += 1) {
      const childBegin = p * TREE_FANOUT;
      const rawEnd = childBegin + TREE_FANOUT;
      const childEnd = rawEnd < levelSize ? rawEnd : levelSize;
      let acc = levelsFlat[(levelStart + childBegin)];
      for (let c = childBegin + 1; c < childEnd; c += 1) {
        acc = combineStates(kind, acc, levelsFlat[(levelStart + c)]);
      }
      levelsFlat.push(acc);
    }
    levelStart = nextStart;
    levelSize = nextSize;
  }
  return { kind, "length": n, levelsFlat, levelsFlatStart };
};

const foldLevelSlice = (tree: WindowSegmentTree, startOffset: number, from: number, to: number, hasAcc: boolean, acc: unknown): { readonly acc: unknown; readonly hasAcc: boolean } => {
  let curHas = hasAcc;
  let curAcc = acc;
  for (let i = from; i < to; i += 1) {
    const node = tree.levelsFlat[(startOffset + i)];
    if (curHas) {
      curAcc = combineStates(tree.kind, curAcc, node);
    } else {
      {
        curAcc = node;
        curHas = true;
      }
    }
  }
  return { "acc": curAcc, "hasAcc": curHas };
};

/** Queries the associative aggregate over the half-open slice `[begin, end)` in O(log_16 N) combine steps. */
export const queryWindowRange = (tree: WindowSegmentTree, begin: number, end: number): unknown => {
  let lo = clampRangeStart(begin, tree.length);
  let hi = clampRangeStart(end, tree.length);
  if (lo >= hi) {
    return emptyWindowResult(tree.kind);
  }
  let hasAcc = false;
  let acc = undefined as unknown;
  let level = 0;
  const maxLevel = tree.levelsFlatStart.length;
  while ((lo < hi) && (level < maxLevel)) {
    const startOffset = tree.levelsFlatStart[level] as number;
    const nextAligned = windowLevelSize(lo) * TREE_FANOUT;
    const leftStop = nextAligned < hi ? nextAligned : hi;
    if ((nextAligned !== lo) || ((lo + TREE_FANOUT) > hi)) {
      {
        const folded = foldLevelSlice(tree, startOffset, lo, leftStop, hasAcc, acc);
        hasAcc = folded.hasAcc;
        acc = folded.acc;
        lo = leftStop;
      }
    }
    if (lo >= hi) {
      break;
    }
    const prevAligned = Math.floor((hi / TREE_FANOUT)) * TREE_FANOUT;
    if (hi > prevAligned) {
      {
        const folded = foldLevelSlice(tree, startOffset, prevAligned, hi, hasAcc, acc);
        hasAcc = folded.hasAcc;
        acc = folded.acc;
        hi = prevAligned;
      }
    }
    lo = Math.floor((lo / TREE_FANOUT));
    hi = Math.floor((hi / TREE_FANOUT));
    level += 1;
  }
  return hasAcc ? finalizeState(tree.kind, acc) : emptyWindowResult(tree.kind);
};

/** Evaluates a row-frame sliding window `[i - before, i + after]` over `values` using the fanout-16 Window Segment Tree when `values.length >= WINDOW_TREE_THRESHOLD` and `canUseWindowSegmentTree(kind)`, falling back cleanly to direct frame folding for holistic aggregates or small inputs. */
export const slidingWindowAggregate = (values: readonly unknown[], kind: MergeKind, before: number, after: number): readonly unknown[] => {
  const n = values.length;
  const out = [] as unknown[];
  if ((n >= WINDOW_TREE_THRESHOLD) && canUseWindowSegmentTree(kind)) {
    {
      const tree = buildWindowSegmentTree(values, kind);
      if (tree !== undefined) {
        {
          for (let i = 0; i < n; i += 1) {
            out.push(queryWindowRange(tree, (i - before), ((i + after) + 1)));
          }
          return out;
        }
      }
    }
  }
  const agg = aggregator(kind);
  for (let i = 0; i < n; i += 1) {
    const lo = clampRangeStart((i - before), n);
    const hi = clampRangeStart(((i + after) + 1), n);
    out.push(agg.fold(values.slice(lo, hi)));
  }
  return out;
};

const boundDirection = (op: string, orderOnLeft: boolean): { readonly inclusive: boolean; readonly isLower: boolean; readonly opKind: string } | undefined => {
  if (op === "number/greaterThanOrEqualTo") {
    return { "inclusive": true, "isLower": orderOnLeft, "opKind": "number" };
  }
  if (op === "number/greaterThan") {
    return { "inclusive": false, "isLower": orderOnLeft, "opKind": "number" };
  }
  if (op === "string/greaterThan") {
    return { "inclusive": false, "isLower": orderOnLeft, "opKind": "string" };
  }
  if (op === "number/lessThanOrEqualTo") {
    return { "inclusive": true, "isLower": !(orderOnLeft), "opKind": "number" };
  }
  if (op === "number/lessThan") {
    return { "inclusive": false, "isLower": !(orderOnLeft), "opKind": "number" };
  }
  if (op === "string/lessThan") {
    return { "inclusive": false, "isLower": !(orderOnLeft), "opKind": "string" };
  }
  return undefined;
};

const parseWindowBound = (literal: Literal, leftVars: ReadonlyMap<string, number>, orderVar: string): WindowBound | undefined => {
  if (!((literal instanceof DeferredCall)) || (literal.args.length !== 2)) {
    return undefined;
  }
  const a = literal.args[0];
  const b = literal.args[1];
  if (!((a instanceof LogicVariable)) || !((b instanceof LogicVariable))) {
    return undefined;
  }
  const aName = a.name;
  const bName = b.name;
  const orderOnLeft = (aName === orderVar) && leftVars.has(bName);
  const orderOnRight = (bName === orderVar) && leftVars.has(aName);
  if (!(orderOnLeft) && !(orderOnRight)) {
    return undefined;
  }
  const opName = nameOf(literal.fn) ?? "";
  const dir = boundDirection(opName, orderOnLeft);
  if ((dir === undefined) || (asofOpKind(opName) === "")) {
    return undefined;
  }
  const lCol = leftVars.get((orderOnLeft ? bName : aName)) as number;
  return { "inclusive": dir.inclusive, "isLower": dir.isLower, "leftCol": lCol, "opKind": dir.opKind };
};

const findWindowOrderAndBounds = (b0: Literal, b1: Literal, v0: ReadonlyMap<string, number>, v1: ReadonlyMap<string, number>): { readonly hiB: WindowBound; readonly loB: WindowBound; readonly orderCol: number } | undefined => {
  for (const [orderVar, orderCol] of v1) {
    if (v0.has(orderVar)) {
      continue;
    }
    const p0 = parseWindowBound(b0, v0, orderVar);
    const p1 = parseWindowBound(b1, v0, orderVar);
    if ((p0 === undefined) || (p1 === undefined) || (p0.isLower === p1.isLower) || (p0.opKind !== p1.opKind)) {
      continue;
    }
    const loB = p0.isLower ? p0 : p1;
    const hiB = p0.isLower ? p1 : p0;
    return { hiB, loB, orderCol };
  }
  return undefined;
};

const extractWindowAgg = (rule: CompiledRule): { readonly aggPos: number; readonly kind: MergeKind; readonly valName: string } | undefined => {
  if ((rule.body.length !== 4) || (rule.aggregates.length !== 1)) {
    return undefined;
  }
  const aggPos = rule.aggregates[0] as number;
  const agg = rule.head.args[aggPos];
  if (!((agg instanceof DeferredCall))) {
    return undefined;
  }
  const kind = agg.aggregate as MergeKind;
  const valArg = agg.args[0];
  if ((kind === undefined) || !(canUseWindowSegmentTree(kind)) || !((valArg instanceof LogicVariable))) {
    return undefined;
  }
  return { aggPos, kind, "valName": valArg.name };
};

const detectWindowPlan = (rule: CompiledRule): WindowPlan | undefined => {
  const aggInfo = extractWindowAgg(rule);
  if (aggInfo === undefined) {
    return undefined;
  }
  const a0 = rule.body[0];
  const a1 = rule.body[1];
  if (!((a0 instanceof Atom)) || !((a1 instanceof Atom))) {
    return undefined;
  }
  const v0 = collectPlainVars(a0);
  const v1 = collectPlainVars(a1);
  if ((v0 === undefined) || (v1 === undefined)) {
    return undefined;
  }
  const valCol = v1.get(aggInfo.valName);
  if ((valCol === undefined) || v0.has(aggInfo.valName) || !(headBoundByLeft(rule, aggInfo.aggPos, v0))) {
    return undefined;
  }
  const found = findWindowOrderAndBounds((rule.body[2] as Literal), (rule.body[3] as Literal), v0, v1);
  if (found === undefined) {
    return undefined;
  }
  const parts = sharedAsofPartitions(v0, v1);
  return { "aggPos": aggInfo.aggPos, "kind": aggInfo.kind, "leftAtom": a0, "leftPartitionCols": parts.left, "leftVars": v0, "lowerCol": found.loB.leftCol, "lowerInclusive": found.loB.inclusive, "opKind": found.loB.opKind, "rightAtom": a1, "rightOrderCol": found.orderCol, "rightPartitionCols": parts.right, "rightValueCol": valCol, "upperCol": found.hiB.leftCol, "upperInclusive": found.hiB.inclusive };
};

const buildHeadRow = (rule: CompiledRule, plan: WindowPlan, leftTuple: readonly unknown[], aggVal: unknown): readonly unknown[] => {
  const row = [] as unknown[];
  for (let i = 0; i < rule.head.args.length; i += 1) {
    if (i === plan.aggPos) {
      row.push(aggVal);
    } else {
      {
        const hArg = rule.head.args[i];
        row.push((hArg instanceof LogicVariable ? leftTuple[(plan.leftVars.get(hArg.name) as number)] : hArg));
      }
    }
  }
  return row;
};

const matchesOrderKind = (orderKind: "number" | "string", value: unknown): boolean =>
  orderKind === "number" ? isNumber(value) : ((typeof value) === "string");

const evalWindowPartition = (rule: CompiledRule, plan: WindowPlan, leftBucket: readonly (readonly unknown[])[], rightBucket: WindowEntry[], results: (readonly unknown[])[]): boolean => {
  const getOrder = (e: WindowEntry) => e.orderValue;
  const orderKind = isHomogeneousOrdered(rightBucket, getOrder);
  if ((orderKind === undefined) || (orderKind !== plan.opKind)) {
    return false;
  }
  rightBucket.sort(((a, b) => compareValues(a.orderValue, b.orderValue)));
  const values = rightBucket.map(((e) => e.value));
  const tree = buildWindowSegmentTree(values, plan.kind);
  if (tree === undefined) {
    return false;
  }
  for (const leftTuple of leftBucket) {
    const loVal = leftTuple[plan.lowerCol];
    const hiVal = leftTuple[plan.upperCol];
    if (!(matchesOrderKind(orderKind, loVal)) || !(matchesOrderKind(orderKind, hiVal))) {
      return false;
    }
    const loIdx = binarySearchByKey(rightBucket, getOrder, loVal, !(plan.lowerInclusive));
    const hiIdx = binarySearchByKey(rightBucket, getOrder, hiVal, plan.upperInclusive);
    if (loIdx >= hiIdx) {
      continue;
    }
    results.push(buildHeadRow(rule, plan, leftTuple, queryWindowRange(tree, loIdx, hiIdx)));
  }
  return true;
};

const partitionLeftWindows = (rule: CompiledRule, plan: WindowPlan, leftRows: WindowRowsLike): Map<string, (readonly unknown[])[]> | undefined => {
  const leftParts = new Map(([] as readonly (readonly [string, (readonly unknown[])[]])[]));
  const groupKeys = new Set(([] as string[]));
  for (const tuple of leftRows.values()) {
    const gk = valueKey(buildHeadRow(rule, plan, tuple, null));
    if (groupKeys.has(gk)) {
      return undefined;
    }
    groupKeys.add(gk);
    const pk = partitionKeyOf(tuple, plan.leftPartitionCols);
    let bucket = leftParts.get(pk);
    if (bucket === undefined) {
      {
        bucket = [] as (readonly unknown[])[];
        leftParts.set(pk, bucket);
      }
    }
    bucket.push(tuple);
  }
  return leftParts;
};

/** Executes a flat two-atom range-window associative aggregate rule via fanout-16 Window Segment Trees when `rightRows.size >= WINDOW_TREE_THRESHOLD` and `canUseWindowSegmentTree(kind)` is true. Returns derived head tuples or `undefined` to fall back. */
export const tryWindowTreeRule = (rule: CompiledRule, getRows: (name: string) => WindowRowsLike | undefined): readonly (readonly unknown[])[] | undefined => {
  const plan = detectWindowPlan(rule);
  if (plan === undefined) {
    return undefined;
  }
  const leftRows = getRows(plan.leftAtom.relation.name);
  const rightRows = getRows(plan.rightAtom.relation.name);
  if ((leftRows === undefined) || (rightRows === undefined) || (rightRows.size < WINDOW_TREE_THRESHOLD)) {
    return undefined;
  }
  const leftParts = partitionLeftWindows(rule, plan, leftRows);
  if (leftParts === undefined) {
    return undefined;
  }
  const rightParts = new Map(([] as readonly (readonly [string, WindowEntry[]])[]));
  for (const tuple of rightRows.values()) {
    const pk = partitionKeyOf(tuple, plan.rightPartitionCols);
    if (!(leftParts.has(pk))) {
      continue;
    }
    let bucket = rightParts.get(pk);
    if (bucket === undefined) {
      {
        bucket = [] as WindowEntry[];
        rightParts.set(pk, bucket);
      }
    }
    bucket.push({ "orderValue": tuple[plan.rightOrderCol], "value": tuple[plan.rightValueCol] });
  }
  const results = [] as (readonly unknown[])[];
  for (const [pk, leftBucket] of leftParts) {
    const rightBucket = rightParts.get(pk);
    if ((rightBucket === undefined) || (rightBucket.length === 0)) {
      continue;
    }
    if (!(evalWindowPartition(rule, plan, leftBucket, rightBucket, results))) {
      return undefined;
    }
  }
  return results;
};
