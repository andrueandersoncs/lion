// Generated from specs/asof-join.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Partitioned sort-merge ASOF nearest-preceding and nearest-following temporal join for Lion Datalog rules.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] asofSatisfies and asofOpKind enforce exact boundary and domain semantics for strict vs inclusive ASOF comparisons (proved: true, proof/valid?: true)
 * - [prove] asofMeetsThreshold is false whenever either side is below threshold (proved: true, proof/valid?: true)
 */

import type { CompiledRule } from "@/logic/compile";
import { flipComparisonOp } from "@/logic/range-index-kernel";
import { Atom, compareValues, DeferredCall, LogicVariable, nameOf, valueKey } from "@/logic/terms";
import { isNumber } from "@/numbers/exact";

export interface AsofJoinMatch {
  readonly leftSlot: number;
  readonly leftTuple: readonly unknown[];
  readonly rightSlot: number;
  readonly rightTuple: readonly unknown[];
}

interface IndexedTuple {
  readonly orderValue: unknown;
  readonly slot: number;
  readonly tuple: readonly unknown[];
}

interface AsofRowsLike {
  readonly size: number;
  readonly slotOf: (tuple: readonly unknown[]) => number;
  readonly values: () => IterableIterator<readonly unknown[]>;
}

interface AsofPlan {
  readonly leftAtom: Atom;
  readonly leftOrderCol: number;
  readonly leftPartitionCols: readonly number[];
  readonly leftVars: ReadonlyMap<string, number>;
  readonly op: string;
  readonly rightAtom: Atom;
  readonly rightOrderCol: number;
  readonly rightPartitionCols: readonly number[];
  readonly rightVars: ReadonlyMap<string, number>;
}

/** Minimum relation size on both sides before engaging sort-merge ASOF join instead of standard TupleSet evaluation. */
export const ASOF_THRESHOLD: number = 16;

const ASOF_ORDER_DIRECTION_TABLE: Readonly<Record<string, number>> = {
  "number/greaterThan": -1,
  "number/greaterThanOrEqualTo": -1,
  "number/lessThan": 1,
  "number/lessThanOrEqualTo": 1,
  "string/greaterThan": -1,
  "string/lessThan": 1,
};

/** Sort direction for an ASOF comparison operator (`right op left`): `1` (ascending) for `<=`/`<`, `-1` (descending) for `>=`/`>`, `0` otherwise. */
export const asofOrderDirection = (op: string): number =>
  ASOF_ORDER_DIRECTION_TABLE[op] ?? 0;

const ASOF_OP_KIND_TABLE: Readonly<Record<string, string>> = {
  "number/greaterThan": "number",
  "number/greaterThanOrEqualTo": "number",
  "number/lessThan": "number",
  "number/lessThanOrEqualTo": "number",
  "string/greaterThan": "string",
  "string/lessThan": "string",
};

/** Expected homogeneous column kind for an ordered comparison operator: `"number"`, `"string"`, or `""` if unsupported. */
export const asofOpKind = (op: string): string =>
  ASOF_OP_KIND_TABLE[op] ?? "";

const ASOF_IS_STRICT_TABLE: Readonly<Record<string, boolean>> = {
  "number/greaterThan": true,
  "number/lessThan": true,
  "string/greaterThan": true,
  "string/lessThan": true,
};

/** Whether an ASOF comparison operator excludes equal boundary keys (`<`, `>`). */
export const asofIsStrict = (op: string): boolean =>
  ASOF_IS_STRICT_TABLE[op] ?? false;

/** Given `cmp = compareValues(rightKey, leftKey)`, returns whether `rightKey op leftKey` holds. */
export const asofSatisfies = (cmp: number, op: string): boolean => {
  if (op === "number/lessThanOrEqualTo") {
    return cmp <= 0;
  }
  if (op === "number/lessThan") {
    return cmp < 0;
  }
  if (op === "string/lessThan") {
    return cmp < 0;
  }
  if (op === "number/greaterThanOrEqualTo") {
    return cmp >= 0;
  }
  if (op === "number/greaterThan") {
    return cmp > 0;
  }
  if (op === "string/greaterThan") {
    return cmp > 0;
  }
  return false;
};

/** Whether both input relations are large enough to engage partitioned sort-merge ASOF execution. */
export const asofMeetsThreshold = (leftSize: number, rightSize: number, threshold: number): boolean =>
  (leftSize >= threshold) && (rightSize >= threshold);

/** Binary-searches a sorted array `items` by `keyOf(item)` for the lower bound (`upper = false`) or upper bound (`upper = true`) of `target`. */
export const binarySearchByKey = <T>(items: readonly T[], keyOf: (item: T) => unknown, target: unknown, upper: boolean): number => {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = Math.floor(((lo + hi) / 2));
    const cmp = compareValues(keyOf((items[mid] as T)), target);
    if (upper ? (cmp <= 0) : (cmp < 0)) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
};

export const isHomogeneousOrdered = <T>(entries: readonly T[], keyOf: (entry: T) => unknown): "number" | "string" | undefined => {
  if (entries.length === 0) {
    return "number";
  }
  const first = keyOf((entries[0] as T));
  const wantNumber = isNumber(first);
  if (!(wantNumber) && ((typeof first) !== "string")) {
    return undefined;
  }
  for (const entry of entries) {
    const v = keyOf(entry);
    if (wantNumber ? !(isNumber(v)) : ((typeof v) !== "string")) {
      return undefined;
    }
  }
  return wantNumber ? "number" : "string";
};

export const partitionKeyOf = (tuple: readonly unknown[], cols: readonly number[]): string => {
  if (cols.length === 0) {
    return "";
  }
  if (cols.length === 1) {
    return valueKey(tuple[(cols[0] as number)]);
  }
  const parts = [] as unknown[];
  for (const col of cols) {
    parts.push(tuple[col]);
  }
  return valueKey(parts);
};

const sortBucket = (bucket: IndexedTuple[], dir: number): void => {
  bucket.sort(((a, b) => {
  const c = dir * compareValues(a.orderValue, b.orderValue);
  return c !== 0 ? c : (a.slot - b.slot);
}));
};

const mergeAsofPartition = (leftBucket: IndexedTuple[], rightBucket: IndexedTuple[], op: string, dir: number, matches: AsofJoinMatch[]): boolean => {
  const expectedKind = asofOpKind(op);
  const leftKind = isHomogeneousOrdered(leftBucket, ((e) => e.orderValue));
  const rightKind = isHomogeneousOrdered(rightBucket, ((e) => e.orderValue));
  if ((leftKind === undefined) || (rightKind === undefined) || (leftKind !== rightKind) || (leftKind !== expectedKind)) {
    return false;
  }
  sortBucket(leftBucket, dir);
  sortBucket(rightBucket, dir);
  let rIdx = 0;
  const rLen = rightBucket.length;
  for (const leftEntry of leftBucket) {
    while ((rIdx < rLen) && asofSatisfies(compareValues(((rightBucket[rIdx] as IndexedTuple)).orderValue, leftEntry.orderValue), op)) {
      rIdx += 1;
    }
    if (rIdx === 0) {
      continue;
    }
    const bestVal = ((rightBucket[(rIdx - 1)] as IndexedTuple)).orderValue;
    let tieStart = rIdx - 1;
    while ((tieStart > 0) && (compareValues(((rightBucket[(tieStart - 1)] as IndexedTuple)).orderValue, bestVal) === 0)) {
      tieStart -= 1;
    }
    for (let t = tieStart; t < rIdx; t += 1) {
      const rightEntry = rightBucket[t] as IndexedTuple;
      matches.push({ "leftSlot": leftEntry.slot, "leftTuple": leftEntry.tuple, "rightSlot": rightEntry.slot, "rightTuple": rightEntry.tuple });
    }
  }
  return true;
};

/** Executes a partitioned sort-merge ASOF join (`right[rightOrderCol] op left[leftOrderCol]`). Emits all right tuples tied at the exact nearest order key so downstream `argMax`/`argMin` tie-breaking matches naive evaluation, sorted in canonical `(leftSlot, rightSlot)` order. Returns `undefined` if order columns are not homogeneously ordered or do not match the operator's domain. */
export const asofJoinPartitions = (leftRows: AsofRowsLike, rightRows: AsofRowsLike, leftPartitionCols: readonly number[], rightPartitionCols: readonly number[], leftOrderCol: number, rightOrderCol: number, op: string): readonly AsofJoinMatch[] | undefined => {
  const dir = asofOrderDirection(op);
  if (dir === 0) {
    return undefined;
  }
  const leftParts = new Map(([] as readonly (readonly [string, IndexedTuple[]])[]));
  const rightParts = new Map(([] as readonly (readonly [string, IndexedTuple[]])[]));
  for (const tuple of leftRows.values()) {
    const key = partitionKeyOf(tuple, leftPartitionCols);
    let bucket = leftParts.get(key);
    if (bucket === undefined) {
      {
        bucket = [] as IndexedTuple[];
        leftParts.set(key, bucket);
      }
    }
    bucket.push({ "orderValue": tuple[leftOrderCol], "slot": leftRows.slotOf(tuple), tuple });
  }
  for (const tuple of rightRows.values()) {
    const key = partitionKeyOf(tuple, rightPartitionCols);
    if (!(leftParts.has(key))) {
      continue;
    }
    let bucket = rightParts.get(key);
    if (bucket === undefined) {
      {
        bucket = [] as IndexedTuple[];
        rightParts.set(key, bucket);
      }
    }
    bucket.push({ "orderValue": tuple[rightOrderCol], "slot": rightRows.slotOf(tuple), tuple });
  }
  const matches = [] as AsofJoinMatch[];
  for (const [key, leftBucket] of leftParts) {
    const rightBucket = rightParts.get(key);
    if ((rightBucket === undefined) || (rightBucket.length === 0)) {
      continue;
    }
    if (!(mergeAsofPartition(leftBucket, rightBucket, op, dir, matches))) {
      return undefined;
    }
  }
  matches.sort(((a, b) => a.leftSlot !== b.leftSlot ? (a.leftSlot - b.leftSlot) : (a.rightSlot - b.rightSlot)));
  return matches;
};

export const collectPlainVars = (atom: Atom): Map<string, number> | undefined => {
  const vars = new Map(([] as readonly (readonly [string, number])[]));
  for (let i = 0; i < atom.args.length; i += 1) {
    const arg = atom.args[i];
    if (!((arg instanceof LogicVariable))) {
      return undefined;
    }
    if (vars.has(arg.name)) {
      return undefined;
    }
    vars.set(arg.name, i);
  }
  return vars;
};

const headAggregateOrderVar = (rule: CompiledRule): { readonly kind: "max" | "min"; readonly orderVar: string } | undefined => {
  if (rule.aggregates.length !== 1) {
    return undefined;
  }
  const pos = rule.aggregates[0] as number;
  const agg = rule.head.args[pos];
  if (!((agg instanceof DeferredCall))) {
    return undefined;
  }
  const kind = agg.aggregate;
  if ((typeof kind) !== "string") {
    return undefined;
  }
  const inner = agg.args[0];
  if (((kind === "max") || (kind === "min")) && (inner instanceof LogicVariable)) {
    return { kind, "orderVar": inner.name };
  }
  if (((kind === "argMax") || (kind === "argMin")) && (inner instanceof DeferredCall) && (nameOf(inner.fn) === "array/make") && (inner.args.length === 2)) {
    {
      const keyArg = inner.args[0];
      if (keyArg instanceof LogicVariable) {
        return { "kind": (kind === "argMax" ? "max" : "min"), "orderVar": keyArg.name };
      }
    }
  }
  return undefined;
};

export const headBoundByLeft = (rule: CompiledRule, aggPos: number, v0: ReadonlyMap<string, number>): boolean => {
  for (let i = 0; i < rule.head.args.length; i += 1) {
    if (i === aggPos) {
      continue;
    }
    const hArg = rule.head.args[i];
    if ((hArg instanceof LogicVariable) && !(v0.has(hArg.name))) {
      return false;
    }
    if (hArg instanceof DeferredCall) {
      return false;
    }
  }
  return true;
};

const resolveAsofComparison = (cmp: DeferredCall, orderVar: string, v0: ReadonlyMap<string, number>, v1: ReadonlyMap<string, number>): { readonly leftOrderVar: string; readonly op: string } | undefined => {
  const opName = nameOf(cmp.fn) ?? "";
  if ((cmp.args.length !== 2) || (asofOrderDirection(opName) === 0)) {
    return undefined;
  }
  const lhs = cmp.args[0];
  const rhs = cmp.args[1];
  if (!((lhs instanceof LogicVariable)) || !((rhs instanceof LogicVariable))) {
    return undefined;
  }
  if ((lhs.name === orderVar) && v0.has(rhs.name) && !(v1.has(rhs.name))) {
    return { "leftOrderVar": rhs.name, "op": opName };
  }
  if ((rhs.name === orderVar) && v0.has(lhs.name) && !(v1.has(lhs.name))) {
    {
      const flipped = flipComparisonOp(opName);
      if (flipped === undefined) {
        return undefined;
      }
      return { "leftOrderVar": lhs.name, "op": flipped };
    }
  }
  return undefined;
};

export const sharedAsofPartitions = (v0: ReadonlyMap<string, number>, v1: ReadonlyMap<string, number>): { readonly left: readonly number[]; readonly right: readonly number[] } => {
  const left = [] as number[];
  const right = [] as number[];
  for (const [name, lCol] of v0) {
    const rCol = v1.get(name);
    if (rCol !== undefined) {
      {
        left.push(lCol);
        right.push(rCol);
      }
    }
  }
  return { left, right };
};

const detectAsofPlan = (rule: CompiledRule): AsofPlan | undefined => {
  if (rule.body.length !== 3) {
    return undefined;
  }
  const aggInfo = headAggregateOrderVar(rule);
  if (aggInfo === undefined) {
    return undefined;
  }
  const a0 = rule.body[0];
  const a1 = rule.body[1];
  const cmp = rule.body[2];
  if (!((a0 instanceof Atom)) || !((a1 instanceof Atom)) || !((cmp instanceof DeferredCall))) {
    return undefined;
  }
  const v0 = collectPlainVars(a0);
  const v1 = collectPlainVars(a1);
  if ((v0 === undefined) || (v1 === undefined)) {
    return undefined;
  }
  const orderVar = aggInfo.orderVar;
  const aggPos = rule.aggregates[0] as number;
  if (!(v1.has(orderVar)) || v0.has(orderVar) || !(headBoundByLeft(rule, aggPos, v0))) {
    return undefined;
  }
  const resolved = resolveAsofComparison(cmp, orderVar, v0, v1);
  if (resolved === undefined) {
    return undefined;
  }
  if (asofOrderDirection(resolved.op) !== (aggInfo.kind === "max" ? 1 : -1)) {
    return undefined;
  }
  const parts = sharedAsofPartitions(v0, v1);
  return { "leftAtom": a0, "leftOrderCol": (v0.get(resolved.leftOrderVar) as number), "leftPartitionCols": parts.left, "leftVars": v0, "op": resolved.op, "rightAtom": a1, "rightOrderCol": (v1.get(orderVar) as number), "rightPartitionCols": parts.right, "rightVars": v1 };
};

/** Attempts to execute a flat ASOF aggregate rule (`argMax`/`argMin`/`max`/`min` over two atoms and one temporal inequality) via partitioned sort-merge ASOF join when both relations meet `ASOF_THRESHOLD`. Returns variable assignments for all winning (including tied) pairs in canonical slot order, or `undefined` to fall back. */
export const tryAsofRule = (rule: CompiledRule, getRows: (name: string) => AsofRowsLike | undefined): readonly ReadonlyMap<string, unknown>[] | undefined => {
  const plan = detectAsofPlan(rule);
  if (plan === undefined) {
    return undefined;
  }
  const leftRows = getRows(plan.leftAtom.relation.name);
  const rightRows = getRows(plan.rightAtom.relation.name);
  if ((leftRows === undefined) || (rightRows === undefined)) {
    return undefined;
  }
  if (!(asofMeetsThreshold(leftRows.size, rightRows.size, ASOF_THRESHOLD))) {
    return undefined;
  }
  const matches = asofJoinPartitions(leftRows, rightRows, plan.leftPartitionCols, plan.rightPartitionCols, plan.leftOrderCol, plan.rightOrderCol, plan.op);
  if (matches === undefined) {
    return undefined;
  }
  const answers = [] as ReadonlyMap<string, unknown>[];
  for (const m of matches) {
    const vars = new Map(([] as readonly (readonly [string, unknown])[]));
    for (const [name, col] of plan.leftVars) {
      vars.set(name, m.leftTuple[col]);
    }
    for (const [name, col] of plan.rightVars) {
      vars.set(name, m.rightTuple[col]);
    }
    answers.push(vars);
  }
  return answers;
};
