/**
 * Tiny Trusted De Bruijn Leaf Checkers (Primitives 1–8 of `DeBruijnKernel.lean`):
 *   1. `checkWfsCert`         — 3-valued alternating WFS derivation checker
 *   2. `checkRupCert`         — LRAT-hinted Reverse Unit Propagation SAT UNSAT
 *   3. `checkFarkasSplitCert` — Exact Q Farkas + integer-only dichotomy split
 *   4. (Primitive 4 `congruence` lives in `euf-chase.ts`)
 *   5. `checkSosCert`         — Exact Q multivariate Sum-of-Squares checker
 *   6. `checkFinInvariant`    — Non-vacuous, serial inductive safety checker
 *   7. `checkFinRanking`      — Non-vacuous, act ⊆ step well-founded ranking liveness
 *   8. `checkFinRefinement`   — Non-vacuous stuttering refinement + safety-only symmetry
 */
import {
  RAT_NEG_ONE,
  RAT_ONE,
  RAT_ZERO,
  type Rational,
  rat,
  ratAdd,
  ratCeil,
  ratCmp,
  ratEq,
  ratFloor,
  ratMul,
  ratNeg,
} from "./rational.ts";

export interface GroundRuleInstance {
  readonly head: string;
  readonly negBody: readonly string[];
  readonly posBody: readonly string[];
  readonly ruleId: string;
}
export type DerivCert =
  | { readonly tag: "baseFact"; readonly atom: string }
  | {
      readonly tag: "ruleApp";
      readonly ruleIdx: number;
      readonly posSub: readonly DerivCert[];
    };
export interface WfsCert {
  readonly baseFacts: readonly string[];
  readonly finalHi: readonly string[];
  readonly finalTree: DerivCert;
  readonly groundRules: readonly GroundRuleInstance[];
  readonly rounds: readonly {
    readonly hi: readonly string[];
    readonly witnesses: readonly {
      readonly atom: string;
      readonly tree: DerivCert;
    }[];
  }[];
  readonly universe: readonly string[];
}

export {
  checkFinInvariant,
  checkFinKInduction,
  checkFinRanking,
  checkFinRefinement,
  type FinSys,
} from "./proof-temporal.ts";

/* ── 1. Primitive 1: `derivation/wfs` ──────────────────────────────────── */

export interface LogicWorld {
  readonly baseFacts: readonly string[];
  readonly groundRules: readonly GroundRuleInstance[];
  readonly universe: readonly string[];
}

const checkHiClosed = (
  w: LogicWorld,
  lo: ReadonlySet<string>,
  hi: ReadonlySet<string>
): boolean => {
  for (const b of w.baseFacts) {
    if (!hi.has(b)) {
      return false;
    }
  }
  for (const r of w.groundRules) {
    const posOk = r.posBody.every((p) => hi.has(p));
    const negOk = r.negBody.every((n) => !lo.has(n));
    if (posOk && negOk && !hi.has(r.head)) {
      return false;
    }
  }
  return true;
};

const checkDerivUnderHi = (
  w: LogicWorld,
  baseSet: ReadonlySet<string>,
  univSet: ReadonlySet<string>,
  hi: ReadonlySet<string>,
  cert: DerivCert,
  target: string
): boolean => {
  switch (cert.tag) {
    case "baseFact":
      return cert.atom === target && univSet.has(target) && baseSet.has(target);
    case "ruleApp": {
      const r = w.groundRules[cert.ruleIdx];
      if (r === undefined || r.head !== target || !univSet.has(r.head)) {
        return false;
      }
      if (cert.posSub.length !== r.posBody.length) {
        return false;
      }
      for (let i = 0; i < r.posBody.length; i++) {
        const sub = cert.posSub[i] as DerivCert;
        const pos = r.posBody[i] as string;
        if (!checkDerivUnderHi(w, baseSet, univSet, hi, sub, pos)) {
          return false;
        }
      }
      for (const n of r.negBody) {
        if (!univSet.has(n) || hi.has(n)) {
          return false;
        }
      }
      return true;
    }
    default: {
      const _exhaustive: never = cert;
      return _exhaustive;
    }
  }
};

export const checkWfsCert = (
  w: LogicWorld,
  cert: WfsCert,
  target: string
): boolean => {
  const baseSet = new Set(w.baseFacts);
  const univSet = new Set(w.universe);
  if (!univSet.has(target)) {
    return false;
  }
  const lo = new Set<string>();
  for (const rd of cert.rounds) {
    const hiSet = new Set(rd.hi);
    if (!checkHiClosed(w, lo, hiSet)) {
      return false;
    }
    for (const witness of rd.witnesses) {
      if (
        !checkDerivUnderHi(
          w,
          baseSet,
          univSet,
          hiSet,
          witness.tree,
          witness.atom
        )
      ) {
        return false;
      }
    }
    for (const witness of rd.witnesses) {
      lo.add(witness.atom);
    }
  }
  const finalHiSet = new Set(cert.finalHi);
  if (!checkHiClosed(w, lo, finalHiSet)) {
    return false;
  }
  return checkDerivUnderHi(
    w,
    baseSet,
    univSet,
    finalHiSet,
    cert.finalTree,
    target
  );
};

/* ── 2. Primitive 2: `rup` (LRAT-Hinted SAT UNSAT) ─────────────────────── */

export interface Lit {
  readonly pos: boolean;
  readonly v: number;
}
export type Clause = readonly Lit[];
export type CNF = readonly Clause[];

export interface RupStep {
  readonly clause: Clause;
  readonly hints: readonly number[];
}

export const negLit = (l: Lit): Lit => ({ v: l.v, pos: !l.pos });
const litKey = (l: Lit): string => `${l.pos ? "+" : "-"}${l.v}`;

const replayHints = (
  clauses: readonly Clause[],
  assumed: Set<string>,
  hints: readonly number[]
): boolean => {
  if (hints.length === 0) {
    return false;
  }
  for (const idx of hints) {
    const cl = clauses[idx];
    if (cl === undefined) {
      return false;
    }
    let remaining: Lit | undefined;
    let remCount = 0;
    for (const l of cl) {
      if (!assumed.has(litKey(negLit(l)))) {
        remaining = l;
        remCount += 1;
        if (remCount > 1) {
          return false;
        }
      }
    }
    if (remCount === 0) {
      return true;
    }
    if (remaining !== undefined) {
      assumed.add(litKey(remaining));
    }
  }
  return false;
};

export const checkRupCert = (cnf: CNF, steps: readonly RupStep[]): boolean => {
  if (cnf.length === 0 || steps.length === 0) {
    return false;
  }
  const working: Clause[] = [...cnf];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i] as RupStep;
    const assumed = new Set<string>(s.clause.map((l) => litKey(negLit(l))));
    if (!replayHints(working, assumed, s.hints)) {
      return false;
    }
    working.push(s.clause);
    if (i === steps.length - 1) {
      return s.clause.length === 0;
    }
  }
  return false;
};

/* ── 3. Primitive 3: `farkas/split` (Exact Q Farkas + Integer Split) ───── */

export interface LinIneq {
  readonly coeffs: readonly Rational[];
  readonly rhs: Rational;
  /** When true, encodes strict inequality `a·x < rhs` (else `a·x <= rhs`). */
  readonly strict?: boolean;
}

const gcdBig = (a: bigint, b: bigint): bigint => {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
};

/**
 * Canonical exact domain normalization and negation for linear inequalities.
 * - Over `real`: `¬(a·x <= b)` is `-a·x < -b` (`strict: true`).
 * - Over `int`: clears rational denominators by LCM `L` so `A·x <= floor(L*b)` (or `ceil(L*b)-1`
 *   if strict), and `¬(A·x <= k)` is exact `-A·x <= -(k + 1)`.
 */
export const normalizeLinIneq = (
  ineq: LinIneq,
  domain: "real" | "int",
  negated: boolean
): LinIneq => {
  if (domain === "real") {
    if (!negated) {
      return ineq;
    }
    return {
      coeffs: ineq.coeffs.map(ratNeg),
      rhs: ratNeg(ineq.rhs),
      strict: !ineq.strict,
    };
  }
  let lcm = 1n;
  for (const c of ineq.coeffs) {
    lcm = (lcm / gcdBig(lcm, c.den)) * c.den;
  }
  const lcmRat = rat(lcm);
  const intCoeffs = ineq.coeffs.map((c) => ratMul(c, lcmRat));
  const scaledRhs = ratMul(ineq.rhs, lcmRat);
  const intBound = ineq.strict ? ratCeil(scaledRhs) - 1n : ratFloor(scaledRhs);
  if (!negated) {
    return { coeffs: intCoeffs, rhs: rat(intBound) };
  }
  return {
    coeffs: intCoeffs.map(ratNeg),
    rhs: rat(-(intBound + 1n)),
  };
};

export type FarkasSplitCert =
  | { readonly tag: "farkas"; readonly weights: readonly Rational[] }
  | {
      readonly tag: "split";
      readonly varIdx: number;
      readonly bound: bigint;
      readonly left: FarkasSplitCert;
      readonly right: FarkasSplitCert;
    }
  | {
      readonly tag: "linSplit";
      readonly coeffs: readonly bigint[];
      readonly bound: bigint;
      readonly left: FarkasSplitCert;
      readonly right: FarkasSplitCert;
    };

const checkFarkasLeaf = (
  sys: readonly LinIneq[],
  weights: readonly Rational[]
): boolean => {
  if (sys.length === 0 || weights.length !== sys.length) {
    return false;
  }
  let maxLen = 0;
  for (let i = 0; i < sys.length; i++) {
    const w = weights[i] as Rational;
    if (ratCmp(w, RAT_ZERO) < 0) {
      return false;
    }
    const ineq = sys[i] as LinIneq;
    if (ineq.coeffs.length > maxLen) {
      maxLen = ineq.coeffs.length;
    }
  }
  const acc: Rational[] = Array.from({ length: maxLen }, () => RAT_ZERO);
  let rhsAcc = RAT_ZERO;
  let usedStrict = false;
  for (let i = 0; i < sys.length; i++) {
    const w = weights[i] as Rational;
    if (ratEq(w, RAT_ZERO)) {
      continue;
    }
    const ineq = sys[i] as LinIneq;
    if (ineq.strict === true) {
      usedStrict = true;
    }
    for (let j = 0; j < ineq.coeffs.length; j++) {
      acc[j] = ratAdd(
        acc[j] as Rational,
        ratMul(w, ineq.coeffs[j] as Rational)
      );
    }
    rhsAcc = ratAdd(rhsAcc, ratMul(w, ineq.rhs));
  }
  if (!acc.every((c) => ratEq(c, RAT_ZERO))) {
    return false;
  }
  const cmp = ratCmp(rhsAcc, RAT_ZERO);
  return cmp < 0 || (usedStrict && cmp === 0);
};

const unitIneq = (varIdx: number, coeff: Rational, rhs: Rational): LinIneq => {
  const coeffs: Rational[] = Array.from({ length: varIdx + 1 }, () => RAT_ZERO);
  coeffs[varIdx] = coeff;
  return { coeffs, rhs };
};

export const checkFarkasSplitCert = (
  sys: readonly LinIneq[],
  cert: FarkasSplitCert,
  domain: "real" | "int"
): boolean => {
  if (sys.length === 0) {
    return false;
  }
  switch (cert.tag) {
    case "farkas":
      return checkFarkasLeaf(sys, cert.weights);
    case "split": {
      if (
        domain !== "int" ||
        cert.varIdx < 0 ||
        !Number.isInteger(cert.varIdx)
      ) {
        return false;
      }
      const le = unitIneq(cert.varIdx, RAT_ONE, rat(cert.bound));
      const ge = unitIneq(cert.varIdx, RAT_NEG_ONE, rat(-(cert.bound + 1n)));
      return (
        checkFarkasSplitCert([le, ...sys], cert.left, domain) &&
        checkFarkasSplitCert([ge, ...sys], cert.right, domain)
      );
    }
    case "linSplit": {
      if (
        domain !== "int" ||
        cert.coeffs.length === 0 ||
        !cert.coeffs.some((c) => c !== 0n)
      ) {
        return false;
      }
      const le: LinIneq = {
        coeffs: cert.coeffs.map((c) => rat(c)),
        rhs: rat(cert.bound),
      };
      const ge: LinIneq = {
        coeffs: cert.coeffs.map((c) => rat(-c)),
        rhs: rat(-(cert.bound + 1n)),
      };
      return (
        checkFarkasSplitCert([le, ...sys], cert.left, domain) &&
        checkFarkasSplitCert([ge, ...sys], cert.right, domain)
      );
    }
    default: {
      const _exhaustive: never = cert;
      return _exhaustive;
    }
  }
};

/* ── 4. Primitive 5: `sos` (Exact Q Multivariate Sum-of-Squares) ───────── */

export type Poly = ReadonlyMap<string, Rational>;

export const monoKey = (exps: ReadonlyMap<string, bigint | number>): string => {
  const parts: string[] = [];
  for (const [v, e] of [...exps.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0
  )) {
    const be = typeof e === "bigint" ? e : BigInt(e);
    if (be > 0n) {
      parts.push(`${v}:${be.toString()}`);
    }
  }
  return parts.join(",");
};

const POS_INT_EXP_RE = /^[1-9]\d*$/;

/** Strictly validates canonical sorted positive-integer monomial keys (rejects 0, fractional, negative, NaN, duplicates). */
export const isValidMonoKey = (key: string): boolean => {
  if (key === "") {
    return true;
  }
  let prevVar: string | undefined;
  for (const part of key.split(",")) {
    const idx = part.indexOf(":");
    if (idx <= 0 || idx !== part.lastIndexOf(":")) {
      return false;
    }
    const v = part.slice(0, idx);
    const expStr = part.slice(idx + 1);
    if (!POS_INT_EXP_RE.test(expStr)) {
      return false;
    }
    if (prevVar !== undefined && !(prevVar < v)) {
      return false;
    }
    prevVar = v;
  }
  return true;
};

export const isValidPoly = (p: Poly): boolean => {
  for (const k of p.keys()) {
    if (!isValidMonoKey(k)) {
      return false;
    }
  }
  return true;
};

const parseMono = (key: string): Map<string, bigint> => {
  const m = new Map<string, bigint>();
  if (key === "") {
    return m;
  }
  for (const part of key.split(",")) {
    const idx = part.lastIndexOf(":");
    const v = part.slice(0, idx);
    const expStr = part.slice(idx + 1);
    if (POS_INT_EXP_RE.test(expStr)) {
      const e = BigInt(expStr);
      m.set(v, (m.get(v) ?? 0n) + e);
    }
  }
  return m;
};

const mulMonoKeys = (a: string, b: string): string => {
  const ma = parseMono(a);
  for (const [v, e] of parseMono(b)) {
    ma.set(v, (ma.get(v) ?? 0n) + e);
  }
  return monoKey(ma);
};

export const polyAdd = (a: Poly, b: Poly): Map<string, Rational> => {
  const out = new Map<string, Rational>();
  for (const [k, c] of a) {
    if (!ratEq(c, RAT_ZERO)) {
      out.set(k, c);
    }
  }
  for (const [k, c] of b) {
    const next = ratAdd(out.get(k) ?? RAT_ZERO, c);
    if (ratEq(next, RAT_ZERO)) {
      out.delete(k);
    } else {
      out.set(k, next);
    }
  }
  return out;
};

export const polyScale = (s: Rational, p: Poly): Map<string, Rational> => {
  const out = new Map<string, Rational>();
  if (ratEq(s, RAT_ZERO)) {
    return out;
  }
  for (const [k, c] of p) {
    const prod = ratMul(s, c);
    if (!ratEq(prod, RAT_ZERO)) {
      out.set(k, prod);
    }
  }
  return out;
};

export const polyMul = (a: Poly, b: Poly): Map<string, Rational> => {
  const out = new Map<string, Rational>();
  for (const [ka, ca] of a) {
    for (const [kb, cb] of b) {
      const k = mulMonoKeys(ka, kb);
      const next = ratAdd(out.get(k) ?? RAT_ZERO, ratMul(ca, cb));
      if (ratEq(next, RAT_ZERO)) {
        out.delete(k);
      } else {
        out.set(k, next);
      }
    }
  }
  return out;
};

export const polyEq = (a: Poly, b: Poly): boolean =>
  polyAdd(a, polyScale(RAT_NEG_ONE, b)).size === 0;

export interface SosTerm {
  readonly coeff: Rational;
  readonly poly: Poly;
}

export const checkSosCert = (
  target: Poly,
  terms: readonly SosTerm[]
): boolean => {
  if (terms.length === 0 || !isValidPoly(target)) {
    return false;
  }
  let acc: Map<string, Rational> = new Map();
  for (const t of terms) {
    if (ratCmp(t.coeff, RAT_ZERO) < 0 || !isValidPoly(t.poly)) {
      return false;
    }
    acc = polyAdd(acc, polyScale(t.coeff, polyMul(t.poly, t.poly)));
  }
  return polyEq(target, acc);
};
