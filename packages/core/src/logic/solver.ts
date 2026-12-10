/**
 * Exact linear rational and integer constraint solver (Fourier-Motzkin, Omega test, branch-and-bound, and proof certificate emission).
 */

import { LogicError } from "@/errors/evaluation";
import {
  abs,
  add,
  ceiling,
  compare,
  divide,
  floor,
  floorDiv,
  fromRational,
  gcd,
  isNumber,
  isZero,
  type LionNumber,
  lcm,
  multiply,
  negate,
  ONE,
  type Rational,
  ratio,
  subtract,
  toRational,
  ZERO,
} from "@/numbers/exact";

export interface Linear {
  readonly coefficients: ReadonlyMap<string, Rational>;
  readonly constant: Rational;
}

export interface Constraint {
  readonly linear: Linear;
  readonly relation: Relation;
}

interface Whole {
  readonly coefficients: ReadonlyMap<string, bigint>;
  readonly constant: bigint;
}

interface Problem {
  readonly equations: readonly Whole[];
  readonly inequalities: readonly Whole[];
}

export interface BoundEnd<W = Values> {
  readonly strict: boolean;
  readonly value: Rational;
  readonly witness?: W | undefined;
}

export interface Bounds<W = Values> {
  readonly high?: BoundEnd<W>;
  readonly low?: BoundEnd<W>;
}

interface LinearBoundCtx {
  readonly branch: readonly Constraint[];
  readonly sorts: ReadonlyMap<string, Sort>;
  readonly targetName: string;
}

export interface BoundsAcc<W = Values> {
  anySat: boolean;
  high: BoundEnd<W> | undefined;
  highUnbounded: boolean;
  low: BoundEnd<W> | undefined;
  lowUnbounded: boolean;
}

interface BilinearTerms {
  readonly a: Rational;
  readonly b: Rational;
  readonly c: Rational;
  readonly k: Rational;
  readonly xName: string;
  readonly yName: string;
}

interface Candidate2d {
  readonly strict: boolean;
  readonly x: Rational;
  readonly y: Rational;
}

export type Relation = ">=" | ">" | "=" | "!=";

export type Sort = "integer" | "real";

export type Values = ReadonlyMap<string, Rational>;

type Bound = readonly [bigint, Whole];

type Range = ReturnType<typeof rangeOf>;

type End = Range["low"];

export type Enumerated =
  | { readonly solutions: readonly Values[] }
  | { readonly infinite: string };

export const SOLVER_RECURSION_REASON: string = "a function that calls itself";

export const SOLVER_CONTRACT_REASON: string = "a lambda with a contract";

export const SOLVER_UNBOUND_SCHEMA_REASON: string =
  "a schema made from a value no goal binds";

export const SOLVER_FOLD_STEP_MSG: string =
  "fold step is not a callable function";

export const SOLVER_BY_UNKNOWN_SUFFIX: string = "by an unknown";

export const proofSpecMsg = (
  op: string,
  kind: string,
  detail: string
): string => `${op} invalid spec (${kind}): ${detail}.`;

export const proofSpecLogicError = (
  op: string,
  kind: string,
  detail: string
): LogicError => new LogicError({ message: proofSpecMsg(op, kind, detail) });

const boundsUnsupportedMsg = (detail: string): string =>
  proofSpecMsg("proof/bounds", "constraint", detail);

/** A Lion number as the rational it stands for: a JavaScript number is the decimal its shortest digits write, so 0.1 is one tenth. */
export const fromNumber = (value: LionNumber): Rational => {
  if (!isNumber(value)) {
    throw new RangeError(`${value} is not a finite number`);
  }
  return toRational(value);
};

/** A rational as the Lion number it is, in its one form. */
export const toNumber = (a: Rational): LionNumber => fromRational(a);

export const constant = (value: Rational): Linear => ({
  coefficients: new Map(),
  constant: value,
});

export const variable = (name: string): Linear => ({
  coefficients: new Map([[name, ONE]]),
  constant: ZERO,
});

export const plus = (a: Linear, b: Linear): Linear => {
  const coefficients = new Map(a.coefficients);
  for (const [name, c] of b.coefficients) {
    const sum = add(coefficients.get(name) ?? ZERO, c);
    if (isZero(sum)) {
      coefficients.delete(name);
    } else {
      coefficients.set(name, sum);
    }
  }
  return { coefficients, constant: add(a.constant, b.constant) };
};

export const times = (a: Linear, k: Rational): Linear =>
  isZero(k)
    ? constant(ZERO)
    : {
        coefficients: new Map(
          [...a.coefficients].map(([name, c]) => [name, multiply(c, k)])
        ),
        constant: multiply(a.constant, k),
      };

export const minus = (a: Linear, b: Linear) => plus(a, times(b, negate(ONE)));

/** The value of a sum for some values; undefined when one is missing. */
export const valueAt = (linear: Linear, values: Values) => {
  let sum = linear.constant;
  for (const [name, c] of linear.coefficients) {
    const value = values.get(name);
    if (value === undefined) {
      return undefined;
    }
    sum = add(sum, multiply(c, value));
  }
  return sum;
};

/** Whether a comparison sign (`-1 | 0 | 1`) satisfies `relation`. */
export const meetsSign = (relation: Relation, sign: number): boolean => {
  switch (relation) {
    case ">=":
      return sign >= 0;
    case ">":
      return sign > 0;
    case "=":
      return sign === 0;
    default:
      return sign !== 0;
  }
};

/** Whether values meet a constraint. */
export const meets = (constraint: Constraint, values: Values) => {
  const value = valueAt(constraint.linear, values);
  return (
    value !== undefined && meetsSign(constraint.relation, compare(value, ZERO))
  );
};

const tooHard = () =>
  new LogicError({
    message: solverLimitMsg(
      "constraints/cases",
      `${MOST_CONSTRAINTS.toLocaleString("en")}/${MOST_CASES.toLocaleString("en")}`
    ),
  });

const runWithLimit = <T>(fn: () => T, reset = true): T => {
  if (reset) {
    made = 0;
  }
  try {
    return fn();
  } catch (error) {
    if (error instanceof TooHard) {
      throw tooHard();
    }
    throw error;
  }
};

const varConstraint = (
  name: string,
  value: Rational,
  relation: Relation = "="
): Constraint => ({ linear: minus(variable(name), constant(value)), relation });

const count = (n = 1) => {
  made += n;
  if (made > MOST_CONSTRAINTS) {
    throw new TooHard();
  }
};

const wholePlus = (a: Whole, b: Whole, ka = 1n, kb = 1n): Whole => {
  const coefficients = new Map<string, bigint>();
  for (const [name, c] of a.coefficients) {
    coefficients.set(name, c * ka);
  }
  for (const [name, c] of b.coefficients) {
    const sum = (coefficients.get(name) ?? 0n) + c * kb;
    if (sum === 0n) {
      coefficients.delete(name);
    } else {
      coefficients.set(name, sum);
    }
  }
  return { coefficients, constant: a.constant * ka + b.constant * kb };
};

/** Replaces a variable by a sum of others. */
const substitute = (into: Whole, name: string, by: Whole): Whole => {
  const c = into.coefficients.get(name);
  if (c === undefined) {
    return into;
  }
  const rest = new Map(into.coefficients);
  rest.delete(name);
  return wholePlus({ coefficients: rest, constant: into.constant }, by, 1n, c);
};

export const coefficientGcd = (
  coefficients: ReadonlyMap<string, bigint>
): bigint => {
  let g = 0n;
  for (const c of coefficients.values()) {
    g = gcd(g, c);
  }
  return g;
};

/** Whether every variable name in `names` has sort `"integer"`. */
export const allVarsInteger = (
  names: Iterable<string>,
  sorts: ReadonlyMap<string, Sort> | undefined
): boolean => [...names].every((name) => sorts?.get(name) === "integer");

/** Copies `sorts`, relaxing all variables to `"real"` except those in `keepInt`. */
export const relaxSorts = (
  sorts: ReadonlyMap<string, Sort>,
  keepInt: readonly string[] = []
): Map<string, Sort> =>
  new Map(
    [...sorts.keys()].map((n) => [n, keepInt.includes(n) ? "integer" : "real"])
  );

/** Scales a rational `Linear` by the LCM of its denominators into exact bigint coefficients. */
export const scaleToWhole = (
  linear: Linear
): {
  readonly coefficients: Map<string, bigint>;
  readonly constant: bigint;
} => {
  let scale = linear.constant.d;
  for (const k of linear.coefficients.values()) {
    scale = lcm(scale, k.d);
  }
  const coefficients = new Map<string, bigint>();
  for (const [n, k] of linear.coefficients) {
    const scaled = (k.n * scale) / k.d;
    if (scaled !== 0n) {
      coefficients.set(n, scaled);
    }
  }
  return {
    coefficients,
    constant: (linear.constant.n * scale) / linear.constant.d,
  };
};

/** Extracts the variable-sort map for all variables mentioned in `constraints` (plus any `extra` names). */
export const sortsFor = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>,
  extra: readonly string[] = []
): Map<string, Sort> =>
  new Map(
    [
      ...constraints.flatMap((c) => [...c.linear.coefficients.keys()]),
      ...extra,
    ].map((name) => [name, sorts.get(name) ?? "real"] as const)
  );

/** An inequality with its coefficients divided by their gcd, the constant rounded down, as whole values allow; undefined when it always holds, and false when it never does. */
const normalInequality = (w: Whole): Whole | undefined | false => {
  const g = coefficientGcd(w.coefficients);
  if (g === 0n) {
    return w.constant >= 0n ? undefined : false;
  }
  return {
    coefficients: new Map([...w.coefficients].map(([n, c]) => [n, c / g])),
    constant: floorDiv(w.constant, g),
  };
};

/** An equation divided by its gcd; undefined when it holds, false when it cannot. */
const normalEquation = (w: Whole): Whole | undefined | false => {
  const g = coefficientGcd(w.coefficients);
  if (g === 0n) {
    return w.constant === 0n ? undefined : false;
  }
  if (w.constant % g !== 0n) {
    return false;
  }
  return {
    coefficients: new Map([...w.coefficients].map(([n, c]) => [n, c / g])),
    constant: w.constant / g,
  };
};

/** a "mod hat" m: a minus the multiple of m nearest it, ties rounded up. */
const modHat = (a: bigint, m: bigint) => a - m * floorDiv(2n * a + m, 2n * m);

/** Solves an equation for a variable, as a sum of the others and perhaps a new variable: directly when some coefficient is plus or minus one, and otherwise by Pugh's step, which brings in a new whole variable that makes the coefficients smaller, until one is. */
const solveEquation = (
  equation: Whole
): { readonly name: string; readonly value: Whole } => {
  for (const [name, c] of equation.coefficients) {
    if (c === 1n || c === -1n) {
      const rest = new Map(equation.coefficients);
      rest.delete(name);
      return {
        name,
        value: wholePlus(
          { coefficients: new Map(), constant: 0n },
          { coefficients: rest, constant: equation.constant },
          1n,
          -c
        ),
      };
    }
  }
  let [name, ak] = [...equation.coefficients][0] as [string, bigint];
  for (const [other, c] of equation.coefficients) {
    if (abs(c) < abs(ak)) {
      [name, ak] = [other, c];
    }
  }
  const m = abs(ak) + 1n;
  fresh += 1;
  const sigma = `σ${fresh}`;
  const sign = ak < 0n ? -1n : 1n;
  const coefficients = new Map<string, bigint>([[sigma, -sign * m]]);
  for (const [other, c] of equation.coefficients) {
    if (other !== name) {
      const hat = modHat(c, m);
      if (hat !== 0n) {
        coefficients.set(other, sign * hat);
      }
    }
  }
  return {
    name,
    value: { coefficients, constant: sign * modHat(equation.constant, m) },
  };
};

/** Solves the equations of a problem for its variables, one at a time, and puts what each variable equals into the inequalities. An equation solved through a new variable stays, with smaller coefficients, until it can be solved directly. False when an equation cannot hold. */
const withoutEquations = (problem: Problem): Problem | false => {
  let equations = [...problem.equations];
  let inequalities = [...problem.inequalities];
  for (let guard = 0; ; guard += 1) {
    if (guard > MOST_CONSTRAINTS) {
      throw new TooHard();
    }
    const normal: Whole[] = [];
    for (const equation of equations) {
      const n = normalEquation(equation);
      if (n === false) {
        return false;
      }
      if (n !== undefined) {
        normal.push(n);
      }
    }
    const [first] = normal;
    if (first === undefined) {
      return { equations: [], inequalities };
    }
    const { name, value } = solveEquation(first);
    count(normal.length + inequalities.length);
    equations = normal.map((e) => substitute(e, name, value));
    inequalities = inequalities.map((i) => substitute(i, name, value));
  }
};

const key = (w: Whole) =>
  [...w.coefficients]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([n, c]) => `${n}:${c}`)
    .join(",");

/** Each inequality made normal, the tightest of those over the same sum kept; false when one can never hold. */
const tightestBySum = (inequalities: readonly Whole[]) => {
  const tightest = new Map<string, Whole>();
  for (const inequality of inequalities) {
    const n = normalInequality(inequality);
    if (n === false) {
      return false;
    }
    if (n === undefined) {
      continue;
    }
    const k = key(n);
    const held = tightest.get(k);
    if (held === undefined || n.constant < held.constant) {
      tightest.set(k, n);
    }
  }
  return tightest;
};

const negated = (w: Whole): Whole => ({
  coefficients: new Map([...w.coefficients].map(([n, c]) => [n, -c])),
  constant: 0n,
});

/** The inequalities, each normal, with the tightest of those over the same sum kept; false when two say the sum is at least more than at most. Two that meet exactly make an equation. */
const tightened = (
  inequalities: readonly Whole[]
): { equations: Whole[]; inequalities: Whole[] } | false => {
  const tightest = tightestBySum(inequalities);
  if (tightest === false) {
    return false;
  }
  const equations: Whole[] = [];
  const kept: Whole[] = [];
  for (const [k, w] of tightest) {
    const opposite = tightest.get(key(negated(w)));
    const sum =
      opposite === undefined ? undefined : w.constant + opposite.constant;
    if (sum !== undefined && sum < 0n) {
      return false;
    }
    if (sum === 0n) {
      if (k < key(negated(w))) {
        equations.push(w);
      }
    } else {
      kept.push(w);
    }
  }
  return { equations, inequalities: kept };
};

/** The inequalities about a variable, as its lower bounds a·x ≥ -L and its upper bounds b·x ≤ U, each with a and b at least one, and the others. */
const boundsOf = (name: string, inequalities: readonly Whole[]) => {
  const lower: Bound[] = [];
  const upper: Bound[] = [];
  const others: Whole[] = [];
  for (const w of inequalities) {
    const c = w.coefficients.get(name);
    if (c === undefined) {
      others.push(w);
      continue;
    }
    const rest = new Map(w.coefficients);
    rest.delete(name);
    const bound: Bound = [
      c > 0n ? c : -c,
      { coefficients: rest, constant: w.constant },
    ];
    (c > 0n ? lower : upper).push(bound);
  }
  return { lower, others, upper };
};

/** What the bounds say of the other variables once the variable is gone: a·U + b·L ≥ gap for every lower bound a·x ≥ -L and upper bound b·x ≤ U. */
const shadowOf = (
  lower: readonly Bound[],
  upper: readonly Bound[],
  others: readonly Whole[],
  gap: (a: bigint, b: bigint) => bigint
) => {
  count(lower.length * upper.length);
  const out = [...others];
  for (const [a, l] of lower) {
    for (const [b, u] of upper) {
      const combined = wholePlus(u, l, a, b);
      out.push({
        coefficients: combined.coefficients,
        constant: combined.constant - gap(a, b),
      });
    }
  }
  return out;
};

/** The grey shadow: a solution the dark shadow misses has a·x = -L + i for some lower bound and a small i, so each is tried. */
const greyShadow = (
  name: string,
  lower: readonly Bound[],
  upper: readonly Bound[],
  inequalities: readonly Whole[]
) => {
  const most = upper.reduce((m, [b]) => (b > m ? b : m), 0n);
  for (const [a, l] of lower) {
    const last = (a * most - a - most) / most;
    for (let i = 0n; i <= last; i += 1n) {
      const equation = wholePlus(
        { coefficients: new Map([[name, a]]), constant: -i },
        l
      );
      count();
      if (omega({ equations: [equation], inequalities })) {
        return true;
      }
    }
  }
  return false;
};

/** Whether whole values meet inequalities and equations: Pugh's Omega test. */
const omega = (problem: Problem): boolean => {
  const solved = withoutEquations(problem);
  const tight = !(solved === false) && tightened(solved.inequalities);
  if (tight === false) {
    return false;
  }
  if (tight.equations.length > 0) {
    return omega(tight);
  }
  const { inequalities } = tight;
  if (inequalities.length === 0) {
    return true;
  }
  const name = pickVariable(inequalities);
  const { lower, others, upper } = boundsOf(name, inequalities);
  if (lower.length === 0 || upper.length === 0) {
    return omega({ equations: [], inequalities: others });
  }
  const real = shadowOf(lower, upper, others, () => 0n);
  if (lower.every(([a]) => a === 1n) || upper.every(([b]) => b === 1n)) {
    return omega({ equations: [], inequalities: real });
  }
  if (!omega({ equations: [], inequalities: real })) {
    return false;
  }
  const dark = shadowOf(lower, upper, others, (a, b) => (a - 1n) * (b - 1n));
  return (
    omega({ equations: [], inequalities: dark }) ||
    greyShadow(name, lower, upper, inequalities)
  );
};

/** The variable whose elimination is exact or makes the fewest new constraints. */
const pickVariable = (inequalities: readonly Whole[]) => {
  const stats = new Map<
    string,
    { lower: number; upper: number; unitLower: boolean; unitUpper: boolean }
  >();
  for (const w of inequalities) {
    for (const [name, c] of w.coefficients) {
      const s = stats.get(name) ?? {
        lower: 0,
        unitLower: true,
        unitUpper: true,
        upper: 0,
      };
      if (c > 0n) {
        s.lower += 1;
        s.unitLower &&= c === 1n;
      } else {
        s.upper += 1;
        s.unitUpper &&= c === -1n;
      }
      stats.set(name, s);
    }
  }
  let best: string | undefined;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const [name, s] of [...stats].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const pairs = s.lower * s.upper;
    const exact = s.unitLower || s.unitUpper || pairs === 0;
    const score = (exact ? 0 : 1_000_000) + pairs;
    if (score < bestScore) {
      [best, bestScore] = [name, score];
    }
  }
  return best as string;
};

/** Splits each "not equal" into above and below, every way. */
export const cases = (constraints: readonly Constraint[]): Constraint[][] => {
  let out: Constraint[][] = [[]];
  for (const c of constraints) {
    if (c.relation === "!=") {
      if (out.length * 2 > MOST_CASES) {
        throw new TooHard();
      }
      out = out.flatMap((chosen) => [
        [...chosen, { linear: c.linear, relation: ">" as const }],
        [
          ...chosen,
          { linear: times(c.linear, negate(ONE)), relation: ">" as const },
        ],
      ]);
    } else {
      out = out.map((chosen) => [...chosen, c]);
    }
  }
  return out;
};

const isTrue = (relation: Relation, value: Rational) =>
  meetsSign(relation, compare(value, ZERO));

/** Eliminates the variables that may be any number, which Fourier and Motzkin's method does exactly: an equation is solved for one of them, and an inequality's variable is replaced by every lower bound below every upper bound. False when what remains of the constants fails. */
const withoutReals = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>
): Constraint[] | false => {
  let current: Constraint[] | false = withoutConstants(constraints);
  while (current !== false) {
    const real = realIn(current, sorts);
    if (real === undefined) {
      return current;
    }
    current = withoutConstants(eliminateReal(current, real));
  }
  return false;
};

/** The constraints with a variable, or false when one without fails. */
const withoutConstants = (
  constraints: readonly Constraint[]
): Constraint[] | false => {
  const kept: Constraint[] = [];
  for (const c of constraints) {
    if (c.linear.coefficients.size > 0) {
      kept.push(c);
    } else if (!isTrue(c.relation, c.linear.constant)) {
      return false;
    }
  }
  return kept;
};

/** The first variable that may be any number, by name. */
const realIn = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>
) =>
  [...new Set(constraints.flatMap((c) => [...c.linear.coefficients.keys()]))]
    .filter((name) => sorts.get(name) === "real")
    .sort()[0];

/** What the constraints say once a variable that may be any number is gone. */
const eliminateReal = (
  constraints: readonly Constraint[],
  real: string
): Constraint[] => {
  const equation = constraints.find(
    (c) => c.relation === "=" && c.linear.coefficients.has(real)
  );
  if (equation !== undefined) {
    const c = equation.linear.coefficients.get(real) as Rational;
    const rest = minus(equation.linear, times(variable(real), c));
    const value = times(rest, negate(divide(ONE, c)));
    count(constraints.length - 1);
    return constraints
      .filter((other) => other !== equation)
      .map((other) => ({
        linear: replace(other.linear, real, value),
        relation: other.relation,
      }));
  }
  const lower: Constraint[] = [];
  const upper: Constraint[] = [];
  const others: Constraint[] = [];
  for (const c of constraints) {
    const k = c.linear.coefficients.get(real);
    if (k === undefined) {
      others.push(c);
    } else {
      (compare(k, ZERO) > 0 ? lower : upper).push(c);
    }
  }
  count(lower.length * upper.length);
  for (const l of lower) {
    for (const u of upper) {
      const a = l.linear.coefficients.get(real) as Rational;
      const b = negate(u.linear.coefficients.get(real) as Rational);
      others.push({
        linear: plus(times(l.linear, b), times(u.linear, a)),
        relation: l.relation === ">" || u.relation === ">" ? ">" : ">=",
      });
    }
  }
  return others;
};

const replace = (linear: Linear, name: string, by: Linear): Linear => {
  const c = linear.coefficients.get(name);
  if (c === undefined) {
    return linear;
  }
  return plus(minus(linear, times(variable(name), c)), times(by, c));
};

/** A constraint over whole variables as whole numbers, a strict one made at least one. */
const toWhole = (c: Constraint): Whole => {
  const { coefficients, constant: value } = scaleToWhole(c.linear);
  return { coefficients, constant: c.relation === ">" ? value - 1n : value };
};

/** Whether values of the given sorts meet every constraint, without splitting. */
const decideCase = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>
) => {
  const whole = withoutReals(constraints, sorts);
  if (whole === false) {
    return false;
  }
  return omega({
    equations: whole.filter((c) => c.relation === "=").map(toWhole),
    inequalities: whole.filter((c) => c.relation !== "=").map(toWhole),
  });
};

/** Short-circuits linear feasibility by deciding the convex subset (=, >=, >) before eagerly splitting disequalities (!=). */
const decideConvexFirst = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>
): boolean => {
  const convex = constraints.filter((c) => c.relation !== "!=");
  if (convex.length === constraints.length) {
    return decideCase(constraints, sorts);
  }
  if (!decideCase(convex, sorts)) {
    return false;
  }
  return cases(constraints).some((each) => decideCase(each, sorts));
};

/** Whether values of the given sorts meet every constraint. */
const decide = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>
) => decideConvexFirst(constraints, sorts);

/** The range a variable may take for some constraints, eliminating every other unknown as if it could be any number: the least and the greatest, each with whether it may be reached. Undefined ends are open. */
const tighterEnd = (
  current: { value: Rational; strict: boolean } | undefined,
  bound: Rational,
  strict: boolean,
  direction: 1 | -1
): { value: Rational; strict: boolean } => {
  if (current === undefined) {
    return { strict, value: bound };
  }
  const cmp = compare(bound, current.value) * direction;
  return cmp > 0 || (cmp === 0 && strict) ? { strict, value: bound } : current;
};

const rangeOf = (
  name: string,
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>
) => {
  const projected = withoutReals(
    constraints.filter((c) => c.relation !== "!="),
    relaxSorts(sorts, [name])
  );
  let low: { value: Rational; strict: boolean } | undefined;
  let high: { value: Rational; strict: boolean } | undefined;
  for (const c of projected === false ? [] : projected) {
    const k = c.linear.coefficients.get(name);
    if (k === undefined) {
      continue;
    }
    const bound = negate(divide(c.linear.constant, k));
    const strict = c.relation === ">";
    if (c.relation === "=" || compare(k, ZERO) > 0) {
      low = tighterEnd(low, bound, strict, 1);
    }
    if (c.relation === "=" || compare(k, ZERO) < 0) {
      high = tighterEnd(high, bound, strict, -1);
    }
  }
  return { high, low };
};

/** Whether a value is above an end, or at it when the end may be reached. */
const beyond = (value: Rational, end: End, side: 1 | -1) =>
  end === undefined ||
  compare(value, end.value) * side > 0 ||
  (!end.strict && compare(value, end.value) === 0);

const within =
  ({ high, low }: { readonly high?: End; readonly low?: End }) =>
  (value: Rational) =>
    beyond(value, low, 1) && beyond(value, high, -1);

/** The whole number nearest zero between the ends, or an end's nearest. */
const startOf = ({ high, low }: Range) => {
  let start = 0n;
  if (low !== undefined && start < ceiling(low.value)) {
    start = ceiling(low.value);
  }
  if (high !== undefined && start > floor(high.value)) {
    start = floor(high.value);
  }
  return start;
};

/** The ends, a whole step inside each, and points ever closer together between them: a value is ruled out only at the finitely many points a "not equal" names, so one of these meets it. */
const pointsIn = ({ high, low }: Range) => {
  const points: Rational[] = [];
  if (low !== undefined) {
    points.push(low.value, add(low.value, ONE));
  }
  if (high !== undefined) {
    points.push(high.value, subtract(high.value, ONE));
  }
  if (low !== undefined && high !== undefined) {
    const width = subtract(high.value, low.value);
    for (let parts = 2n; parts <= 256n; parts *= 2n) {
      for (let k = 1n; k < parts; k += 2n) {
        points.push(add(low.value, multiply(width, ratio(k, parts))));
      }
    }
  }
  return points;
};

/** Candidates for a variable's value: the whole number nearest zero in its range, then, for one that may be any number, its ends and points between them, then the other whole numbers in the range, nearest that one first. */
function* candidatesIn(range: Range, sort: Sort): Generator<Rational> {
  const inRange = within(range);
  const start = startOf(range);
  if (inRange(ratio(start))) {
    yield ratio(start);
  }
  if (sort === "real") {
    yield* pointsIn(range).filter(inRange);
  }
  for (let step = 1n; step < BigInt(MOST_TRIES); step += 1n) {
    for (const value of [start + step, start - step]) {
      if (inRange(ratio(value))) {
        yield ratio(value);
      }
    }
  }
}

const fix = (
  constraints: readonly Constraint[],
  name: string,
  value: Rational
) =>
  constraints.map((c) => ({
    linear: replace(c.linear, name, constant(value)),
    relation: c.relation,
  }));

/** Substitutes concrete rational `values` into every constraint's linear expression. */
export const fixAll = (
  constraints: readonly Constraint[],
  values: Values
): Constraint[] =>
  constraints.map((c) => {
    const coefficients = new Map<string, Rational>();
    let constantVal = c.linear.constant;
    for (const [name, k] of c.linear.coefficients) {
      const value = values.get(name);
      if (value === undefined) {
        coefficients.set(name, k);
      } else {
        constantVal = add(constantVal, multiply(k, value));
      }
    }
    return {
      linear: { coefficients, constant: constantVal },
      relation: c.relation,
    };
  });

/** Values that meet the constraints, one for each variable, each near zero; undefined when none do. Fails when deciding would take too long. */
export const solve = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>
): Values | undefined =>
  runWithLimit(() => {
    if (!decide(constraints, sorts)) {
      return undefined;
    }
    const values = new Map<string, Rational>();
    let left = [...constraints];
    const names = [...sorts.keys()].sort((a, b) => {
      const whole =
        Number(sorts.get(b) === "integer") - Number(sorts.get(a) === "integer");
      return whole || (a < b ? -1 : 1);
    });
    for (const name of names) {
      const sort = sorts.get(name) as Sort;
      const remaining = new Map([...sorts].filter(([n]) => !values.has(n)));
      let chosen: Rational | undefined;
      for (const value of candidatesIn(rangeOf(name, left, remaining), sort)) {
        made = 0;
        const after = fix(left, name, value);
        remaining.delete(name);
        if (decide(after, remaining)) {
          chosen = value;
          left = after;
          break;
        }
        remaining.set(name, sort);
      }
      if (chosen === undefined) {
        throw new TooHard();
      }
      values.set(name, chosen);
    }
    return values;
  });

/** Whether values of the given sorts meet every constraint. */
export const satisfiable = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>
) => runWithLimit(() => decide(constraints, sorts));

export const firstWhole = (bound: { value: Rational; strict: boolean }) =>
  bound.strict ? floor(bound.value) + 1n : ceiling(bound.value);

const lastWhole = (bound: { value: Rational; strict: boolean }) =>
  bound.strict ? ceiling(bound.value) - 1n : floor(bound.value);

function* wholesBetween(first: bigint, last: bigint): Generator<Rational> {
  for (let value = first; value <= last; value += 1n) {
    yield ratio(value);
  }
}

/** The values a variable can take in its range: every whole number in it, or the one number a range that may be any number closes on. Undefined when they are infinitely many. */
const choicesIn = (
  { high, low }: Range,
  sort: Sort
): Iterable<Rational> | undefined => {
  if (low === undefined || high === undefined) {
    return undefined;
  }
  if (sort === "integer") {
    return wholesBetween(firstWhole(low), lastWhole(high));
  }
  const closed =
    compare(low.value, high.value) === 0 && !low.strict && !high.strict;
  return closed ? [low.value] : undefined;
};

/** The values `name` can take: from its own range, or, when a real variable is equated to a bounded whole variable (such as `value/integer?`), from that whole variable's range. */
const choicesFor = (
  name: string,
  left: readonly Constraint[],
  remaining: ReadonlyMap<string, Sort>
): Iterable<Rational> | undefined => {
  const sort = remaining.get(name) ?? "real";
  const direct = choicesIn(rangeOf(name, left, remaining), sort);
  if (direct !== undefined || sort !== "real") {
    return direct;
  }
  for (const c of left) {
    if (
      c.relation !== "=" ||
      c.linear.coefficients.size !== 2 ||
      !c.linear.coefficients.has(name)
    ) {
      continue;
    }
    const entries = [...c.linear.coefficients];
    const [other, cOther] = entries.find(([n]) => n !== name) as [
      string,
      Rational,
    ];
    if (remaining.get(other) !== "integer") {
      continue;
    }
    const wholes = choicesIn(rangeOf(other, left, remaining), "integer");
    if (wholes !== undefined) {
      const cName = c.linear.coefficients.get(name) as Rational;
      return (function* () {
        for (const v of wholes) {
          yield negate(
            divide(add(multiply(cOther, v), c.linear.constant), cName)
          );
        }
      })();
    }
  }
  return undefined;
};

/** Every combination of values that the variables in `keep` take in some solution, the other variables being any values that meet the constraints with them; or the first variable of `keep` that takes infinitely many. A whole variable takes finitely many when the constraints bound it on both sides; one that may be any number, only when they fix it to one value or equate it to a bounded whole variable. */
export const enumerate = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>,
  keep: readonly string[]
): Enumerated => {
  const solutions: Values[] = [];
  let infinite: string | undefined;
  const visit = (
    left: readonly Constraint[],
    at: number,
    fixed: Map<string, Rational>,
    remaining: ReadonlyMap<string, Sort>
  ): void => {
    made = 0;
    if (infinite !== undefined || !decide(left, remaining)) {
      return;
    }
    const name = keep[at];
    if (name === undefined) {
      solutions.push(new Map(fixed));
      if (solutions.length > MOST_SOLUTIONS) {
        throw new LogicError({
          message: solverLimitMsg(
            "answers",
            MOST_SOLUTIONS.toLocaleString("en")
          ),
        });
      }
      return;
    }
    const choices = choicesFor(name, left, remaining);
    if (choices === undefined) {
      infinite = name;
      return;
    }
    const rest = new Map(remaining);
    rest.delete(name);
    for (const value of choices) {
      visit(
        fix(left, name, value),
        at + 1,
        new Map(fixed).set(name, value),
        rest
      );
      if (infinite !== undefined) {
        return;
      }
    }
  };
  runWithLimit(() => visit(constraints, 0, new Map(), sorts), false);
  return infinite === undefined ? { solutions } : { infinite };
};

const stripVar = (
  values: Values | undefined,
  name: string
): Values | undefined => {
  if (values === undefined) {
    return undefined;
  }
  const out = new Map(values);
  out.delete(name);
  return out;
};

const freshName = (sorts: ReadonlyMap<string, Sort>, base: string): string => {
  let name = base;
  let at = 0;
  while (sorts.has(name)) {
    at += 1;
    name = `${base}_${at}`;
  }
  return name;
};

const witnessAt = (ctx: LinearBoundCtx, value: Rational): Values | undefined =>
  stripVar(
    solve([...ctx.branch, varConstraint(ctx.targetName, value)], ctx.sorts),
    ctx.targetName
  );

export const intBoundConstraint = (
  name: string,
  bound: bigint,
  isLower: boolean
): Constraint => ({
  linear: isLower
    ? minus(variable(name), constant(ratio(bound)))
    : minus(constant(ratio(bound)), variable(name)),
  relation: ">=",
});

const exactIntegerBound = (
  ctx: LinearBoundCtx,
  relEnd: { value: Rational; strict: boolean },
  start: bigint,
  findMin: boolean
): BoundEnd => {
  let lo = findMin ? firstWhole(relEnd) : start;
  let hi = findMin ? start : lastWhole(relEnd);
  while (lo < hi) {
    const mid = findMin ? lo + (hi - lo) / 2n : hi - (hi - lo) / 2n;
    made = 0;
    const sat = decide(
      [...ctx.branch, intBoundConstraint(ctx.targetName, mid, !findMin)],
      ctx.sorts
    );
    if (sat === findMin) {
      hi = sat ? mid : mid - 1n;
    } else {
      lo = sat ? mid : mid + 1n;
    }
  }
  const best = ratio(findMin ? lo : hi);
  return makeBoundEnd(best, false, witnessAt(ctx, best));
};

const realEndWithWitness = (
  ctx: LinearBoundCtx,
  end: { value: Rational; strict: boolean }
): BoundEnd =>
  end.strict
    ? { strict: true, value: end.value }
    : makeBoundEnd(end.value, false, witnessAt(ctx, end.value));

const mergeEnd = <W>(
  current: BoundEnd<W> | undefined,
  next: BoundEnd<W> | undefined,
  dir: -1 | 1
): BoundEnd<W> | undefined => {
  if (current === undefined || next === undefined) {
    return undefined;
  }
  const cmp = compare(next.value, current.value) * dir;
  if (cmp > 0 || (cmp === 0 && current.strict && !next.strict)) {
    return next;
  }
  return current;
};

export const makeBoundsAcc = <W = Values>(): BoundsAcc<W> => ({
  anySat: false,
  high: undefined,
  highUnbounded: false,
  low: undefined,
  lowUnbounded: false,
});

export const mergeBoundsInto = <W = Values>(
  acc: BoundsAcc<W>,
  branchLow: BoundEnd<W> | undefined,
  branchHigh: BoundEnd<W> | undefined
): void => {
  if (!acc.anySat) {
    acc.anySat = true;
    acc.low = branchLow;
    acc.lowUnbounded = branchLow === undefined;
    acc.high = branchHigh;
    acc.highUnbounded = branchHigh === undefined;
    return;
  }
  if (branchLow === undefined) {
    acc.lowUnbounded = true;
    acc.low = undefined;
  } else if (!acc.lowUnbounded) {
    acc.low = mergeEnd(acc.low, branchLow, -1);
  }
  if (branchHigh === undefined) {
    acc.highUnbounded = true;
    acc.high = undefined;
  } else if (!acc.highUnbounded) {
    acc.high = mergeEnd(acc.high, branchHigh, 1);
  }
};

const packBounds = <W>(
  low: BoundEnd<W> | undefined,
  high: BoundEnd<W> | undefined
): Bounds<W> => ({
  ...(low === undefined ? {} : { low }),
  ...(high === undefined ? {} : { high }),
});

export const finishBounds = <W = Values>(
  acc: BoundsAcc<W>,
  mapEnd: (end: BoundEnd<W> | undefined) => BoundEnd<W> | undefined = (e) => e
): Bounds<W> | undefined =>
  acc.anySat
    ? packBounds(
        acc.lowUnbounded ? undefined : mapEnd(acc.low),
        acc.highUnbounded ? undefined : mapEnd(acc.high)
      )
    : undefined;

const collectBounds = <T, W = Values>(
  items: Iterable<T>,
  each: (item: T) =>
    | {
        readonly high?: BoundEnd<W> | undefined;
        readonly low?: BoundEnd<W> | undefined;
      }
    | undefined,
  mapEnd?: (end: BoundEnd<W> | undefined) => BoundEnd<W> | undefined
): Bounds<W> | undefined => {
  const acc = makeBoundsAcc<W>();
  for (const item of items) {
    const b = each(item);
    if (b !== undefined) {
      mergeBoundsInto(acc, b.low, b.high);
    }
  }
  return finishBounds(acc, mapEnd);
};

const isIntegralRational = (r: Rational): boolean => r.d === 1n;

const lpOptimum = (
  branch: readonly Constraint[],
  realSorts: ReadonlyMap<string, Sort>,
  targetName: string,
  isLow: boolean
): BoundEnd | undefined => {
  made = 0;
  if (!decide(branch, realSorts)) {
    return undefined;
  }
  const range = rangeOf(targetName, branch, realSorts);
  const end = isLow ? range.low : range.high;
  if (end === undefined) {
    return undefined;
  }
  return realEndWithWitness({ branch, sorts: realSorts, targetName }, end);
};

const betterBound = (
  candidate: BoundEnd,
  incumbent: BoundEnd | undefined,
  isLow: boolean
): boolean => {
  if (incumbent === undefined) {
    return true;
  }
  const cmp = compare(candidate.value, incumbent.value);
  return isLow ? cmp < 0 : cmp > 0;
};

const makeBoundEnd = (
  value: Rational,
  strict: boolean,
  witness: Values | undefined
): BoundEnd =>
  witness === undefined || strict
    ? { strict, value }
    : { strict, value, witness };

/** Exact branch-and-bound for mixed-integer linear optimization when the LP relaxation optimum is not attained by integer values. */
const fallbackMixedCandidate = (
  cur: readonly Constraint[],
  extSorts: ReadonlyMap<string, Sort>,
  targetName: string
): BoundEnd | undefined => {
  const feas = solve(cur, extSorts);
  const fVal = feas?.get(targetName);
  if (feas === undefined || fVal === undefined) {
    return undefined;
  }
  return makeBoundEnd(fVal, false, stripVar(feas, targetName));
};

const pushIntegerBranch = (
  stack: (readonly Constraint[])[],
  cur: readonly Constraint[],
  fracVar: string,
  fracVal: Rational
): void => {
  const fl = floor(fracVal);
  stack.push(
    [...cur, intBoundConstraint(fracVar, fl, false)],
    [...cur, intBoundConstraint(fracVar, fl + 1n, true)]
  );
};

const mixedBranchAndBound = (
  branch: readonly Constraint[],
  extSorts: ReadonlyMap<string, Sort>,
  targetName: string,
  isLow: boolean
): BoundEnd | undefined => {
  const realSorts = relaxSorts(extSorts);
  const intVars = [...extSorts.entries()]
    .filter(([k, s]) => k !== targetName && s === "integer")
    .map(([k]) => k);
  let incumbent = fallbackMixedCandidate(branch, extSorts, targetName);
  if (incumbent === undefined && solve(branch, extSorts) === undefined) {
    return undefined;
  }
  const stack: (readonly Constraint[])[] = [branch];
  let nodes = 0;
  while (stack.length > 0) {
    nodes += 1;
    if (nodes > MAX_BNB_NODES) {
      throw new LogicError({
        message: boundsUnsupportedMsg("MIP branch limit"),
      });
    }
    const cur = stack.pop() as readonly Constraint[];
    const lp = lpOptimum(cur, realSorts, targetName, isLow);
    if (lp === undefined || !betterBound(lp, incumbent, isLow)) {
      continue;
    }
    if (lp.witness === undefined) {
      const cand = fallbackMixedCandidate(cur, extSorts, targetName);
      if (cand !== undefined && betterBound(cand, incumbent, isLow)) {
        incumbent = cand;
      }
      continue;
    }
    const fracVar = intVars.find((name) => {
      const v = lp.witness?.get(name);
      return v !== undefined && !isIntegralRational(v);
    });
    if (fracVar === undefined) {
      incumbent = lp;
    } else {
      pushIntegerBranch(
        stack,
        cur,
        fracVar,
        lp.witness.get(fracVar) as Rational
      );
    }
  }
  return incumbent;
};

const mixedEndpoint = (
  ctx: LinearBoundCtx,
  end: { readonly strict: boolean; readonly value: Rational } | undefined,
  targetSort: Sort,
  initTarget: bigint,
  isLow: boolean
): BoundEnd | undefined => {
  if (end === undefined) {
    return undefined;
  }
  if (targetSort === "integer") {
    return exactIntegerBound(ctx, end, initTarget, isLow);
  }
  const direct = realEndWithWitness(ctx, end);
  return direct.witness !== undefined || direct.strict
    ? direct
    : mixedBranchAndBound(ctx.branch, ctx.sorts, ctx.targetName, isLow);
};

const branchLinearBounds = (
  ctx: LinearBoundCtx,
  targetSort: Sort,
  allReal: boolean
):
  | { readonly high: BoundEnd | undefined; readonly low: BoundEnd | undefined }
  | undefined => {
  made = 0;
  if (!decide(ctx.branch, ctx.sorts)) {
    return undefined;
  }
  const range = rangeOf(ctx.targetName, ctx.branch, ctx.sorts);
  if (allReal) {
    return {
      high:
        range.high === undefined
          ? undefined
          : realEndWithWitness(ctx, range.high),
      low:
        range.low === undefined
          ? undefined
          : realEndWithWitness(ctx, range.low),
    };
  }
  const init = solve(ctx.branch, ctx.sorts);
  if (init === undefined) {
    return undefined;
  }
  const t0 = (init.get(ctx.targetName) as Rational).n;
  return {
    high: mixedEndpoint(ctx, range.high, targetSort, t0, false),
    low: mixedEndpoint(ctx, range.low, targetSort, t0, true),
  };
};

/** Exact tight lower and upper bounds of a linear expression `target` over `constraints` and `sorts` (undefined when unsatisfiable). Uses exact Fourier-Motzkin projection for reals and exact binary-search Omega over integer/scaled-integer targets, returning concrete witnesses when attained. */
export const linearBoundsOf = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>,
  target: Linear
): Bounds | undefined => {
  const targetName = freshName(sorts, "__bound");
  const allTargetVarsInt = allVarsInteger(target.coefficients.keys(), sorts);
  const scaleDen = allTargetVarsInt
    ? [...target.coefficients.values(), target.constant].reduce(
        (acc, r) => lcm(acc, r.d),
        1n
      )
    : 1n;
  const scaledTarget =
    allTargetVarsInt && scaleDen > 1n ? times(target, ratio(scaleDen)) : target;
  const targetSort: Sort = allTargetVarsInt ? "integer" : "real";
  const extSorts = new Map(sorts).set(targetName, targetSort);
  const eqTarget: Constraint = {
    linear: minus(scaledTarget, variable(targetName)),
    relation: "=",
  };
  const allReal = [...extSorts.values()].every((s) => s === "real");
  const unscaleEnd = (end: BoundEnd | undefined): BoundEnd | undefined =>
    end === undefined || scaleDen === 1n
      ? end
      : makeBoundEnd(
          divide(end.value, ratio(scaleDen)),
          end.strict,
          end.witness
        );
  return runWithLimit(
    () =>
      collectBounds(
        cases([...constraints, eqTarget]),
        (branch) =>
          branchLinearBounds(
            { branch, sorts: extSorts, targetName },
            targetSort,
            allReal
          ),
        unscaleEnd
      ),
    false
  );
};

const evalRatioAt = (
  bNum: Linear,
  bDen: Linear,
  values: Values
): Rational | undefined => {
  const n = valueAt(bNum, values);
  const d = valueAt(bDen, values);
  if (n === undefined || d === undefined || isZero(d)) {
    return undefined;
  }
  return divide(n, d);
};

/** Exact Dinkelbach parametric optimization for a linear-fractional ratio `bNum / bDen` with `bDen > 0` over integer or mixed-integer linear constraints. */
const dinkelbachEnd = (
  branchConstraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>,
  bNum: Linear,
  bDen: Linear,
  findMax: boolean
): BoundEnd | undefined => {
  const init = solve(branchConstraints, sorts);
  if (init === undefined) {
    return undefined;
  }
  let witness = init;
  let lambda = evalRatioAt(bNum, bDen, witness);
  if (lambda === undefined) {
    return undefined;
  }
  for (let iter = 0; iter < MAX_DINKELBACH_STEPS; iter += 1) {
    const obj = findMax
      ? minus(bNum, times(bDen, lambda))
      : minus(times(bDen, lambda), bNum);
    const res = linearBoundsOf(branchConstraints, sorts, obj);
    if (res?.high === undefined) {
      return undefined;
    }
    if (compare(res.high.value, ZERO) <= 0) {
      return { strict: false, value: lambda, witness };
    }
    const nextWitness = res.high.witness;
    if (nextWitness === undefined) {
      return { strict: true, value: lambda };
    }
    const nextLambda = evalRatioAt(bNum, bDen, nextWitness);
    const improved =
      nextLambda !== undefined &&
      (findMax
        ? compare(nextLambda, lambda) > 0
        : compare(nextLambda, lambda) < 0);
    if (!improved || nextLambda === undefined) {
      return { strict: false, value: lambda, witness };
    }
    lambda = nextLambda;
    witness = nextWitness;
  }
  throw new LogicError({
    message: boundsUnsupportedMsg("ratio iteration limit"),
  });
};

/** Exact tight lower and upper bounds of a linear-fractional ratio `num / den` via Charnes-Cooper over continuous variables and exact Dinkelbach parametric optimization when any variable is integer-sorted. */
export const ratioBoundsOf = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>,
  num: Linear,
  den: Linear
): Bounds | undefined => {
  const signBranches: readonly [Linear, Linear][] = [
    [num, den],
    [times(num, negate(ONE)), times(den, negate(ONE))],
  ];
  if ([...sorts.values()].some((s) => s !== "real")) {
    return collectBounds(signBranches, ([bNum, bDen]) => {
      const branchConstraints: Constraint[] = [
        ...constraints,
        { linear: bDen, relation: ">" },
      ];
      return solve(branchConstraints, sorts) === undefined
        ? undefined
        : {
            high: dinkelbachEnd(branchConstraints, sorts, bNum, bDen, true),
            low: dinkelbachEnd(branchConstraints, sorts, bNum, bDen, false),
          };
    });
  }
  const sName = freshName(sorts, "__cc_s");
  const ccSorts = new Map(sorts).set(sName, "real");
  const homogenize = (lin: Linear): Linear => {
    const coefficients = new Map(lin.coefficients);
    if (!isZero(lin.constant)) {
      coefficients.set(sName, lin.constant);
    }
    return { coefficients, constant: ZERO };
  };
  const mapEnd = (end: BoundEnd | undefined): BoundEnd | undefined => {
    if (end === undefined) {
      return undefined;
    }
    const sVal = end.witness?.get(sName);
    if (end.witness === undefined || sVal === undefined || isZero(sVal)) {
      return { strict: end.strict, value: end.value };
    }
    const witness = new Map<string, Rational>();
    for (const [name, val] of end.witness) {
      if (name !== sName) {
        witness.set(name, divide(val, sVal));
      }
    }
    return makeBoundEnd(end.value, end.strict, witness);
  };
  return collectBounds(
    signBranches,
    ([bNum, bDen]) =>
      linearBoundsOf(
        [
          ...constraints.map((c) => ({
            linear: homogenize(c.linear),
            relation: c.relation,
          })),
          { linear: variable(sName), relation: ">" },
          { linear: minus(homogenize(bDen), constant(ONE)), relation: "=" },
        ],
        ccSorts,
        homogenize(bNum)
      ),
    mapEnd
  );
};

/** Finds all variables transitively coupled with `seeds` through `constraints`. */
const coupledVariables = (
  constraints: readonly Constraint[],
  seeds: readonly string[]
): Set<string> => {
  const adj = new Map<string, Set<string>>();
  for (const c of constraints) {
    const vars = [...c.linear.coefficients.keys()];
    for (const u of vars) {
      const set = adj.get(u) ?? new Set<string>();
      adj.set(u, set);
      for (const v of vars) {
        set.add(v);
      }
    }
  }
  const visited = new Set<string>(seeds);
  const queue = [...seeds];
  for (const u of queue) {
    for (const v of adj.get(u) ?? []) {
      if (!visited.has(v)) {
        visited.add(v);
        queue.push(v);
      }
    }
  }
  return visited;
};

const evalQuad1 = (a: Rational, b: Rational, c: Rational, x: Rational) =>
  add(add(multiply(a, multiply(x, x)), multiply(b, x)), c);

const evalBilin = (
  k: Rational,
  a: Rational,
  b: Rational,
  c: Rational,
  x: Rational,
  y: Rational
) =>
  add(add(add(multiply(k, multiply(x, y)), multiply(a, x)), multiply(b, y)), c);

const mergeWitnessMaps = (
  a: Values | undefined,
  b: Values | undefined
): Values | undefined => {
  if (a === undefined && b === undefined) {
    return undefined;
  }
  const merged = new Map<string, Rational>(a ?? []);
  if (b !== undefined) {
    for (const [k, v] of b) {
      if (!merged.has(k)) {
        merged.set(k, v);
      }
    }
  }
  return merged;
};

const addBoundEnd = (
  a: BoundEnd | undefined,
  b: BoundEnd | undefined
): BoundEnd | undefined =>
  a === undefined || b === undefined
    ? undefined
    : makeBoundEnd(
        add(a.value, b.value),
        a.strict || b.strict,
        mergeWitnessMaps(a.witness, b.witness)
      );

const addBounds = (
  first: Bounds | undefined,
  second: Bounds | undefined
): Bounds | undefined =>
  first === undefined || second === undefined
    ? undefined
    : packBounds(
        addBoundEnd(first.low, second.low),
        addBoundEnd(first.high, second.high)
      );

const evalBoundCandidates = <T extends { readonly strict: boolean }>(
  branch: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>,
  candidates: readonly T[],
  evalAt: (pt: T) => Rational,
  pinConstraints: (pt: T) => readonly Constraint[]
): BoundsAcc => {
  const acc = makeBoundsAcc();
  for (const pt of candidates) {
    const witness = pt.strict
      ? undefined
      : solve([...branch, ...pinConstraints(pt)], sorts);
    const end = makeBoundEnd(evalAt(pt), pt.strict, witness);
    mergeBoundsInto(acc, end, end);
  }
  return acc;
};

const univariateQuadraticBounds = (
  branch: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>,
  v: string,
  a: Rational,
  b: Rational,
  c: Rational
): Bounds | undefined => {
  const vBounds = linearBoundsOf(branch, sorts, variable(v));
  if (vBounds === undefined) {
    return undefined;
  }
  const candidates: { readonly strict: boolean; readonly x: Rational }[] = [];
  for (const end of [vBounds.low, vBounds.high]) {
    if (end !== undefined) {
      candidates.push({ strict: end.strict, x: end.value });
    }
  }
  const vertex = divide(negate(b), multiply(ratio(2n), a));
  const vertexPts =
    sorts.get(v) === "integer"
      ? [ratio(floor(vertex)), ratio(ceiling(vertex))]
      : [vertex];
  const inBounds = within(vBounds);
  for (const pt of vertexPts) {
    if (
      inBounds(pt) &&
      solve([...branch, varConstraint(v, pt)], sorts) !== undefined
    ) {
      candidates.push({ strict: false, x: pt });
    }
  }
  const acc = evalBoundCandidates(
    branch,
    sorts,
    candidates,
    ({ x }) => evalQuad1(a, b, c, x),
    ({ x }) => [varConstraint(v, x)]
  );
  if (vBounds.low === undefined || vBounds.high === undefined) {
    if (compare(a, ZERO) > 0) {
      acc.highUnbounded = true;
      acc.high = undefined;
    } else {
      acc.lowUnbounded = true;
      acc.low = undefined;
    }
  }
  return finishBounds(acc);
};

const pointSatisfies2d = (
  poly: readonly Constraint[],
  xName: string,
  yName: string,
  x: Rational,
  y: Rational
): { readonly ok: boolean; readonly strictBoundary: boolean } => {
  const vals = new Map<string, Rational>([
    [xName, x],
    [yName, y],
  ]);
  let strictBoundary = false;
  for (const c of poly) {
    const v = valueAt(c.linear, vals);
    if (v === undefined) {
      continue;
    }
    const s = compare(v, ZERO);
    if (c.relation === ">" && s === 0) {
      strictBoundary = true;
    } else if (!meetsSign(c.relation, s)) {
      return { ok: false, strictBoundary: false };
    }
  }
  return { ok: true, strictBoundary };
};

const bilinearIntegerSlice = (
  branch: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>,
  terms: BilinearTerms,
  xInt: boolean
): Bounds | undefined => {
  const sliceVar = xInt ? terms.xName : terms.yName;
  const otherVar = xInt ? terms.yName : terms.xName;
  const sBounds = linearBoundsOf(branch, sorts, variable(sliceVar));
  if (sBounds === undefined) {
    return undefined;
  }
  if (
    sBounds.low === undefined ||
    sBounds.high === undefined ||
    sBounds.high.value.n - sBounds.low.value.n > MAX_BILINEAR_INT_SLICE
  ) {
    throw new LogicError({
      message: boundsUnsupportedMsg("unbounded integer bilinear"),
    });
  }
  const acc = makeBoundsAcc();
  for (let m = sBounds.low.value.n; m <= sBounds.high.value.n; m += 1n) {
    const mr = ratio(m);
    const sliced = [...branch, varConstraint(sliceVar, mr)];
    const otherCoeff = xInt
      ? add(multiply(terms.k, mr), terms.b)
      : add(multiply(terms.k, mr), terms.a);
    const constTerm = xInt
      ? add(multiply(terms.a, mr), terms.c)
      : add(multiply(terms.b, mr), terms.c);
    const linTarget: Linear = {
      coefficients: isZero(otherCoeff)
        ? new Map()
        : new Map([[otherVar, otherCoeff]]),
      constant: constTerm,
    };
    const sub = linearBoundsOf(sliced, sorts, linTarget);
    if (sub !== undefined) {
      mergeBoundsInto(acc, sub.low, sub.high);
    }
  }
  return finishBounds(acc);
};

const collectBilinearCandidates = (
  poly: readonly Constraint[],
  lines: readonly Constraint[],
  terms: BilinearTerms
): Candidate2d[] => {
  const candidates: Candidate2d[] = [];
  const { a, b, k, xName, yName } = terms;
  const maybePush = (x: Rational, y: Rational): void => {
    const chk = pointSatisfies2d(poly, xName, yName, x, y);
    if (chk.ok) {
      candidates.push({ strict: chk.strictBoundary, x, y });
    }
  };
  for (let i = 0; i < lines.length; i += 1) {
    const li = lines[i] as Constraint;
    const a1 = li.linear.coefficients.get(xName) ?? ZERO;
    const b1 = li.linear.coefficients.get(yName) ?? ZERO;
    const c1 = li.linear.constant;
    for (let j = i + 1; j < lines.length; j += 1) {
      const lj = lines[j] as Constraint;
      const a2 = lj.linear.coefficients.get(xName) ?? ZERO;
      const b2 = lj.linear.coefficients.get(yName) ?? ZERO;
      const c2 = lj.linear.constant;
      const det = subtract(multiply(a1, b2), multiply(a2, b1));
      if (!isZero(det)) {
        maybePush(
          divide(subtract(multiply(b1, c2), multiply(b2, c1)), det),
          divide(subtract(multiply(a2, c1), multiply(a1, c2)), det)
        );
      }
    }
    if (!(isZero(a1) || isZero(b1))) {
      const denom = multiply(ratio(2n), multiply(k, a1));
      const xs = divide(
        subtract(subtract(multiply(a, b1), multiply(k, c1)), multiply(b, a1)),
        denom
      );
      maybePush(xs, divide(negate(add(multiply(a1, xs), c1)), b1));
    }
  }
  return candidates;
};

const bilinearBounds2d = (
  branch: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>,
  terms: BilinearTerms
): Bounds | undefined => {
  const { a, b, c, k, xName, yName } = terms;
  const xInt = sorts.get(xName) === "integer";
  if (xInt || sorts.get(yName) === "integer") {
    return bilinearIntegerSlice(branch, sorts, terms, xInt);
  }
  const xRange = linearBoundsOf(branch, sorts, variable(xName));
  const yRange = linearBoundsOf(branch, sorts, variable(yName));
  if (xRange === undefined || yRange === undefined) {
    return undefined;
  }
  if (
    xRange.low === undefined ||
    xRange.high === undefined ||
    yRange.low === undefined ||
    yRange.high === undefined
  ) {
    throw new LogicError({
      message: boundsUnsupportedMsg("unbounded continuous bilinear"),
    });
  }
  const poly = withoutReals(branch, relaxSorts(sorts, [xName, yName]));
  if (poly === false) {
    return undefined;
  }
  const lines = poly.filter(
    (con) =>
      con.linear.coefficients.has(xName) || con.linear.coefficients.has(yName)
  );
  const candidates = collectBilinearCandidates(poly, lines, terms);
  if (candidates.length === 0) {
    return undefined;
  }
  return finishBounds(
    evalBoundCandidates(
      branch,
      sorts,
      candidates,
      (pt) => evalBilin(k, a, b, c, pt.x, pt.y),
      (pt) => [varConstraint(xName, pt.x), varConstraint(yName, pt.y)]
    )
  );
};

const parseQuadraticTarget = (
  constraints: readonly Constraint[],
  linear: Linear,
  nonlinear: ReadonlyMap<string, Rational>
): {
  readonly hasRest: boolean;
  readonly restLinear: Linear;
  readonly terms: BilinearTerms;
} => {
  const entry = nonlinear.size === 1 ? [...nonlinear.entries()][0] : undefined;
  const factors = entry?.[0]?.split("*");
  if (entry === undefined || factors?.length !== 2) {
    throw new LogicError({
      message: boundsUnsupportedMsg("unsupported nonlinear term"),
    });
  }
  const [, k] = entry;
  const [xName, yName] = factors as [string, string];
  const coupled = coupledVariables(
    constraints,
    xName === yName ? [xName] : [xName, yName]
  );
  const restCoeffs = new Map<string, Rational>();
  for (const [name, coeff] of linear.coefficients) {
    if (name === xName || name === yName) {
      continue;
    }
    if (coupled.has(name)) {
      throw new LogicError({
        message: boundsUnsupportedMsg("coupled bilinear target"),
      });
    }
    restCoeffs.set(name, coeff);
  }
  const a = linear.coefficients.get(xName) ?? ZERO;
  const b = xName === yName ? ZERO : (linear.coefficients.get(yName) ?? ZERO);
  return {
    hasRest: restCoeffs.size > 0,
    restLinear: { coefficients: restCoeffs, constant: ZERO },
    terms: { a, b, c: linear.constant, k, xName, yName },
  };
};

/** Exact tight bounds for univariate quadratic (`a*x^2 + b*x + c`) and bilinear (`k*x*y + a*x + b*y + c`) targets, optionally plus an independent linear sum over disconnected variables (e.g. `direct + stakeA * stakeB`). */
export const quadraticBoundsOf = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>,
  linear: Linear,
  nonlinear: ReadonlyMap<string, Rational>
): Bounds | undefined => {
  const { hasRest, restLinear, terms } = parseQuadraticTarget(
    constraints,
    linear,
    nonlinear
  );
  return runWithLimit(
    () =>
      collectBounds(cases(constraints), (branch) => {
        const mainBounds =
          terms.xName === terms.yName
            ? univariateQuadraticBounds(
                branch,
                sorts,
                terms.xName,
                terms.k,
                terms.a,
                terms.c
              )
            : bilinearBounds2d(branch, sorts, terms);
        return mainBounds === undefined || !hasRest
          ? mainBounds
          : addBounds(mainBounds, linearBoundsOf(branch, sorts, restLinear));
      }),
    false
  );
};

/** Canonical [limits] message when symbolic solving or schema listing exceeds a configured bound. */
export const solverLimitMsg = (kind: string, detail: string): string =>
  `Solver limit exceeded (${kind}): ${detail}. Narrow the question.`;

/** Canonical [limits] message when a JSON number exceeds DIGITS. */
export const numberDigitsLimitMsg = (place: string, digits: number): string =>
  `The number at ${place} has more than ${digits} digits, more than a number read from text may have.`;

/** Canonical [limits] message when array/range exceeds MAX_RANGE. */
export const rangeLimitMsg = (maxRange: number, asked: number): string =>
  `array/range can make at most ${maxRange} numbers, but was asked for ${asked}.`;

/** Canonical [limits] message when graph/simplePaths exceeds path cap. */
export const graphSimplePathsLimitMsg = (maxPaths: number): string =>
  `graph/simplePaths found more than ${maxPaths} paths; lower maxHops to bound the search.`;

/** Canonical [limits] message when graph/influence exceeds path cap. */
export const graphInfluenceLimitMsg = (maxPaths: number): string =>
  `graph/influence exceeded ${maxPaths} simple paths in a cyclic graph.`;

/** Canonical [limits] message for denied sandbox permissions. */
export const sandboxPermissionMsg = (permission: string): string =>
  `Permission denied for ${permission}.`;

/** Canonical [limits] message when a sandbox resource cap is exceeded. */
export const sandboxLimitMsg = (
  kind: string,
  used: unknown,
  detail: unknown
): string => `Sandbox exceeded limit (${kind}): ${used} ${detail}.`;

/** Canonical message when the linear arithmetic solver cannot reason about an expression. */
export const solverCannotReasonMsg = (what: string): string =>
  `The solver cannot reason about ${what}: it decides sums of numbers times known numbers, comparisons of them, and equality of values.`;

/** Unified reason phrase for operations outside the linear arithmetic fragment. */
export const solverUnsupportedOpReason = (
  op: string,
  prep: string,
  subject: string
): string => `${op} ${prep} ${subject}`;

export const solverTwoUnknownsReason = (op: string): string =>
  solverUnsupportedOpReason(op, "of", "two unknowns");

export const solverRatioReason = (op: string): string =>
  solverUnsupportedOpReason(op, "of", "a ratio");

export const solverByUnknownReason = (op: string): string =>
  solverUnsupportedOpReason(op, "by", "an unknown");

export const solverListLengthReason = (name: string): string =>
  `${name} over a list whose length the solver does not know`;

export const solverUnboundFnReason = (name: string): string =>
  `${name} of a function no goal binds`;

export const solverCallReason = (what: string): string => `a call of ${what}`;

export const solverRelationGoalReason = (goal: string): string =>
  `the relation goal ${goal}`;

export const solverNoSchemaMsg = (name: string, why: string): string =>
  `?${name} is a value no goal binds, and its schema cannot stand for it: ${why}.`;

export const solverUndecidedWaitMsg = (before: string): string =>
  `It needs the value of ?${before}, which a goal the solver cannot decide gives.`;

export const solverInfiniteAnswersMsg = (
  name: string,
  shown: string,
  waiterGoal?: string,
  waiterWhy?: string
): string =>
  waiterGoal === undefined
    ? `${name} stands for infinitely many values that meet ${shown}, so they cannot each be an answer. Bound it on both sides, or ask only whether one exists, with exists or not.`
    : `${name} stands for infinitely many values that meet ${shown}, and ${waiterGoal} waits for its value. ${waiterWhy ?? ""} Bound ${name} on both sides, or bind it with a relation goal.`;

export const solverInductionGuardMsg = (
  fnName: string,
  detail: string
): string => `Induction guard rejected ${fnName}: ${detail}`;

export const solverInductionDecreaseMsg = (
  fnName: string,
  paramName: string
): string =>
  solverInductionGuardMsg(
    fnName,
    `does not strictly decrease ${paramName} on every recursive call`
  );

export const solverInductionFailedMsg = (detail: string): string =>
  `Inductive proof failed: ${detail}`;

export const proofRulesInductionFailedMsg = (
  subject: string,
  detail: string
): string => `proof/rules verification failed (${subject}): ${detail}.`;

class TooHard extends Error {}

/** The most work one question may take: constraints made while eliminating, and cases split from constraints that say "not equal". Past it, the question is refused, so that every question ends soon. */
export const MOST_CONSTRAINTS = 20_000;

export const MOST_CASES = 4096;

let made = 0;

let fresh = 0;

const MOST_TRIES = 10_000;

/** The most solutions one question may list, as a schema may list values. */
export const MOST_SOLUTIONS = 100_000;

const MAX_BNB_NODES = 256;

const MAX_DINKELBACH_STEPS = 64;

const MAX_BILINEAR_INT_SLICE = 500n;
