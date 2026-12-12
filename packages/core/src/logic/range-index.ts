/**
 * Comparison bound extraction, monotone preimage inversion, and range-index re-exports (`SortedColumnIndex`).
 */

import type { RangeBounds } from "@/logic/btree-index";
import type { Literal } from "@/logic/compile";
import {
  flipComparisonOp,
  invertMonotoneOp,
  isInclusiveRangeOp,
  isLowerBoundOp,
  isRangeContradictoryCmp,
  isUpperBoundOp,
} from "@/logic/range-index-kernel";
import {
  type Atom,
  compareValues,
  DeferredCall,
  LogicVariable,
  nameOf,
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

export { type RangeBounds, SortedColumnIndex } from "@/logic/btree-index";

export interface ParsedComparisonBound {
  readonly boundVal: unknown;
  readonly kind: "number" | "string";
  readonly op: string;
  readonly varName: string;
}

export interface ExtractedRangePlan {
  readonly bounds: RangeBounds;
  readonly consumedIndices: ReadonlySet<number>;
}

const MAX_MONOTONE_DEPTH: number = 16;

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

const isMonotoneArithOp = (op: string | undefined): boolean =>
  op === "number/add" ||
  op === "number/subtract" ||
  op === "number/multiply" ||
  op === "number/divide";

const isSymbolicBoundExpr = (
  expr: unknown,
  boundVars: ReadonlySet<string>,
  isNumOp: boolean,
  depth = 0
): boolean => {
  if (expr instanceof LogicVariable) {
    return boundVars.has(expr.name);
  }
  if (expr instanceof DeferredCall) {
    if (!isNumOp || depth >= MAX_MONOTONE_DEPTH || expr.args.length !== 2) {
      return false;
    }
    return (
      isMonotoneArithOp(nameOf(expr.fn)) &&
      isSymbolicBoundExpr(expr.args[0], boundVars, true, depth + 1) &&
      isSymbolicBoundExpr(expr.args[1], boundVars, true, depth + 1)
    );
  }
  return isNumOp ? isNumber(expr) : typeof expr === "string";
};

const isSymbolicInvertibleTarget = (
  expr: unknown,
  targetVars: ReadonlySet<string>,
  boundVars: ReadonlySet<string>,
  isNumOp: boolean,
  depth = 0
): boolean => {
  if (expr instanceof LogicVariable) {
    return targetVars.has(expr.name);
  }
  if (
    !(expr instanceof DeferredCall && isNumOp && depth < MAX_MONOTONE_DEPTH)
  ) {
    return false;
  }
  const op = nameOf(expr.fn);
  if (expr.args.length !== 2 || !isMonotoneArithOp(op)) {
    return false;
  }
  const leftTarget =
    isSymbolicInvertibleTarget(
      expr.args[0],
      targetVars,
      boundVars,
      true,
      depth + 1
    ) && isSymbolicBoundExpr(expr.args[1], boundVars, true, depth + 1);
  if (leftTarget) {
    return true;
  }
  return (
    op !== "number/divide" &&
    isSymbolicBoundExpr(expr.args[0], boundVars, true, depth + 1) &&
    isSymbolicInvertibleTarget(
      expr.args[1],
      targetVars,
      boundVars,
      true,
      depth + 1
    )
  );
};

const hasCrossAtomComparisonBound = (
  lit: Literal,
  targetVars: ReadonlySet<string>,
  boundVars: ReadonlySet<string>
): boolean => {
  if (!(lit instanceof DeferredCall) || lit.args.length !== 2) {
    return false;
  }
  const op = nameOf(lit.fn);
  if (op === undefined || !(isLowerBoundOp(op) || isUpperBoundOp(op))) {
    return false;
  }
  const isNumOp = op.startsWith("number/");
  return (
    (isSymbolicInvertibleTarget(lit.args[0], targetVars, boundVars, isNumOp) &&
      isSymbolicBoundExpr(lit.args[1], boundVars, isNumOp)) ||
    (isSymbolicInvertibleTarget(lit.args[1], targetVars, boundVars, isNumOp) &&
      isSymbolicBoundExpr(lit.args[0], boundVars, isNumOp))
  );
};

/** True when a 2-atom block has a direct range bound on either atom OR a cross-atom comparison bound on atom 1 referencing variables bound by atom 0, so `matchRows` can execute via `SortedColumnIndex.lookupRange`. */
export const hasTwoAtomRangeBound = (
  atoms: readonly { readonly atom: Atom }[],
  body: readonly Literal[],
  at: number,
  sampleVars: ReadonlyMap<string, unknown>
): boolean => {
  const first = atoms[0]?.atom;
  const second = atoms[1]?.atom;
  if (first === undefined || second === undefined) {
    return false;
  }
  if (
    extractRangeBounds(first, body, at, sampleVars) !== undefined ||
    extractRangeBounds(second, body, at + 1, sampleVars) !== undefined
  ) {
    return true;
  }
  const boundAfterFirst = new Set<string>(sampleVars.keys());
  for (const arg of first.args) {
    if (arg instanceof LogicVariable) {
      boundAfterFirst.add(arg.name);
    }
  }
  const targetVars = new Set<string>();
  for (const arg of second.args) {
    if (arg instanceof LogicVariable && !boundAfterFirst.has(arg.name)) {
      targetVars.add(arg.name);
    }
  }
  if (targetVars.size === 0) {
    return false;
  }
  for (let j = at + 2; j < body.length; j += 1) {
    if (
      hasCrossAtomComparisonBound(
        body[j] as Literal,
        targetVars,
        boundAfterFirst
      )
    ) {
      return true;
    }
  }
  return false;
};
