/**
 * Symbolic evaluator translating Lion expressions into constraint branches, linear arithmetic, and SMT/SAT queries.
 */

import { Effect } from "effect";
import {
  KeyNotFoundError,
  LogicError,
  logicError,
  notTruth,
} from "@/errors/evaluation";
import { type Environment, lookup, UNBOUND } from "@/evaluation/environment";
import { call } from "@/evaluation/special-forms/function";
import { lambdaOf } from "@/evaluation/special-forms/lambda";
import { medianLowerIndex, medianUpperIndex } from "@/logic/aggregate-kernel";
import {
  contradictionCertificate,
  type ProofCertificate,
  refuteCases,
} from "@/logic/certificate";
import { fits, inclusionNoValueMsg } from "@/logic/fit";
import { isApproximateSketchOp } from "@/logic/hyperloglog-kernel";
import {
  type NumberSym,
  numberSym,
  type PolyComparison,
  polyAdd,
  polyIntegral,
  polyPow,
  polyScale,
  polySub,
  polyTryAdd,
  polyTryMul,
  polyTrySub,
  polyWithinLimits,
} from "@/logic/polynomial";
import {
  type Constraint,
  constant,
  type Linear,
  minus,
  plus,
  SOLVER_CONTRACT_REASON,
  SOLVER_RECURSION_REASON,
  SOLVER_UNBOUND_SCHEMA_REASON,
  type Sort,
  satisfiable,
  solve as solveLinear,
  solverByUnknownReason,
  solverCallReason,
  solverListLengthReason,
  solverNoSchemaMsg,
  solverRatioReason,
  solverRelationGoalReason,
  solverTwoUnknownsReason,
  solverUnboundFnReason,
  sortsFor as sortsForConstraints,
  times,
  variable,
} from "@/logic/solver";
import {
  ANY_REST_SCHEMA,
  and,
  applyPolySubs,
  atom,
  type Cases,
  compareNumbers,
  FALSE,
  type Formula,
  fieldsOf,
  fieldsWithRest,
  fromValue,
  isConcrete,
  itemsOf,
  itemsWithRest,
  linearText,
  MOST_WAYS,
  not,
  OPAQUE_PREDICATES,
  one,
  opaqueKindOf,
  optionalInner,
  or,
  plainOf,
  polyFormula,
  product,
  refusedError,
  Shapeless,
  type Sym,
  shapeOf,
  symKey,
  TRUE,
  throughNames,
  tooManyWays,
  truthSym,
  tryEqual,
} from "@/logic/symbols";
import {
  Atom,
  allowedBy,
  buildOf,
  compareValues,
  DeferredCall,
  getOrSet,
  isListTerm,
  isLogicVariableName,
  isPlainObject,
  type LambdaInfo,
  type LogicForm,
  LogicValue,
  LogicVariable,
  lambdaInfo,
  nameOf,
  recordKeys,
  type SchemaInfo,
  scalarsetAtoms,
  scalarsetSpec,
  schemaOf,
  show,
} from "@/logic/terms";
import { differentUnitsError, wrongUnitError } from "@/modules/quantity";
import {
  multiplyUnits as multiplyVerifiedUnits,
  normalizeUnit as normalizeVerifiedUnit,
  powerUnit as powerVerifiedUnit,
  type Unit as SymUnit,
  sameUnit as sameVerifiedUnit,
} from "@/modules/quantity-kernel";
import { daysFromCivilBig, validCivilDate } from "@/numbers/calendar-kernel";
import {
  DIGITS,
  divByZeroMsg,
  divide,
  floor as exactFloor,
  isZero,
  negate,
  ONE,
  type Rational,
  ratio,
  ZERO,
} from "@/numbers/exact";
import {
  isMatchCase,
  parameterNames,
  parameterSchemas,
} from "@/schemas/evaluation";

export interface InductiveContext {
  /**
   * Intercepts a recursive call to a guarded lambda when its argument is an
   * inductive sub-value or a strictly smaller integer; returns a memoized
   * symbolic result, or undefined to fall through to normal inlining.
   */
  readonly call: (
    fn: unknown,
    info: LambdaInfo,
    args: readonly Sym[],
    context: Context,
    guard?: Formula
  ) => Effect.Effect<Cases | undefined, Error>;
  /**
   * Optional hook invoked when comparing two polynomials whose nonlinear terms
   * do not cancel: returns a linear formula (or TRUE) if an IH equation was
   * captured, or undefined to refuse.
   */
  readonly polyEqual?: (a: NumberSym, b: NumberSym) => Formula | undefined;
  /**
   * Optional hook invoked when `array/reduce` encounters an inductive list
   * during snoc-fold induction; returns symbolic result cases, or undefined
   * to fall back to concrete folding.
   */
  readonly reduce?: (
    list: Sym,
    initial: Sym,
    fn: Sym,
    context: Context,
    depth: number
  ) => Effect.Effect<Cases | undefined, Error>;
  /** Polynomial substitutions (`var -> poly`) learned from IH equalities. */
  readonly substitutions?: ReadonlyMap<string, NumberSym>;
}

export interface EufApplication {
  readonly args: readonly Sym[];
  readonly fn: string;
  readonly varName: string;
}

export interface EufContext {
  readonly apps: Map<string, EufApplication>;
  readonly counter: { n: number };
}

export interface Context {
  /** Maps concrete values of opaque kinds (such as strings) to unique integer ids. */
  readonly atoms?: Map<unknown, number>;
  /** True when deciding schema inclusion across broad shapes (opaque kinds, open/unbounded collections). */
  readonly broad?: boolean;
  /** Recursive schema inclusion check for open/unbounded/inductive schemas. */
  readonly checkIncludes?: (
    inner: unknown,
    outer: unknown,
    step?: number
  ) => Effect.Effect<boolean, Error>;
  /** Defining constraints of Skolem integer variables (such as floor), keyed by variable name. */
  readonly definitions: Map<string, readonly Constraint[]>;
  /** Recorded uninterpreted function applications for Nelson-Oppen EUF congruence closure. */
  readonly euf?: EufContext;
  /** The value of a term with no symbolic variable in it, for this answer. */
  readonly evaluate: (term: unknown) => Effect.Effect<unknown, Error>;
  /** Memoizes floor(u) -> integer variable name for a canonical linear expression. */
  readonly floors: Map<string, string>;
  /** Current path guard (constraints known to hold where a call is evaluated). */
  guard?: Formula;
  /** Optional hooks active during inductive proofs. */
  readonly inductive?: InductiveContext;
  /** Whether each of the solver's variables is a whole number or any number. */
  readonly sorts: Map<string, Sort>;
  /** What each symbolic variable stands for. */
  readonly symbols: ReadonlyMap<string, Cases>;
  /** Logic variables representing uninterpreted functions in a closed solver step. */
  readonly ufns?: ReadonlySet<string>;
}

interface SymQuantity {
  readonly unit: SymUnit;
  readonly value: Sym;
}

interface ListWay {
  readonly items: Sym[];
  readonly when: Formula;
}

interface Where {
  readonly context: Context;
  readonly depth: number;
  readonly environment: Environment | undefined;
  readonly guard: Formula;
  readonly scope: ReadonlyMap<string, Cases>;
}

type Result = Effect.Effect<Cases, Error>;

type BuiltinEntry = readonly [
  min: number,
  max: number,
  fn: (
    args: readonly Sym[],
    name: string,
    context: Context,
    depth: number
  ) => Result,
];

type Fit = Effect.Effect<Formula, Error>;

/** Sentinel schema that allows no values, used to test inhabitedness. */
export const EMPTY_SCHEMA = Symbol("empty schema");

/** A symbolic context for pure schema/rule checks with no runtime evaluator. */
export const noEvalContext = (
  sorts: Map<string, Sort>,
  checkIncludes: NonNullable<Context["checkIncludes"]>
): Context => ({
  atoms: new Map(),
  broad: true,
  checkIncludes,
  definitions: new Map(),
  evaluate: (part) =>
    Effect.fail(new LogicError({ message: inclusionNoValueMsg(show(part)) })),
  floors: new Map(),
  sorts,
  symbols: new Map(),
});

/** Clones a symbolic context with fresh mutable maps (`definitions`, `floors`, `sorts`). */
export const cloneContext = (
  base: Context,
  overrides?: Partial<Context>
): Context => ({
  ...base,
  definitions: new Map(base.definitions),
  floors: new Map(base.floors),
  sorts: new Map(base.sorts),
  ...overrides,
});

/** True when `conj` (with transitive auxiliary definitions) is satisfiable. */
export const isConjunctionSat = (
  conj: readonly Constraint[],
  definitions: ReadonlyMap<string, readonly Constraint[]>,
  sorts: ReadonlyMap<string, Sort>,
  fallbackOnError = false
): boolean => {
  const all = withDefinitions(conj, definitions);
  try {
    return satisfiable(all, sortsForConstraints(all, sorts));
  } catch (error) {
    if (fallbackOnError && error instanceof LogicError) {
      return true;
    }
    throw error;
  }
};

/** True when any disjunct of `formula` (with optional extra constraints) is satisfiable. */
export const isFormulaSat = (
  formula: Formula,
  definitions: ReadonlyMap<string, readonly Constraint[]>,
  sorts: ReadonlyMap<string, Sort>,
  extra: readonly Constraint[] = [],
  fallbackOnError = false
): boolean =>
  formula.some((conj) =>
    isConjunctionSat(
      extra.length === 0 ? conj : [...conj, ...extra],
      definitions,
      sorts,
      fallbackOnError
    )
  );

/** Refutes every split case of `constraints` into `out`, returning false if any lacks a certificate. */
export const refuteLinearPieces = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>,
  out: ProofCertificate[]
): boolean => {
  const certs = refuteCases(constraints, sorts);
  if (certs === undefined) {
    return false;
  }
  out.push(...certs);
  return true;
};

/** Checks whether a DNF formula is UNSAT, returning certificates or a satisfying assignment. */
export const checkFormulaUnsat = (
  formula: Formula,
  definitions: ReadonlyMap<string, readonly Constraint[]>,
  sorts: ReadonlyMap<string, Sort>
):
  | {
      readonly certificates?: readonly ProofCertificate[];
      readonly unsat: true;
    }
  | {
      readonly assignment: ReadonlyMap<string, Rational>;
      readonly unsat: false;
    } => {
  for (const conj of formula) {
    const full = withDefinitions(conj, definitions);
    const ans = solveLinear(full, sortsForConstraints(full, sorts));
    if (ans !== undefined) {
      return { assignment: ans, unsat: false };
    }
  }
  if (formula.length === 0) {
    return { certificates: [contradictionCertificate()], unsat: true };
  }
  const certs: ProofCertificate[] = [];
  for (const conj of formula) {
    if (!refuteLinearPieces(withDefinitions(conj, definitions), sorts, certs)) {
      return { unsat: true };
    }
  }
  return {
    certificates: certs.length === 0 ? [contradictionCertificate()] : certs,
    unsat: true,
  };
};

/** The exact floor of a linear expression: a whole variable `q` pinned in `context.definitions` by `q <= u < q + 1`. Because every number has one unique floor, these defining constraints hold under both positive and negated formulas, and are attached outside any `not`. */
const floorLinear = (linear: Linear, context: Context): Linear => {
  if (linear.coefficients.size === 0) {
    return constant(ratio(exactFloor(linear.constant)));
  }
  if (integral(linear, context.sorts)) {
    return linear;
  }
  const key = linearText(linear);
  const existing = context.floors.get(key);
  if (existing !== undefined) {
    return variable(existing);
  }
  const [first] = linear.coefficients.keys();
  const owner = (first ?? "v").split(LEAF_PARTS)[0] || "v";
  const name = `${owner}#floor_${context.floors.size}`;
  const q = variable(name);
  context.sorts.set(name, "integer");
  context.floors.set(key, name);
  context.definitions.set(name, [
    { linear: minus(linear, q), relation: ">=" },
    { linear: minus(plus(q, constant(ONE)), linear), relation: ">" },
  ]);
  return q;
};

/** Appends every defining constraint for auxiliary variables referenced (transitively) by `constraints` or `extra`. */
export const withDefinitions = (
  constraints: readonly Constraint[],
  definitions: ReadonlyMap<string, readonly Constraint[]>,
  extra: readonly string[] = []
): readonly Constraint[] => {
  if (definitions.size === 0) {
    return constraints;
  }
  const seen = new Set<string>();
  const queue: string[] = [
    ...extra,
    ...constraints.flatMap((c) => [...c.linear.coefficients.keys()]),
  ];
  const added: Constraint[] = [];
  for (const name of queue) {
    if (seen.has(name)) {
      continue;
    }
    seen.add(name);
    const defs = definitions.get(name);
    if (defs !== undefined) {
      for (const c of defs) {
        added.push(c);
        for (const dep of c.linear.coefficients.keys()) {
          if (!seen.has(dep)) {
            queue.push(dep);
          }
        }
      }
    }
  }
  return added.length === 0 ? constraints : [...added, ...constraints];
};

const refused = (what: string) =>
  Effect.fail(
    refusedError(isApproximateSketchOp(what) ? `approximate ${what}` : what)
  );

const refuse = (what: string): never => {
  throw refusedError(what);
};

const refuseTwoUnknowns = (op = "number/multiply"): never =>
  refuse(solverTwoUnknownsReason(op));

const trySync = <A>(fn: () => A): Effect.Effect<A, Error> =>
  Effect.try({ catch: (e) => e as Error, try: fn });

const symKindText = (sym: Sym) =>
  sym.kind === "value" ? show(sym.value) : `a ${sym.kind}`;

/** A symbolic value as a truth: false and true, or a formula. */
const truthOfSync = (sym: Sym, what: unknown): Formula => {
  if (sym.kind === "truth") {
    return sym.formula;
  }
  throw new LogicError({
    message:
      sym.kind === "value"
        ? notTruth(what, sym.value)
        : notTruth(what, sym, `a ${sym.kind}`),
  });
};

/** A symbolic number (linear or polynomial), or throws a refusal. */
const polyOfSync = (sym: Sym, what: string, context: Context): NumberSym =>
  sym.kind === "number"
    ? applyPolySubs(sym, context.inductive?.substitutions)
    : refuse(`${what} of ${symKindText(sym)}`);

/** A sum of numbers (purely linear), or throws a refusal. */
const linearOfSync = (sym: Sym, what: string, context?: Context): Linear => {
  if (sym.kind !== "number") {
    return refuse(`${what} of ${symKindText(sym)}`);
  }
  const resolved = applyPolySubs(sym, context?.inductive?.substitutions);
  if (resolved.denominator !== undefined) {
    return refuse(solverRatioReason(what));
  }
  if (resolved.nonlinear !== undefined) {
    return refuseTwoUnknowns("number/multiply");
  }
  return resolved.linear;
};

/** Equality between two symbolic values, cancelling matching nonlinear terms and solving univariate quadratics. */
const equalSymSync = (a: Sym, b: Sym, context: Context): Formula => {
  const f = tryEqual(
    a,
    b,
    context.atoms,
    context.sorts,
    context.inductive?.substitutions
  );
  if (f !== undefined) {
    return f;
  }
  const hasDen =
    a.kind === "number" &&
    b.kind === "number" &&
    (applyPolySubs(a, context.inductive?.substitutions).denominator !==
      undefined ||
      applyPolySubs(b, context.inductive?.substitutions).denominator !==
        undefined);
  return refuseTwoUnknowns(hasDen ? "number/divide" : "number/multiply");
};

const orEqualAnySync = (
  target: Sym,
  candidates: readonly Sym[],
  context: Context
): Formula =>
  candidates.reduce<Formula>(
    (acc, item) => or(acc, equalSymSync(target, item, context)),
    FALSE
  );

const comparePolySync = (
  a: Sym,
  b: Sym,
  op: PolyComparison,
  name: string,
  context: Context
): Formula => {
  const pa = polyOfSync(a, name, context);
  const pb = polyOfSync(b, name, context);
  return compareNumbers(pa, pb, op, context.sorts) ?? refuseTwoUnknowns(name);
};

const listOfSync = (sym: Sym | undefined, name: string): readonly Sym[] => {
  const items = sym === undefined ? undefined : itemsOf(sym);
  return items ?? refuse(solverListLengthReason(name));
};

const functionOfSync = (sym: Sym | undefined, name: string): unknown => {
  const fn = sym === undefined ? undefined : callableOf(sym);
  return fn ?? refuse(solverUnboundFnReason(name));
};

const foldPolysSync = (
  polys: readonly NumberSym[],
  init: NumberSym,
  combine: (acc: NumberSym, next: NumberSym) => NumberSym | undefined,
  name: string
): Cases => {
  let total = init;
  for (const p of polys) {
    const next = combine(total, p);
    if (next === undefined || !polyWithinLimits(next)) {
      return refuseTwoUnknowns(name);
    }
    total = next;
  }
  return one(total);
};

const roundLinearSync = (
  arg: Sym,
  name: string,
  context: Context,
  ceil: boolean
): Cases => {
  const p = polyOfSync(arg, name, context);
  if (p.denominator !== undefined) {
    return refuse(name);
  }
  if (p.nonlinear !== undefined) {
    return polyIntegral(p, context.sorts)
      ? one(p)
      : refuseTwoUnknowns("number/multiply");
  }
  const lin = ceil
    ? times(floorLinear(times(p.linear, negate(ONE)), context), negate(ONE))
    : floorLinear(p.linear, context);
  return one(numberSym(lin));
};

const recordFieldKey = (
  record: Sym | undefined,
  key: Sym | undefined,
  forbidProto = false
):
  | { readonly fields: ReadonlyMap<string, Sym>; readonly key: string }
  | undefined => {
  const fields = fieldsOf(record as Sym);
  if (
    fields === undefined ||
    key?.kind !== "value" ||
    typeof key.value !== "string" ||
    (forbidProto && key.value === "__proto__")
  ) {
    return undefined;
  }
  return { fields, key: key.value };
};

const concreteInt = (sym: Sym | undefined): number | undefined => {
  if (sym === undefined || !isConcrete(sym)) {
    return undefined;
  }
  const value = plainOf(sym);
  return typeof value === "number" && Number.isInteger(value)
    ? value
    : undefined;
};

const remBranch = (
  context: Context,
  tag: "p" | "n",
  dividend: Linear,
  divisor: Linear,
  whenDividend: Constraint,
  makeDefs: (r: Linear) => readonly Constraint[]
): { readonly sym: Sym; readonly when: Formula } | undefined => {
  const key = `rem_${tag}:${linearText(dividend)}:${linearText(divisor)}`;
  const varName = getOrSet(context.floors, key, () => {
    const fresh = `rem#${tag}${context.floors.size}`;
    context.sorts.set(fresh, "integer");
    context.definitions.set(fresh, makeDefs(variable(fresh)));
    return fresh;
  });
  const when = and(
    atom(whenDividend),
    atom({ linear: divisor, relation: ">" })
  );
  return when.length === 0
    ? undefined
    : { sym: numberSym(variable(varName)), when };
};

const symbolicInductiveRemainderSync = (
  dividend: Linear,
  divisor: Linear,
  name: string,
  context: Context
): Cases => {
  if (
    context.inductive === undefined ||
    !(integral(dividend, context.sorts) && integral(divisor, context.sorts))
  ) {
    return refuse(solverByUnknownReason(name));
  }
  const guard = context.guard ?? TRUE;
  const canBeNonPos = isFormulaSat(guard, context.definitions, context.sorts, [
    { linear: times(divisor, negate(ONE)), relation: ">=" },
  ]);
  if (canBeNonPos) {
    return refuse(solverByUnknownReason(name));
  }
  const negDividend: Constraint = {
    linear: times(dividend, negate(ONE)),
    relation: ">",
  };
  const canBeNeg = isFormulaSat(guard, context.definitions, context.sorts, [
    negDividend,
  ]);
  const divMinus1 = minus(divisor, constant(ONE));
  const cases: { readonly sym: Sym; readonly when: Formula }[] = [];
  const pos = remBranch(
    context,
    "p",
    dividend,
    divisor,
    { linear: dividend, relation: ">=" },
    (r) => [
      { linear: r, relation: ">=" },
      { linear: minus(divMinus1, r), relation: ">=" },
    ]
  );
  if (pos !== undefined) {
    cases.push(pos);
  }
  if (canBeNeg) {
    const neg = remBranch(context, "n", dividend, divisor, negDividend, (r) => [
      { linear: times(r, negate(ONE)), relation: ">=" },
      { linear: plus(r, divMinus1), relation: ">=" },
    ]);
    if (neg !== undefined) {
      cases.push(neg);
    }
  }
  return cases;
};

const numAddSync = (args: readonly Sym[], name: string, context: Context) =>
  foldPolysSync(
    args.map((a) => polyOfSync(a, name, context)),
    numberSym(constant(ZERO)),
    polyTryAdd,
    name
  );

const numSubSync = (args: readonly Sym[], name: string, context: Context) => {
  const [first, ...rest] = args.map((a) => polyOfSync(a, name, context));
  return rest.length === 0
    ? one(polyScale(first as NumberSym, negate(ONE)))
    : foldPolysSync(rest, first as NumberSym, polyTrySub, name);
};

const numMulSync = (args: readonly Sym[], name: string, context: Context) =>
  foldPolysSync(
    args.map((a) => polyOfSync(a, name, context)),
    numberSym(constant(ONE)),
    polyTryMul,
    name
  );

const guardedCases = (pairs: readonly (readonly [Sym, Formula])[]): Cases =>
  pairs.flatMap(([sym, when]) => (when.length === 0 ? [] : [{ sym, when }]));

const mapProduct = (
  parts: readonly Cases[],
  build: (syms: readonly Sym[]) => Sym
): Cases =>
  product(parts).map(({ syms, when }) => ({ sym: build(syms), when }));

const numDivSync = (
  aSym: Sym,
  bSym: Sym,
  name: string,
  context: Context
): Cases => {
  const a = polyOfSync(aSym, name, context);
  const b = linearOfSync(bSym, name, context);
  if (b.coefficients.size > 0) {
    if (a.denominator !== undefined) {
      return refuse(solverByUnknownReason(name));
    }
    const ratioSym = numberSym(a.linear, a.nonlinear, b);
    return guardedCases([
      [ratioSym, atom({ linear: b, relation: ">" })],
      [ratioSym, atom({ linear: times(b, negate(ONE)), relation: ">" })],
    ]);
  }
  if (isZero(b.constant)) {
    throw new LogicError({ message: divByZeroMsg(name) });
  }
  return one(polyScale(a, divide(ONE, b.constant)));
};

const numPowSync = (
  baseSym: Sym,
  expSym: Sym,
  name: string,
  context: Context
): Cases => {
  const base = polyOfSync(baseSym, name, context);
  const exp = linearOfSync(expSym, name, context);
  if (exp.coefficients.size > 0 || exp.constant.d !== 1n) {
    return refuse(name);
  }
  if (base.denominator !== undefined) {
    if (exp.constant.n === 0n) {
      return one(numberSym(constant(ONE)));
    }
    return exp.constant.n === 1n ? one(base) : refuse(name);
  }
  return one(polyPow(base, Number(exp.constant.n)) ?? refuse(name));
};

const numRoundSync = (
  args: readonly Sym[],
  name: string,
  context: Context
): Cases => {
  const subject = polyOfSync(args[0] as Sym, name, context);
  const places =
    args[1] === undefined ? undefined : linearOfSync(args[1], name, context);
  if (subject.denominator !== undefined) {
    return refuse(name);
  }
  if (
    places !== undefined &&
    (places.coefficients.size > 0 ||
      places.constant.d !== 1n ||
      places.constant.n > BigInt(DIGITS) ||
      places.constant.n < -BigInt(DIGITS))
  ) {
    return refuse(name);
  }
  const p = places === undefined ? 0n : places.constant.n;
  if (p >= 0n && polyIntegral(subject, context.sorts)) {
    return one(subject);
  }
  if (subject.nonlinear !== undefined) {
    return refuse(name);
  }
  const scale: Rational = p >= 0n ? ratio(10n ** p) : ratio(1n, 10n ** -p);
  const rounded = floorLinear(
    plus(times(subject.linear, scale), constant(ratio(1n, 2n))),
    context
  );
  return one(numberSym(times(rounded, divide(ONE, scale))));
};

const numRemainderSync = (
  args: readonly Sym[],
  name: string,
  context: Context
): Cases => {
  const [dividend, b] = args.map((arg) => linearOfSync(arg, name, context));
  if (b === undefined) {
    return refuse(solverByUnknownReason(name));
  }
  if (b.coefficients.size > 0) {
    return symbolicInductiveRemainderSync(dividend as Linear, b, name, context);
  }
  if (isZero(b.constant)) {
    throw new LogicError({ message: divByZeroMsg(name) });
  }
  const k: Rational = b.constant.n < 0n ? negate(b.constant) : b.constant;
  const scaled = times(dividend as Linear, divide(ONE, k));
  const posQ = floorLinear(scaled, context);
  const negQ = floorLinear(times(scaled, negate(ONE)), context);
  return guardedCases([
    [
      numberSym(minus(dividend as Linear, times(posQ, k))),
      atom({ linear: dividend as Linear, relation: ">=" }),
    ],
    [
      numberSym(plus(dividend as Linear, times(negQ, k))),
      atom({ linear: times(dividend as Linear, negate(ONE)), relation: ">" }),
    ],
  ]);
};

const timeUnitMs = (unitSym: Sym | undefined): bigint | undefined =>
  unitSym?.kind === "value" && typeof unitSym.value === "string"
    ? TIME_UNIT_MS[unitSym.value]
    : undefined;

const exactIntOf = (sym: Sym | undefined): bigint | undefined =>
  sym?.kind === "number" &&
  sym.nonlinear === undefined &&
  sym.denominator === undefined &&
  sym.linear.coefficients.size === 0 &&
  sym.linear.constant.d === 1n
    ? sym.linear.constant.n
    : undefined;

const guaranteedIntPart = (
  part: NumberSym,
  lo: bigint,
  hi: bigint,
  context: Context
): boolean =>
  polyIntegral(part, context.sorts) &&
  isGuaranteed(
    and(
      atom({ linear: minus(part.linear, constant(ratio(lo))), relation: ">=" }),
      atom({ linear: minus(constant(ratio(hi)), part.linear), relation: ">=" })
    ),
    context
  );

const timeFromPartsSync = (
  args: readonly Sym[],
  name: string,
  context: Context
): Cases => {
  const [year, monthBig, dayBig] = [
    exactIntOf(args[0]),
    exactIntOf(args[1]),
    exactIntOf(args[2]),
  ];
  if (
    year === undefined ||
    monthBig === undefined ||
    dayBig === undefined ||
    !validCivilDate(year, Number(monthBig), Number(dayBig))
  ) {
    return refuse(name);
  }
  let total = numberSym(
    constant(ratio(daysFromCivilBig(year, monthBig, dayBig) * 86400000n))
  );
  for (const [idx, lo, hi, scale] of TIME_PART_SPECS) {
    const arg = args[idx];
    const p =
      arg === undefined
        ? numberSym(constant(ZERO))
        : polyOfSync(arg, name, context);
    if (!guaranteedIntPart(p, lo, hi, context)) {
      return refuse(name);
    }
    total = polyAdd(total, polyScale(p, ratio(scale)));
  }
  return one(total);
};

/** Whether `fit` holds everywhere under `context.guard` (i.e. `guard & !fit` is unsat). */
const isGuaranteed = (fit: Formula, context: Context): boolean => {
  for (const conj of and(context.guard ?? TRUE, not(fit))) {
    if (
      conj.length === 0 ||
      isConjunctionSat(conj, context.definitions, context.sorts, true)
    ) {
      return false;
    }
  }
  return true;
};

/** Proves that `sym` fits `schema` (concrete or closure) under `context.guard`, or refuses with `what`. */
const provenFits = (
  sym: Sym,
  schema: unknown,
  context: Context,
  depth: number,
  what: string
): Effect.Effect<true, Error> =>
  Effect.flatMap(
    isClosure(schema)
      ? Effect.flatMap(applyCallable(schema, [sym], context, depth), formulaOf)
      : fitsOf(sym, schema, context, depth),
    (fit) => (isGuaranteed(fit, context) ? Effect.succeed(true) : refused(what))
  );

/** Branches each `ListWay` on a condition, keeping `curr` on the `keepWhen` side. */
const splitListWaysSync = (
  ways: readonly ListWay[],
  curr: Sym,
  branch: (way: ListWay) => readonly [keep: Formula, drop: Formula]
): ListWay[] => {
  const next: ListWay[] = [];
  for (const way of ways) {
    const [kept, dropped] = branch(way);
    if (kept.length > 0) {
      next.push({ items: [...way.items, curr], when: kept });
    }
    if (dropped.length > 0) {
      next.push({ items: way.items, when: dropped });
    }
    if (next.length > MOST_WAYS) {
      throw tooManyWays();
    }
  }
  return next;
};

/** Deduplicates an already-sorted symbolic list by branching on adjacent equality. */
const dedupSortedSync = (
  items: readonly Sym[],
  when: Formula,
  context: Context
): ListWay[] => {
  if (items.length < 2) {
    return [{ items: [...items], when }];
  }
  let ways: ListWay[] = [{ items: [items[0] as Sym], when }];
  for (let at = 1; at < items.length; at += 1) {
    const curr = items[at] as Sym;
    ways = splitListWaysSync(ways, curr, (way) => {
      const eq = equalSymSync(way.items.at(-1) as Sym, curr, context);
      return [
        pruneFormula(and(way.when, not(eq)), context),
        pruneFormula(and(way.when, eq), context),
      ];
    });
  }
  return ways;
};

const uniqueSymbolic = (
  items: readonly Sym[],
  name: string,
  context: Context,
  depth: number,
  countOnly: boolean
): Result =>
  Effect.gen(function* () {
    if (items.length === 0) {
      return one(countOnly ? fromValue(0) : listSym([]));
    }
    const sorted = yield* sortSymbolic(items, undefined, name, context, depth);
    return yield* trySync(() =>
      sorted.flatMap(({ sym, when }) =>
        dedupSortedSync(itemsOf(sym) as readonly Sym[], when, context).map(
          (way) => ({
            sym: countOnly ? fromValue(way.items.length) : listSym(way.items),
            when: way.when,
          })
        )
      )
    );
  });

const normalUnit = (raw: Record<string, unknown>): SymUnit | undefined => {
  for (const v of Object.values(raw)) {
    if (typeof v !== "number" || !Number.isInteger(v)) {
      return undefined;
    }
  }
  return normalizeVerifiedUnit(raw as SymUnit);
};

const unitOfSymSync = (sym: Sym | undefined, name: string): SymUnit => {
  const raw = sym !== undefined && isConcrete(sym) ? plainOf(sym) : undefined;
  const unit = isPlainObject(raw) ? normalUnit(raw) : undefined;
  return unit ?? refuse(name);
};

const quantityOfSymSync = (sym: Sym, name: string): SymQuantity => {
  if (sym.kind === "number") {
    return { unit: {}, value: sym };
  }
  const fields = fieldsOf(sym);
  const value = fields?.get("value");
  if (fields === undefined || fields.size !== 2 || value?.kind !== "number") {
    return refuse(name);
  }
  return { unit: unitOfSymSync(fields.get("unit"), name), value };
};

const wrapQuantity = (value: Sym, unit: SymUnit): Sym =>
  Object.keys(unit).length === 0
    ? value
    : {
        fields: new Map([
          ["value", value],
          ["unit", fromValue(unit)],
        ]),
        kind: "record",
      };

const wrapQuantityCases = (cases: Cases, unit: SymUnit): Cases =>
  cases.map(({ sym, when }) => ({ sym: wrapQuantity(sym, unit), when }));

const quantitySameUnitSync = (
  args: readonly Sym[],
  name: string,
  context: Context,
  subtract: boolean
): Cases => {
  if (!subtract && args.length === 0) {
    return one(fromValue(0));
  }
  const qs = args.map((arg) => quantityOfSymSync(arg, name));
  const [first] = qs as [SymQuantity, ...SymQuantity[]];
  const other = qs.find((q) => !sameVerifiedUnit(q.unit, first.unit));
  if (other !== undefined) {
    throw differentUnitsError(
      name.replace("quantity/", ""),
      JSON.stringify(first.unit),
      JSON.stringify(other.unit)
    );
  }
  const vals = qs.map((q) => q.value);
  const res = subtract
    ? numSubSync(vals, name, context)
    : numAddSync(vals, name, context);
  return wrapQuantityCases(res, first.unit);
};

/** What the solver says of a list it goes over whose length it does not know. */
const unknownLength = (name: string) => refused(solverListLengthReason(name));

/** What the solver says of a function no goal binds that something calls. */
const unboundFunction = (name: string) => refused(solverUnboundFnReason(name));

export const isClosure = (
  fn: unknown
): fn is Extract<Sym, { kind: "closure" }> =>
  typeof fn === "object" &&
  fn !== null &&
  (fn as { kind?: unknown }).kind === "closure";

/** What a call's head is as something to call: a function, or a lambda the solver holds. */
export const callableOf = (sym: Sym): unknown => {
  if (sym.kind === "closure") {
    return sym;
  }
  return sym.kind === "value" && typeof sym.value === "function"
    ? sym.value
    : undefined;
};

/** Calls a known function, or runs a lambda the solver holds by its body. */
const withGuard = (context: Context, guard: Formula): Context =>
  guard === TRUE
    ? context
    : { ...context, guard: and(context.guard ?? TRUE, guard) };

const maybeInterceptInductive = (
  fn: unknown,
  info: LambdaInfo | undefined,
  args: readonly Sym[],
  ctx: Context,
  fallback: () => Result
): Result =>
  ctx.inductive === undefined || info === undefined
    ? fallback()
    : Effect.flatMap(
        ctx.inductive.call(fn, info, args, ctx, ctx.guard ?? TRUE),
        (hit) => (hit === undefined ? fallback() : Effect.succeed(hit))
      );

export const applyCallable = (
  fn: unknown,
  args: readonly Sym[],
  context: Context,
  depth: number,
  guard: Formula = TRUE
): Result => {
  const ctx = withGuard(context, guard);
  if (!isClosure(fn)) {
    return applyFunction(fn, args, ctx, depth, ctx.guard ?? TRUE);
  }
  if (depth > MOST_DEPTH) {
    return refused(SOLVER_RECURSION_REASON);
  }
  return maybeInterceptInductive(
    fn,
    fn.info,
    args,
    ctx,
    () => fn.apply(args, depth + 1, ctx.guard) as Result
  );
};

const listSym = (items: readonly Sym[]): Sym => ({ items, kind: "list" });

/** Every way a fold over a list of known length can go: the values it passes through, starting with `initial`, each way with when it holds. */
const fold = (
  items: readonly Sym[],
  initial: Sym,
  fn: unknown,
  context: Context,
  depth: number
) =>
  Effect.gen(function* () {
    let ways: { when: Formula; states: Sym[] }[] = [
      { states: [initial], when: TRUE },
    ];
    for (const item of items) {
      const next: { when: Formula; states: Sym[] }[] = [];
      for (const way of ways) {
        const last = way.states.at(-1) as Sym;
        for (const each of yield* applyCallable(
          fn,
          [last, item],
          context,
          depth
        )) {
          const both = and(way.when, each.when);
          if (both.length > 0) {
            next.push({ states: [...way.states, each.sym], when: both });
          }
          if (next.length > MOST_WAYS) {
            return yield* Effect.fail(tooManyWays());
          }
        }
      }
      ways = next;
    }
    return ways;
  });

/** The cases of a function called on each item of a list, as the list of results. */
const mapped = (
  items: readonly Sym[],
  fn: unknown,
  context: Context,
  depth: number
) =>
  Effect.map(
    Effect.forEach(items, (item) => applyCallable(fn, [item], context, depth)),
    (each) => product(each)
  );

/** Whether a function holds for some item of a list, or, with `some` false, for each. */
const quantified = (
  items: readonly Sym[],
  f: unknown,
  context: Context,
  depth: number,
  some: boolean
): Result =>
  Effect.map(
    Effect.forEach(items, (item) =>
      Effect.flatMap(applyCallable(f, [item], context, depth), formulaOf)
    ),
    (holds) =>
      one(truthSym(some ? holds.reduce(or, FALSE) : holds.reduce(and, TRUE)))
  );

const filterSymbolic = (
  items: readonly Sym[],
  fn: unknown,
  context: Context,
  depth: number
): Result =>
  Effect.gen(function* () {
    let ways: ListWay[] = [{ items: [], when: TRUE }];
    for (const item of items) {
      const holds = yield* Effect.flatMap(
        applyCallable(fn, [item], context, depth),
        formulaOf
      );
      const fails = not(holds);
      ways = yield* trySync(() =>
        splitListWaysSync(ways, item, (way) => [
          and(way.when, holds),
          and(way.when, fails),
        ])
      );
    }
    return ways.map(({ items: kept, when }) => ({ sym: listSym(kept), when }));
  });

const prependWaysSync = (
  head: Sym,
  rest: readonly ListWay[],
  out: ListWay[]
): void => {
  for (const each of rest) {
    out.push({ items: [head, ...each.items], when: each.when });
    if (out.length > MOST_WAYS) {
      throw tooManyWays();
    }
  }
};

const mergeSymbolic = (
  left: readonly Sym[],
  right: readonly Sym[],
  guard: Formula,
  compareSym: (a: Sym, b: Sym) => Effect.Effect<Formula, Error>,
  context: Context
): Effect.Effect<ListWay[], Error> => {
  if (left.length === 0) {
    return Effect.succeed([{ items: [...right], when: guard }]);
  }
  if (right.length === 0) {
    return Effect.succeed([{ items: [...left], when: guard }]);
  }
  return Effect.gen(function* () {
    const rightFirst = yield* compareSym(right[0] as Sym, left[0] as Sym);
    const out: ListWay[] = [];
    const takeRight = pruneFormula(and(guard, rightFirst), context);
    if (takeRight.length > 0) {
      const rest = yield* mergeSymbolic(
        left,
        right.slice(1),
        takeRight,
        compareSym,
        context
      );
      yield* trySync(() => prependWaysSync(right[0] as Sym, rest, out));
    }
    const takeLeft = pruneFormula(and(guard, not(rightFirst)), context);
    if (takeLeft.length > 0) {
      const rest = yield* mergeSymbolic(
        left.slice(1),
        right,
        takeLeft,
        compareSym,
        context
      );
      yield* trySync(() => prependWaysSync(left[0] as Sym, rest, out));
    }
    return out;
  });
};

const sortSlice = (
  slice: readonly Sym[],
  guard: Formula,
  compareSym: (a: Sym, b: Sym) => Effect.Effect<Formula, Error>,
  context: Context
): Effect.Effect<ListWay[], Error> => {
  if (slice.length < 2) {
    return Effect.succeed([{ items: [...slice], when: guard }]);
  }
  const mid = Math.floor(slice.length / 2);
  return Effect.gen(function* () {
    const lefts = yield* sortSlice(
      slice.slice(0, mid),
      guard,
      compareSym,
      context
    );
    const out: ListWay[] = [];
    for (const l of lefts) {
      const rights = yield* sortSlice(
        slice.slice(mid),
        l.when,
        compareSym,
        context
      );
      for (const r of rights) {
        out.push(
          ...(yield* mergeSymbolic(
            l.items,
            r.items,
            r.when,
            compareSym,
            context
          ))
        );
        if (out.length > MOST_WAYS) {
          return yield* Effect.fail(tooManyWays());
        }
      }
    }
    return out;
  });
};

const sortSymbolic = (
  items: readonly Sym[],
  before: Sym | undefined,
  name: string,
  context: Context,
  depth: number
): Result => {
  if (items.length < 2) {
    return Effect.succeed(one(listSym(items)));
  }
  const compareSym = (a: Sym, b: Sym): Effect.Effect<Formula, Error> => {
    if (before !== undefined) {
      return Effect.flatMap(
        trySync(() => functionOfSync(before, name)),
        (f) =>
          Effect.flatMap(applyCallable(f, [a, b], context, depth), formulaOf)
      );
    }
    return a.kind === "number" && b.kind === "number"
      ? trySync(() => comparePolySync(a, b, "<", name, context))
      : refused(name);
  };
  return Effect.map(sortSlice(items, TRUE, compareSym, context), (ways) =>
    ways.map(({ items: sorted, when }) => ({ sym: listSym(sorted), when }))
  );
};

const foldSymbolic = (
  [list, initial, fn]: readonly Sym[],
  name: string,
  context: Context,
  depth: number,
  wrap: (states: readonly Sym[]) => Sym
): Result =>
  Effect.flatMap(
    trySync(() => [listOfSync(list, name), functionOfSync(fn, name)] as const),
    ([items, f]) =>
      Effect.map(fold(items, initial as Sym, f, context, depth), (ways) =>
        ways.map(({ states, when }) => ({ sym: wrap(states), when }))
      )
  );

const arrayAtSync = (
  [list, index, fallback]: readonly Sym[],
  name: string,
  context: Context
): Cases => {
  const items = listOfSync(list, name);
  if (index === undefined) {
    return refuse(name);
  }
  if (isConcrete(index)) {
    const raw = concreteInt(index);
    if (raw === undefined) {
      return refuse(name);
    }
    const resolved = raw < 0 ? items.length + raw : raw;
    if (resolved >= 0 && resolved < items.length) {
      return one(items[resolved] as Sym);
    }
    return fallback === undefined ? refuse(name) : one(fallback);
  }
  const idx = linearOfSync(index, name, context);
  if (!integral(idx, context.sorts)) {
    return refuse(name);
  }
  const len = BigInt(items.length);
  const out: { sym: Sym; when: Formula }[] = [];
  for (let at = 0; at < items.length; at += 1) {
    const pos = atom({
      linear: minus(idx, constant(ratio(BigInt(at)))),
      relation: "=",
    });
    const neg = atom({
      linear: minus(idx, constant(ratio(BigInt(at) - len))),
      relation: "=",
    });
    const when = pruneFormula(or(pos, neg), context);
    if (when.length > 0) {
      out.push({ sym: items[at] as Sym, when });
    }
  }
  const oob = or(
    atom({ linear: minus(constant(ratio(-len)), idx), relation: ">" }),
    atom({ linear: minus(idx, constant(ratio(len))), relation: ">=" })
  );
  if (pruneFormula(and(context.guard ?? TRUE, oob), context).length > 0) {
    if (fallback === undefined) {
      return refuse(name);
    }
    out.push({ sym: fallback, when: oob });
  }
  return out;
};

const mutateRecordSync = (
  record: Sym | undefined,
  key: Sym | undefined,
  name: string,
  value?: Sym
): Cases => {
  const resolved = recordFieldKey(record, key, true);
  if (resolved === undefined) {
    return refuse(name);
  }
  const next = new Map(resolved.fields);
  if (value === undefined) {
    next.delete(resolved.key);
  } else {
    next.set(resolved.key, value);
  }
  return one({ fields: next, kind: "record" });
};

/** What a variable that `in` takes from a list of known length stands for: one case for each item, told apart by a whole number the solver works out, so that the cases never overlap, and asking about the variable under `not` asks about the one item it is. */
export const members = (name: string, lists: Cases, context: Context) => {
  const index = `${name}#in`;
  context.sorts.set(index, "integer");
  const out: { when: Formula; sym: Sym }[] = [];
  for (const { sym, when } of lists) {
    const items = itemsOf(sym);
    if (items === undefined) {
      return unknownLength("in");
    }
    for (const [at, item] of items.entries()) {
      const pinned = and(when, [
        [
          {
            linear: minus(variable(index), constant(ratio(BigInt(at)))),
            relation: "=" as const,
          },
        ],
      ]);
      if (pinned.length > 0) {
        out.push({ sym: item, when: pinned });
      }
    }
  }
  return Effect.succeed(out as Cases);
};

/** Whether a sum is whole whenever its variables are: whole variables, whole coefficients. */
const integral = (linear: Linear, sorts: ReadonlyMap<string, Sort>) =>
  polyIntegral(numberSym(linear), sorts);

const extremumGuardSync = (
  polys: readonly NumberSym[],
  at: number,
  greatest: boolean,
  context: Context
): Formula => {
  const chosen = polys[at] as NumberSym;
  let when: Formula = TRUE;
  for (let index = 0; index < polys.length; index += 1) {
    if (index === at) {
      continue;
    }
    const other = polys[index] as NumberSym;
    const ahead = greatest ? polySub(chosen, other) : polySub(other, chosen);
    const f = polyFormula(ahead, index < at ? ">" : ">=", context.sorts);
    if (f === undefined) {
      return refuseTwoUnknowns();
    }
    when = and(when, f);
  }
  return when;
};

const pickExtremumCasesSync = (
  keys: readonly NumberSym[],
  values: readonly Sym[],
  greatest: boolean,
  context: Context
): Cases => {
  const cases: { sym: Sym; when: Formula }[] = [];
  for (let at = 0; at < keys.length; at += 1) {
    const when = extremumGuardSync(keys, at, greatest, context);
    if (when.length > 0) {
      cases.push({ sym: values[at] as Sym, when });
    }
  }
  return cases;
};

const extremumSync = (
  args: readonly Sym[],
  name: string,
  greatest: boolean,
  context: Context
): Cases => {
  const polys = args.map((arg) => polyOfSync(arg, name, context));
  return pickExtremumCasesSync(polys, polys, greatest, context);
};

const argExtremumSync = (
  list: Sym,
  name: string,
  greatest: boolean,
  context: Context
): Cases => {
  const items = listOfSync(list, name);
  if (items.length === 0) {
    return one(fromValue(null));
  }
  const pairs = items.map((item) => {
    const parts = listOfSync(item, name);
    return parts.length === 2
      ? ([parts[0] as Sym, parts[1] as Sym] as const)
      : refuse(name);
  });
  const keys = pairs.map(([key]) => polyOfSync(key, name, context));
  if (!pairs.every(([, val]) => isConcrete(val))) {
    return refuse(name);
  }
  const ordered = pairs
    .map(([, val], at) => ({ key: keys[at] as NumberSym, val }))
    .sort((a, b) => compareValues(plainOf(a.val), plainOf(b.val)));
  return pickExtremumCasesSync(
    ordered.map((each) => each.key),
    ordered.map((each) => each.val),
    greatest,
    context
  );
};

const syncOp = (
  min: number,
  max: number,
  fn: (args: readonly Sym[], name: string, context: Context) => Cases
): BuiltinEntry => [
  min,
  max,
  (args, name, ctx) => trySync(() => fn(args, name, ctx)),
];

const effOp = (min: number, max: number, fn: BuiltinEntry[2]): BuiltinEntry => [
  min,
  max,
  fn,
];

const listEffOp = (
  min: number,
  max: number,
  fn: (
    items: readonly Sym[],
    rest: readonly Sym[],
    name: string,
    ctx: Context,
    depth: number
  ) => Result
): BuiltinEntry =>
  effOp(min, max, ([list, ...rest], name, ctx, depth) =>
    Effect.flatMap(
      trySync(() => listOfSync(list, name)),
      (items) => fn(items, rest, name, ctx, depth)
    )
  );

const listFnEffOp = (
  fn: (
    items: readonly Sym[],
    f: unknown,
    name: string,
    ctx: Context,
    depth: number
  ) => Result
): BuiltinEntry =>
  effOp(2, 2, ([list, fnSym], name, ctx, depth) =>
    Effect.flatMap(
      trySync(
        () => [listOfSync(list, name), functionOfSync(fnSym, name)] as const
      ),
      ([items, f]) => fn(items, f, name, ctx, depth)
    )
  );

const numCmpOp = (op: "<" | "<=" | ">" | ">="): BuiltinEntry =>
  syncOp(2, 2, ([a, b], name, ctx) =>
    one(truthSym(comparePolySync(a as Sym, b as Sym, op, name, ctx)))
  );

const boolBinOp = (
  combine: (a: Formula, b: Formula) => Formula
): BuiltinEntry =>
  syncOp(2, 2, ([a, b]) =>
    one(truthSym(combine(truthOfSync(a as Sym, a), truthOfSync(b as Sym, b))))
  );

const recordProjOp = (
  proj: (fields: ReadonlyMap<string, Sym>) => readonly Sym[]
): BuiltinEntry =>
  syncOp(1, 1, ([record], name) => {
    const fields = fieldsOf(record as Sym);
    return fields === undefined ? refuse(name) : one(listSym(proj(fields)));
  });

const aggExtremumOp = (greatest: boolean): BuiltinEntry =>
  syncOp(1, 1, ([list], name, ctx) => {
    const items = listOfSync(list, name);
    return items.length === 0
      ? one(fromValue(null))
      : extremumSync(items, name, greatest, ctx);
  });

const fitsIntegerSync = (sym: Sym, context: Context): Formula => {
  if (sym.kind !== "number") {
    return FALSE;
  }
  const resolved = applyPolySubs(sym, context.inductive?.substitutions);
  if (resolved.denominator !== undefined) {
    const opName = "value/integer?";
    return refuse(solverRatioReason(opName));
  }
  if (resolved.nonlinear !== undefined) {
    return polyIntegral(resolved, context.sorts)
      ? TRUE
      : refuseTwoUnknowns("value/integer?");
  }
  if (integral(resolved.linear, context.sorts)) {
    return TRUE;
  }
  return atom({
    linear: minus(resolved.linear, floorLinear(resolved.linear, context)),
    relation: "=",
  });
};

const fitsOpaqueSync = (sym: Sym, want: string): Formula =>
  (sym.kind === "opaque" && sym.of === want) ||
  (sym.kind === "closure" && want === "function") ||
  (sym.kind === "value" && opaqueKindOf(sym.value) === want)
    ? TRUE
    : FALSE;

const valuePredicate = (
  name: string
): ((sym: Sym, context: Context) => Formula) | undefined => {
  const direct = VALUE_PREDICATES_SYNC[name];
  if (direct !== undefined) {
    return direct;
  }
  const want = OPAQUE_PREDICATES[name];
  return want === undefined ? undefined : (sym) => fitsOpaqueSync(sym, want);
};

const applyLambda = (
  fn: unknown,
  info: LambdaInfo,
  args: readonly Sym[],
  ctx: Context,
  depth: number
): Result =>
  maybeInterceptInductive(fn, info, args, ctx, () =>
    inline(fn, info, args, ctx, depth, ctx.guard ?? TRUE)
  );

/** Runs a concrete function call unless it is an opt-in approximate sketch operation excluded from exact symbolic proofs. */
const applyConcreteOrRefuse = (fn: unknown, args: readonly Sym[]): Result => {
  const name = nameOf(fn);
  if (name !== undefined && isApproximateSketchOp(name)) {
    return refused(name);
  }
  return Effect.map(
    call(fn, ...args.map(plainOf)) as Effect.Effect<unknown, Error>,
    (value) => one(fromValue(value))
  );
};

/** Applies a function to symbolic values: a library function by what it does to them, a lambda by its body, and any function to values that hold no unknown by calling it. */
const applyFunction = (
  fn: unknown,
  args: readonly Sym[],
  context: Context,
  depth: number,
  guard: Formula = TRUE
): Result => {
  const ctx = withGuard(context, guard);
  if (args.every(isConcrete)) {
    return applyConcreteOrRefuse(fn, args);
  }
  const info = lambdaInfo(fn);
  if (info !== undefined) {
    return applyLambda(fn, info, args, ctx, depth);
  }
  const built = buildOf(fn);
  if (built !== undefined && nameOf(built.by) === "func/partial") {
    const [target, ...fixed] = built.args;
    return applyCallable(
      target,
      [...fixed.map(fromValue), ...args],
      ctx,
      depth,
      ctx.guard ?? TRUE
    );
  }
  const keys = recordKeys(fn);
  if (keys !== undefined) {
    return Effect.succeed(
      one({
        fields: new Map(keys.map((key, at) => [key, args[at] as Sym])),
        kind: "record",
      })
    );
  }
  const name = nameOf(fn) ?? show(fn);
  if (name === "array/make") {
    return Effect.succeed(one({ items: args, kind: "list" }));
  }
  const pred = valuePredicate(name);
  if (pred !== undefined) {
    return args.length === 1
      ? trySync(() => one(truthSym(pred(args[0] as Sym, ctx))))
      : refused(`${name} with ${args.length} arguments`);
  }
  const entry = BUILTINS[name];
  if (entry === undefined) {
    return refused(name);
  }
  const [least, most, rule] = entry;
  if (args.length < least || args.length > most) {
    return refused(`${name} with ${args.length} arguments`);
  }
  return rule(args, name, ctx, depth);
};

/** Each case of each argument, applied. */
const applyCases = (
  fn: unknown,
  args: readonly Cases[],
  context: Context,
  depth: number,
  guard: Formula = TRUE
): Result =>
  Effect.map(
    Effect.forEach(product(args), ({ syms, when }) =>
      Effect.map(
        applyCallable(fn, syms, withGuard(context, and(guard, when)), depth),
        (cases) =>
          cases.flatMap((each) => {
            const both = and(when, each.when);
            return both.length === 0 ? [] : [{ sym: each.sym, when: both }];
          })
      )
    ),
    (all) => all.flat()
  );

/** What a lambda's parameters stand for, given the arguments of a call: each name its argument, or one name, written in place of the list, the list of every argument. */
const bound = (parameters: unknown, args: readonly Sym[]): [string, Cases][] =>
  typeof parameters === "string"
    ? [[parameters, one(listSym(args))]]
    : (parameters as readonly string[]).map((name, at) => [
        name,
        one(args[at] ?? fromValue(null)),
      ]);

/** Runs a lambda's body on symbolic values, with an optional extra lexical scope. */
export const inlineLambda = (
  info: LambdaInfo,
  args: readonly Sym[],
  context: Context,
  depth: number,
  guard: Formula = TRUE,
  extraScope?: ReadonlyMap<string, Cases>
): Result => inline(undefined, info, args, context, depth, guard, extraScope);

/** Checks every parameter contract against `args` under `context.guard`. */
const checkContracts = (
  checks: readonly unknown[],
  args: readonly Sym[],
  context: Context,
  depth: number
): Effect.Effect<void, Error> =>
  Effect.forEach(
    checks,
    (schema, at) =>
      schema === undefined
        ? Effect.void
        : Effect.asVoid(
            provenFits(
              args[at] ?? fromValue(null),
              schema,
              context,
              depth,
              SOLVER_CONTRACT_REASON
            )
          ),
    { discard: true }
  );

/** Proves every returned case of a lambda fits its return contract. */
const checkReturnCases = (
  cases: Cases,
  returnSchema: unknown,
  context: Context,
  depth: number
): Result =>
  Effect.forEach(
    cases,
    (each) =>
      provenFits(
        each.sym,
        returnSchema,
        withGuard(context, each.when),
        depth,
        SOLVER_CONTRACT_REASON
      ),
    { discard: true }
  ).pipe(Effect.as(cases));

const runBodyWithContracts = (
  body: unknown,
  where: Where,
  args: readonly Sym[],
  checks: readonly unknown[] | undefined,
  returnCheck: unknown
): Result => {
  const runBody = () => {
    const bodyResult = expressionAt(body, where);
    return returnCheck === undefined
      ? bodyResult
      : Effect.flatMap(bodyResult, (cases) =>
          checkReturnCases(cases, returnCheck, where.context, where.depth - 1)
        );
  };
  return checks === undefined || !checks.some((schema) => schema !== undefined)
    ? runBody()
    : Effect.flatMap(
        checkContracts(checks, args, where.context, where.depth - 1),
        runBody
      );
};

/** Runs a lambda's body on symbolic values. */
const inline = (
  fn: unknown,
  info: LambdaInfo,
  args: readonly Sym[],
  context: Context,
  depth: number,
  guard: Formula = TRUE,
  extraScope?: ReadonlyMap<string, Cases>
): Result => {
  if (depth > MOST_DEPTH) {
    return refused(SOLVER_RECURSION_REASON);
  }
  const ctx = withGuard(context, guard);
  const contract = fn === undefined ? undefined : lambdaOf(fn)?.contract;
  const returnSchema = contract?.returns ?? info.returnCheck;
  const hasDepRet = contract?.dependentReturn !== undefined;
  if (
    (Array.isArray(info.written) && contract === undefined) ||
    (info.returns !== undefined && returnSchema === undefined && !hasDepRet)
  ) {
    return refused(SOLVER_CONTRACT_REASON);
  }
  const scope = new Map<string, Cases>([
    ...(extraScope ?? []),
    ...bound(
      typeof info.written === "string" ? info.written : info.parameters,
      args
    ),
  ]);
  const where = {
    context: ctx,
    depth: depth + 1,
    environment: info.environment,
    guard: ctx.guard ?? TRUE,
    scope,
  };
  if (hasDepRet && info.returns !== undefined) {
    return Effect.flatMap(
      evalContractSchema(info.returns, where),
      (depRetSchema) =>
        runBodyWithContracts(
          info.body,
          where,
          args,
          contract?.checks,
          depRetSchema
        )
    );
  }
  return runBodyWithContracts(
    info.body,
    where,
    args,
    contract?.checks,
    returnSchema
  );
};

const isName = (
  text: string,
  scope: ReadonlyMap<string, Cases>,
  environment: Environment | undefined
) =>
  scope.has(text) ||
  (environment !== undefined && lookup(environment, text) !== UNBOUND);

/** Each case, held only where `when` holds too. */
const under = (when: Formula, cases: Cases): Cases =>
  cases.flatMap((each) => {
    const both = and(when, each.when);
    return both.length === 0 ? [] : [{ sym: each.sym, when: both }];
  });

/** Drops conjunctions whose linear constraints are unsatisfiable together. */
const pruneFormula = (formula: Formula, context: Context): Formula =>
  formula.length === 0
    ? formula
    : formula.filter(
        (conj) =>
          conj.length <= 1 ||
          isConjunctionSat(conj, context.definitions, context.sorts, true)
      );

const each = (parts: readonly unknown[], where: Where) =>
  Effect.forEach(parts, (part) => expressionAt(part, where));

/** A name: a parameter, a definition, a logic variable, or a string. */
const named = (code: string, where: Where): Result => {
  const held = where.scope.get(code);
  if (held !== undefined) {
    return Effect.succeed(held);
  }
  if (where.environment !== undefined) {
    const value = lookup(where.environment, code);
    if (value !== UNBOUND) {
      return Effect.succeed(one(fromValue(value)));
    }
  }
  if (isLogicVariableName(code)) {
    return term(new LogicVariable(code.slice(1)), where.context, where.depth);
  }
  return Effect.succeed(one(fromValue(code)));
};

const recordOf = (code: Record<string, unknown>, where: Where): Result =>
  Effect.map(each(Object.values(code), where), (parts) =>
    mapProduct(parts, (syms) => ({
      fields: new Map(
        Object.keys(code).map((key, at) => [key, syms[at] as Sym])
      ),
      kind: "record",
    }))
  );

/** A lambda called where it is written: its body, its parameters bound. */
const lambdaCall = (
  [, parameters, body]: [string, readonly unknown[] | string, unknown],
  rest: readonly unknown[],
  where: Where
): Result =>
  Effect.flatMap(makeClosure([parameters, body], where), (fns) =>
    Effect.flatMap(each(rest, where), (args) =>
      applyCases(
        callableOf((fns[0] as { readonly sym: Sym }).sym),
        args,
        { ...where.context, guard: where.guard },
        where.depth
      )
    )
  );

/** A call of a function, whichever function each case of its head is. */
const callOf = (
  head: unknown,
  rest: readonly unknown[],
  where: Where
): Result =>
  Effect.flatMap(expressionAt(head, where), (heads) =>
    Effect.flatMap(each(rest, where), (args) =>
      Effect.map(
        Effect.forEach(heads, ({ sym, when }) => {
          const fn = callableOf(sym);
          return fn === undefined
            ? refused(solverCallReason(show(head)))
            : Effect.map(
                applyCases(
                  fn,
                  args,
                  { ...where.context, guard: and(where.guard, when) },
                  where.depth
                ),
                (cases) => under(when, cases)
              );
        }),
        (all) => all.flat()
      )
    )
  );

/** A lambda written where the solver runs: its body runs, when it is called, in the scope it was written in. */
const closureOf = (
  [parameters, body, returnSchema]: readonly unknown[],
  where: Where,
  checks?: readonly unknown[],
  returnCheck?: unknown
): Sym => {
  const params =
    typeof parameters === "string"
      ? parameters
      : parameterNames(parameters as readonly unknown[]);
  return {
    apply: (args, depth, callGuard) => {
      const mergedGuard =
        callGuard === undefined ? where.guard : and(where.guard, callGuard);
      return runBodyWithContracts(
        body,
        {
          ...where,
          context: { ...where.context, guard: mergedGuard },
          depth,
          guard: mergedGuard,
          scope: new Map([...where.scope, ...bound(params, args)]),
        },
        args,
        checks,
        returnCheck
      );
    },
    info: {
      body,
      environment: where.environment,
      parameters: Array.isArray(params) ? params : [params],
      ...(returnCheck === undefined ? {} : { returnCheck }),
      ...(returnSchema === undefined ? {} : { returns: returnSchema }),
      ...(typeof parameters === "string" ? { written: parameters } : {}),
    },
    kind: "closure",
    scope: where.scope,
  };
};

/** Evaluates one contract schema expression in symbolic scope. */
const evalContractSchema = (schemaExpr: unknown, where: Where) =>
  Effect.flatMap(expressionAt(schemaExpr, where), (cases) => {
    const first = cases[0];
    if (
      cases.length !== 1 ||
      first === undefined ||
      !(isConcrete(first.sym) || first.sym.kind === "closure")
    ) {
      return refused(SOLVER_CONTRACT_REASON);
    }
    return Effect.succeed(
      first.sym.kind === "closure" ? first.sym : plainOf(first.sym)
    );
  });

const makeClosure = (parts: readonly unknown[], where: Where): Result => {
  const [parameters, body, returnSchema] = parts;
  const schemas = parameterSchemas(parameters as readonly unknown[] | string);
  const hasParamChecks = schemas.some((s) => s !== undefined);
  if (!hasParamChecks && returnSchema === undefined) {
    return Effect.succeed(one(closureOf([parameters, body], where)));
  }
  return Effect.gen(function* () {
    const evaluated: unknown[] = [];
    for (const schemaExpr of schemas) {
      evaluated.push(
        schemaExpr === undefined
          ? undefined
          : yield* evalContractSchema(schemaExpr, where)
      );
    }
    const evaluatedReturn =
      returnSchema === undefined
        ? undefined
        : yield* evalContractSchema(returnSchema, where);
    return one(
      closureOf(
        [parameters, body, returnSchema],
        where,
        hasParamChecks ? evaluated : undefined,
        evaluatedReturn
      )
    );
  });
};

const binaryCases = (
  a: Cases,
  b: Cases,
  rel: (x: Sym, y: Sym) => Formula
): Result =>
  trySync(() =>
    one(
      truthSym(
        product([a, b]).reduce<Formula>(
          (acc, { syms: [x, y], when }) =>
            or(acc, and(when, rel(x as Sym, y as Sym))),
          FALSE
        )
      )
    )
  );

const casesEqual = (a: Cases, b: Cases, context: Context): Result =>
  binaryCases(a, b, (x, y) => equalSymSync(x, y, context));

const casesIn = (elements: Cases, lists: Cases, context: Context): Result =>
  binaryCases(elements, lists, (el, list) =>
    orEqualAnySync(el, listOfSync(list, "in"), context)
  );

const boolMode = (isAnd: boolean) =>
  isAnd
    ? {
        activeOf: (h: Formula) => h,
        combine: and,
        emptyGuard: () => FALSE,
        init: TRUE,
        short: (h: Formula) => h.length === 0,
        shortResult: FALSE,
      }
    : {
        activeOf: not,
        combine: or,
        emptyGuard: (h: Formula) => h,
        init: FALSE,
        short: (h: Formula) => h.some((conj) => conj.length === 0),
        shortResult: TRUE,
      };

/** Short-circuiting `and` / `or` inside a lambda body. */
const shortCircuitBool = (
  parts: readonly unknown[],
  where: Where,
  isAnd: boolean
): Result =>
  Effect.gen(function* () {
    const mode = boolMode(isAnd);
    let holds: Formula = mode.init;
    for (const part of parts) {
      const active = and(where.guard, mode.activeOf(holds));
      if (active.length === 0) {
        return one(truthSym(mode.emptyGuard(holds)));
      }
      holds = mode.combine(
        holds,
        yield* holdsWhere(part, { ...where, guard: active })
      );
      if (mode.short(holds)) {
        return one(truthSym(mode.shortResult));
      }
    }
    return one(truthSym(holds));
  });

/** Equality inside a lambda body, as `=` works in a goal. */
const equalityExpr = (
  [first, second]: readonly unknown[],
  where: Where
): Result =>
  Effect.flatMap(
    Effect.all([expressionAt(first, where), expressionAt(second, where)]),
    ([a, b]) => casesEqual(a, b, where.context)
  );

/** Membership `in` inside a lambda body. */
const membershipExpr = (
  [element, list]: readonly unknown[],
  where: Where
): Result =>
  Effect.flatMap(
    Effect.all([expressionAt(element, where), expressionAt(list, where)]),
    ([elements, lists]) => casesIn(elements, lists, where.context)
  );

/** Sequential `begin` with local `define` bindings inside a lambda body. */
const sequenceExpr = (parts: readonly unknown[], where: Where): Result =>
  Effect.gen(function* () {
    if (parts.length === 0) {
      return one(fromValue([]));
    }
    const scope = new Map(where.scope);
    const local: Where = { ...where, scope };
    let last: Cases = one(fromValue([]));
    for (const part of parts) {
      if (
        Array.isArray(part) &&
        part[0] === "define" &&
        !isName("define", scope, where.environment) &&
        typeof part[1] === "string" &&
        part.length === 3
      ) {
        const value = yield* expressionAt(part[2], local);
        scope.set(part[1], value);
        last = value;
      } else {
        last = yield* expressionAt(part, local);
      }
    }
    return last;
  });

/** Checks whether `sym` fits a symbolic schema (`concrete`, `closure`, or literal). */
const fitsSchemaSym = (
  sym: Sym,
  schemaSym: Sym,
  context: Context,
  depth: number,
  allowLiteralEq: boolean
): Fit => {
  if (isConcrete(schemaSym)) {
    return fitsOf(sym, plainOf(schemaSym), context, depth);
  }
  if (schemaSym.kind === "closure") {
    return Effect.flatMap(
      applyCallable(schemaSym, [sym], context, depth),
      formulaOf
    );
  }
  if (
    allowLiteralEq &&
    (schemaSym.kind === "number" ||
      schemaSym.kind === "truth" ||
      schemaSym.kind === "value")
  ) {
    return trySync(() => equalSymSync(sym, schemaSym, context));
  }
  return refused(SOLVER_UNBOUND_SCHEMA_REASON);
};

/** Whether `sym` fits a schema expression evaluated inside a lambda (`match`). */
const fitsMatchSchema = (
  sym: Sym,
  schemaCases: Cases,
  where: Where
): Effect.Effect<Formula, Error> =>
  Effect.gen(function* () {
    let formula: Formula = FALSE;
    for (const { sym: schemaSym, when } of schemaCases) {
      const fit = yield* fitsSchemaSym(
        sym,
        schemaSym,
        where.context,
        where.depth,
        true
      );
      formula = or(formula, and(when, fit));
    }
    return formula;
  });

const applyMatchHandler = (
  fnExpr: unknown,
  sym: Sym,
  when: Formula,
  guard: Formula,
  where: Where
): Result =>
  Effect.gen(function* () {
    const handlers = yield* expressionAt(fnExpr, { ...where, guard });
    const out: { when: Formula; sym: Sym }[] = [];
    for (const { sym: fnSym, when: fnWhen } of handlers) {
      const fn = callableOf(fnSym);
      if (fn === undefined) {
        return yield* refused(solverCallReason(show(fnExpr)));
      }
      const applied = yield* applyCallable(
        fn,
        [sym],
        { ...where.context, guard: and(guard, fnWhen) },
        where.depth
      );
      out.push(...under(and(when, fnWhen), applied));
    }
    return out;
  });

const matchSubject = (
  sym: Sym,
  when: Formula,
  clauses: readonly (readonly [unknown, unknown])[],
  fallback: { readonly has: boolean; readonly expr: unknown },
  where: Where
): Result =>
  Effect.gen(function* () {
    const out: { when: Formula; sym: Sym }[] = [];
    let before = when;
    for (const [schemaExpr, fnExpr] of clauses) {
      const schemaCases = yield* expressionAt(schemaExpr, where);
      const fits = yield* fitsMatchSchema(sym, schemaCases, where);
      const here = and(before, fits);
      const reachable =
        where.depth > 1
          ? pruneFormula(and(where.guard, here), where.context)
          : and(where.guard, here);
      if (reachable.length > 0) {
        out.push(
          ...(yield* applyMatchHandler(fnExpr, sym, here, reachable, where))
        );
      }
      before = and(before, not(fits));
      if (before.length === 0) {
        return out;
      }
    }
    const remaining = pruneFormula(and(where.guard, before), where.context);
    if (remaining.length === 0) {
      return out;
    }
    if (!fallback.has) {
      return yield* refused("match");
    }
    out.push(
      ...(yield* applyMatchHandler(
        fallback.expr,
        sym,
        before,
        remaining,
        where
      ))
    );
    return out;
  });

/** Pattern `match` inside a lambda body. */
const matchExpr = (parts: readonly unknown[], where: Where): Result =>
  Effect.gen(function* () {
    if (parts.length < 2) {
      return yield* refused("match");
    }
    const [subjectExpr, ...rest] = parts;
    const last = rest.at(-1);
    const hasFallback = !isMatchCase(last);
    const clauses = (hasFallback ? rest.slice(0, -1) : rest) as readonly [
      unknown,
      unknown,
    ][];
    const subjects = yield* expressionAt(subjectExpr, where);
    const out: { when: Formula; sym: Sym }[] = [];
    for (const { sym, when } of subjects) {
      out.push(
        ...(yield* matchSubject(
          sym,
          when,
          clauses,
          { expr: last, has: hasFallback },
          where
        ))
      );
    }
    return out;
  });

const expressionAt = (code: unknown, where: Where): Result => {
  if (typeof code === "string") {
    return named(code, where);
  }
  if (isPlainObject(code)) {
    return recordOf(code, where);
  }
  if (!Array.isArray(code) || code.length === 0) {
    return Effect.succeed(one(fromValue(code)));
  }
  const [head, ...rest] = code as unknown[];
  if (Array.isArray(head) && head[0] === "lambda") {
    return lambdaCall(
      head as [string, readonly unknown[] | string, unknown],
      rest,
      where
    );
  }
  if (
    typeof head === "string" &&
    !isName(head, where.scope, where.environment)
  ) {
    const handler = SPECIAL_EXPRESSIONS[head];
    if (handler !== undefined) {
      return handler(rest, where);
    }
    if (!head.includes("/")) {
      return refused(`the form ${show(head)}`);
    }
  }
  return callOf(head, rest, where);
};

const formulaOfSync = (cases: Cases, what: unknown = "a goal"): Formula =>
  cases.reduce<Formula>(
    (acc, { sym, when }) => or(acc, and(when, truthOfSync(sym, what))),
    FALSE
  );

/** Where a `cond` test holds: the cases in which it is true. */
const holdsWhere = (test: unknown, where: Where) =>
  Effect.flatMap(expressionAt(test, where), (cases) =>
    trySync(() => formulaOfSync(cases, test))
  );

/** A `cond`: each case under its test, and that no earlier test held. */
const conditional = (clauses: readonly unknown[], where: Where): Result =>
  Effect.gen(function* () {
    let before: Formula = TRUE;
    const out: { when: Formula; sym: Sym }[] = [];
    for (const clause of clauses) {
      const [test, result] = clause as [unknown, unknown];
      const otherwise =
        test === "else" && !isName("else", where.scope, where.environment);
      const holds = otherwise
        ? TRUE
        : yield* holdsWhere(test, {
            ...where,
            guard: and(where.guard, before),
          });
      const here = and(before, holds);
      const hasGuard = where.guard.some((conj) => conj.length > 0);
      const reachable =
        where.depth > 1 || hasGuard
          ? pruneFormula(and(where.guard, here), where.context)
          : and(where.guard, here);
      if (reachable.length > 0) {
        out.push(
          ...under(
            here,
            yield* expressionAt(result, { ...where, guard: reachable })
          )
        );
      }
      before = and(before, not(holds));
      if (
        before.length === 0 ||
        and(where.guard, before).length === 0 ||
        otherwise
      ) {
        return out;
      }
    }
    return [...out, { sym: fromValue(null), when: before }];
  });

const internEufApp = (
  fnName: string,
  args: readonly Sym[],
  context: Context
): Sym => {
  const euf = context.euf;
  if (euf === undefined) {
    return numberSym(variable(`euf$${fnName}`));
  }
  const key = `${fnName}(${(args.map(symKey)).join(",")})`;
  const app = getOrSet(euf.apps, key, () => {
    euf.counter.n += 1;
    const varName = `euf$${fnName}#${euf.counter.n}`;
    context.sorts.set(varName, "real");
    return { args, fn: fnName, varName };
  });
  return numberSym(variable(app.varName));
};

const isSymbolicName = (name: string, context: Context): boolean =>
  context.symbols.has(name) || (context.ufns?.has(name) ?? false);

/** Whether a term needs the value of a variable the solver reasons about. */
const mentions = (value: unknown, context: Context) =>
  value instanceof LogicVariable
    ? isSymbolicName(value.name, context)
    : value instanceof LogicValue &&
      value.variables.some((name) => isSymbolicName(name, context));

/** The cases of a term of the engine: a goal, a call that waits, or a value. */
export const term = (value: unknown, context: Context, depth = 0): Result => {
  if (!(value instanceof LogicValue)) {
    return Effect.succeed(one(fromValue(value)));
  }
  if (value instanceof LogicVariable) {
    const held = context.symbols.get(value.name);
    return held === undefined
      ? Effect.map(context.evaluate(value), (v) => one(fromValue(v)))
      : Effect.succeed(held);
  }
  if (!value.variables.some((name) => isSymbolicName(name, context))) {
    return Effect.map(context.evaluate(value), (v) => one(fromValue(v)));
  }
  if (value instanceof Atom) {
    return refused(solverRelationGoalReason(show(value)));
  }
  if (value instanceof DeferredCall) {
    const evalArgs = () =>
      Effect.forEach(value.args, (arg) => term(arg, context, depth));
    if (isListTerm(value)) {
      return Effect.map(evalArgs(), (parts) => mapProduct(parts, listSym));
    }
    if (value.fn instanceof LogicVariable && context.ufns?.has(value.fn.name)) {
      const fnName = value.fn.name;
      return Effect.map(evalArgs(), (parts) =>
        mapProduct(parts, (syms) => internEufApp(fnName, syms, context))
      );
    }
    if (mentions(value.fn, context)) {
      return Effect.flatMap(term(value.fn, context, depth), (fns) =>
        fns.some(({ sym }) => callableOf(sym) === undefined)
          ? unboundFunction("a call")
          : Effect.flatMap(evalArgs(), (args) =>
              Effect.map(
                Effect.forEach(fns, ({ sym, when }) =>
                  Effect.map(
                    applyCases(callableOf(sym), args, context, depth),
                    (cases) => under(when, cases)
                  )
                ),
                (all) => all.flat()
              )
            )
      );
    }
    return Effect.flatMap(evalArgs(), (args) =>
      Effect.flatMap(
        value.fn instanceof LogicValue
          ? context.evaluate(value.fn)
          : Effect.succeed(value.fn),
        (fn) => applyCases(fn, args, context, depth)
      )
    );
  }
  return goal(value as LogicForm, context, depth);
};

/** The formula a goal holds under, as one truth. */
const goal = (form: LogicForm, context: Context, depth: number): Result => {
  const [first, second] = form.parts;
  const truths = (parts: readonly unknown[]) =>
    Effect.forEach(parts, (part) =>
      Effect.flatMap(term(part, context, depth), formulaOf)
    );
  switch (form.form) {
    case "=":
      return Effect.flatMap(
        Effect.all([term(first, context, depth), term(second, context, depth)]),
        ([a, b]) => casesEqual(a, b, context)
      );
    case "not":
      return Effect.map(truths([first]), ([f]) =>
        one(truthSym(not(f as Formula)))
      );
    case "and":
      return Effect.map(truths(form.parts), (fs) =>
        one(truthSym(fs.reduce(and, TRUE)))
      );
    case "or":
      return Effect.map(truths(form.parts), (fs) =>
        one(truthSym(fs.reduce(or, FALSE)))
      );
    case "in":
      return Effect.flatMap(
        Effect.all([term(first, context, depth), term(second, context, depth)]),
        ([elements, lists]) => casesIn(elements, lists, context)
      );
    case "schema/fits?":
      if (mentions(second, context)) {
        return refused(SOLVER_UNBOUND_SCHEMA_REASON);
      }
      return Effect.flatMap(term(first, context, depth), (values) =>
        Effect.flatMap(context.evaluate(second), (schema) =>
          Effect.map(
            Effect.forEach(values, ({ sym, when }) =>
              Effect.map(fitsOf(sym, schema, context, depth), (f) =>
                and(when, f)
              )
            ),
            (fs) => one(truthSym(fs.reduce(or, FALSE)))
          )
        )
      );
    default:
      return refused(`the form ${form.form}`);
  }
};

/** The formula under which the cases of a truth hold. */
export const formulaOf = (cases: Cases) => trySync(() => formulaOfSync(cases));

/** That each value fits its schema. */
const allFit = (
  pairs: readonly (readonly [Sym, unknown])[],
  context: Context,
  depth: number,
  open: ReadonlySet<SchemaInfo> = NO_OPEN
): Fit =>
  Effect.gen(function* () {
    let f: Formula = TRUE;
    for (const [sym, schema] of pairs) {
      f = and(f, yield* fitsOf(sym, schema, context, depth, open));
      if (f.length === 0) {
        return FALSE;
      }
    }
    return f;
  });

/** That a value fits one of the schemas. */
const anyFit = (
  sym: Sym,
  schemas: readonly unknown[],
  context: Context,
  depth: number,
  open: ReadonlySet<SchemaInfo> = NO_OPEN
): Fit =>
  Effect.map(
    Effect.forEach(schemas, (schema) =>
      fitsOf(sym, schema, context, depth, open)
    ),
    (fs) => fs.reduce(or, FALSE)
  );

/** Whether `sub` is included in `sup`, using the context's recursive inclusion check. */
const subschema = (
  sub: unknown,
  sup: unknown,
  context: Context,
  step = 0
): Effect.Effect<boolean, Error> =>
  context.checkIncludes === undefined
    ? refused("a schema")
    : context.checkIncludes(sub, sup, step);

/** Whether `schema` allows at least one value (`!(schema <= EMPTY)`). */
const isInhabited = (
  schema: unknown,
  context: Context,
  step = 1
): Effect.Effect<boolean, Error> =>
  schema === ANY_REST_SCHEMA
    ? Effect.succeed(true)
    : Effect.map(
        subschema(schema, EMPTY_SCHEMA, context, step),
        (empty) => !empty
      );

/** That a value fits a schema that is a function: a predicate or a built schema. */
const fitsFunction = (
  sym: Sym,
  shape: unknown,
  context: Context,
  depth: number,
  open: ReadonlySet<SchemaInfo>
): Fit => {
  const allowed = allowedBy(shape);
  if (allowed !== undefined) {
    return trySync(() =>
      orEqualAnySync(
        sym,
        allowed.map((v) => fromValue(v)),
        context
      )
    );
  }
  const fnName = nameOf(shape);
  const direct = fnName === undefined ? undefined : valuePredicate(fnName);
  if (direct !== undefined) {
    return trySync(() => direct(sym, context));
  }
  const built = buildOf(shape);
  if (built !== undefined) {
    return fitsBuilt(sym, nameOf(built.by), built.args, context, depth, open);
  }
  return Effect.flatMap(applyFunction(shape, [sym], context, depth), formulaOf);
};

/** The formula that a symbolic value fits a schema. */
const fitsInductive = (
  sym: Extract<Sym, { readonly kind: "inductive" }>,
  schema: unknown,
  context: Context
): Fit => {
  const symNamed = schemaOf(sym.schema);
  const targetNamed = schemaOf(schema);
  if (
    schema === sym.schema ||
    (symNamed !== undefined && symNamed === targetNamed) ||
    nameOf(throughNames(schema)) === "value/any?"
  ) {
    return Effect.succeed(TRUE);
  }
  if (context.checkIncludes !== undefined) {
    return Effect.map(
      context.checkIncludes(sym.schema, schema, sym.depth),
      (ok) => (ok ? TRUE : FALSE)
    );
  }
  if (
    sym.length !== undefined &&
    nameOf(throughNames(schema)) === "value/array?"
  ) {
    return Effect.succeed(TRUE);
  }
  return refused("an inductive value");
};

export const fitsOf = (
  sym: Sym,
  schema: unknown,
  context: Context,
  depth: number,
  open: ReadonlySet<SchemaInfo> = NO_OPEN
): Fit => {
  if (schema === ANY_REST_SCHEMA) {
    return Effect.succeed(TRUE);
  }
  if (schema === EMPTY_SCHEMA) {
    return Effect.succeed(FALSE);
  }
  if (sym.kind === "inductive") {
    return fitsInductive(sym, schema, context);
  }
  if (isConcrete(sym)) {
    const fit = fits(schema, plainOf(sym)) as unknown as Effect.Effect<
      unknown,
      Error
    >;
    return Effect.map(fit, (holds) => (holds === true ? TRUE : FALSE));
  }
  const named = schemaOf(schema);
  if (named !== undefined && named.shape !== undefined) {
    if (open.has(named)) {
      return Effect.succeed(FALSE);
    }
    const next = new Set(open);
    next.add(named);
    return fitsOf(sym, named.shape, context, depth, next);
  }
  const shape = throughNames(schema);
  if (typeof shape === "function") {
    return fitsFunction(sym, shape, context, depth, open);
  }
  if (isPlainObject(shape)) {
    return fitsRecordShape(
      sym,
      Object.entries(shape),
      undefined,
      context,
      depth
    );
  }
  if (Array.isArray(shape)) {
    return fitsListShape(sym, shape, undefined, context, depth);
  }
  return trySync(() => equalSymSync(sym, fromValue(shape), context));
};

const fitsListShape = (
  sym: Sym,
  shape: readonly unknown[],
  outerRest: unknown,
  context: Context,
  depth: number
): Fit =>
  Effect.gen(function* () {
    const list = itemsWithRest(sym);
    if (list === undefined || list.items.length < shape.length) {
      return FALSE;
    }
    if (
      outerRest === undefined &&
      (list.items.length !== shape.length ||
        (list.rest !== undefined && (yield* isInhabited(list.rest, context))))
    ) {
      return FALSE;
    }
    const pairs: (readonly [Sym, unknown])[] = shape.map(
      (part, at) => [list.items[at] as Sym, part] as const
    );
    if (outerRest !== undefined && outerRest !== ANY_REST) {
      pairs.push([
        {
          items: list.items.slice(shape.length),
          kind: "list",
          ...(list.rest === undefined ? {} : { rest: list.rest }),
        },
        outerRest,
      ]);
    }
    return yield* allFit(pairs, context, depth);
  });

const remainingRecord = (
  fields: ReadonlyMap<string, Sym>,
  named: readonly (readonly [string, unknown])[],
  symRest?: unknown
): { readonly left: Sym; readonly count: number } => {
  const others = [...fields.keys()].filter(
    (key) => !named.some(([k]) => k === key)
  );
  const left: Sym = {
    fields: new Map(others.map((key) => [key, fields.get(key) as Sym])),
    kind: "record",
    ...(symRest === undefined ? {} : { rest: symRest }),
  };
  return { count: others.length, left };
};

const matchNamedFields = (
  fields: ReadonlyMap<string, Sym>,
  named: readonly (readonly [string, unknown])[]
):
  | {
      readonly missingOptional: readonly unknown[];
      readonly pairs: (readonly [Sym, unknown])[];
    }
  | undefined => {
  const pairs: (readonly [Sym, unknown])[] = [];
  const missingOptional: unknown[] = [];
  for (const [key, part] of named) {
    const inner = optionalInner(part);
    const field = fields.get(key);
    if (field !== undefined) {
      pairs.push([field, inner ?? part]);
    } else if (inner === undefined) {
      return undefined;
    } else {
      missingOptional.push(inner);
    }
  }
  return { missingOptional, pairs };
};

const restFitsOptional = (
  rest: unknown,
  missingOptional: readonly unknown[],
  context: Context
): Effect.Effect<boolean, Error> =>
  Effect.gen(function* () {
    for (const inner of missingOptional) {
      if (!(yield* subschema(rest, inner, context, 1))) {
        return false;
      }
    }
    return true;
  });

const fitsRecordShape = (
  sym: Sym,
  named: readonly (readonly [string, unknown])[],
  outerRest: unknown,
  context: Context,
  depth: number
): Fit =>
  Effect.gen(function* () {
    const rec = fieldsWithRest(sym);
    if (rec === undefined) {
      return FALSE;
    }
    const restAlive =
      rec.rest !== undefined && (yield* isInhabited(rec.rest, context));
    if (restAlive && outerRest === undefined) {
      return FALSE;
    }
    const matched = matchNamedFields(rec.fields, named);
    if (
      matched === undefined ||
      (restAlive &&
        !(yield* restFitsOptional(rec.rest, matched.missingOptional, context)))
    ) {
      return FALSE;
    }
    const { count, left } = remainingRecord(
      rec.fields,
      named,
      restAlive ? rec.rest : undefined
    );
    if (!restAlive && outerRest === undefined && count > 0) {
      return FALSE;
    }
    if (outerRest !== undefined && outerRest !== ANY_REST) {
      matched.pairs.push([left, outerRest]);
    }
    return yield* allFit(matched.pairs, context, depth);
  });

const fitsOpen = (
  sym: Sym,
  [shape, ...rest]: readonly unknown[],
  context: Context,
  depth: number
): Fit => {
  const outerRest = rest.length === 0 ? ANY_REST : rest[0];
  const items = throughNames(shape);
  if (Array.isArray(items)) {
    return fitsListShape(sym, items, outerRest, context, depth);
  }
  return isPlainObject(items)
    ? fitsRecordShape(sym, Object.entries(items), outerRest, context, depth)
    : Effect.succeed(FALSE);
};

const fitsUniformContainer = (
  sym: Sym,
  kind: "list" | "record",
  itemSchema: unknown,
  context: Context,
  depth: number,
  most?: number
): Fit => {
  const container = kind === "list" ? itemsWithRest(sym) : fieldsWithRest(sym);
  if (container === undefined) {
    return Effect.succeed(FALSE);
  }
  const entries =
    "items" in container ? container.items : [...container.fields.values()];
  const symRest = container.rest;
  const checkEntries = () =>
    allFit(
      entries.map((item) => [item, itemSchema] as const),
      context,
      depth
    );
  if (symRest === undefined) {
    return most !== undefined && entries.length > most
      ? Effect.succeed(FALSE)
      : checkEntries();
  }
  return Effect.gen(function* () {
    const alive = yield* isInhabited(symRest, context);
    if (most !== undefined && (entries.length > most || alive)) {
      return FALSE;
    }
    if (alive && !(yield* subschema(symRest, itemSchema, context, 1))) {
      return FALSE;
    }
    return yield* checkEntries();
  });
};

const fitsInductiveDesc = (
  sym: Sym,
  args: readonly unknown[],
  context: Context,
  depth: number,
  open: ReadonlySet<SchemaInfo>
): Fit => {
  if (sym.kind !== "record") {
    return Effect.succeed(FALSE);
  }
  const tagSym = sym.fields.get("tag");
  if (
    tagSym === undefined ||
    tagSym.kind !== "value" ||
    typeof tagSym.value !== "string"
  ) {
    return Effect.succeed(FALSE);
  }
  const indName = args[0] as string;
  const ctors = args[1] as Record<string, Record<string, unknown>>;
  const tag = tagSym.value as string;
  if (!Object.hasOwn(ctors, tag)) {
    return Effect.succeed(FALSE);
  }
  const fields = ctors[tag];
  if (fields === undefined) {
    return Effect.succeed(FALSE);
  }
  const checks: (readonly [Sym, unknown])[] = [];
  for (const [fName, fSchema] of Object.entries(fields)) {
    const fSym = sym.fields.get(fName);
    if (fSym === undefined) {
      return Effect.succeed(FALSE);
    }
    if (fSchema !== indName) {
      checks.push([fSym, fSchema] as const);
    }
  }
  return allFit(checks, context, depth, open);
};

const fitsExtraBuilt = (
  sym: Sym,
  name: string | undefined,
  args: readonly unknown[],
  context: Context,
  depth: number,
  open: ReadonlySet<SchemaInfo>
): Fit | undefined => {
  if (name === "schema/fn") {
    const isFn =
      sym.kind === "closure" ||
      (sym.kind === "opaque" && sym.of === "function") ||
      (sym.kind === "value" && typeof sym.value === "function");
    return Effect.succeed(isFn ? TRUE : FALSE);
  }
  if (name === "schema/dependent") {
    if (sym.kind !== "record") {
      return Effect.succeed(FALSE);
    }
    const field = args[0] as string;
    const headSym = sym.fields.get(field);
    if (headSym === undefined) {
      return Effect.succeed(FALSE);
    }
    const restFields = new Map<string, Sym>();
    for (const [k, v] of sym.fields) {
      if (k !== field) {
        restFields.set(k, v);
      }
    }
    const restSym = { fields: restFields, kind: "record" } as Sym;
    const tailFn = callableOf(fromValue(args[2]));
    if (tailFn === undefined) {
      return refused("schema/dependent");
    }
    return Effect.gen(function* () {
      const headFit = yield* fitsOf(headSym, args[1], context, depth, open);
      if (headFit.length === 0) {
        return FALSE;
      }
      const tailCases = yield* applyCases(
        tailFn,
        [one(headSym)],
        context,
        depth + 1
      );
      let total: Formula = FALSE;
      for (const tc of tailCases) {
        const tailSchema = tc.sym.kind === "closure" ? tc.sym : plainOf(tc.sym);
        const tFit = yield* fitsOf(
          restSym,
          tailSchema,
          withGuard(context, and(headFit, tc.when)),
          depth,
          open
        );
        total = or(total, and(and(headFit, tc.when), tFit));
      }
      return total;
    });
  }
  if (name === "schema/inductive") {
    return fitsInductiveDesc(sym, args, context, depth, open);
  }
  return undefined;
};

const fitsBuilt = (
  sym: Sym,
  name: string | undefined,
  args: readonly unknown[],
  context: Context,
  depth: number,
  open: ReadonlySet<SchemaInfo>
): Fit => {
  switch (name) {
    case "schema/anyOf":
      return anyFit(sym, args, context, depth, open);
    case "schema/allOf":
      return allFit(
        args.map((part) => [sym, part] as const),
        context,
        depth,
        open
      );
    case "schema/optional":
      return fitsOf(sym, args[0], context, depth, open);
    case "schema/arrayOf":
      return fitsUniformContainer(
        sym,
        "list",
        args[0],
        context,
        depth,
        args[1] as number | undefined
      );
    case "schema/recordOf":
      return fitsUniformContainer(sym, "record", args[0], context, depth);
    case "schema/open":
      return fitsOpen(sym, args, context, depth);
    case "schema/scalarset": {
      const spec = scalarsetSpec(args);
      return Effect.succeed(
        orEqualAnySync(
          sym,
          scalarsetAtoms(spec.domain, spec.size).map((atom) => fromValue(atom)),
          context
        )
      );
    }
    default: {
      const extra = fitsExtraBuilt(sym, name, args, context, depth, open);
      if (extra !== undefined) {
        return extra;
      }
      return refused(name ?? "a schema");
    }
  }
};

/** What a variable a schema types stands for: its cases, the checks its schema adds, and the sorts of its numbers. */
export const shapeFor = (
  name: string,
  schema: unknown,
  context: Context
): Effect.Effect<{ cases: Cases; sorts: ReadonlyMap<string, Sort> }, Error> =>
  Effect.gen(function* () {
    const sorts = new Map<string, Sort>();
    const shaped = shapeOf(
      schema,
      name,
      sorts,
      new Set(),
      context.broad ?? false
    );
    if (shaped instanceof Shapeless) {
      return yield* logicError(solverNoSchemaMsg(name, shaped.why));
    }
    for (const [solverName, sort] of sorts) {
      context.sorts.set(solverName, sort);
    }
    const cases: { when: Formula; sym: Sym }[] = [];
    for (const each of shaped.cases) {
      const fits = yield* fitsOf(each.sym, schema, context, 0);
      const when = and(each.when, fits);
      if (when.length > 0) {
        cases.push({ sym: each.sym, when });
      }
    }
    return { cases, sorts };
  });

const LEAF_PARTS = /[.#/]/;

const DIGIT_INDEX = /^\d+$/;

const MOST_DEPTH = 64;

const ANY = Number.POSITIVE_INFINITY;

const TIME_UNIT_MS: Readonly<Record<string, bigint>> = {
  days: 86400000n,
  hours: 3600000n,
  minutes: 60000n,
  ms: 1n,
  seconds: 1000n,
};

const TIME_PART_SPECS: readonly (readonly [number, bigint, bigint, bigint])[] =
  [
    [3, 0n, 23n, 3600000n],
    [4, 0n, 59n, 60000n],
    [5, 0n, 59n, 1000n],
    [6, -840n, 840n, -60000n],
  ];

const eqOp: BuiltinEntry = syncOp(2, 2, ([a, b], _name, ctx) =>
  one(truthSym(equalSymSync(a as Sym, b as Sym, ctx)))
);

const VALUE_PREDICATES_SYNC: Readonly<
  Record<string, (sym: Sym, context: Context) => Formula>
> = {
  "value/any?": () => TRUE,
  "value/array?": (sym) =>
    sym.kind === "list" ||
    (sym.kind === "inductive" && sym.length !== undefined) ||
    (sym.kind === "value" && Array.isArray(sym.value))
      ? TRUE
      : FALSE,
  "value/boolean?": (sym) => (sym.kind === "truth" ? TRUE : FALSE),
  "value/integer?": fitsIntegerSync,
  "value/null?": (sym) =>
    sym.kind === "value" && sym.value === null ? TRUE : FALSE,
  "value/number?": (sym) => (sym.kind === "number" ? TRUE : FALSE),
  "value/object?": (sym) =>
    sym.kind === "record" || (sym.kind === "value" && isPlainObject(sym.value))
      ? TRUE
      : FALSE,
  "value/undefined?": (sym) =>
    sym.kind === "value" && sym.value === undefined ? TRUE : FALSE,
};

const BUILTINS: Readonly<Record<string, BuiltinEntry>> = {
  "aggregate/argMax": syncOp(1, 1, ([list], name, ctx) =>
    argExtremumSync(list as Sym, name, true, ctx)
  ),
  "aggregate/argMin": syncOp(1, 1, ([list], name, ctx) =>
    argExtremumSync(list as Sym, name, false, ctx)
  ),
  "aggregate/collect": listEffOp(1, 1, (items, _rest, name, ctx, depth) =>
    sortSymbolic(items, undefined, name, ctx, depth)
  ),
  "aggregate/count": syncOp(1, 1, ([list], name) =>
    one(fromValue(listOfSync(list, name).length))
  ),
  "aggregate/countUnique": listEffOp(1, 1, (items, _rest, name, ctx, depth) =>
    uniqueSymbolic(items, name, ctx, depth, true)
  ),
  "aggregate/max": aggExtremumOp(true),
  "aggregate/mean": syncOp(1, 1, ([list], name, ctx) => {
    const items = listOfSync(list, name);
    if (items.length === 0) {
      return one(fromValue(null));
    }
    const factor = divide(ONE, ratio(BigInt(items.length)));
    return numAddSync(items, name, ctx).map(({ sym, when }) => ({
      sym: polyScale(polyOfSync(sym, name, ctx), factor),
      when,
    }));
  }),
  "aggregate/median": effOp(1, 1, ([list], name, ctx, depth) =>
    Effect.gen(function* () {
      const items = yield* trySync(() => {
        const xs = listOfSync(list, name);
        for (const item of xs) {
          polyOfSync(item, name, ctx);
        }
        return xs;
      });
      if (items.length === 0) {
        return one(fromValue(null));
      }
      const ways = yield* sortSymbolic(items, undefined, name, ctx, depth);
      return yield* trySync(() =>
        ways.map(({ sym, when }) => {
          const ordered = listOfSync(sym, name);
          const lo = medianLowerIndex(ordered.length);
          const hi = medianUpperIndex(ordered.length);
          if (lo === hi) {
            return { sym: ordered[lo] as Sym, when };
          }
          const a = polyOfSync(ordered[lo] as Sym, name, ctx);
          const b = polyOfSync(ordered[hi] as Sym, name, ctx);
          return {
            sym: polyScale(polyAdd(a, b), divide(ONE, ratio(2n))),
            when,
          };
        })
      );
    })
  ),
  "aggregate/min": aggExtremumOp(false),
  "aggregate/sum": syncOp(1, 1, ([list], name, ctx) =>
    numAddSync(listOfSync(list, name), name, ctx)
  ),
  "aggregate/union": effOp(1, 1, ([list], name, ctx, depth) =>
    Effect.flatMap(
      trySync(() =>
        listOfSync(list, name).flatMap((each) => listOfSync(each, name))
      ),
      (flat) => uniqueSymbolic(flat, name, ctx, depth, false)
    )
  ),
  "aggregate/unique": listEffOp(1, 1, (items, _rest, name, ctx, depth) =>
    uniqueSymbolic(items, name, ctx, depth, false)
  ),
  "array/at": syncOp(2, 3, arrayAtSync),
  "array/concat": syncOp(0, ANY, (lists, name) => {
    if (lists.length === 0) {
      return one(listSym([]));
    }
    const last = lists.at(-1);
    if (
      last !== undefined &&
      ((last.kind === "inductive" && last.length !== undefined) ||
        (last.kind === "list" && last.tail !== undefined))
    ) {
      const tail = last.kind === "list" ? last.tail : last;
      const prefix = lists.slice(0, -1).flatMap((l) => listOfSync(l, name));
      return one({
        items: [...prefix, ...(last.kind === "list" ? last.items : [])],
        kind: "list",
        ...(last.kind === "list" && last.rest !== undefined
          ? { rest: last.rest }
          : {}),
        ...(tail === undefined ? {} : { tail }),
      });
    }
    return one(listSym(lists.flatMap((l) => listOfSync(l, name))));
  }),
  "array/every?": listFnEffOp((items, f, _name, ctx, depth) =>
    quantified(items, f, ctx, depth, false)
  ),
  "array/filter": listFnEffOp((items, f, _name, ctx, depth) =>
    filterSymbolic(items, f, ctx, depth)
  ),
  "array/find": effOp(2, 3, ([list, fn, fallback], name, ctx, depth) =>
    Effect.gen(function* () {
      const [items, f] = yield* trySync(
        () => [listOfSync(list, name), functionOfSync(fn, name)] as const
      );
      const out: { sym: Sym; when: Formula }[] = [];
      let notYet: Formula = TRUE;
      for (const item of items) {
        const holds = yield* Effect.flatMap(
          applyCallable(f, [item], withGuard(ctx, notYet), depth),
          formulaOf
        );
        const hit = pruneFormula(and(notYet, holds), ctx);
        if (hit.length > 0) {
          out.push({ sym: item, when: hit });
        }
        notYet = pruneFormula(and(notYet, not(holds)), ctx);
        if (notYet.length === 0) {
          return out;
        }
      }
      if (pruneFormula(and(ctx.guard ?? TRUE, notYet), ctx).length > 0) {
        if (fallback === undefined) {
          return yield* refused(name);
        }
        out.push({ sym: fallback, when: notYet });
      }
      return out;
    })
  ),
  "array/flat-map": listFnEffOp((items, f, name, ctx, depth) =>
    Effect.flatMap(mapped(items, f, ctx, depth), (ways) =>
      trySync(() =>
        ways.map(({ syms, when }) => ({
          sym: listSym(syms.flatMap((each) => listOfSync(each, name))),
          when,
        }))
      )
    )
  ),
  "array/head": syncOp(1, 1, ([list], name) => {
    const items =
      list?.kind === "list" && list.tail !== undefined
        ? list.items
        : listOfSync(list, name);
    return items.length === 0 ? refuse(name) : one(items[0] as Sym);
  }),
  "array/includes?": syncOp(2, 2, ([list, item], name, ctx) =>
    one(truthSym(orEqualAnySync(item as Sym, listOfSync(list, name), ctx)))
  ),
  "array/indexOf": syncOp(2, 2, ([list, target], name, ctx) => {
    const items = listOfSync(list, name);
    const out: { sym: Sym; when: Formula }[] = [];
    let notYet: Formula = TRUE;
    for (let at = 0; at < items.length; at += 1) {
      const eq = equalSymSync(items[at] as Sym, target as Sym, ctx);
      const hit = pruneFormula(and(notYet, eq), ctx);
      if (hit.length > 0) {
        out.push({ sym: fromValue(at), when: hit });
      }
      notYet = pruneFormula(and(notYet, not(eq)), ctx);
      if (notYet.length === 0) {
        return out;
      }
    }
    out.push({ sym: fromValue(-1), when: notYet });
    return out;
  }),
  "array/length": syncOp(1, 1, ([list], name) => {
    if (list?.kind === "inductive" && list.length !== undefined) {
      return one(numberSym(list.length));
    }
    if (
      list?.kind === "list" &&
      list.tail !== undefined &&
      list.tail.length !== undefined
    ) {
      return one(
        numberSym(
          plus(constant(ratio(BigInt(list.items.length))), list.tail.length)
        )
      );
    }
    return one(fromValue(listOfSync(list, name).length));
  }),
  "array/map": listFnEffOp((items, f, _name, ctx, depth) =>
    Effect.map(mapped(items, f, ctx, depth), (ways) =>
      ways.map(({ syms, when }) => ({ sym: listSym(syms), when }))
    )
  ),
  "array/range": syncOp(2, 2, ([start, end], name) => {
    const from = concreteInt(start);
    const to = concreteInt(end);
    if (from === undefined || to === undefined || to - from > 256) {
      return refuse(name);
    }
    return one(
      listSym(
        Array.from({ length: Math.max(0, to - from) }, (_, at) =>
          fromValue(from + at)
        )
      )
    );
  }),
  "array/reduce": effOp(3, 3, (args, name, ctx, depth) => {
    const [list, initial, fn] = args;
    const runConcrete = () =>
      foldSymbolic(args, name, ctx, depth, (s) => s.at(-1) as Sym);
    if (
      ctx.inductive?.reduce !== undefined &&
      list !== undefined &&
      initial !== undefined &&
      fn !== undefined
    ) {
      return Effect.flatMap(
        ctx.inductive.reduce(list, initial, fn, ctx, depth),
        (handled) =>
          handled === undefined ? runConcrete() : Effect.succeed(handled)
      );
    }
    return runConcrete();
  }),
  "array/reductions": effOp(3, 3, (args, name, ctx, depth) =>
    foldSymbolic(args, name, ctx, depth, listSym)
  ),
  "array/reverse": syncOp(1, 1, ([list], name) =>
    one(listSym([...listOfSync(list, name)].reverse()))
  ),
  "array/slice": syncOp(2, 3, ([list, start, end], name) => {
    const items = listOfSync(list, name);
    const from = concreteInt(start);
    const to = end === undefined ? undefined : concreteInt(end);
    if (from === undefined || (end !== undefined && to === undefined)) {
      return refuse(name);
    }
    return one(listSym(items.slice(from, to)));
  }),
  "array/some?": listFnEffOp((items, f, _name, ctx, depth) =>
    quantified(items, f, ctx, depth, true)
  ),
  "array/sort": listEffOp(1, 2, (items, [before], name, ctx, depth) =>
    sortSymbolic(items, before, name, ctx, depth)
  ),
  "array/tail": syncOp(1, 1, ([list], name) => {
    if (list?.kind === "list" && list.tail !== undefined) {
      if (list.items.length === 0) {
        return refuse(name);
      }
      if (list.items.length === 1) {
        return one(list.tail);
      }
      return one({
        items: list.items.slice(1),
        kind: "list",
        ...(list.rest === undefined ? {} : { rest: list.rest }),
        tail: list.tail,
      });
    }
    const items = listOfSync(list, name);
    return items.length === 0 ? refuse(name) : one(listSym(items.slice(1)));
  }),
  "array/zip": syncOp(1, ANY, (lists, name) => {
    const all = lists.map((list) => listOfSync(list, name));
    const len = Math.min(...all.map((items) => items.length));
    return one(
      listSym(
        Array.from({ length: len }, (_, at) =>
          listSym(all.map((items) => items[at] as Sym))
        )
      )
    );
  }),
  "boolean/and": boolBinOp((a, b) => and(a, b)),
  "boolean/equals?": boolBinOp((a, b) => or(and(a, b), and(not(a), not(b)))),
  "boolean/nand": boolBinOp((a, b) => not(and(a, b))),
  "boolean/nor": boolBinOp((a, b) => not(or(a, b))),
  "boolean/not": syncOp(1, 1, ([a]) =>
    one(truthSym(not(truthOfSync(a as Sym, a))))
  ),
  "boolean/or": boolBinOp((a, b) => or(a, b)),
  "boolean/xor": boolBinOp((a, b) => or(and(a, not(b)), and(not(a), b))),
  "func/partial": syncOp(1, ANY, ([target, ...fixed], name, ctx) => {
    const fn = functionOfSync(target, name);
    return one({
      apply: (more, depth, callGuard) =>
        applyCallable(
          fn,
          [...fixed, ...more],
          callGuard === undefined ? ctx : withGuard(ctx, callGuard),
          depth
        ),
      kind: "closure" as const,
    });
  }),
  "number/absolute": syncOp(1, 1, ([arg], name, ctx) => {
    const x = polyOfSync(arg as Sym, name, ctx);
    const ge = polyFormula(x, ">=", ctx.sorts);
    const lt = polyFormula(x, "<", ctx.sorts);
    if (ge === undefined || lt === undefined) {
      return refuseTwoUnknowns();
    }
    return guardedCases([
      [x, ge],
      [polyScale(x, negate(ONE)), lt],
    ]);
  }),
  "number/add": syncOp(0, ANY, numAddSync),
  "number/ceiling": syncOp(1, 1, ([arg], name, ctx) =>
    roundLinearSync(arg as Sym, name, ctx, true)
  ),
  "number/divide": syncOp(2, 2, ([a, b], name, ctx) =>
    numDivSync(a as Sym, b as Sym, name, ctx)
  ),
  "number/equals?": eqOp,
  "number/floor": syncOp(1, 1, ([arg], name, ctx) =>
    roundLinearSync(arg as Sym, name, ctx, false)
  ),
  "number/greaterThan": numCmpOp(">"),
  "number/greaterThanOrEqualTo": numCmpOp(">="),
  "number/lessThan": numCmpOp("<"),
  "number/lessThanOrEqualTo": numCmpOp("<="),
  "number/max": syncOp(1, ANY, (args, name, ctx) =>
    extremumSync(args, name, true, ctx)
  ),
  "number/min": syncOp(1, ANY, (args, name, ctx) =>
    extremumSync(args, name, false, ctx)
  ),
  "number/multiply": syncOp(0, ANY, numMulSync),
  "number/power": syncOp(2, 2, ([base, exp], name, ctx) =>
    numPowSync(base as Sym, exp as Sym, name, ctx)
  ),
  "number/remainder": syncOp(2, 2, numRemainderSync),
  "number/round": syncOp(1, 2, numRoundSync),
  "number/subtract": syncOp(2, 2, numSubSync),
  "object/entries": recordProjOp((fields) =>
    [...fields.entries()].map(([k, v]) => listSym([fromValue(k), v]))
  ),
  "object/fromEntries": syncOp(1, 1, ([pairs], name) => {
    const items = itemsOf(pairs as Sym) ?? refuse(name);
    const fields = new Map<string, Sym>();
    for (const pair of items) {
      const parts = itemsOf(pair);
      const key = parts?.[0];
      if (
        parts === undefined ||
        parts.length !== 2 ||
        key?.kind !== "value" ||
        typeof key.value !== "string" ||
        key.value === "__proto__"
      ) {
        return refuse(name);
      }
      fields.set(key.value, parts[1] as Sym);
    }
    return one({ fields, kind: "record" });
  }),
  "object/get": syncOp(2, 3, ([record, key, missing], name) => {
    const resolved = recordFieldKey(record, key) ?? refuse(name);
    const found = resolved.fields.get(resolved.key) ?? missing;
    if (found === undefined) {
      throw new KeyNotFoundError({ key: resolved.key });
    }
    return one(found);
  }),
  "object/get-path": syncOp(2, 2, ([obj, pathSym], name) => {
    if (pathSym?.kind !== "value" || typeof pathSym.value !== "string") {
      return refuse(name);
    }
    let current = obj as Sym;
    for (const key of pathSym.value.split(".")) {
      if (DIGIT_INDEX.test(key)) {
        const items = itemsOf(current);
        const idx = Number.parseInt(key, 10);
        if (items === undefined || idx < 0 || idx >= items.length) {
          return refuse(name);
        }
        current = items[idx] as Sym;
      } else {
        current = fieldsOf(current)?.get(key) ?? refuse(name);
      }
    }
    return one(current);
  }),
  "object/has?": syncOp(2, 2, ([record, key], name) => {
    const resolved = recordFieldKey(record, key) ?? refuse(name);
    return one(truthSym(resolved.fields.has(resolved.key) ? TRUE : FALSE));
  }),
  "object/keys": recordProjOp((fields) => [...fields.keys()].map(fromValue)),
  "object/merge": syncOp(0, ANY, (records, name) => {
    const out = new Map<string, Sym>();
    for (const record of records) {
      const fields = fieldsOf(record) ?? refuse(name);
      for (const [k, v] of fields) {
        if (k !== "__proto__") {
          out.set(k, v);
        }
      }
    }
    return one({ fields: out, kind: "record" });
  }),
  "object/remove": syncOp(2, 2, ([record, key], name) =>
    mutateRecordSync(record, key, name)
  ),
  "object/set": syncOp(3, 3, ([record, key, value], name) =>
    mutateRecordSync(record, key, name, value as Sym)
  ),
  "object/values": recordProjOp((fields) => [...fields.values()]),
  "quantity/add": syncOp(0, ANY, (args, name, ctx) =>
    quantitySameUnitSync(args, name, ctx, false)
  ),
  "quantity/divide": syncOp(2, 2, ([a, b], name, ctx) => {
    const top = quantityOfSymSync(a as Sym, name);
    const bottom = quantityOfSymSync(b as Sym, name);
    return wrapQuantityCases(
      numDivSync(top.value, bottom.value, name, ctx),
      multiplyVerifiedUnits(top.unit, bottom.unit, -1)
    );
  }),
  "quantity/in": syncOp(2, 2, ([a, unitSym], name) => {
    const target = unitOfSymSync(unitSym, name);
    const q = quantityOfSymSync(a as Sym, name);
    if (!sameVerifiedUnit(q.unit, target)) {
      throw wrongUnitError(JSON.stringify(q.unit), JSON.stringify(target));
    }
    return one(q.value);
  }),
  "quantity/multiply": syncOp(0, ANY, (args, name, ctx) => {
    if (args.length === 0) {
      return one(fromValue(1));
    }
    const qs = args.map((arg) => quantityOfSymSync(arg, name));
    const unit = qs.reduce<SymUnit>(
      (acc, q) => multiplyVerifiedUnits(acc, q.unit, 1),
      {}
    );
    return wrapQuantityCases(
      numMulSync(
        qs.map((q) => q.value),
        name,
        ctx
      ),
      unit
    );
  }),
  "quantity/power": syncOp(2, 2, ([a, expSym], name, ctx) => {
    const exp = concreteInt(expSym as Sym);
    if (exp === undefined) {
      return refuse(name);
    }
    const base = quantityOfSymSync(a as Sym, name);
    return wrapQuantityCases(
      numPowSync(base.value, expSym as Sym, name, ctx),
      powerVerifiedUnit(base.unit, exp)
    );
  }),
  "quantity/subtract": syncOp(2, 2, (args, name, ctx) =>
    quantitySameUnitSync(args, name, ctx, true)
  ),
  "schema/assert": effOp(2, 2, ([val, schemaSym], name, ctx, depth) =>
    Effect.flatMap(
      fitsSchemaSym(val as Sym, schemaSym as Sym, ctx, depth, false),
      (fit) =>
        isGuaranteed(fit, ctx) ? Effect.succeed(one(val as Sym)) : refused(name)
    )
  ),
  "schema/fits?": effOp(2, 2, ([val, schemaSym], _name, ctx, depth) =>
    Effect.map(
      fitsSchemaSym(val as Sym, schemaSym as Sym, ctx, depth, false),
      (f) => one(truthSym(f))
    )
  ),
  "time/add": syncOp(3, 3, ([instantSym, amountSym, unitSym], name, ctx) => {
    const unitMs = timeUnitMs(unitSym) ?? refuse(name);
    const instant = polyOfSync(instantSym as Sym, name, ctx);
    if (!polyIntegral(instant, ctx.sorts)) {
      return refuse(name);
    }
    const amount = polyOfSync(amountSym as Sym, name, ctx);
    const next = polyTryAdd(instant, polyScale(amount, ratio(unitMs)));
    return next !== undefined && polyWithinLimits(next)
      ? one(next)
      : refuse(name);
  }),
  "time/diff": syncOp(2, 3, ([aSym, bSym, unitSym], name, ctx) => {
    const unitMs =
      unitSym === undefined ? 1n : (timeUnitMs(unitSym) ?? refuse(name));
    const a = polyOfSync(aSym as Sym, name, ctx);
    const b = polyOfSync(bSym as Sym, name, ctx);
    if (!(polyIntegral(a, ctx.sorts) && polyIntegral(b, ctx.sorts))) {
      return refuse(name);
    }
    const diff = polyTrySub(a, b);
    return diff !== undefined && polyWithinLimits(diff)
      ? one(polyScale(diff, ratio(1n, unitMs)))
      : refuse(name);
  }),
  "time/fromParts": syncOp(3, 7, timeFromPartsSync),
  "value/compare": syncOp(2, 2, ([a, b], name, ctx) => {
    const left = a as Sym;
    const right = b as Sym;
    if (isConcrete(left) && isConcrete(right)) {
      return one(
        fromValue(Math.sign(compareValues(plainOf(left), plainOf(right))))
      );
    }
    if (left.kind === "number" && right.kind === "number") {
      return guardedCases([
        [fromValue(-1), comparePolySync(left, right, "<", name, ctx)],
        [fromValue(0), comparePolySync(left, right, "=", name, ctx)],
        [fromValue(1), comparePolySync(left, right, ">", name, ctx)],
      ]);
    }
    return refuse(name);
  }),
  "value/equals?": eqOp,
  "value/identity": syncOp(1, 1, ([arg]) => one(arg as Sym)),
};

const SPECIAL_EXPRESSIONS: Readonly<
  Record<string, (rest: readonly unknown[], where: Where) => Result>
> = {
  "=": equalityExpr,
  "!=": (rest, where) =>
    Effect.map(holdsWhere(["=", rest[0], rest[1]], where), (f) =>
      one(truthSym(not(f)))
    ),
  and: (rest, where) => shortCircuitBool(rest, where, true),
  begin: sequenceExpr,
  cond: (rest, where) => conditional(rest, where),
  in: membershipExpr,
  lambda: makeClosure,
  match: matchExpr,
  not: (rest, where) =>
    Effect.map(holdsWhere(rest[0], where), (f) => one(truthSym(not(f)))),
  or: (rest, where) => shortCircuitBool(rest, where, false),
  quote: (rest) => Effect.succeed(one(fromValue(rest[0]))),
};

const NO_OPEN: ReadonlySet<SchemaInfo> = new Set();

const ANY_REST = Symbol("any rest");
