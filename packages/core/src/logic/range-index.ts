/**
 * Ordered value-sorted column index (AVET / BTSet contiguous array) with O(log N) binary search, exact rational monotone preimage inversion, bound-key range seeks, and comparison predicate pushdown.
 */

import type { Literal } from "@/logic/compile";
import {
  clampRangeEnd,
  clampRangeStart,
  flipComparisonOp,
  invertMonotoneOp,
  isInclusiveRangeOp,
  isLowerBoundOp,
  isRangeContradictoryCmp,
  isUpperBoundOp,
  shouldUseKeyedRange,
} from "@/logic/range-index-kernel";
import {
  type Atom,
  compareValues,
  DeferredCall,
  LogicVariable,
  lowerBound,
  nameOf,
  sameValue,
} from "@/logic/terms";
import {
  compareNumbers,
  difference,
  isNumber,
  type LionNumber,
  product,
  quotient,
  sum,
} from "@/numbers/exact";

interface SortedEntry {
  readonly key: string;
  readonly slot: number;
  readonly tuple: readonly unknown[];
  readonly value: unknown;
}

export interface RangeBounds {
  readonly hasLower: boolean;
  readonly hasUpper: boolean;
  readonly kind: "number" | "string";
  readonly lower: unknown;
  readonly lowerInclusive: boolean;
  readonly position: number;
  readonly upper: unknown;
  readonly upperInclusive: boolean;
}

export interface ParsedComparisonBound {
  readonly boundVal: unknown;
  readonly kind: "number" | "string";
  readonly op: string;
  readonly varName: string;
}

const MAX_MONOTONE_DEPTH: number = 16;

/** Contiguous array-backed ordered column index (DataScript BTSet insight) built lazily on first range query and maintained incrementally. */
export class SortedColumnIndex {
  private entries: SortedEntry[] = [];

  private nonNumbers = 0;

  private nonStrings = 0;

  private readonly position: number;

  constructor(
    position: number,
    initial: Iterable<readonly [string, readonly unknown[], number]>
  ) {
    this.position = position;
    for (const [key, tuple, slot] of initial) {
      const value = tuple[position];
      if (!isNumber(value)) {
        this.nonNumbers = this.nonNumbers + 1;
      }
      if (typeof value !== "string") {
        this.nonStrings = this.nonStrings + 1;
      }
      this.entries.push({ key, slot, tuple, value });
    }
    this.entries.sort(compareEntries);
  }

  isHomogeneous(kind: "number" | "string"): boolean {
    if (kind === "number") {
      return this.nonNumbers === 0;
    }
    return this.nonStrings === 0;
  }

  add(key: string, tuple: readonly unknown[], slot: number): void {
    const value = tuple[this.position];
    if (!isNumber(value)) {
      this.nonNumbers = this.nonNumbers + 1;
    }
    if (typeof value !== "string") {
      this.nonStrings = this.nonStrings + 1;
    }
    const entry: SortedEntry = { key, slot, tuple, value };
    const at = findInsertAt(this.entries, entry);
    this.entries.splice(at, 0, entry);
  }

  remove(key: string, tuple: readonly unknown[], slot: number): void {
    const value = tuple[this.position];
    const entry: SortedEntry = { key, slot, tuple, value };
    const at = findInsertAt(this.entries, entry);
    if (
      at < this.entries.length &&
      (this.entries[at] as SortedEntry).key === key
    ) {
      this.entries.splice(at, 1);
      if (!isNumber(value)) {
        this.nonNumbers = this.nonNumbers - 1;
      }
      if (typeof value !== "string") {
        this.nonStrings = this.nonStrings - 1;
      }
    }
  }

  lookupRange(
    bounds: RangeBounds,
    boundPositions?: readonly number[],
    boundValues?: readonly unknown[],
    maxCount?: number
  ): readonly (readonly unknown[])[] | undefined {
    if (!this.isHomogeneous(bounds.kind)) {
      return undefined;
    }
    const len = this.entries.length;
    const rawStart = bounds.hasLower
      ? findLowerBound(this.entries, bounds.lower, !bounds.lowerInclusive)
      : 0;
    const rawEnd = bounds.hasUpper
      ? findLowerBound(this.entries, bounds.upper, bounds.upperInclusive)
      : len;
    const start = clampRangeStart(rawStart, len);
    const end = clampRangeEnd(start, rawEnd, len);
    if (start === end) {
      return [];
    }
    const span = end - start;
    if (
      boundPositions !== undefined &&
      boundValues !== undefined &&
      boundPositions.length > 0
    ) {
      if (maxCount !== undefined && !shouldUseKeyedRange(span, maxCount)) {
        return undefined;
      }
      return filterSliceByBound(
        this.entries,
        start,
        end,
        boundPositions,
        boundValues
      );
    }
    if (span * 2 > len) {
      return undefined;
    }
    return finalizeMatchedEntries(this.entries.slice(start, end));
  }
}

const compareEntries = (a: SortedEntry, b: SortedEntry): number => {
  const cmp = compareValues(a.value, b.value);
  if (cmp !== 0) {
    return cmp;
  }
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
};

/** Binary-searches the first index in `entries` with `compareValues(entry.value, target) >= 0` (or `> 0` when `strict` is true). */
const findLowerBound = (
  entries: readonly SortedEntry[],
  target: unknown,
  strict: boolean
): number =>
  lowerBound(entries, (entry) => {
    const cmp = compareValues(entry.value, target);
    return strict ? cmp <= 0 : cmp < 0;
  });

const findInsertAt = (
  entries: readonly SortedEntry[],
  entry: SortedEntry
): number => lowerBound(entries, (other) => compareEntries(other, entry) < 0);

const tupleMatchesBound = (
  tuple: readonly unknown[],
  positions: readonly number[],
  values: readonly unknown[]
): boolean => {
  for (let i = 0; i < positions.length; i += 1) {
    if (!sameValue(tuple[positions[i] as number], values[i])) {
      return false;
    }
  }
  return true;
};

const finalizeMatchedEntries = (
  matched: SortedEntry[]
): readonly (readonly unknown[])[] => {
  if (matched.length > 1) {
    matched.sort((a, b) => a.slot - b.slot);
  }
  return matched.map((e) => e.tuple);
};

const filterSliceByBound = (
  entries: readonly SortedEntry[],
  start: number,
  end: number,
  boundPositions: readonly number[],
  boundValues: readonly unknown[]
): readonly (readonly unknown[])[] => {
  const filtered = [] as SortedEntry[];
  for (let i = start; i < end; i += 1) {
    const e = entries[i] as SortedEntry;
    if (tupleMatchesBound(e.tuple, boundPositions, boundValues)) {
      filtered.push(e);
    }
  }
  return finalizeMatchedEntries(filtered);
};

const evalGroundArith = (
  op: string,
  a: LionNumber,
  b: LionNumber
): LionNumber | undefined => {
  if (op === "number/add") {
    return sum(a, b);
  }
  if (op === "number/subtract") {
    return difference(a, b);
  }
  if (op === "number/multiply") {
    return product(a, b);
  }
  if (op === "number/divide") {
    return quotient(a, b);
  }
  return undefined;
};

const resolveOperand = (
  arg: unknown,
  vars: ReadonlyMap<string, unknown>,
  depth = 0
): { readonly bound: boolean; readonly value: unknown } => {
  if (arg instanceof LogicVariable) {
    return vars.has(arg.name)
      ? { bound: true, value: vars.get(arg.name) }
      : { bound: false, value: undefined };
  }
  if (arg instanceof DeferredCall) {
    if (depth >= MAX_MONOTONE_DEPTH) {
      return { bound: false, value: undefined };
    }
    const op = nameOf(arg.fn);
    if (op === undefined || arg.args.length !== 2) {
      return { bound: false, value: undefined };
    }
    const r0 = resolveOperand(arg.args[0], vars, depth + 1);
    const r1 = resolveOperand(arg.args[1], vars, depth + 1);
    if (!(r0.bound && r1.bound && isNumber(r0.value) && isNumber(r1.value))) {
      return { bound: false, value: undefined };
    }
    const val = evalGroundArith(op, r0.value, r1.value);
    return val === undefined
      ? { bound: false, value: undefined }
      : { bound: true, value: val };
  }
  return { bound: true, value: arg };
};

const invertArithBound = (
  arithOp: string,
  argIsLeft: boolean,
  boundVal: LionNumber,
  cVal: LionNumber
): LionNumber | undefined => {
  if (arithOp === "number/add") {
    return difference(boundVal, cVal);
  }
  if (arithOp === "number/subtract") {
    if (argIsLeft) {
      return sum(boundVal, cVal);
    }
    return difference(cVal, boundVal);
  }
  if (arithOp === "number/multiply") {
    return quotient(boundVal, cVal);
  }
  if (arithOp === "number/divide") {
    if (argIsLeft) {
      return product(boundVal, cVal);
    }
    return undefined;
  }
  return undefined;
};

const canInvertCall = (
  expr: unknown,
  cmpOp: string,
  boundVal: unknown,
  depth: number
): boolean =>
  expr instanceof DeferredCall &&
  depth < MAX_MONOTONE_DEPTH &&
  cmpOp.startsWith("number/") &&
  isNumber(boundVal);

const invertBinaryStep = (
  args: readonly unknown[],
  arithOp: string,
  cmpOp: string,
  boundVal: LionNumber,
  vars: ReadonlyMap<string, unknown>,
  nextDepth: number
):
  | {
      readonly boundVal: LionNumber;
      readonly inner: unknown;
      readonly op: string;
    }
  | undefined => {
  if (args.length !== 2) {
    return undefined;
  }
  const r0 = resolveOperand(args[0], vars, nextDepth);
  const r1 = resolveOperand(args[1], vars, nextDepth);
  if (r0.bound === r1.bound) {
    return undefined;
  }
  const argIsLeft = !r0.bound;
  const inner = argIsLeft ? args[0] : args[1];
  const cRaw = argIsLeft ? r1.value : r0.value;
  if (!isNumber(cRaw)) {
    return undefined;
  }
  const nextOp = invertMonotoneOp(
    cmpOp,
    arithOp,
    argIsLeft,
    compareNumbers(cRaw, 0)
  );
  if (nextOp === undefined) {
    return undefined;
  }
  const nextBound = invertArithBound(arithOp, argIsLeft, boundVal, cRaw);
  if (nextBound === undefined) {
    return undefined;
  }
  return { boundVal: nextBound, inner, op: nextOp };
};

/** Recursively inverts pure strictly monotone exact-rational wrappers (`number/add`, `number/subtract`, `number/multiply`, `number/divide`) around an unbound variable (`2*a + 10 > 19990` <=> `a > 9990`), returning the equivalent direct comparison bound or `undefined` for non-monotone, volatile, or zero-factor expressions. */
export const monotonePreimage = (
  expr: unknown,
  cmpOp: string,
  boundVal: unknown,
  unboundPos: ReadonlyMap<string, number>,
  vars: ReadonlyMap<string, unknown>,
  depth = 0
):
  | {
      readonly boundVal: unknown;
      readonly op: string;
      readonly varName: string;
    }
  | undefined => {
  if (expr instanceof LogicVariable && unboundPos.has(expr.name)) {
    return { boundVal, op: cmpOp, varName: expr.name };
  }
  if (!canInvertCall(expr, cmpOp, boundVal, depth)) {
    return undefined;
  }
  const call = expr as DeferredCall;
  const arithOp = nameOf(call.fn);
  if (arithOp === undefined) {
    return undefined;
  }
  const nextDepth = depth + 1;
  if (arithOp === "number/subtract" && call.args.length === 1) {
    const flipped = flipComparisonOp(cmpOp);
    return flipped === undefined
      ? undefined
      : monotonePreimage(
          call.args[0],
          flipped,
          difference(0, boundVal as LionNumber),
          unboundPos,
          vars,
          nextDepth
        );
  }
  const step = invertBinaryStep(
    call.args,
    arithOp,
    cmpOp,
    boundVal as LionNumber,
    vars,
    nextDepth
  );
  if (step === undefined) {
    return undefined;
  }
  return monotonePreimage(
    step.inner,
    step.op,
    step.boundVal,
    unboundPos,
    vars,
    nextDepth
  );
};

const orientComparison = (
  a0: unknown,
  a1: unknown,
  rawOp: string,
  unboundPos: ReadonlyMap<string, number>,
  vars: ReadonlyMap<string, unknown>
):
  | {
      readonly boundVal: unknown;
      readonly op: string;
      readonly varName: string;
    }
  | undefined => {
  const r1 = resolveOperand(a1, vars);
  if (r1.bound) {
    const inv0 = monotonePreimage(a0, rawOp, r1.value, unboundPos, vars);
    if (inv0 !== undefined) {
      return inv0;
    }
  }
  const r0 = resolveOperand(a0, vars);
  const flipped = flipComparisonOp(rawOp);
  if (r0.bound && flipped !== undefined) {
    return monotonePreimage(a1, flipped, r0.value, unboundPos, vars);
  }
  return undefined;
};

/** Parses a comparison literal (direct or monotone-wrapped) into a canonical variable bound when one side resolves to a constant/bound operand and the other reduces to an unbound variable in `unboundPos`. */
export const parseComparisonBound = (
  lit: Literal,
  unboundPos: ReadonlyMap<string, number>,
  vars: ReadonlyMap<string, unknown>
): ParsedComparisonBound | undefined => {
  if (!(lit instanceof DeferredCall) || lit.args.length !== 2) {
    return undefined;
  }
  const rawOp = nameOf(lit.fn);
  if (
    rawOp === undefined ||
    !(isLowerBoundOp(rawOp) || isUpperBoundOp(rawOp))
  ) {
    return undefined;
  }
  const oriented = orientComparison(
    lit.args[0],
    lit.args[1],
    rawOp,
    unboundPos,
    vars
  );
  if (oriented === undefined) {
    return undefined;
  }
  const isNumOp = oriented.op.startsWith("number/");
  if (
    !(isNumOp
      ? isNumber(oriented.boundVal)
      : typeof oriented.boundVal === "string")
  ) {
    return undefined;
  }
  return {
    boundVal: oriented.boundVal,
    kind: (isNumOp ? "number" : "string") as "number" | "string",
    op: oriented.op,
    varName: oriented.varName,
  };
};

/** Tightens a mutable `RangeBounds` accumulator with one additional oriented comparison operator and bound value. */
export const tightenRangeBounds = (
  cur: {
    hasLower: boolean;
    hasUpper: boolean;
    kind: "number" | "string";
    lower: unknown;
    lowerInclusive: boolean;
    position: number;
    upper: unknown;
    upperInclusive: boolean;
  },
  op: string,
  boundVal: unknown
): void => {
  const inc = isInclusiveRangeOp(op);
  if (isLowerBoundOp(op)) {
    if (
      !cur.hasLower ||
      compareValues(boundVal, cur.lower) > 0 ||
      (compareValues(boundVal, cur.lower) === 0 && !inc)
    ) {
      cur.hasLower = true;
      cur.lower = boundVal;
      cur.lowerInclusive = inc;
    }
  } else if (
    !cur.hasUpper ||
    compareValues(boundVal, cur.upper) < 0 ||
    (compareValues(boundVal, cur.upper) === 0 && !inc)
  ) {
    cur.hasUpper = true;
    cur.upper = boundVal;
    cur.upperInclusive = inc;
  }
};

/** True when tightened `RangeBounds` are contradictory (`lower > upper` or `lower == upper` with a strict endpoint). */
export const isRangeBoundsEmpty = (bounds: RangeBounds): boolean => {
  if (!(bounds.hasLower && bounds.hasUpper)) {
    return false;
  }
  return isRangeContradictoryCmp(
    compareValues(bounds.lower, bounds.upper),
    true,
    bounds.lowerInclusive,
    true,
    bounds.upperInclusive
  );
};

const pickBestRangeBounds = (
  boundsByVar: ReadonlyMap<string, RangeBounds>
): RangeBounds | undefined => {
  let best = undefined as RangeBounds | undefined;
  for (const cand of boundsByVar.values()) {
    if (isRangeBoundsEmpty(cand)) {
      return cand;
    }
    if (best === undefined || (cand.hasLower && cand.hasUpper)) {
      best = cand;
    }
  }
  return best;
};

/** Scans trailing comparison literals in `body` after `at` for direct or monotone-wrapped lower/upper bounds on an unbound variable of plain `atom`, returning tightened `RangeBounds` when an ordered index seek applies. */
export const extractRangeBounds = (
  atom: Atom,
  body: readonly Literal[],
  at: number,
  vars: ReadonlyMap<string, unknown>
): RangeBounds | undefined => {
  const unboundPos = new Map([] as readonly (readonly [string, number])[]);
  for (let i = 0; i < atom.args.length; i += 1) {
    const arg = atom.args[i];
    if (
      arg instanceof LogicVariable &&
      !vars.has(arg.name) &&
      !unboundPos.has(arg.name)
    ) {
      unboundPos.set(arg.name, i);
    }
  }
  if (unboundPos.size === 0) {
    return undefined;
  }
  const boundsByVar = new Map(
    [] as readonly (readonly [
      string,
      {
        hasLower: boolean;
        hasUpper: boolean;
        kind: "number" | "string";
        lower: unknown;
        lowerInclusive: boolean;
        position: number;
        upper: unknown;
        upperInclusive: boolean;
      },
    ])[]
  );
  for (let j = at + 1; j < body.length; j += 1) {
    const parsed = parseComparisonBound(body[j] as Literal, unboundPos, vars);
    if (parsed === undefined) {
      continue;
    }
    let cur = boundsByVar.get(parsed.varName);
    if (cur === undefined) {
      cur = {
        hasLower: false,
        hasUpper: false,
        kind: parsed.kind,
        lower: undefined,
        lowerInclusive: false,
        position: unboundPos.get(parsed.varName) as number,
        upper: undefined,
        upperInclusive: false,
      };
      boundsByVar.set(parsed.varName, cur);
    }
    if (cur.kind === parsed.kind) {
      tightenRangeBounds(cur, parsed.op, parsed.boundVal);
    }
  }
  return pickBestRangeBounds(boundsByVar);
};
