/**
 * Linear arithmetic Farkas and cutting-plane proof certificate construction and independent verification.
 */

import {
  type CertRelation,
  combineRelation,
  isFalseConstant,
  isValidMultiplier,
  splitHighBound,
  splitLowBound,
  tightenConstant,
} from "@/logic/certificate-kernel";
import {
  allVarsInteger,
  type Constraint,
  coefficientGcd,
  intBoundConstraint,
  relaxSorts,
  type Sort,
  scaleToWhole,
  solve,
  sortsFor,
  cases as splitCases,
} from "@/logic/solver";
import { isPlainObject } from "@/logic/terms";
import {
  floor as floorRat,
  fromRational,
  type LionNumber,
  ratio,
  toWholeBigInt,
} from "@/numbers/exact";

export interface Line {
  readonly constant: LionNumber;
  readonly relation: ">=" | ">" | "=";
  readonly sum: Readonly<Record<string, LionNumber>>;
}

export interface Step {
  readonly from: readonly (readonly [number, LionNumber])[];
  readonly tightened: boolean;
}

export interface Certificate {
  readonly constraints: readonly Line[];
  readonly kind?: "linear";
  readonly sorts?: Readonly<Record<string, Sort>>;
  readonly steps: readonly Step[];
}

export interface SplitCertificate {
  readonly bound: LionNumber;
  readonly constraints: readonly Line[];
  readonly expr: Readonly<Record<string, LionNumber>>;
  readonly high: ProofCertificate;
  readonly kind: "split";
  readonly low: ProofCertificate;
  readonly sorts?: Readonly<Record<string, Sort>>;
}

interface Whole {
  readonly coefficients: ReadonlyMap<string, bigint>;
  readonly constant: bigint;
  readonly relation: ">=" | ">" | "=";
}

interface Made extends Whole {
  readonly at: number;
}

export type ProofCertificate = Certificate | SplitCertificate;

/** The most lines a certificate may make, so that looking for one ends soon. */
const MOST_LINES = 20_000;

/** A constraint as whole numbers: multiplied by a positive whole number. */
const wholeOf = (c: Constraint): Whole => ({
  ...scaleToWhole(c.linear),
  relation: c.relation as Whole["relation"],
});

/** Lines added, each multiplied: what a step makes before tightening. */
export const combine = <W extends Whole>(
  lines: readonly W[],
  from: readonly (readonly [number, bigint])[]
): Whole => {
  const coefficients = new Map<string, bigint>();
  let constant = 0n;
  let relation: CertRelation = "=";
  for (const [at, m] of from) {
    const line = lines[at] as W;
    if (m === 0n) {
      continue;
    }
    for (const [name, k] of line.coefficients) {
      coefficients.set(name, (coefficients.get(name) ?? 0n) + m * k);
    }
    constant += m * line.constant;
    relation = combineRelation(relation, line.relation);
  }
  for (const [name, k] of [...coefficients]) {
    if (k === 0n) {
      coefficients.delete(name);
    }
  }
  return { coefficients, constant, relation };
};

/** A line over whole numbers tightened: a strict one made at least one, then divided by the greatest common divisor of its coefficients, its constant rounded down; an equation whose constant the divisor does not divide is false. Undefined for that false equation. */
export const tighten = (line: Whole): Whole | undefined => {
  const relation: CertRelation = line.relation === ">" ? ">=" : line.relation;
  const g = coefficientGcd(line.coefficients);
  if (g <= 1n) {
    return {
      coefficients: line.coefficients,
      constant: tightenConstant(line.relation, line.constant, g),
      relation,
    };
  }
  if (relation === "=" && line.constant % g !== 0n) {
    return undefined;
  }
  return {
    coefficients: new Map(
      [...line.coefficients].map(([name, k]) => [name, k / g])
    ),
    constant:
      relation === "="
        ? line.constant / g
        : tightenConstant(line.relation, line.constant, g),
    relation,
  };
};

/** Whether a line with no variables is false. */
export const isFalse = (line: Whole | undefined) => {
  if (line === undefined) {
    return true;
  }
  if (line.coefficients.size > 0) {
    return false;
  }
  return isFalseConstant(line.relation, line.constant);
};

const seedInitialLines = (
  lines: readonly Whole[],
  given: number,
  sorts: ReadonlyMap<string, Sort>,
  make: (from: (readonly [number, bigint])[]) => Made | "false"
): { readonly current: Made[] } | { readonly falseAt: number } => {
  const current: Made[] = [];
  for (let at = 0; at < given; at += 1) {
    const line = lines[at] as Whole;
    if (isFalse(line)) {
      return { falseAt: at };
    }
    const tightens =
      allVarsInteger(line.coefficients.keys(), sorts) &&
      line.coefficients.size > 0 &&
      (line.relation === ">" || tighten(line)?.constant !== line.constant);
    if (!tightens) {
      current.push({ ...line, at });
      continue;
    }
    const made = make([[at, 1n]]);
    if (made === "false") {
      return { falseAt: lines.length - 1 };
    }
    current.push(made);
  }
  return { current };
};

const lineKey = (l: Whole): string =>
  `${l.relation}|${l.constant}|${[...l.coefficients]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}:${v}`)
    .join(",")}`;

const dedupMade = (items: readonly Made[]): Made[] => {
  const seen = new Set<string>();
  const out: Made[] = [];
  for (const item of items) {
    const key = lineKey(item);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
};

const refuteWithStrategy = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>,
  pivotFirst: boolean
): Certificate | undefined => {
  if (constraints.some((c) => c.relation === "!=")) {
    return undefined;
  }
  const lines: Whole[] = constraints.map(wholeOf);
  const steps: { from: (readonly [number, bigint])[]; tightened: boolean }[] =
    [];
  const make = (from: (readonly [number, bigint])[]): Made | "false" => {
    const combined = combine(lines, from);
    const tightened = allVarsInteger(combined.coefficients.keys(), sorts)
      ? tighten(combined)
      : combined;
    steps.push({ from, tightened: tightened !== combined });
    lines.push(tightened ?? combined);
    return tightened === undefined || isFalse(tightened)
      ? "false"
      : { ...tightened, at: lines.length - 1 };
  };
  const seeded = seedInitialLines(lines, constraints.length, sorts, make);
  if ("falseAt" in seeded) {
    return finish(constraints.length, lines, steps, seeded.falseAt, sorts);
  }
  let current = dedupMade(seeded.current);
  const collectVarStats = (cur: readonly Made[]) => {
    const stats = new Map<
      string,
      {
        eq: boolean;
        lower: number;
        unit: boolean;
        unitEq: boolean;
        upper: number;
      }
    >();
    for (const l of cur) {
      for (const [n, c] of l.coefficients) {
        const s = stats.get(n) ?? {
          eq: false,
          lower: 0,
          unit: true,
          unitEq: false,
          upper: 0,
        };
        const isUnit = c === 1n || c === -1n;
        if (l.relation === "=") {
          s.eq = true;
          s.unitEq = s.unitEq || isUnit;
        }
        if (c > 0n) {
          s.lower += 1;
        } else {
          s.upper += 1;
        }
        s.unit = s.unit && isUnit;
        stats.set(n, s);
      }
    }
    return stats;
  };
  const collectImplicitEqVars = (cur: readonly Made[]): ReadonlySet<string> => {
    const implicitVars = new Set<string>();
    const geByKey = new Set<string>();
    for (const l of cur) {
      if (l.relation !== ">=") {
        continue;
      }
      const entries = [...l.coefficients].sort(([a], [b]) => (a < b ? -1 : 1));
      const posKey = `${entries.map(([k, v]) => `${k}:${v}`).join(",")}|${l.constant}`;
      const negKey = `${entries.map(([k, v]) => `${k}:${-v}`).join(",")}|${-l.constant}`;
      if (geByKey.has(negKey)) {
        for (const k of l.coefficients.keys()) {
          implicitVars.add(k);
        }
      } else {
        geByKey.add(posKey);
      }
    }
    return implicitVars;
  };
  const varRankKey = (
    n: string,
    s: {
      eq: boolean;
      lower: number;
      unit: boolean;
      unitEq: boolean;
      upper: number;
    },
    implicitVars: ReadonlySet<string>
  ): readonly [number, number, number, string] => {
    const isInt = sorts.get(n) === "integer" ? 1 : 0;
    let tier = 3;
    if (s.unitEq) {
      tier = 0;
    } else if (s.eq || implicitVars.has(n)) {
      tier = 1;
    } else if (pivotFirst) {
      tier = n.includes("#floor_") ? 3 : 2;
    } else if (s.unit || s.lower * s.upper === 0) {
      tier = 2;
    }
    const pairs = s.eq
      ? s.lower + s.upper
      : pivotFirst
        ? -(s.lower + s.upper)
        : s.lower * s.upper;
    return [isInt, tier, pairs, n];
  };
  const compareRankKey = (
    a: readonly [number, number, number, string],
    b: readonly [number, number, number, string]
  ): number =>
    a[0] - b[0] ||
    a[1] - b[1] ||
    a[2] - b[2] ||
    (a[3] < b[3] ? -1 : Number(a[3] > b[3]));
  const pickCertVar = (cur: readonly Made[]): string | undefined => {
    const stats = collectVarStats(cur);
    const implicitVars = collectImplicitEqVars(cur);
    let best: string | undefined;
    let bestKey: readonly [number, number, number, string] | undefined;
    for (const [n, s] of stats) {
      const key = varRankKey(n, s, implicitVars);
      if (bestKey === undefined || compareRankKey(key, bestKey) < 0) {
        best = n;
        bestKey = key;
      }
    }
    return best;
  };
  for (;;) {
    const name = pickCertVar(current);
    if (name === undefined) {
      return undefined;
    }
    const next = eliminate(current, name, make);
    if (next === "false") {
      return finish(constraints.length, lines, steps, lines.length - 1, sorts);
    }
    if (next === undefined || lines.length > MOST_LINES) {
      return undefined;
    }
    current = dedupMade(next);
  }
};

/** A certificate that the constraints, none of them "not equal", have no solution; undefined when elimination does not refute them. */
export const refute = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>
): Certificate | undefined =>
  refuteWithStrategy(constraints, sorts, false) ??
  refuteWithStrategy(constraints, sorts, true);

const findImplicitEquality = (
  about: readonly Made[]
): readonly [Made, Made] | undefined => {
  const geLines = about.filter((l) => l.relation === ">=");
  for (let i = 0; i < geLines.length; i += 1) {
    const a = geLines[i] as Made;
    for (let j = i + 1; j < geLines.length; j += 1) {
      const b = geLines[j] as Made;
      if (
        a.constant + b.constant === 0n &&
        a.coefficients.size === b.coefficients.size &&
        [...a.coefficients].every(([k, v]) => b.coefficients.get(k) === -v)
      ) {
        return [a, b];
      }
    }
  }
  return undefined;
};

const eliminateByEquation = (
  equation: Made,
  about: readonly Made[],
  name: string,
  make: (from: (readonly [number, bigint])[]) => Made | "false",
  out: Made[]
): Made[] | "false" => {
  const e = equation.coefficients.get(name) as bigint;
  const sign = e < 0n ? -1n : 1n;
  for (const line of about) {
    if (line === equation) {
      continue;
    }
    const k = line.coefficients.get(name) as bigint;
    const made = make([
      [line.at, e * sign],
      [equation.at, -k * sign],
    ]);
    if (made === "false") {
      return "false";
    }
    out.push(made);
  }
  return out;
};

const eliminateByImplicitEquality = (
  implicitEq: readonly [Made, Made],
  about: readonly Made[],
  name: string,
  make: (from: (readonly [number, bigint])[]) => Made | "false",
  out: Made[]
): Made[] | "false" => {
  const [rawA, rawB] = implicitEq;
  const pos = (rawA.coefficients.get(name) as bigint) > 0n ? rawA : rawB;
  const neg = pos === rawA ? rawB : rawA;
  const e = pos.coefficients.get(name) as bigint;
  for (const line of about) {
    if (line === pos || line === neg) {
      continue;
    }
    const k = line.coefficients.get(name) as bigint;
    const made =
      k > 0n
        ? make([
            [line.at, e],
            [neg.at, k],
          ])
        : make([
            [line.at, e],
            [pos.at, -k],
          ]);
    if (made === "false") {
      return "false";
    }
    out.push(made);
  }
  return out;
};

const eliminateByFourierMotzkin = (
  about: readonly Made[],
  name: string,
  make: (from: (readonly [number, bigint])[]) => Made | "false",
  out: Made[]
): Made[] | "false" => {
  const lower = about.filter((l) => (l.coefficients.get(name) as bigint) > 0n);
  const upper = about.filter((l) => (l.coefficients.get(name) as bigint) < 0n);
  for (const l of lower) {
    for (const u of upper) {
      const a = l.coefficients.get(name) as bigint;
      const b = -(u.coefficients.get(name) as bigint);
      const made = make([
        [l.at, b],
        [u.at, a],
      ]);
      if (made === "false") {
        return "false";
      }
      out.push(made);
    }
  }
  return out;
};

/** The lines without one variable, made from those with it. */
const eliminate = (
  current: readonly Made[],
  name: string,
  make: (from: (readonly [number, bigint])[]) => Made | "false"
): Made[] | "false" | undefined => {
  const out: Made[] = current.filter((l) => !l.coefficients.has(name));
  const about = current.filter((l) => l.coefficients.has(name));
  const equation = about.find((l) => l.relation === "=");
  if (equation !== undefined) {
    return eliminateByEquation(equation, about, name, make, out);
  }
  const implicitEq = findImplicitEquality(about);
  if (implicitEq !== undefined) {
    return eliminateByImplicitEquality(implicitEq, about, name, make, out);
  }
  return eliminateByFourierMotzkin(about, name, make, out);
};

/** A whole number as the Lion number it is, written exactly however large. */
const whole = (n: bigint) => fromRational(ratio(n));

/** The certificate up to the false line, with only the steps that line needs; undefined when a number in it is too large to write exactly. */
const finish = (
  given: number,
  lines: readonly Whole[],
  steps: readonly {
    from: readonly (readonly [number, bigint])[];
    tightened: boolean;
  }[],
  last: number,
  sorts: ReadonlyMap<string, Sort>
): Certificate | undefined => {
  if (last < given) {
    return written(
      lines.slice(0, given),
      [{ from: [[last, 1n]], tightened: false }],
      sorts
    );
  }
  const needed = new Set<number>();
  const visit = (at: number) => {
    if (at < given || needed.has(at)) {
      return;
    }
    needed.add(at);
    for (const [from] of steps[at - given]?.from ?? []) {
      visit(from);
    }
  };
  visit(last);
  const kept = [...needed].sort((a, b) => a - b);
  const renumber = new Map<number, number>();
  for (const [index, at] of kept.entries()) {
    renumber.set(at, given + index);
  }
  const at = (n: number) => (n < given ? n : (renumber.get(n) as number));
  return written(
    lines.slice(0, given),
    kept.map((n) => {
      const step = steps[n - given] as (typeof steps)[number];
      return {
        from: step.from.map(([f, m]) => [at(f), m] as const),
        tightened: step.tightened,
      };
    }),
    sorts
  );
};

const toWholeLine = (l: Whole): Line => ({
  constant: whole(l.constant),
  relation: l.relation,
  sum: Object.fromEntries(
    [...l.coefficients].map(([name, k]) => [name, whole(k)])
  ),
});

const serializeSorts = (
  sorts: ReadonlyMap<string, Sort>
): Readonly<Record<string, Sort>> | undefined =>
  sorts.size === 0 ? undefined : Object.fromEntries(sorts);

const written = (
  constraints: readonly Whole[],
  steps: readonly {
    from: readonly (readonly [number, bigint])[];
    tightened: boolean;
  }[],
  sorts: ReadonlyMap<string, Sort>
): Certificate | undefined => {
  const needsSorts = steps.some((s) => s.tightened);
  const sortMap = needsSorts ? serializeSorts(sorts) : undefined;
  return {
    constraints: constraints.map(toWholeLine),
    kind: "linear",
    ...(sortMap === undefined ? {} : { sorts: sortMap }),
    steps: steps.map((s) => ({
      from: s.from.map(([f, m]) => [f, whole(m)] as const),
      tightened: s.tightened,
    })),
  };
};

/** Refutes constraints using Farkas/Chvátal-Gomory elimination first, and falls back to bounded integer branch-and-bound dichotomy splits (`expr <= b` vs `expr >= b + 1`) to certify Omega dark/grey shadow integer refutations. */
export const refuteWithSplits = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>,
  depth = 0
): ProofCertificate | undefined => {
  const linear = refute(constraints, sorts);
  if (linear !== undefined) {
    return linear;
  }
  if (
    depth >= MAX_SPLIT_DEPTH ||
    constraints.some((c) => c.relation === "!=")
  ) {
    return undefined;
  }
  const intVars = [...sorts]
    .filter(([, sort]) => sort === "integer")
    .map(([name]) => name);
  if (intVars.length === 0) {
    return undefined;
  }
  const relaxed = solve(constraints, relaxSorts(sorts));
  if (relaxed === undefined) {
    return undefined;
  }
  const splitVar = intVars.find((name) => {
    const val = relaxed.get(name);
    return val !== undefined && val.d > 1n;
  });
  if (splitVar === undefined) {
    return undefined;
  }
  const bound = floorRat(
    relaxed.get(splitVar) as NonNullable<ReturnType<typeof relaxed.get>>
  );
  const low = refuteWithSplits(
    [...constraints, intBoundConstraint(splitVar, bound, false)],
    sorts,
    depth + 1
  );
  const high =
    low === undefined
      ? undefined
      : refuteWithSplits(
          [...constraints, intBoundConstraint(splitVar, bound + 1n, true)],
          sorts,
          depth + 1
        );
  if (low === undefined || high === undefined) {
    return undefined;
  }
  const sortMap = serializeSorts(sorts);
  return {
    bound: whole(bound),
    constraints: constraints.map((c) => toWholeLine(wholeOf(c))),
    expr: { [splitVar]: 1 },
    high,
    kind: "split",
    low,
    ...(sortMap === undefined ? {} : { sorts: sortMap }),
  };
};

/** Refutes each `!=`-split case of `constraints`, returning `undefined` if any case fails. */
export const refuteCases = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>
): ProofCertificate[] | undefined => {
  const certs: ProofCertificate[] = [];
  for (const each of splitCases(constraints)) {
    const cert = refuteWithSplits(each, sortsFor(each, sorts));
    if (cert === undefined) {
      return undefined;
    }
    certs.push(cert);
  }
  return certs;
};

/** A minimal valid linear certificate for a trivially false (0 > 0) contradiction. */
export const contradictionCertificate = (): Certificate => ({
  constraints: [{ constant: 0, relation: ">", sum: {} }],
  kind: "linear",
  steps: [{ from: [[0, 1]], tightened: false }],
});

const parseCoeffMap = (raw: unknown): Map<string, bigint> | undefined => {
  if (!isPlainObject(raw)) {
    return undefined;
  }
  const coeffs = new Map<string, bigint>();
  for (const [name, val] of Object.entries(raw)) {
    const k = toWholeBigInt(val);
    if (k === undefined) {
      return undefined;
    }
    if (k !== 0n) {
      coeffs.set(name, k);
    }
  }
  return coeffs;
};

const parseLine = (raw: unknown): Whole | undefined => {
  if (!isPlainObject(raw)) {
    return undefined;
  }
  const rel = raw.relation;
  if (rel !== ">=" && rel !== ">" && rel !== "=") {
    return undefined;
  }
  const c = toWholeBigInt(raw.constant);
  const coefficients = parseCoeffMap(raw.sum);
  return c === undefined || coefficients === undefined
    ? undefined
    : { coefficients, constant: c, relation: rel };
};

const sameWholeLine = (a: Whole, b: Whole): boolean => {
  if (
    a.relation !== b.relation ||
    a.constant !== b.constant ||
    a.coefficients.size !== b.coefficients.size
  ) {
    return false;
  }
  for (const [name, k] of a.coefficients) {
    if (b.coefficients.get(name) !== k) {
      return false;
    }
  }
  return true;
};

const parseLines = (raw: unknown): Whole[] | undefined => {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const lines: Whole[] = [];
  for (const item of raw) {
    const parsed = parseLine(item);
    if (parsed === undefined) {
      return undefined;
    }
    lines.push(parsed);
  }
  return lines;
};

const parseStepPair = (
  pair: unknown,
  lines: readonly Whole[]
): readonly [number, bigint] | undefined => {
  if (!Array.isArray(pair) || pair.length !== 2) {
    return undefined;
  }
  const [rawAt, rawM] = pair;
  if (
    typeof rawAt !== "number" ||
    !Number.isInteger(rawAt) ||
    rawAt < 0 ||
    rawAt >= lines.length
  ) {
    return undefined;
  }
  const line = lines[rawAt];
  const m = toWholeBigInt(rawM);
  if (
    line === undefined ||
    m === undefined ||
    !isValidMultiplier(line.relation, m)
  ) {
    return undefined;
  }
  return [rawAt, m];
};

const parseStepFrom = (
  step: unknown,
  lines: readonly Whole[]
):
  | {
      readonly from: readonly (readonly [number, bigint])[];
      readonly tightened: boolean;
    }
  | undefined => {
  if (
    typeof step !== "object" ||
    step === null ||
    !Array.isArray((step as { from?: unknown }).from) ||
    typeof (step as { tightened?: unknown }).tightened !== "boolean"
  ) {
    return undefined;
  }
  const { from, tightened } = step as { from: unknown[]; tightened: boolean };
  const parsedFrom: (readonly [number, bigint])[] = [];
  for (const pair of from) {
    const parsed = parseStepPair(pair, lines);
    if (parsed === undefined) {
      return undefined;
    }
    parsedFrom.push(parsed);
  }
  return { from: parsedFrom, tightened };
};

const parseCertSorts = (
  raw: unknown
): ReadonlyMap<string, Sort> | null | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainObject(raw)) {
    return null;
  }
  const map = new Map<string, Sort>();
  for (const [name, sort] of Object.entries(raw)) {
    if (sort !== "integer" && sort !== "real") {
      return null;
    }
    map.set(name, sort);
  }
  return map;
};

/** Whether a linear certificate proves its constraints have no solution, checked with whole numbers alone. */
export const checks = (certificate: Certificate): boolean => {
  if (
    !(isPlainObject(certificate) && Array.isArray(certificate.steps)) ||
    certificate.steps.length === 0
  ) {
    return false;
  }
  const sorts = parseCertSorts(certificate.sorts);
  const lines = parseLines(certificate.constraints);
  if (sorts === null || lines === undefined) {
    return false;
  }
  for (let at = 0; at < certificate.steps.length; at += 1) {
    const parsed = parseStepFrom(certificate.steps[at], lines);
    if (parsed === undefined) {
      return false;
    }
    const combined = combine(lines, parsed.from);
    if (
      parsed.tightened &&
      !allVarsInteger(combined.coefficients.keys(), sorts)
    ) {
      return false;
    }
    const next = parsed.tightened ? tighten(combined) : combined;
    if (next === undefined) {
      return at === certificate.steps.length - 1;
    }
    lines.push(next);
  }
  return isFalse(lines.at(-1));
};

const parseBranchLines = (
  branch: unknown,
  expectedLength: number
): Whole[] | undefined =>
  isPlainObject(branch) &&
  Array.isArray(branch.constraints) &&
  branch.constraints.length === expectedLength
    ? parseLines(branch.constraints)
    : undefined;

const checkSplitCertificate = (rec: Record<string, unknown>): boolean => {
  const bound = toWholeBigInt(rec.bound);
  const baseLines = parseLines(rec.constraints);
  const pos = parseCoeffMap(rec.expr);
  const sorts = parseCertSorts(rec.sorts);
  if (
    bound === undefined ||
    baseLines === undefined ||
    pos === undefined ||
    pos.size === 0 ||
    sorts === null ||
    !allVarsInteger(pos.keys(), sorts)
  ) {
    return false;
  }
  const lowExtra: Whole = {
    coefficients: new Map([...pos].map(([name, k]) => [name, -k])),
    constant: splitLowBound(bound),
    relation: ">=",
  };
  const highExtra: Whole = {
    coefficients: pos,
    constant: splitHighBound(bound),
    relation: ">=",
  };
  const lowLines = parseBranchLines(rec.low, baseLines.length + 1);
  const highLines = parseBranchLines(rec.high, baseLines.length + 1);
  if (lowLines === undefined || highLines === undefined) {
    return false;
  }
  const basesMatch = baseLines.every(
    (base, i) =>
      sameWholeLine(lowLines[i] as Whole, base) &&
      sameWholeLine(highLines[i] as Whole, base)
  );
  return (
    basesMatch &&
    sameWholeLine(lowLines[baseLines.length] as Whole, lowExtra) &&
    sameWholeLine(highLines[baseLines.length] as Whole, highExtra) &&
    checksProof(rec.low) &&
    checksProof(rec.high)
  );
};

/** Checks either a linear Farkas/CG certificate or an integer dichotomy split tree. */
export const checksProof = (cert: unknown): boolean => {
  if (!isPlainObject(cert)) {
    return false;
  }
  return cert.kind === "split"
    ? checkSplitCertificate(cert)
    : checks(cert as unknown as Certificate);
};

const MAX_SPLIT_DEPTH = 6;
