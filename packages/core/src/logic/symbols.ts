/**
 * Symbolic constraint AST, value shapes, polynomial arithmetic, and logical formula combinators.
 */

import { LogicError } from "@/errors/evaluation";
import { Delayed } from "@/evaluation/special-forms/delay";
import { isRecursiveInductive } from "@/logic/fit";
import {
  type NumberSym,
  numberSym,
  numeratorOf,
  type PolyComparison,
  polyMul,
  polySub,
  polySubstitute,
  polyTrySub,
  solveUnivariateQuadratic,
} from "@/logic/polynomial";
import { flipOp } from "@/logic/polynomial-ops";
import {
  allOfNoKindMsg,
  dependentConcreteFieldMsg,
  isPredicate,
  leavesNoNumberOpenMsg,
  listWithoutMost,
  namesItself,
  notAShape,
  openWithoutRest,
  schemaBeingDeclaredMsg,
  schemaFnNoValuesMsg,
  schemaNoKindMsg,
} from "@/logic/reasons";
import {
  type Constraint,
  constant,
  fromNumber,
  type Linear,
  meets,
  meetsSign,
  minus,
  type Sort,
  solverCannotReasonMsg,
  solverLimitMsg,
  solverTwoUnknownsReason,
  times,
  toNumber,
  type Values,
  valueAt,
  variable,
} from "@/logic/solver";
import {
  allowedBy,
  buildOf,
  isPlainObject,
  type LambdaInfo,
  nameOf,
  optionalInner,
  type SchemaInfo,
  sameValue,
  scalarsetAtoms,
  scalarsetSpec,
  schemaOf,
  show,
  stripRenameSuffix,
  throughNames,
  Unknown,
  valueKey,
} from "@/logic/terms";
import {
  add,
  compare,
  divide,
  isNumber,
  multiply,
  negate,
  ONE,
  type Rational,
  ratio,
  ZERO,
} from "@/numbers/exact";

export { optionalInner, throughNames } from "@/logic/terms";

interface Shaped {
  readonly cases: readonly { readonly when: Formula; readonly sym: Sym }[];
  /** True when some number in it is unknown, so it cannot simply be listed. */
  readonly unknown: boolean;
}

interface ShapeCtx {
  readonly broad: boolean;
  readonly depth: number;
  readonly seen: ReadonlyMap<SchemaInfo, number>;
  readonly sorts: Map<string, Sort>;
  readonly unfold?: { readonly depthLeft: number; readonly maxList: number };
}

export type Formula = readonly (readonly Constraint[])[];

export type OpaqueKind =
  | "string"
  | "function"
  | "symbol"
  | "promise"
  | "unknown";

export type Sym =
  | NumberSym
  | { readonly kind: "truth"; readonly formula: Formula }
  | { readonly kind: "value"; readonly value: unknown }
  | {
      readonly kind: "opaque";
      readonly of: OpaqueKind;
      readonly id: Linear;
    }
  | {
      readonly kind: "record";
      readonly fields: ReadonlyMap<string, Sym>;
      /** Schema for any extra keys not in `fields`; undefined for an exact record. */
      readonly rest?: unknown;
    }
  | {
      readonly kind: "list";
      readonly items: readonly Sym[];
      /** Schema for zero or more trailing items; undefined for a fixed-length list. */
      readonly rest?: unknown;
      /** Strictly smaller inductive tail list (from structural list induction). */
      readonly tail?: Extract<Sym, { readonly kind: "inductive" }>;
    }
  /**
   * A strictly smaller sub-value fitting a recursive schema (or unbounded list)
   * encountered during inductive inclusion or structural induction.
   */
  | {
      readonly kind: "inductive";
      readonly schema: unknown;
      readonly depth: number;
      readonly name: string;
      readonly length?: Linear;
    }
  /**
   * A lambda written where the solver runs, over values it works out: its
   * body runs on the arguments it is given, in the scope it was written in.
   */
  | {
      readonly kind: "closure";
      readonly apply: (
        args: readonly Sym[],
        depth: number,
        guard?: Formula
      ) => unknown;
      readonly info?: LambdaInfo;
      readonly scope?: ReadonlyMap<string, Cases>;
    };

export type Cases = readonly { readonly when: Formula; readonly sym: Sym }[];

export const TRUE: Formula = [[]];

export const FALSE: Formula = [];

/** The most ways a formula may hold, so that working it out ends soon. */
export const MOST_WAYS = 4096;

export const tooManyWays = () =>
  new LogicError({
    message: solverLimitMsg("case splits", MOST_WAYS.toLocaleString("en")),
  });

const positive = (r: Rational): Rational => (r.n < 0n ? negate(r) : r);

/** Canonical linear scaling so equivalent constraints share one form and key. */
const canonical = (c: Constraint): Constraint => {
  if (c.linear.coefficients.size === 0) {
    return c;
  }
  const first = [...c.linear.coefficients.keys()].sort()[0] as string;
  const lead = c.linear.coefficients.get(first) as Rational;
  const divisor =
    c.relation === "=" || c.relation === "!=" ? lead : positive(lead);
  return {
    linear: times(c.linear, divide(ONE, divisor)),
    relation: c.relation,
  };
};

/** Formats an internal solver/variable name for user-facing display (`?x`). */
export const cleanVar = (name: string) => `?${stripRenameSuffix(name)}`;

/** Applies polynomial variable substitutions (`var -> poly`) to a `NumberSym`. */
export const applyPolySubs = (
  sym: NumberSym,
  subs: ReadonlyMap<string, NumberSym> | undefined
): NumberSym => {
  if (subs === undefined || subs.size === 0) {
    return sym;
  }
  let out = sym;
  for (const [name, replacement] of subs) {
    out = polySubstitute(out, name, replacement);
  }
  return out;
};

/** Canonical text for a linear expression, used for memoization and deduplication keys. */
export const linearText = (linear: Linear) =>
  `${linear.constant.n}/${linear.constant.d}|${([...linear.coefficients].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, k]) => `${name}:${k.n}/${k.d}`)).join(",")}`;

const constraintKey = (c: Constraint) =>
  `${c.relation}|${linearText(c.linear)}`;

const negatedLinearText = (linear: Linear) =>
  linearText(times(linear, negate(ONE)));

/** A single constraint as a formula, simplifying constants immediately. */
export const atom = (c: Constraint): Formula => {
  if (c.linear.coefficients.size === 0) {
    return meetsSign(c.relation, compare(c.linear.constant, ZERO))
      ? TRUE
      : FALSE;
  }
  return [[canonical(c)]];
};

const opposite = ({ linear, relation }: Constraint): Constraint => {
  switch (relation) {
    case ">=":
      return canonical({ linear: times(linear, negate(ONE)), relation: ">" });
    case ">":
      return canonical({ linear: times(linear, negate(ONE)), relation: ">=" });
    case "=":
      return canonical({ linear, relation: "!=" });
    default:
      return canonical({ linear, relation: "=" });
  }
};

/** Whether `c` directly contradicts any constraint already in `byKey`. */
const contradicts = (c: Constraint, byKey: ReadonlySet<string>): boolean => {
  if (byKey.has(constraintKey(opposite(c)))) {
    return true;
  }
  const pos = linearText(c.linear);
  const neg = negatedLinearText(c.linear);
  if (c.relation === ">") {
    return (
      byKey.has(`>|${neg}`) || byKey.has(`=|${pos}`) || byKey.has(`=|${neg}`)
    );
  }
  if (c.relation === "=") {
    return byKey.has(`>|${pos}`) || byKey.has(`>|${neg}`);
  }
  return false;
};

/** Merges two conjunctions, dropping duplicates and rejecting contradictions. */
const mergeConjunction = (
  x: readonly Constraint[],
  y: readonly Constraint[]
): readonly Constraint[] | undefined => {
  const out: Constraint[] = [];
  const seen = new Set<string>();
  for (const raw of [...x, ...y]) {
    if (raw.linear.coefficients.size === 0) {
      if (!meetsSign(raw.relation, compare(raw.linear.constant, ZERO))) {
        return undefined;
      }
      continue;
    }
    const c = canonical(raw);
    const key = constraintKey(c);
    if (seen.has(key)) {
      continue;
    }
    if (contradicts(c, seen)) {
      return undefined;
    }
    seen.add(key);
    out.push(c);
  }
  return out;
};

const conjunctionKey = (conj: readonly Constraint[]) =>
  conj.map(constraintKey).sort().join("&");

export const and = (a: Formula, b: Formula): Formula => {
  if (a.length === 0 || b.length === 0) {
    return FALSE;
  }
  const out: (readonly Constraint[])[] = [];
  const seen = new Set<string>();
  for (const x of a) {
    for (const y of b) {
      const merged = mergeConjunction(x, y);
      if (merged === undefined) {
        continue;
      }
      if (merged.length === 0) {
        return TRUE;
      }
      const key = conjunctionKey(merged);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(merged);
        if (out.length > MOST_WAYS) {
          throw tooManyWays();
        }
      }
    }
  }
  return out;
};

export const or = (a: Formula, b: Formula): Formula => {
  if (a.length === 0) {
    return b;
  }
  if (b.length === 0) {
    return a;
  }
  const out: (readonly Constraint[])[] = [];
  const seen = new Set<string>();
  for (const conj of [...a, ...b]) {
    if (conj.length === 0) {
      return TRUE;
    }
    const key = conjunctionKey(conj);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(conj);
      if (out.length > MOST_WAYS) {
        throw tooManyWays();
      }
    }
  }
  return out;
};

/** Normalizes every conjunction of a formula before negating it. */
const normalized = (a: Formula): readonly (readonly Constraint[])[] => {
  const out: (readonly Constraint[])[] = [];
  for (const conj of a) {
    const clean = mergeConjunction(conj, []);
    if (clean !== undefined) {
      out.push(clean);
    }
  }
  return out;
};

const shannonPivot = (
  maps: readonly Map<string, Constraint>[]
):
  | { c: Constraint; key: string; oppKey: string; score: number }
  | undefined => {
  const counts = new Map<string, { c: Constraint; count: number }>();
  for (const m of maps) {
    for (const [key, c] of m) {
      const entry = counts.get(key);
      if (entry === undefined) {
        counts.set(key, { c, count: 1 });
      } else {
        entry.count += 1;
      }
    }
  }
  let pivot:
    | { c: Constraint; key: string; oppKey: string; score: number }
    | undefined;
  for (const [key, { c, count }] of counts) {
    const oppKey = constraintKey(opposite(c));
    const opp = counts.get(oppKey);
    if (opp !== undefined && count + opp.count > (pivot?.score ?? 0)) {
      pivot = { c, key, oppKey, score: count + opp.count };
    }
  }
  return pivot;
};

const negateNormalized = (a: readonly (readonly Constraint[])[]): Formula => {
  if (a.length === 0) {
    return TRUE;
  }
  if (a.some((conj) => conj.length === 0)) {
    return FALSE;
  }
  if (a.length === 1) {
    return (a[0] as readonly Constraint[]).map((c) => [opposite(c)]);
  }
  const maps = a.map(
    (conj) => new Map(conj.map((c) => [constraintKey(c), c] as const))
  );
  const firstMap = maps[0] as Map<string, Constraint>;
  const commonKeys = new Set<string>();
  const common: Constraint[] = [];
  for (const [key, c] of firstMap) {
    if (maps.every((m) => m.has(key))) {
      commonKeys.add(key);
      common.push(c);
    }
  }
  if (common.length > 0) {
    const stripped = a.map((conj) =>
      conj.filter((c) => !commonKeys.has(constraintKey(c)))
    );
    return or(
      common.map((c) => [opposite(c)]),
      negateNormalized(stripped)
    );
  }
  const pivot = shannonPivot(maps);
  if (pivot !== undefined) {
    const { c, key, oppKey } = pivot;
    const pos = a
      .filter((_, at) => !(maps[at] as Map<string, Constraint>).has(oppKey))
      .map((conj) => conj.filter((each) => constraintKey(each) !== key));
    const neg = a
      .filter((_, at) => !(maps[at] as Map<string, Constraint>).has(key))
      .map((conj) => conj.filter((each) => constraintKey(each) !== oppKey));
    return or(
      and([[c]], negateNormalized(pos)),
      and([[opposite(c)]], negateNormalized(neg))
    );
  }
  return a.reduce<Formula>(
    (sofar, conjunction) =>
      and(
        sofar,
        conjunction.map((c) => [opposite(c)])
      ),
    TRUE
  );
};

export const not = (a: Formula): Formula => negateNormalized(normalized(a));

/** The opaque kind of a concrete value, or undefined if it is another kind. */
export const opaqueKindOf = (value: unknown): OpaqueKind | undefined => {
  if (typeof value === "string") {
    return "string";
  }
  if (typeof value === "function") {
    return "function";
  }
  if (typeof value === "symbol") {
    return "symbol";
  }
  if (value instanceof Delayed) {
    return "promise";
  }
  if (value instanceof Unknown) {
    return "unknown";
  }
  return undefined;
};

export const one = (sym: Sym): Cases => [{ sym, when: TRUE }];

/** Reduces a univariate quadratic `sym op 0` to a canonical linear formula, or undefined. */
export const quadraticFormula = (
  sym: NumberSym,
  op: PolyComparison,
  sorts?: ReadonlyMap<string, Sort>
): Formula | undefined => {
  const raw = solveUnivariateQuadratic(sym, op, sorts);
  if (raw === undefined) {
    return undefined;
  }
  return raw.reduce<Formula>(
    (sofar, conj) =>
      or(
        sofar,
        conj.reduce<Formula>((g, c) => and(g, atom(c)), TRUE)
      ),
    FALSE
  );
};

/** Reduces `sym op 0` to a canonical linear formula, or undefined when nonlinear cannot be decided. */
export const polyFormula = (
  sym: NumberSym,
  op: PolyComparison,
  sorts?: ReadonlyMap<string, Sort>
): Formula | undefined => {
  if (sym.denominator !== undefined) {
    const num = numeratorOf(sym);
    const posNum = polyFormula(num, op, sorts);
    const negNum = polyFormula(num, flipOp(op), sorts);
    if (posNum === undefined || negNum === undefined) {
      return undefined;
    }
    const posDen = atom({ linear: sym.denominator, relation: ">" });
    const negDen = atom({
      linear: times(sym.denominator, negate(ONE)),
      relation: ">",
    });
    return or(and(posDen, posNum), and(negDen, negNum));
  }
  if (sym.nonlinear === undefined) {
    if (op === "<") {
      return atom({ linear: times(sym.linear, negate(ONE)), relation: ">" });
    }
    if (op === "<=") {
      return atom({ linear: times(sym.linear, negate(ONE)), relation: ">=" });
    }
    return atom({ linear: sym.linear, relation: op });
  }
  return quadraticFormula(sym, op, sorts);
};

/** Reduces `a op b` (supporting exact linear-fractional ratios) to a canonical linear formula, or undefined. */
export const compareNumbers = (
  a: NumberSym,
  b: NumberSym,
  op: PolyComparison,
  sorts?: ReadonlyMap<string, Sort>
): Formula | undefined => {
  const direct = polyTrySub(a, b);
  if (direct !== undefined) {
    return polyFormula(direct, op, sorts);
  }
  const d1 = a.denominator as Linear;
  const d2 = b.denominator as Linear;
  const diff = polySub(
    polyMul(numeratorOf(a), numberSym(d2)),
    polyMul(numeratorOf(b), numberSym(d1))
  );
  const posF = polyFormula(diff, op, sorts);
  const negF = polyFormula(diff, flipOp(op), sorts);
  if (posF === undefined || negF === undefined) {
    return undefined;
  }
  const p1 = atom({ linear: d1, relation: ">" });
  const n1 = atom({ linear: times(d1, negate(ONE)), relation: ">" });
  const p2 = atom({ linear: d2, relation: ">" });
  const n2 = atom({ linear: times(d2, negate(ONE)), relation: ">" });
  return or(
    and(or(and(p1, p2), and(n1, n2)), posF),
    and(or(and(p1, n2), and(n1, p2)), negF)
  );
};

export const truthSym = (formula: Formula): Sym => ({ formula, kind: "truth" });

/** A value as a symbolic value: a number as a sum, a truth as a formula. */
export const fromValue = (value: unknown): Sym => {
  if (isNumber(value)) {
    return numberSym(constant(fromNumber(value)));
  }
  if (typeof value === "boolean") {
    return truthSym(value ? TRUE : FALSE);
  }
  return { kind: "value", value };
};

/** Evaluates a `NumberSym` (linear, polynomial, or ratio) at concrete variable values. */
export const evalNumberSym = (
  sym: NumberSym,
  values: Values
): Rational | undefined => {
  let total = valueAt(sym.linear, values);
  if (total === undefined) {
    return undefined;
  }
  if (sym.nonlinear !== undefined) {
    for (const [key, k] of sym.nonlinear) {
      let term = k;
      for (const factor of key.split("*")) {
        const v = values.get(factor);
        if (v === undefined) {
          return undefined;
        }
        term = multiply(term, v);
      }
      total = add(total, term);
    }
  }
  if (sym.denominator !== undefined) {
    const den = valueAt(sym.denominator, values);
    if (den === undefined || compare(den, ZERO) === 0) {
      return undefined;
    }
    return divide(total, den);
  }
  return total;
};

const concreteNumber = (sym: NumberSym, values: Values): unknown => {
  const rat = evalNumberSym(sym, values);
  return rat === undefined ? undefined : toNumber(rat);
};

/** The value a symbolic value has once its variables have values; undefined when one has none. */
export const concrete = (sym: Sym, values: Values): unknown => {
  switch (sym.kind) {
    case "number":
      return concreteNumber(sym, values);
    case "truth":
      return sym.formula.some((conjunction) =>
        conjunction.every((c) => meets(c, values))
      );
    case "value":
      return sym.value;
    case "closure":
    case "inductive":
    case "opaque":
      return undefined;
    case "record": {
      if (sym.rest !== undefined) {
        return undefined;
      }
      const out: Record<string, unknown> = {};
      for (const [key, field] of sym.fields) {
        const value = concrete(field, values);
        if (value === undefined) {
          return undefined;
        }
        out[key] = value;
      }
      return out;
    }
    default: {
      if (sym.rest !== undefined || sym.tail !== undefined) {
        return undefined;
      }
      const items = sym.items.map((item) => concrete(item, values));
      return items.includes(undefined) ? undefined : items;
    }
  }
};

/** Canonical structural key for a symbolic value (used for EUF and induction memoization). */
export const symKey = (sym: Sym): string => {
  switch (sym.kind) {
    case "number":
      return sym.nonlinear === undefined && sym.denominator === undefined
        ? `n:${linearText(sym.linear)}`
        : `o:${show(sym)}`;
    case "inductive":
      return `i:${sym.name}`;
    case "value":
      return `v:${valueKey(sym.value)}`;
    case "list":
      return `l:[${(sym.items.map(symKey)).join(",")}${sym.tail === undefined ? "" : `|${sym.tail.name}`}]`;
    case "record":
      return `r:{${([...sym.fields].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}:${symKey(v)}`)).join(",")}}`;
    default:
      return `o:${show(sym)}`;
  }
};

/** The solver variables a symbolic value holds. */
export const leavesOf = (sym: Sym): string[] => {
  switch (sym.kind) {
    case "number":
      return [
        ...sym.linear.coefficients.keys(),
        ...(sym.nonlinear === undefined
          ? []
          : [...sym.nonlinear.keys()].flatMap((k) => k.split("*"))),
        ...(sym.denominator === undefined
          ? []
          : [...sym.denominator.coefficients.keys()]),
      ];
    case "opaque":
      return [...sym.id.coefficients.keys()];
    case "truth":
      return sym.formula.flatMap((conjunction) =>
        conjunction.flatMap((c) => [...c.linear.coefficients.keys()])
      );
    case "value":
    case "closure":
      return [];
    case "inductive":
      return sym.length === undefined
        ? []
        : [...sym.length.coefficients.keys()];
    case "record":
      return [...sym.fields.values()].flatMap(leavesOf);
    default:
      return [
        ...sym.items.flatMap(leavesOf),
        ...(sym.tail === undefined ? [] : leavesOf(sym.tail)),
      ];
  }
};

const atomId = (atoms: Map<unknown, number>, value: unknown): number => {
  const known = atoms.get(value);
  if (known !== undefined) {
    return known;
  }
  const next = atoms.size;
  atoms.set(value, next);
  return next;
};

const equalOpaque = (
  a: Extract<Sym, { readonly kind: "opaque" }>,
  b: Sym,
  atoms?: Map<unknown, number>
): Formula => {
  if (b.kind === "opaque") {
    return a.of === b.of
      ? atom({ linear: minus(a.id, b.id), relation: "=" })
      : FALSE;
  }
  if (b.kind !== "value" || opaqueKindOf(b.value) !== a.of) {
    return FALSE;
  }
  const id = atoms === undefined ? 0 : atomId(atoms, b.value);
  return atom({
    linear: minus(a.id, constant(ratio(BigInt(id)))),
    relation: "=",
  });
};

const isEmptyListSym = (sym: Sym): boolean =>
  (sym.kind === "value" &&
    Array.isArray(sym.value) &&
    sym.value.length === 0) ||
  (sym.kind === "list" && sym.items.length === 0 && sym.rest === undefined);

const equalInductive = (a: Sym, b: Sym): Formula | undefined => {
  if (a.kind === "inductive" && b.kind === "inductive" && a.name === b.name) {
    return TRUE;
  }
  if (a.kind === "inductive" && a.length !== undefined && isEmptyListSym(b)) {
    return atom({ linear: a.length, relation: "=" });
  }
  if (b.kind === "inductive" && b.length !== undefined && isEmptyListSym(a)) {
    return atom({ linear: b.length, relation: "=" });
  }
  return undefined;
};

export const matchingRecordPairs = (
  a: Sym,
  b: Sym
): readonly (readonly [Sym, Sym])[] | undefined => {
  const [left, right] = [fieldsOf(a), fieldsOf(b)];
  if (
    left === undefined ||
    right === undefined ||
    left.size !== right.size ||
    ![...left.keys()].every((key) => right.has(key))
  ) {
    return undefined;
  }
  return [...left.entries()].map(
    ([key, field]) => [field, right.get(key) as Sym] as const
  );
};

export const matchingListPairs = (
  a: Sym,
  b: Sym
): readonly (readonly [Sym, Sym])[] | undefined => {
  const [left, right] = [itemsOf(a), itemsOf(b)];
  if (
    left === undefined ||
    right === undefined ||
    left.length !== right.length
  ) {
    return undefined;
  }
  return left.map((item, at) => [item, right[at] as Sym] as const);
};

const equalPairs = (
  pairs: readonly (readonly [Sym, Sym])[] | undefined,
  atoms?: Map<unknown, number>,
  sorts?: ReadonlyMap<string, Sort>,
  subs?: ReadonlyMap<string, NumberSym>
): Formula | undefined => {
  if (pairs === undefined) {
    return FALSE;
  }
  let sofar: Formula = TRUE;
  for (const [l, r] of pairs) {
    const each = tryEqual(l, r, atoms, sorts, subs);
    if (each === undefined) {
      return undefined;
    }
    sofar = and(sofar, each);
  }
  return sofar;
};

const equalNumber = (
  a: NumberSym,
  b: NumberSym,
  sorts?: ReadonlyMap<string, Sort>,
  subs?: ReadonlyMap<string, NumberSym>
): Formula | undefined => {
  const pa = applyPolySubs(a, subs);
  const pb = applyPolySubs(b, subs);
  return pa.nonlinear === undefined &&
    pb.nonlinear === undefined &&
    pa.denominator === undefined &&
    pb.denominator === undefined
    ? atom({ linear: minus(pa.linear, pb.linear), relation: "=" })
    : compareNumbers(pa, pb, "=", sorts);
};

/** The formula that two symbolic values are the same value, or undefined when equality involves a nonlinear polynomial that cannot be decided. */
const tryEqualCompound = (
  a: Sym,
  b: Sym,
  atoms?: Map<unknown, number>,
  sorts?: ReadonlyMap<string, Sort>,
  subs?: ReadonlyMap<string, NumberSym>
): Formula | undefined => {
  if (a.kind === "record" || b.kind === "record") {
    return equalPairs(matchingRecordPairs(a, b), atoms, sorts, subs);
  }
  if (a.kind === "list" || b.kind === "list") {
    return equalPairs(matchingListPairs(a, b), atoms, sorts, subs);
  }
  return a.kind === "value" && b.kind === "value" && sameValue(a.value, b.value)
    ? TRUE
    : FALSE;
};

export const tryEqual = (
  a: Sym,
  b: Sym,
  atoms?: Map<unknown, number>,
  sorts?: ReadonlyMap<string, Sort>,
  subs?: ReadonlyMap<string, NumberSym>
): Formula | undefined => {
  if (a.kind === "number" && b.kind === "number") {
    return equalNumber(a, b, sorts, subs);
  }
  if (a.kind === "truth" && b.kind === "truth") {
    return or(and(a.formula, b.formula), and(not(a.formula), not(b.formula)));
  }
  const ind = equalInductive(a, b);
  if (ind !== undefined) {
    return ind;
  }
  if (a.kind === "opaque") {
    return equalOpaque(a, b, atoms);
  }
  if (b.kind === "opaque") {
    return equalOpaque(b, a, atoms);
  }
  return tryEqualCompound(a, b, atoms, sorts, subs);
};

/** The formula that two symbolic values are the same value (for linear values). */
export const solverRefusedMessage = (what: string) =>
  solverCannotReasonMsg(what);

export const refusedError = (what: string) =>
  new LogicError({ message: solverRefusedMessage(what) });

export const equal = (
  a: Sym,
  b: Sym,
  atoms?: Map<unknown, number>,
  sorts?: ReadonlyMap<string, Sort>
): Formula => {
  const result = tryEqual(a, b, atoms, sorts);
  if (result === undefined) {
    const op = "number/multiply";
    throw refusedError(solverTwoUnknownsReason(op));
  }
  return result;
};

/** Record fields of a symbolic value (preserving open `rest` when present). */
export const fieldsWithRest = (
  sym: Sym
):
  | { readonly fields: ReadonlyMap<string, Sym>; readonly rest?: unknown }
  | undefined => {
  if (sym.kind === "record") {
    return sym.rest === undefined
      ? { fields: sym.fields }
      : { fields: sym.fields, rest: sym.rest };
  }
  if (sym.kind === "value" && isPlainObject(sym.value)) {
    return {
      fields: new Map(
        Object.entries(sym.value).map(([key, value]) => [key, fromValue(value)])
      ),
    };
  }
  return undefined;
};

export const fieldsOf = (sym: Sym): ReadonlyMap<string, Sym> | undefined => {
  const rec = fieldsWithRest(sym);
  return rec === undefined || rec.rest !== undefined ? undefined : rec.fields;
};

/** List items of a symbolic value (preserving open `rest` when present). */
export const itemsWithRest = (
  sym: Sym
): { readonly items: readonly Sym[]; readonly rest?: unknown } | undefined => {
  if (sym.kind === "list") {
    if (sym.tail !== undefined) {
      return undefined;
    }
    return sym.rest === undefined
      ? { items: sym.items }
      : { items: sym.items, rest: sym.rest };
  }
  if (sym.kind === "value" && Array.isArray(sym.value)) {
    return { items: sym.value.map(fromValue) };
  }
  return undefined;
};

export const itemsOf = (sym: Sym): readonly Sym[] | undefined => {
  const list = itemsWithRest(sym);
  return list === undefined || list.rest !== undefined ? undefined : list.items;
};

/** Every way of choosing one case of each, with when all of them hold. */
export const product = (
  all: readonly Cases[]
): readonly { when: Formula; syms: Sym[] }[] => {
  let out: { when: Formula; syms: Sym[] }[] = [{ syms: [], when: TRUE }];
  for (const cases of all) {
    const next: { when: Formula; syms: Sym[] }[] = [];
    for (const sofar of out) {
      for (const { sym, when } of cases) {
        const both = and(sofar.when, when);
        if (both.length > 0) {
          next.push({ syms: [...sofar.syms, sym], when: both });
        }
        if (next.length > MOST_WAYS) {
          throw tooManyWays();
        }
      }
    }
    out = next;
  }
  return out;
};

/** Whether a symbolic value holds a closure, opaque kind, inductive value, or open rest. */
const isAbstract = (sym: Sym): boolean => {
  switch (sym.kind) {
    case "closure":
    case "inductive":
    case "opaque":
      return true;
    case "record":
      return (
        sym.rest !== undefined || [...sym.fields.values()].some(isAbstract)
      );
    case "list":
      return (
        sym.rest !== undefined ||
        sym.tail !== undefined ||
        sym.items.some(isAbstract)
      );
    default:
      return false;
  }
};

export const isConcrete = (sym: Sym) =>
  leavesOf(sym).length === 0 && !isAbstract(sym);

/** A value that has no unknown in it, as a plain value. */
export const plainOf = (sym: Sym): unknown => concrete(sym, new Map());

const opaqueShape = (
  of: OpaqueKind,
  path: string,
  sorts: Map<string, Sort>
): Shaped => {
  sorts.set(path, "integer");
  return {
    cases: [{ sym: { id: variable(path), kind: "opaque", of }, when: TRUE }],
    unknown: true,
  };
};

/** Every disjoint kind a Lion value can have, for `value/any?` in broad mode. */
const anyShape = (path: string, sorts: Map<string, Sort>): Shaped => {
  sorts.set(`${path}#num`, "real");
  const opaques = (
    ["string", "function", "symbol", "promise", "unknown"] as const
  ).map((of) => {
    const id = `${path}#${of}`;
    sorts.set(id, "integer");
    return {
      sym: { id: variable(id), kind: "opaque" as const, of },
      when: TRUE,
    };
  });
  return {
    cases: [
      { sym: fromValue(null), when: TRUE },
      { sym: fromValue(false), when: TRUE },
      { sym: fromValue(true), when: TRUE },
      { sym: fromValue(undefined), when: TRUE },
      { sym: numberSym(variable(`${path}#num`)), when: TRUE },
      ...opaques,
      { sym: { items: [], kind: "list", rest: ANY_REST_SCHEMA }, when: TRUE },
      {
        sym: { fields: new Map(), kind: "record", rest: ANY_REST_SCHEMA },
        when: TRUE,
      },
    ],
    unknown: true,
  };
};

const broadPredicateShape = (
  name: string,
  path: string,
  sorts: Map<string, Sort>
): Shaped | undefined => {
  const opaque = OPAQUE_PREDICATES[name];
  if (opaque !== undefined) {
    return opaqueShape(opaque, path, sorts);
  }
  return (
    BROAD_SHAPES[name] ??
    (name === "value/any?" ? anyShape(path, sorts) : undefined)
  );
};

const schemaChildren = (schema: unknown): readonly unknown[] => {
  if (typeof schema === "function") {
    return buildOf(schema)?.args ?? [];
  }
  if (Array.isArray(schema)) {
    return schema;
  }
  return isPlainObject(schema) ? Object.values(schema) : [];
};

/** Collects all named schemas structurally reachable from `schema`. */
const collectNamed = (
  schema: unknown,
  found: Set<SchemaInfo>,
  visited = new Set<unknown>()
): void => {
  if (
    schema === null ||
    schema === undefined ||
    (typeof schema !== "object" && typeof schema !== "function") ||
    visited.has(schema)
  ) {
    return;
  }
  visited.add(schema);
  const named = schemaOf(schema);
  if (named !== undefined) {
    if (!found.has(named)) {
      found.add(named);
      if (named.definition !== undefined) {
        collectNamed(named.shape, found, visited);
      }
    }
    return;
  }
  for (const child of schemaChildren(schema)) {
    collectNamed(child, found, visited);
  }
};

const fnSchemaInhabited = (
  schema: (...args: never[]) => unknown,
  alive: ReadonlySet<SchemaInfo>
): boolean => {
  const allowed = allowedBy(schema);
  if (allowed !== undefined) {
    return allowed.length > 0;
  }
  const built = buildOf(schema);
  if (built === undefined) {
    return true;
  }
  switch (nameOf(built.by)) {
    case "schema/anyOf":
      return built.args.some((arg) => shapeInhabited(arg, alive));
    case "schema/allOf":
      return built.args.every((arg) => shapeInhabited(arg, alive));
    case "schema/open":
      return (
        shapeInhabited(built.args[0], alive) &&
        (built.args.length < 2 || shapeInhabited(built.args[1], alive))
      );
    case "schema/scalarset":
      return scalarsetSpec(built.args).size > 0;
    case "schema/dependent":
      return shapeInhabited(built.args[1], alive);
    default:
      return true;
  }
};

/** Whether a schema shape is inhabited assuming only named schemas in `alive` are inhabited. */
const shapeInhabited = (
  schema: unknown,
  alive: ReadonlySet<SchemaInfo>
): boolean => {
  if (schema === ANY_REST_SCHEMA) {
    return true;
  }
  const named = schemaOf(schema);
  if (named !== undefined) {
    return named.definition === undefined || alive.has(named);
  }
  if (typeof schema === "function") {
    return fnSchemaInhabited(schema as (...args: never[]) => unknown, alive);
  }
  if (Array.isArray(schema)) {
    return schema.every((item) => shapeInhabited(item, alive));
  }
  if (isPlainObject(schema)) {
    return Object.values(schema).every(
      (value) =>
        optionalInner(value) !== undefined || shapeInhabited(value, alive)
    );
  }
  return true;
};

/** True when a positive schema structurally allows no finite values (least fixed point is empty), such as `["schema", "Void", {"next": "Void"}]`. */
export const isStructurallyUninhabited = (schema: unknown): boolean => {
  const named = new Set<SchemaInfo>();
  collectNamed(schema, named);
  if (named.size === 0) {
    return !shapeInhabited(schema, named);
  }
  const alive = new Set<SchemaInfo>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const info of named) {
      if (
        !alive.has(info) &&
        (info.definition === undefined || shapeInhabited(info.shape, alive))
      ) {
        alive.add(info);
        grew = true;
      }
    }
  }
  return !shapeInhabited(schema, alive);
};

/** True when `schema` (a named schema) refers to itself structurally. */
export const isRecursiveNamedSchema = (
  schema: unknown,
  seen = new Set<SchemaInfo>(),
  visited = new Set<unknown>()
): boolean => {
  if (
    schema === null ||
    schema === undefined ||
    (typeof schema !== "object" && typeof schema !== "function")
  ) {
    return false;
  }
  const named = schemaOf(schema);
  if (named !== undefined) {
    if (seen.has(named)) {
      return true;
    }
    if (named.definition === undefined) {
      return false;
    }
    const next = new Set(seen);
    next.add(named);
    return isRecursiveNamedSchema(named.shape, next, visited);
  }
  if (visited.has(schema)) {
    return false;
  }
  visited.add(schema);
  return schemaChildren(schema).some((child) =>
    isRecursiveNamedSchema(child, seen, visited)
  );
};

const unknownShape = (sym: Sym): Shaped => ({
  cases: [{ sym, when: TRUE }],
  unknown: true,
});

const shapeFunction = (
  schema: (...args: never[]) => unknown,
  path: string,
  ctx: ShapeCtx
): Shaped | Shapeless => {
  const allowed = allowedBy(schema);
  if (allowed !== undefined) {
    return {
      cases: allowed.map((v) => ({ sym: fromValue(v), when: TRUE })),
      unknown: false,
    };
  }
  const name = nameOf(schema);
  if (name === "value/integer?" || name === "value/number?") {
    ctx.sorts.set(path, name === "value/integer?" ? "integer" : "real");
    return unknownShape(numberSym(variable(path)));
  }
  if (ctx.broad && name !== undefined) {
    const broadShape = broadPredicateShape(name, path, ctx.sorts);
    if (broadShape !== undefined) {
      return broadShape;
    }
  }
  const built = buildOf(schema);
  if (built === undefined) {
    return ctx.unfold === undefined
      ? new Shapeless(isPredicate(schema))
      : EMPTY_SHAPED;
  }
  return shapeBuilt(nameOf(built.by), schema, built.args, path, ctx);
};

const toSeenMap = (
  seen: ReadonlySet<SchemaInfo> | ReadonlyMap<SchemaInfo, number>
): ReadonlyMap<SchemaInfo, number> =>
  seen instanceof Map
    ? (seen as ReadonlyMap<SchemaInfo, number>)
    : new Map(
        [...(seen as ReadonlySet<SchemaInfo>)].map((info) => [info, 0] as const)
      );

const shapeNamed = (
  named: SchemaInfo,
  schema: unknown,
  path: string,
  ctx: ShapeCtx
): Shaped | Shapeless => {
  if (ctx.unfold !== undefined) {
    if (named.shape === undefined || ctx.unfold.depthLeft <= 0) {
      return EMPTY_SHAPED;
    }
    return shapeInner(named.shape, path, {
      ...ctx,
      unfold: { ...ctx.unfold, depthLeft: ctx.unfold.depthLeft - 1 },
    });
  }
  if (named.definition === undefined) {
    return new Shapeless(schemaBeingDeclaredMsg(named.name));
  }
  if (ctx.broad && isStructurallyUninhabited(schema)) {
    return EMPTY_SHAPED;
  }
  const openedAt = ctx.seen.get(named);
  if (openedAt !== undefined) {
    if (!ctx.broad) {
      return new Shapeless(namesItself(named.name));
    }
    if (ctx.depth <= openedAt) {
      return EMPTY_SHAPED;
    }
    return unknownShape({
      depth: ctx.depth,
      kind: "inductive",
      name: path,
      schema,
    });
  }
  const next = new Map(ctx.seen);
  next.set(named, ctx.depth);
  return shapeInner(named.shape, path, { ...ctx, seen: next });
};

const shapeInner = (
  schema: unknown,
  path: string,
  ctx: ShapeCtx
): Shaped | Shapeless => {
  if (schema === ANY_REST_SCHEMA) {
    return anyShape(path, ctx.sorts);
  }
  const named = schemaOf(schema);
  if (named !== undefined) {
    return shapeNamed(named, schema, path, ctx);
  }
  if (typeof schema === "function") {
    return shapeFunction(schema as (...args: never[]) => unknown, path, ctx);
  }
  if (isPlainObject(schema)) {
    return shapeRecord(Object.entries(schema), undefined, path, ctx);
  }
  if (Array.isArray(schema)) {
    return shapeListInner(schema, path, ctx);
  }
  return { cases: [{ sym: fromValue(schema), when: TRUE }], unknown: false };
};

export const shapeOf = (
  schema: unknown,
  path: string,
  sorts: Map<string, Sort>,
  seen: ReadonlySet<SchemaInfo> | ReadonlyMap<SchemaInfo, number>,
  broad = false,
  depth = 0
): Shaped | Shapeless =>
  shapeInner(schema, path, { broad, depth, seen: toSeenMap(seen), sorts });

/** Bounded unfolding of a recursive or list schema for fast counterexample search. */
export const boundedShapeOf = (
  schema: unknown,
  path: string,
  sorts: Map<string, Sort>,
  depthLeft: number,
  maxList = depthLeft
): Cases => {
  const res = shapeInner(schema, path, {
    broad: false,
    depth: 0,
    seen: new Map(),
    sorts,
    unfold: { depthLeft, maxList },
  });
  return res instanceof Shapeless ? [] : res.cases;
};

export const combine = (
  parts: readonly Shaped[],
  build: (syms: Sym[]) => Sym
): Shaped => ({
  cases: product(parts.map((part) => part.cases)).map(({ syms, when }) => ({
    sym: build(syms),
    when,
  })),
  unknown: parts.some((part) => part.unknown),
});

const shapeRecord = (
  fields: readonly (readonly [string, unknown])[],
  rest: Shaped | undefined,
  path: string,
  ctx: ShapeCtx
): Shaped | Shapeless => {
  const parts: Shaped[] = [];
  const childCtx = { ...ctx, depth: ctx.depth + 1 };
  for (const [key, part] of fields) {
    const inner = optionalInner(part);
    const shaped = shapeInner(inner ?? part, `${path}.${key}`, childCtx);
    if (shaped instanceof Shapeless) {
      return shaped;
    }
    parts.push(
      inner === undefined
        ? shaped
        : {
            cases: [
              ...shaped.cases,
              { sym: { kind: "value", value: MISSING }, when: TRUE },
            ],
            unknown: shaped.unknown,
          }
    );
  }
  const keys = fields.map(([key]) => key);
  const record = combine(parts, (syms) => ({
    fields: new Map(
      keys.flatMap((key, at): [string, Sym][] => {
        const sym = syms[at] as Sym;
        return sym.kind === "value" && sym.value === MISSING
          ? []
          : [[key, sym]];
      })
    ),
    kind: "record",
  }));
  if (rest === undefined) {
    return record;
  }
  return combine([record, rest], ([named, other]) => ({
    fields: new Map([
      ...(other?.kind === "record" ? other.fields : []),
      ...(named?.kind === "record" ? named.fields : []),
    ]),
    kind: "record",
    ...(other?.kind === "record" && other.rest !== undefined
      ? { rest: other.rest }
      : {}),
  }));
};

const shapeListInner = (
  items: readonly unknown[],
  path: string,
  ctx: ShapeCtx
): Shaped | Shapeless => {
  const parts: Shaped[] = [];
  const childCtx = { ...ctx, depth: ctx.depth + 1 };
  for (const [at, item] of items.entries()) {
    const shaped = shapeInner(item, `${path}.${at}`, childCtx);
    if (shaped instanceof Shapeless) {
      return shaped;
    }
    parts.push(shaped);
  }
  return combine(parts, (syms) => ({ items: syms, kind: "list" }));
};

export const shapeList = (
  items: readonly unknown[],
  path: string,
  sorts: Map<string, Sort>,
  seen: ReadonlySet<SchemaInfo> | ReadonlyMap<SchemaInfo, number>,
  broad = false,
  depth = 0
): Shaped | Shapeless =>
  shapeListInner(items, path, { broad, depth, seen: toSeenMap(seen), sorts });

/** The cases of every shape, as one shape; the first that cannot stand, when one cannot. The shapes are made one at a time, so none after it is. */
const union = (shapes: Iterable<Shaped | Shapeless>): Shaped | Shapeless => {
  const cases: { when: Formula; sym: Sym }[] = [];
  let unknown = false;
  for (const shaped of shapes) {
    if (shaped instanceof Shapeless) {
      return shaped;
    }
    cases.push(...shaped.cases);
    unknown ||= shaped.unknown;
    if (cases.length > MOST_SHAPES) {
      throw tooManyWays();
    }
  }
  return { cases, unknown };
};

function* shapesOf(
  parts: readonly unknown[],
  path: string,
  ctx: ShapeCtx
): Generator<Shaped | Shapeless> {
  for (const [at, part] of parts.entries()) {
    yield shapeInner(part, `${path}/${at}`, ctx);
  }
}

function* listsUpTo(
  item: unknown,
  most: number,
  path: string,
  ctx: ShapeCtx
): Generator<Shaped | Shapeless> {
  for (let length = 0; length <= most; length += 1) {
    yield shapeListInner(
      Array.from({ length }, () => item),
      `${path}#${length}`,
      ctx
    );
  }
}

/** The first part of a schema/allOf that gives a shape gives it; the others are checked. In broad mode, prefers an exact/narrow shape before a broad one so `allOf(value/any?, value/integer?)` shapes directly as an integer. */
const shapeAll = (
  parts: readonly unknown[],
  path: string,
  ctx: ShapeCtx
): Shaped | Shapeless => {
  for (const broad of ctx.broad ? [false, true] : [false]) {
    for (const part of parts) {
      const shaped = shapeInner(part, path, { ...ctx, broad });
      if (
        !(shaped instanceof Shapeless) &&
        (ctx.unfold === undefined || shaped.cases.length > 0)
      ) {
        return shaped;
      }
    }
  }
  return ctx.unfold === undefined
    ? new Shapeless(allOfNoKindMsg())
    : EMPTY_SHAPED;
};

const shapeOpen = (
  schema: unknown,
  [shape, ...rest]: readonly unknown[],
  path: string,
  ctx: ShapeCtx
): Shaped | Shapeless => {
  if (rest.length === 0 && !ctx.broad) {
    return new Shapeless(openWithoutRest(schema));
  }
  const items = throughNames(shape);
  if (isPlainObject(items)) {
    const entries = Object.entries(items);
    const hasRequired = entries.some(
      ([, part]) => optionalInner(part) === undefined
    );
    const restShape =
      rest.length === 0
        ? unknownShape({
            fields: new Map(),
            kind: "record",
            rest: ANY_REST_SCHEMA,
          })
        : shapeInner(rest[0], `${path}.~`, {
            ...ctx,
            depth: ctx.depth + (hasRequired ? 1 : 0),
          });
    return restShape instanceof Shapeless
      ? restShape
      : shapeRecord(entries, restShape, path, ctx);
  }
  if (!Array.isArray(items)) {
    return new Shapeless(notAShape(shape));
  }
  const restShape =
    rest.length === 0
      ? unknownShape({ items: [], kind: "list", rest: ANY_REST_SCHEMA })
      : shapeInner(rest[0], `${path}.~`, {
          ...ctx,
          depth: ctx.depth + (items.length > 0 ? 1 : 0),
        });
  if (restShape instanceof Shapeless) {
    return restShape;
  }
  const named = shapeListInner(items, path, ctx);
  if (named instanceof Shapeless) {
    return named;
  }
  return combine([named, restShape], ([a, b]) => ({
    items: [
      ...(a?.kind === "list" ? a.items : []),
      ...(b?.kind === "list" ? b.items : []),
    ],
    kind: "list",
    ...(b?.kind === "list" && b.rest !== undefined ? { rest: b.rest } : {}),
  }));
};

const boundedArrayOf = (
  item: unknown,
  path: string,
  ctx: ShapeCtx,
  unfold: NonNullable<ShapeCtx["unfold"]>
): Shaped => {
  const out: { readonly sym: Sym; readonly when: Formula }[] = [];
  const elemCtx: ShapeCtx = {
    ...ctx,
    unfold: { ...unfold, depthLeft: Math.max(1, unfold.depthLeft - 1) },
  };
  for (let len = 0; len <= unfold.maxList; len += 1) {
    const itemCases: Cases[] = [];
    let ways = 1;
    for (let i = 0; i < len; i += 1) {
      const each = shapeInner(item, `${path}#${len}.${i}`, elemCtx);
      const cases = each instanceof Shapeless ? [] : each.cases;
      ways *= cases.length;
      if (ways > 32) {
        return { cases: out, unknown: true };
      }
      itemCases.push(cases);
    }
    for (const { syms, when } of product(itemCases)) {
      out.push({ sym: { items: syms, kind: "list" }, when });
    }
  }
  return { cases: out, unknown: true };
};

const shapeArrayOf = (
  schema: unknown,
  [item, most]: readonly unknown[],
  path: string,
  ctx: ShapeCtx
): Shaped | Shapeless => {
  if (most !== undefined) {
    return union(listsUpTo(item, most as number, path, ctx));
  }
  if (ctx.unfold !== undefined) {
    return boundedArrayOf(item, path, ctx, ctx.unfold);
  }
  return ctx.broad
    ? unknownShape({ items: [], kind: "list", rest: item })
    : new Shapeless(listWithoutMost(schema, item));
};

const shapeInductive = (
  schema: unknown,
  args: readonly unknown[],
  path: string,
  ctx: ShapeCtx
): Shaped | Shapeless => {
  const indName = args[0] as string;
  const ctors = args[1] as Record<string, Record<string, unknown>>;
  if (
    isRecursiveInductive(indName, ctors) &&
    !ctx.broad &&
    ctx.unfold === undefined
  ) {
    return new Shapeless(`"${indName}" is recursive`);
  }
  const variants: (Shaped | Shapeless)[] = [];
  for (const [ctorName, fields] of Object.entries(ctors)) {
    const recFields: Record<string, unknown> = { tag: ctorName };
    let hasRec = false;
    for (const [fName, fSchema] of Object.entries(fields)) {
      if (fSchema === indName) {
        hasRec = true;
        continue;
      }
      recFields[fName] = fSchema;
    }
    if (!hasRec) {
      variants.push(shapeInner(recFields, `${path}.${ctorName}`, ctx));
      continue;
    }
    if (ctx.broad) {
      const base = shapeInner(recFields, `${path}.${ctorName}`, ctx);
      if (!(base instanceof Shapeless)) {
        variants.push({
          cases: base.cases.map((c) => {
            const fMap = new Map<string, Sym>(
              (c.sym as Extract<Sym, { readonly kind: "record" }>).fields
            );
            for (const [fName, fSchema] of Object.entries(fields)) {
              if (fSchema === indName) {
                fMap.set(fName, {
                  depth: 0,
                  kind: "inductive",
                  name: `${path}.${ctorName}.${fName}`,
                  schema,
                });
              }
            }
            return { sym: { fields: fMap, kind: "record" }, when: c.when };
          }),
          unknown: true,
        });
      }
    }
  }
  return union(variants);
};

const shapeExtraBuilt = (
  schema: unknown,
  name: string | undefined,
  args: readonly unknown[],
  path: string,
  ctx: ShapeCtx
): Shaped | Shapeless | undefined => {
  if (name === "schema/fn") {
    return ctx.broad
      ? opaqueShape("function", path, ctx.sorts)
      : new Shapeless(schemaFnNoValuesMsg());
  }
  if (name === "schema/dependent") {
    return ctx.broad
      ? unknownShape({ fields: new Map<string, Sym>(), kind: "record" })
      : new Shapeless(dependentConcreteFieldMsg());
  }
  if (name === "schema/inductive") {
    return shapeInductive(schema, args, path, ctx);
  }
  return undefined;
};

const shapeBuilt = (
  name: string | undefined,
  schema: unknown,
  args: readonly unknown[],
  path: string,
  ctx: ShapeCtx
): Shaped | Shapeless => {
  switch (name) {
    case "schema/anyOf":
      return union(shapesOf(args, path, ctx));
    case "schema/allOf":
      return shapeAll(args, path, ctx);
    case "schema/optional":
      return shapeInner(args[0], path, ctx);
    case "schema/arrayOf":
      return shapeArrayOf(schema, args, path, ctx);
    case "schema/recordOf":
      if (ctx.unfold !== undefined) {
        return EMPTY_SHAPED;
      }
      return ctx.broad
        ? unknownShape({ fields: new Map(), kind: "record", rest: args[0] })
        : new Shapeless(schemaNoKindMsg(name));
    case "schema/open":
      return ctx.unfold === undefined
        ? shapeOpen(schema, args, path, ctx)
        : EMPTY_SHAPED;
    case "schema/scalarset": {
      const spec = scalarsetSpec(args);
      return {
        cases: scalarsetAtoms(spec.domain, spec.size).map((atom) => ({
          sym: fromValue(atom),
          when: TRUE,
        })),
        unknown: false,
      };
    }
    default: {
      const extra = shapeExtraBuilt(schema, name, args, path, ctx);
      if (extra !== undefined) {
        return extra;
      }
      return ctx.unfold === undefined
        ? new Shapeless(schemaNoKindMsg(name ?? "this schema"))
        : EMPTY_SHAPED;
    }
  }
};

/** True when `schema` is an inductive schema that cannot be given a fixed finite shape without unfolding: a recursive named schema or an unbounded `schema/arrayOf`. */
export const isInductiveSchema = (schema: unknown): boolean => {
  if (isRecursiveNamedSchema(schema)) {
    return true;
  }
  const built = buildOf(throughNames(schema));
  if (built === undefined) {
    return false;
  }
  const bName = nameOf(built.by);
  if (bName === "schema/arrayOf" && built.args[1] === undefined) {
    return true;
  }
  return (
    bName === "schema/inductive" &&
    isRecursiveInductive(
      built.args[0] as string,
      built.args[1] as Record<string, unknown>
    )
  );
};

/** Why a schema cannot stand for symbolic values, or undefined when it can and leaves some number open, so a variable it types is solved for. */
export const symbolic = (schema: unknown): string | undefined => {
  try {
    const shaped = shapeOf(schema, "v", new Map(), new Set());
    if (shaped instanceof Shapeless) {
      return shaped.why;
    }
    return shaped.unknown ? undefined : leavesNoNumberOpenMsg();
  } catch (error) {
    return error instanceof LogicError ? error.message : String(error);
  }
};

/** A schema that cannot give its values a shape, and why. */
export class Shapeless {
  readonly why: string;

  constructor(why: string) {
    this.why = why;
  }
}

/** Sentinel schema meaning any value, used as the rest of open records/lists. */
export const ANY_REST_SCHEMA = Symbol("any rest schema");

const MOST_SHAPES = 4096;

export const OPAQUE_PREDICATES: Readonly<Record<string, OpaqueKind>> = {
  "value/function?": "function",
  "value/promise?": "promise",
  "value/string?": "string",
  "value/symbol?": "symbol",
  "value/unknown?": "unknown",
};

/** What a schema stands for as symbolic values, with a fresh variable of the solver for each number it leaves open, named by where it stands under `path`. With `broad`, also represents opaque kinds, `value/any?`, open schemas without a rest, and unbounded lists/records for `schema/includes?`. Fails, saying why, when the schema cannot give its values a shape. */
const BROAD_SHAPES: Readonly<Record<string, Shaped>> = {
  "value/array?": {
    cases: [
      { sym: { items: [], kind: "list", rest: ANY_REST_SCHEMA }, when: TRUE },
    ],
    unknown: true,
  },
  "value/object?": {
    cases: [
      {
        sym: { fields: new Map(), kind: "record", rest: ANY_REST_SCHEMA },
        when: TRUE,
      },
    ],
    unknown: true,
  },
  "value/undefined?": {
    cases: [{ sym: fromValue(undefined), when: TRUE }],
    unknown: false,
  },
};

const EMPTY_SHAPED: Shaped = { cases: [], unknown: false };

const MISSING = Symbol("missing");
