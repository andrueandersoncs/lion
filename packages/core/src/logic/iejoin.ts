/**
 * Two-inequality IEJoin (sorted arrays + permutation + two-level bitset) for interval-overlap and range-join execution in Lion Datalog.
 */

import type { ResourceLimitError } from "@/errors/evaluation";
import {
  asofMeetsThreshold,
  asofOpKind,
  asofSatisfies,
  binarySearchByKey,
  collectPlainVars,
  isHomogeneousOrdered,
  partitionKeyOf,
  sharedAsofPartitions,
} from "@/logic/asof-join";
import type { Literal } from "@/logic/compile";
import { flipComparisonOp } from "@/logic/range-index-kernel";
import type { ResourceAccount } from "@/logic/resource";
import {
  Atom,
  compareValues,
  DeferredCall,
  LogicVariable,
  nameOf,
  sameValue,
} from "@/logic/terms";

export interface IeJoinMatch {
  readonly leftSlot: number;
  readonly leftTuple: readonly unknown[];
  readonly rightSlot: number;
  readonly rightTuple: readonly unknown[];
}

export interface IeJoinBlock {
  readonly end: number;
  readonly leftAtom: Atom;
  readonly leftCol1: number;
  readonly leftCol2: number;
  readonly leftPartitionCols: readonly number[];
  readonly leftVars: ReadonlyMap<string, number>;
  readonly op1: string;
  readonly op2: string;
  readonly rightAtom: Atom;
  readonly rightCol1: number;
  readonly rightCol2: number;
  readonly rightPartitionCols: readonly number[];
  readonly rightVars: ReadonlyMap<string, number>;
}

interface IeEntry {
  readonly key1: unknown;
  readonly key2: unknown;
  readonly slot: number;
  readonly tuple: readonly unknown[];
}

interface IeRowsLike {
  readonly size: number;
  readonly slotOf: (tuple: readonly unknown[]) => number;
  readonly values: () => IterableIterator<readonly unknown[]>;
}

/** Minimum relation size on both sides before engaging two-inequality IEJoin instead of nested TupleSet evaluation. */
export const IEJOIN_THRESHOLD: number = 16;

/** Sort sense for IEJoin arrays following Khayyat et al. / DuckDB `physical_iejoin.cpp`: for the first inequality (`isSecond = false`), `>`/`>=` sorts descending (`-1`) and `<`/`<=` sorts ascending (`1`); for the second (`isSecond = true`), `>`/`>=` sorts ascending (`1`) and `<`/`<=` sorts descending (`-1`). */
export const ieSortSense = (op: string, isSecond: boolean): number => {
  if (op === "number/greaterThan") {
    if (isSecond) {
      return 1;
    }
    return -1;
  }
  if (op === "number/greaterThanOrEqualTo") {
    if (isSecond) {
      return 1;
    }
    return -1;
  }
  if (op === "string/greaterThan") {
    if (isSecond) {
      return 1;
    }
    return -1;
  }
  if (op === "number/lessThan") {
    if (isSecond) {
      return -1;
    }
    return 1;
  }
  if (op === "number/lessThanOrEqualTo") {
    if (isSecond) {
      return -1;
    }
    return 1;
  }
  if (op === "string/lessThan") {
    if (isSecond) {
      return -1;
    }
    return 1;
  }
  return 0;
};

/** Given `cmp = compareValues(lhs, rhs)`, returns whether `lhs op rhs` holds (delegates to verified `asofSatisfies`). */
export const ieInequalityHolds = (cmp: number, op: string): boolean =>
  asofSatisfies(cmp, op);

const matchesStartBindings = (
  tuple: readonly unknown[],
  atomVars: ReadonlyMap<string, number>,
  start: ReadonlyMap<string, unknown>
): boolean => {
  if (start.size === 0) {
    return true;
  }
  for (const [name, col] of atomVars) {
    if (start.has(name) && !sameValue(tuple[col], start.get(name))) {
      return false;
    }
  }
  return true;
};

const rangeInR2 = (
  r2: readonly IeEntry[],
  target: unknown,
  op2: string
): readonly [number, number] => {
  const getK2 = (e: IeEntry) => e.key2;
  if (op2 === "number/greaterThanOrEqualTo") {
    return [0, binarySearchByKey(r2, getK2, target, true)];
  }
  if (op2 === "number/greaterThan" || op2 === "string/greaterThan") {
    return [0, binarySearchByKey(r2, getK2, target, false)];
  }
  if (op2 === "number/lessThanOrEqualTo") {
    return [binarySearchByKey(r2, getK2, target, false), r2.length];
  }
  return [binarySearchByKey(r2, getK2, target, true), r2.length];
};

const scanBitsetRange = (
  bits: Uint32Array,
  summary: Uint32Array,
  r2: readonly IeEntry[],
  leftEntry: IeEntry,
  lo: number,
  hi: number,
  matches: IeJoinMatch[]
): void => {
  const firstWord = lo >> 5;
  const lastWord = (hi - 1) >> 5;
  const firstSw = firstWord >> 5;
  const lastSw = lastWord >> 5;
  for (let sw = firstSw; sw < lastSw + 1; sw += 1) {
    if ((summary[sw] as number) === 0) {
      continue;
    }
    const wBase = sw << 5;
    const wStart = firstWord > wBase ? firstWord : wBase;
    const wEnd = lastWord < wBase + 31 ? lastWord : wBase + 31;
    for (let w = wStart; w < wEnd + 1; w += 1) {
      const word = bits[w] as number;
      if (word === 0) {
        continue;
      }
      const bitBase = w << 5;
      for (let b = 0; b < 32; b += 1) {
        if ((word & (1 << b)) === 0) {
          continue;
        }
        const idx = bitBase + b;
        if (idx < lo || idx >= hi) {
          continue;
        }
        const rightEntry = r2[idx] as IeEntry;
        matches.push({
          leftSlot: leftEntry.slot,
          leftTuple: leftEntry.tuple,
          rightSlot: rightEntry.slot,
          rightTuple: rightEntry.tuple,
        });
      }
    }
  }
};

const iePartitionDomainsMatch = (
  leftBucket: readonly IeEntry[],
  rightBucket: readonly IeEntry[],
  op1: string,
  op2: string
): boolean => {
  const k1Want = asofOpKind(op1);
  const k2Want = asofOpKind(op2);
  const lk1 = isHomogeneousOrdered(leftBucket, (e) => e.key1);
  const rk1 = isHomogeneousOrdered(rightBucket, (e) => e.key1);
  if (lk1 === undefined || rk1 === undefined || lk1 !== rk1 || lk1 !== k1Want) {
    return false;
  }
  const lk2 = isHomogeneousOrdered(leftBucket, (e) => e.key2);
  const rk2 = isHomogeneousOrdered(rightBucket, (e) => e.key2);
  return (
    lk2 !== undefined && rk2 !== undefined && lk2 === rk2 && lk2 === k2Want
  );
};

const ieJoinSinglePartition = (
  leftBucket: readonly IeEntry[],
  rightBucket: readonly IeEntry[],
  op1: string,
  op2: string,
  sweepDir: number,
  matches: IeJoinMatch[],
  arity: number,
  budget?: ResourceAccount
): "ok" | "fallback" | ResourceLimitError => {
  if (!iePartitionDomainsMatch(leftBucket, rightBucket, op1, op2)) {
    return "fallback";
  }
  const n = rightBucket.length;
  const l1 = leftBucket.slice();
  l1.sort((a, b) => sweepDir * compareValues(a.key1, b.key1));
  const r2 = rightBucket.slice();
  r2.sort((a, b) => compareValues(a.key2, b.key2));
  const r1Idx = [] as number[];
  for (let i = 0; i < n; i += 1) {
    r1Idx.push(i);
  }
  r1Idx.sort(
    (ia, ib) =>
      sweepDir *
      compareValues((r2[ia] as IeEntry).key1, (r2[ib] as IeEntry).key1)
  );
  const numWords = Math.floor((n + 31) / 32);
  const bits = new Uint32Array(numWords);
  const summary = new Uint32Array(Math.floor((numWords + 31) / 32));
  let rPtr = 0;
  for (const leftEntry of l1) {
    const tickErr = budget?.tick(1);
    if (tickErr !== undefined) {
      return tickErr;
    }
    while (
      rPtr < n &&
      ieInequalityHolds(
        compareValues(
          leftEntry.key1,
          (r2[r1Idx[rPtr] as number] as IeEntry).key1
        ),
        op1
      )
    ) {
      const posInR2 = r1Idx[rPtr] as number;
      const w = posInR2 >> 5;
      bits[w] = (bits[w] as number) | (1 << (posInR2 & 31));
      const sw = w >> 5;
      summary[sw] = (summary[sw] as number) | (1 << (w & 31));
      rPtr += 1;
    }
    if (rPtr === 0) {
      continue;
    }
    const bounds = rangeInR2(r2, leftEntry.key2, op2);
    const lo = bounds[0] as number;
    const hi = bounds[1] as number;
    if (lo < hi) {
      const beforeLen = matches.length;
      scanBitsetRange(bits, summary, r2, leftEntry, lo, hi, matches);
      const slotErr = budget?.chargeSlots(arity, matches.length - beforeLen);
      if (slotErr !== undefined) {
        return slotErr;
      }
    }
  }
  return "ok";
};

const groupIePartitions = (
  rows: IeRowsLike,
  partitionCols: readonly number[],
  col1: number,
  col2: number,
  vars: ReadonlyMap<string, number>,
  start: ReadonlyMap<string, unknown>,
  filterKeys?: ReadonlyMap<string, IeEntry[]>
): Map<string, IeEntry[]> => {
  const parts = new Map<string, IeEntry[]>();
  for (const tuple of rows.values()) {
    if (!matchesStartBindings(tuple, vars, start)) {
      continue;
    }
    const key = partitionKeyOf(tuple, partitionCols);
    if (filterKeys !== undefined && !filterKeys.has(key)) {
      continue;
    }
    let bucket = parts.get(key);
    if (bucket === undefined) {
      bucket = [];
      parts.set(key, bucket);
    }
    bucket.push({
      key1: tuple[col1],
      key2: tuple[col2],
      slot: rows.slotOf(tuple),
      tuple,
    });
  }
  return parts;
};

const ieJoinPartitionsChecked = (
  leftRows: IeRowsLike,
  rightRows: IeRowsLike,
  leftPartitionCols: readonly number[],
  rightPartitionCols: readonly number[],
  leftCol1: number,
  rightCol1: number,
  op1: string,
  leftCol2: number,
  rightCol2: number,
  op2: string,
  leftVars: ReadonlyMap<string, number>,
  rightVars: ReadonlyMap<string, number>,
  start: ReadonlyMap<string, unknown>,
  arity: number,
  budget?: ResourceAccount
): {
  readonly error?: ResourceLimitError;
  readonly matches?: readonly IeJoinMatch[];
} => {
  const s1 = ieSortSense(op1, false);
  const s2 = ieSortSense(op2, true);
  if (s1 === 0 || s2 === 0) {
    return {};
  }
  const leftParts = groupIePartitions(
    leftRows,
    leftPartitionCols,
    leftCol1,
    leftCol2,
    leftVars,
    start
  );
  const rightParts = groupIePartitions(
    rightRows,
    rightPartitionCols,
    rightCol1,
    rightCol2,
    rightVars,
    start,
    leftParts
  );
  const matches = [] as IeJoinMatch[];
  const sweepDir = -1 * s1;
  for (const [key, leftBucket] of leftParts) {
    const rightBucket = rightParts.get(key);
    if (rightBucket === undefined || rightBucket.length === 0) {
      continue;
    }
    const partRes = ieJoinSinglePartition(
      leftBucket,
      rightBucket,
      op1,
      op2,
      sweepDir,
      matches,
      arity,
      budget
    );
    if (partRes === "fallback") {
      return {};
    }
    if (partRes !== "ok") {
      return { error: partRes };
    }
  }
  matches.sort((a, b) =>
    a.leftSlot === b.leftSlot
      ? a.rightSlot - b.rightSlot
      : a.leftSlot - b.leftSlot
  );
  return { matches };
};

/** Executes two-inequality IEJoin (`left[leftCol1] op1 right[rightCol1]` AND `left[leftCol2] op2 right[rightCol2]`) with optional equality partitioning and a two-level bitset scan, returning matches in canonical `(leftSlot, rightSlot)` order. Returns `undefined` when columns are not homogeneously ordered or do not match the operators' domains. */
export const ieJoinPartitions = (
  leftRows: IeRowsLike,
  rightRows: IeRowsLike,
  leftPartitionCols: readonly number[],
  rightPartitionCols: readonly number[],
  leftCol1: number,
  rightCol1: number,
  op1: string,
  leftCol2: number,
  rightCol2: number,
  op2: string,
  leftVars: ReadonlyMap<string, number>,
  rightVars: ReadonlyMap<string, number>,
  start: ReadonlyMap<string, unknown>
): readonly IeJoinMatch[] | undefined =>
  ieJoinPartitionsChecked(
    leftRows,
    rightRows,
    leftPartitionCols,
    rightPartitionCols,
    leftCol1,
    rightCol1,
    op1,
    leftCol2,
    rightCol2,
    op2,
    leftVars,
    rightVars,
    start,
    1
  ).matches;

const onlyInMap = (
  name: string,
  primary: ReadonlyMap<string, number>,
  other: ReadonlyMap<string, number>
): number | undefined =>
  primary.has(name) && !other.has(name) ? primary.get(name) : undefined;

const extractCrossInequality = (
  literal: Literal,
  leftVars: ReadonlyMap<string, number>,
  rightVars: ReadonlyMap<string, number>
):
  | { readonly leftCol: number; readonly op: string; readonly rightCol: number }
  | undefined => {
  if (!(literal instanceof DeferredCall) || literal.args.length !== 2) {
    return undefined;
  }
  const opName = nameOf(literal.fn) ?? "";
  if (ieSortSense(opName, false) === 0) {
    return undefined;
  }
  const a = literal.args[0];
  const b = literal.args[1];
  if (!(a instanceof LogicVariable && b instanceof LogicVariable)) {
    return undefined;
  }
  const l1 = onlyInMap(a.name, leftVars, rightVars);
  const r1 = onlyInMap(b.name, rightVars, leftVars);
  if (l1 !== undefined && r1 !== undefined) {
    return { leftCol: l1, op: opName, rightCol: r1 };
  }
  const r2 = onlyInMap(a.name, rightVars, leftVars);
  const l2 = onlyInMap(b.name, leftVars, rightVars);
  const flipped = flipComparisonOp(opName);
  if (l2 !== undefined && r2 !== undefined && flipped !== undefined) {
    return { leftCol: l2, op: flipped, rightCol: r2 };
  }
  return undefined;
};

/** Detects a contiguous `[leftAtom, rightAtom, ineq1, ineq2]` two-inequality join block starting at `at` in `body`. */
export const detectIeJoinBlock = (
  body: readonly Literal[],
  at: number
): IeJoinBlock | undefined => {
  if (at + 4 > body.length) {
    return undefined;
  }
  const leftAtom = body[at];
  const rightAtom = body[at + 1];
  if (!(leftAtom instanceof Atom && rightAtom instanceof Atom)) {
    return undefined;
  }
  const leftVars = collectPlainVars(leftAtom);
  const rightVars = collectPlainVars(rightAtom);
  if (leftVars === undefined || rightVars === undefined) {
    return undefined;
  }
  const iq1 = extractCrossInequality(
    body[at + 2] as Literal,
    leftVars,
    rightVars
  );
  const iq2 = extractCrossInequality(
    body[at + 3] as Literal,
    leftVars,
    rightVars
  );
  if (iq1 === undefined || iq2 === undefined) {
    return undefined;
  }
  const parts = sharedAsofPartitions(leftVars, rightVars);
  return {
    end: at + 4,
    leftAtom,
    leftCol1: iq1.leftCol,
    leftCol2: iq2.leftCol,
    leftPartitionCols: parts.left,
    leftVars,
    op1: iq1.op,
    op2: iq2.op,
    rightAtom,
    rightCol1: iq1.rightCol,
    rightCol2: iq2.rightCol,
    rightPartitionCols: parts.right,
    rightVars,
  };
};

export interface IeJoinBatchOutcome {
  readonly batches?: readonly (readonly ReadonlyMap<string, unknown>[])[];
  readonly error?: ResourceLimitError;
}

export interface IeJoinInput {
  readonly block: IeJoinBlock;
  readonly leftRows: IeRowsLike;
  readonly rightRows: IeRowsLike;
}

/** Runs IEJoin across starting `answers` with cooperative `budget` enforcement (`tick` + `chargeSlots`), returning batches in canonical slot order, an error on limit breach, or `{}` to fall back. */
export const collectIeJoinBatches = (
  ie: IeJoinInput,
  answers: readonly ReadonlyMap<string, unknown>[],
  budget?: ResourceAccount
): IeJoinBatchOutcome => {
  const { block, leftRows, rightRows } = ie;
  if (!asofMeetsThreshold(leftRows.size, rightRows.size, IEJOIN_THRESHOLD)) {
    return {};
  }
  const arity = block.leftAtom.args.length + block.rightAtom.args.length;
  const batches = [] as (readonly ReadonlyMap<string, unknown>[])[];
  for (const start of answers) {
    const res = ieJoinPartitionsChecked(
      leftRows,
      rightRows,
      block.leftPartitionCols,
      block.rightPartitionCols,
      block.leftCol1,
      block.rightCol1,
      block.op1,
      block.leftCol2,
      block.rightCol2,
      block.op2,
      block.leftVars,
      block.rightVars,
      start,
      arity,
      budget
    );
    if (res.error !== undefined) {
      return { error: res.error };
    }
    if (res.matches === undefined) {
      return {};
    }
    const out = [] as ReadonlyMap<string, unknown>[];
    for (const m of res.matches) {
      const vars = new Map(start);
      for (const [name, col] of block.leftVars) {
        vars.set(name, m.leftTuple[col]);
      }
      for (const [name, col] of block.rightVars) {
        vars.set(name, m.rightTuple[col]);
      }
      out.push(vars);
    }
    batches.push(out);
  }
  return { batches };
};
