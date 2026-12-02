// Generated from specs/range-index.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Ordered value-sorted column index (AVET / BTSet contiguous array) with O(log N) binary search and comparison predicate pushdown.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { Literal } from "@/logic/compile";
import { clampRangeEnd, clampRangeStart, isInclusiveRangeOp, isLowerBoundOp, isUpperBoundOp } from "@/logic/range-index-kernel";
import { Atom, compareValues, DeferredCall, LogicVariable, nameOf } from "@/logic/terms";
import { isNumber } from "@/numbers/exact";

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

/** Contiguous array-backed ordered column index (DataScript BTSet insight) built lazily on first range query and maintained incrementally. */
export class SortedColumnIndex {
  private entries: SortedEntry[] = [];

  private nonNumbers: number = 0;

  private nonStrings: number = 0;

  private readonly position: number;

  constructor(position: number, initial: Iterable<readonly [string, readonly unknown[], number]>) {
    this.position = position;
    for (const [key, tuple, slot] of initial) {
      const value = tuple[position];
      if (!(isNumber(value))) {
        this.nonNumbers = this.nonNumbers + 1;
      }
      if ((typeof value) !== "string") {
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
    if (!(isNumber(value))) {
      this.nonNumbers = this.nonNumbers + 1;
    }
    if ((typeof value) !== "string") {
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
    if ((at < this.entries.length) && (((this.entries[at] as SortedEntry)).key === key)) {
      {
        this.entries.splice(at, 1);
        if (!(isNumber(value))) {
          this.nonNumbers = this.nonNumbers - 1;
        }
        if ((typeof value) !== "string") {
          this.nonStrings = this.nonStrings - 1;
        }
      }
    }
  }

  lookupRange(bounds: RangeBounds): readonly (readonly unknown[])[] | undefined {
    if (!(this.isHomogeneous(bounds.kind))) {
      return undefined;
    }
    const len = this.entries.length;
    const rawStart = bounds.hasLower ? findLowerBound(this.entries, bounds.lower, !(bounds.lowerInclusive)) : 0;
    const rawEnd = bounds.hasUpper ? findLowerBound(this.entries, bounds.upper, bounds.upperInclusive) : len;
    const start = clampRangeStart(rawStart, len);
    const end = clampRangeEnd(start, rawEnd, len);
    if (start === end) {
      return [];
    }
    if (((end - start) * 2) > len) {
      return undefined;
    }
    const matched = this.entries.slice(start, end);
    if (matched.length > 1) {
      matched.sort(((a, b) => a.slot - b.slot));
    }
    return matched.map(((e) => e.tuple));
  }
}

const compareEntries = (a: SortedEntry, b: SortedEntry): number => {
  const cmp = compareValues(a.value, b.value);
  if (cmp !== 0) {
    return cmp;
  }
  return a.key < b.key ? -1 : (a.key > b.key ? 1 : 0);
};

/** Binary-searches the first index in `entries` with `compareValues(entry.value, target) >= 0` (or `> 0` when `strict` is true). */
const findLowerBound = (entries: readonly SortedEntry[], target: unknown, strict: boolean): number => {
  let lo = 0;
  let hi = entries.length;
  while (lo < hi) {
    const mid = Math.floor(((lo + hi) / 2));
    const entry = entries[mid] as SortedEntry;
    const cmp = compareValues(entry.value, target);
    if (strict ? (cmp <= 0) : (cmp < 0)) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
};

const findInsertAt = (entries: readonly SortedEntry[], entry: SortedEntry): number => {
  let lo = 0;
  let hi = entries.length;
  while (lo < hi) {
    const mid = Math.floor(((lo + hi) / 2));
    if (compareEntries((entries[mid] as SortedEntry), entry) < 0) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
};

const flipComparison = (op: string): string | undefined => {
  if (op === "number/lessThan") {
    return "number/greaterThan";
  }
  if (op === "number/lessThanOrEqualTo") {
    return "number/greaterThanOrEqualTo";
  }
  if (op === "number/greaterThan") {
    return "number/lessThan";
  }
  if (op === "number/greaterThanOrEqualTo") {
    return "number/lessThanOrEqualTo";
  }
  if (op === "string/lessThan") {
    return "string/greaterThan";
  }
  if (op === "string/greaterThan") {
    return "string/lessThan";
  }
  return undefined;
};

const resolveOperand = (arg: unknown, vars: ReadonlyMap<string, unknown>): { readonly bound: boolean; readonly value: unknown } => {
  if (arg instanceof LogicVariable) {
    if (vars.has(arg.name)) {
      return { "bound": true, "value": vars.get(arg.name) };
    }
    return { "bound": false, "value": undefined };
  }
  if (arg instanceof DeferredCall) {
    return { "bound": false, "value": undefined };
  }
  return { "bound": true, "value": arg };
};

const orientComparison = (a0: unknown, a1: unknown, rawOp: string, unboundPos: ReadonlyMap<string, number>, vars: ReadonlyMap<string, unknown>): { readonly boundVal: unknown; readonly op: string; readonly varName: string } | undefined => {
  if ((a0 instanceof LogicVariable) && unboundPos.has(a0.name)) {
    {
      const r1 = resolveOperand(a1, vars);
      return r1.bound ? { "boundVal": r1.value, "op": rawOp, "varName": a0.name } : undefined;
    }
  }
  if ((a1 instanceof LogicVariable) && unboundPos.has(a1.name)) {
    {
      const r0 = resolveOperand(a0, vars);
      const flipped = flipComparison(rawOp);
      return r0.bound && (flipped !== undefined) ? { "boundVal": r0.value, "op": flipped, "varName": a1.name } : undefined;
    }
  }
  return undefined;
};

const parseComparisonBound = (lit: Literal, unboundPos: ReadonlyMap<string, number>, vars: ReadonlyMap<string, unknown>): { readonly boundVal: unknown; readonly kind: "number" | "string"; readonly op: string; readonly varName: string } | undefined => {
  if (!((lit instanceof DeferredCall)) || (lit.args.length !== 2)) {
    return undefined;
  }
  const rawOp = nameOf(lit.fn);
  if ((rawOp === undefined) || !((isLowerBoundOp(rawOp) || isUpperBoundOp(rawOp)))) {
    return undefined;
  }
  const oriented = orientComparison(lit.args[0], lit.args[1], rawOp, unboundPos, vars);
  if (oriented === undefined) {
    return undefined;
  }
  const isNumOp = oriented.op.startsWith("number/");
  if (!((isNumOp ? isNumber(oriented.boundVal) : ((typeof oriented.boundVal) === "string")))) {
    return undefined;
  }
  return { "boundVal": oriented.boundVal, "kind": ((isNumOp ? "number" : "string") as "number" | "string"), "op": oriented.op, "varName": oriented.varName };
};

const tightenRangeBounds = (cur: { hasLower: boolean; hasUpper: boolean; kind: "number" | "string"; lower: unknown; lowerInclusive: boolean; position: number; upper: unknown; upperInclusive: boolean }, op: string, boundVal: unknown): void => {
  const inc = isInclusiveRangeOp(op);
  if (isLowerBoundOp(op)) {
    if (!(cur.hasLower) || (compareValues(boundVal, cur.lower) > 0) || ((compareValues(boundVal, cur.lower) === 0) && !(inc))) {
      {
        cur.hasLower = true;
        cur.lower = boundVal;
        cur.lowerInclusive = inc;
      }
    }
  } else if (!(cur.hasUpper) || (compareValues(boundVal, cur.upper) < 0) || ((compareValues(boundVal, cur.upper) === 0) && !(inc))) {
    {
      cur.hasUpper = true;
      cur.upper = boundVal;
      cur.upperInclusive = inc;
    }
  }
};

/** Scans trailing comparison literals in `body` after `at` for lower/upper bounds on an unbound variable of plain `atom`, returning tightened `RangeBounds` when an ordered index seek applies. */
export const extractRangeBounds = (atom: Atom, body: readonly Literal[], at: number, vars: ReadonlyMap<string, unknown>): RangeBounds | undefined => {
  const unboundPos = new Map<string, number>();
  for (let i = 0; i < atom.args.length; i += 1) {
    const arg = atom.args[i];
    if ((arg instanceof LogicVariable) && !(vars.has(arg.name)) && !(unboundPos.has(arg.name))) {
      unboundPos.set(arg.name, i);
    }
  }
  if (unboundPos.size === 0) {
    return undefined;
  }
  const boundsByVar = new Map<string, { hasLower: boolean; hasUpper: boolean; kind: "number" | "string"; lower: unknown; lowerInclusive: boolean; position: number; upper: unknown; upperInclusive: boolean }>();
  for (let j = at + 1; j < body.length; j += 1) {
    const parsed = parseComparisonBound((body[j] as Literal), unboundPos, vars);
    if (parsed === undefined) {
      continue;
    }
    let cur = boundsByVar.get(parsed.varName);
    if (cur === undefined) {
      {
        cur = { "hasLower": false, "hasUpper": false, "kind": parsed.kind, "lower": undefined, "lowerInclusive": false, "position": (unboundPos.get(parsed.varName) as number), "upper": undefined, "upperInclusive": false };
        boundsByVar.set(parsed.varName, cur);
      }
    }
    if (cur.kind === parsed.kind) {
      tightenRangeBounds(cur, parsed.op, parsed.boundVal);
    }
  }
  let best: RangeBounds | undefined = undefined;
  for (const cand of boundsByVar.values()) {
    if ((best === undefined) || (cand.hasLower && cand.hasUpper)) {
      best = cand;
    }
  }
  return best;
};
