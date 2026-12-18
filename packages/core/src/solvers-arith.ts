/**
 * UNTRUSTED Exact-Rational Arithmetic & Polynomial Solvers:
 *  - `solveLRA`: Exact Q Fourier-Motzkin elimination emitting verified `FarkasSplitCert`
 *  - `solveLIA`: Branch-and-bound integer dichotomy emitting verified `FarkasSplitCert`
 *  - `solveSOS`: Exact Q LDL^T Gram-matrix + quartic parameter search emitting verified `SosTerm[]`
 *
 * Every UNSAT / SOS proof is checked mechanically by `proof-kernel.ts` before return.
 */
import {
  checkFarkasSplitCert,
  type FarkasSplitCert,
  type LinIneq,
} from "./proof-kernel.ts";

export { type SosResult, solveSOS } from "./solvers-sos.ts";

import {
  RAT_NEG_ONE,
  RAT_ONE,
  RAT_ZERO,
  type Rational,
  rat,
  ratAbs,
  ratAdd,
  ratCeil,
  ratCmp,
  ratDiv,
  ratEq,
  ratFloor,
  ratIsInt,
  ratMul,
  ratNeg,
  ratSub,
  ratToString,
} from "./rational.ts";

/* ── 1. Exact Q Fourier-Motzkin Linear Real Arithmetic (LRA) ───────────── */

export type LinResult =
  | { readonly status: "sat"; readonly model: readonly Rational[] }
  | { readonly status: "unsat"; readonly cert: FarkasSplitCert }
  | { readonly status: "unknown"; readonly reason: string };

interface FmRow {
  readonly coeffs: readonly Rational[];
  readonly prov: readonly Rational[];
  readonly rhs: Rational;
  readonly strict: boolean;
}

const isZeroVec = (v: readonly Rational[]): boolean =>
  v.every((c) => ratEq(c, RAT_ZERO));

const isUnsatZeroRow = (rhs: Rational, strict: boolean): boolean => {
  const c = ratCmp(rhs, RAT_ZERO);
  return c < 0 || (strict && c === 0);
};

const normalizeRow = (
  coeffs: readonly Rational[],
  rhs: Rational,
  prov: readonly Rational[],
  strict: boolean
): FmRow => {
  let maxAbs = RAT_ZERO;
  for (const c of coeffs) {
    const a = ratAbs(c);
    if (ratCmp(a, maxAbs) > 0) {
      maxAbs = a;
    }
  }
  const absRhs = ratAbs(rhs);
  if (ratCmp(absRhs, maxAbs) > 0) {
    maxAbs = absRhs;
  }
  if (ratEq(maxAbs, RAT_ZERO)) {
    return { coeffs, rhs, prov, strict };
  }
  return {
    coeffs: coeffs.map((c) => ratDiv(c, maxAbs)),
    rhs: ratDiv(rhs, maxAbs),
    prov: prov.map((p) => ratDiv(p, maxAbs)),
    strict,
  };
};

const rowSig = (
  coeffs: readonly Rational[],
  rhs: Rational,
  strict: boolean
): string =>
  `${coeffs.map(ratToString).join(",")}${strict ? "<" : "<="}${ratToString(rhs)}`;

export const solveLRA = (
  sys: readonly LinIneq[],
  maxRows = 1500
): LinResult => {
  if (sys.length === 0) {
    return { status: "sat", model: [] };
  }
  let nVars = 0;
  for (const q of sys) {
    if (q.coeffs.length > nVars) {
      nVars = q.coeffs.length;
    }
  }
  const pad = (cs: readonly Rational[]): Rational[] =>
    Array.from({ length: nVars }, (_, i) => cs[i] ?? RAT_ZERO);

  let rows: FmRow[] = sys.map((q, idx) => {
    const prov: Rational[] = Array.from({ length: sys.length }, (_, j) =>
      j === idx ? RAT_ONE : RAT_ZERO
    );
    return {
      coeffs: pad(q.coeffs),
      rhs: q.rhs,
      prov,
      strict: q.strict === true,
    };
  });

  for (const r of rows) {
    if (isZeroVec(r.coeffs) && isUnsatZeroRow(r.rhs, r.strict)) {
      const cert: FarkasSplitCert = { tag: "farkas", weights: r.prov };
      return { status: "unsat", cert };
    }
  }

  const remainingVars = new Set<number>(
    Array.from({ length: nVars }, (_, i) => i)
  );
  const elimStack: { v: number; pos: FmRow[]; neg: FmRow[] }[] = [];

  while (remainingVars.size > 0) {
    let bestV = -1;
    let bestCost = Number.POSITIVE_INFINITY;
    for (const v of remainingVars) {
      let p = 0;
      let n = 0;
      for (const r of rows) {
        const c = r.coeffs[v] as Rational;
        const cmp = ratCmp(c, RAT_ZERO);
        if (cmp > 0) {
          p += 1;
        } else if (cmp < 0) {
          n += 1;
        }
      }
      const cost = p * n;
      if (cost < bestCost) {
        bestCost = cost;
        bestV = v;
      }
    }
    remainingVars.delete(bestV);

    const pos: FmRow[] = [];
    const neg: FmRow[] = [];
    const nextRows: FmRow[] = [];
    const seen = new Set<string>();
    for (const r of rows) {
      const c = r.coeffs[bestV] as Rational;
      const cmp = ratCmp(c, RAT_ZERO);
      if (cmp > 0) {
        pos.push(r);
      } else if (cmp < 0) {
        neg.push(r);
      } else if (!isZeroVec(r.coeffs)) {
        const sig = rowSig(r.coeffs, r.rhs, r.strict);
        if (!seen.has(sig)) {
          seen.add(sig);
          nextRows.push(r);
        }
      }
    }
    elimStack.push({ v: bestV, pos, neg });

    for (const p of pos) {
      const cp = p.coeffs[bestV] as Rational;
      for (const n of neg) {
        const cnNeg = ratNeg(n.coeffs[bestV] as Rational);
        const coeffs = p.coeffs.map((pc, j) =>
          j === bestV
            ? RAT_ZERO
            : ratAdd(ratMul(cnNeg, pc), ratMul(cp, n.coeffs[j] as Rational))
        );
        const rhs = ratAdd(ratMul(cnNeg, p.rhs), ratMul(cp, n.rhs));
        const prov = p.prov.map((pp, j) =>
          ratAdd(ratMul(cnNeg, pp), ratMul(cp, n.prov[j] as Rational))
        );
        const strict = p.strict || n.strict;
        if (isZeroVec(coeffs)) {
          if (isUnsatZeroRow(rhs, strict)) {
            const cert: FarkasSplitCert = { tag: "farkas", weights: prov };
            if (!checkFarkasSplitCert(sys, cert, "real")) {
              throw new Error("Internal LRA Farkas verification failure");
            }
            return { status: "unsat", cert };
          }
          continue;
        }
        const norm = normalizeRow(coeffs, rhs, prov, strict);
        const sig = rowSig(norm.coeffs, norm.rhs, norm.strict);
        if (!seen.has(sig)) {
          seen.add(sig);
          nextRows.push(norm);
          if (nextRows.length > maxRows) {
            return {
              status: "unknown",
              reason: `Fourier-Motzkin row limit (${maxRows}) reached`,
            };
          }
        }
      }
    }
    rows = nextRows;
  }

  const model: Rational[] = Array.from({ length: nVars }, () => RAT_ZERO);
  for (let i = elimStack.length - 1; i >= 0; i--) {
    const { v, pos, neg } = elimStack[i] as {
      v: number;
      pos: FmRow[];
      neg: FmRow[];
    };
    let lo: Rational | undefined;
    let loStrict = false;
    let hi: Rational | undefined;
    let hiStrict = false;
    const evalRest = (r: FmRow): Rational => {
      let acc = RAT_ZERO;
      for (let j = 0; j < nVars; j++) {
        if (j !== v) {
          acc = ratAdd(
            acc,
            ratMul(r.coeffs[j] as Rational, model[j] as Rational)
          );
        }
      }
      return acc;
    };
    for (const p of pos) {
      const bound = ratDiv(ratSub(p.rhs, evalRest(p)), p.coeffs[v] as Rational);
      const cmp = hi === undefined ? -1 : ratCmp(bound, hi);
      if (cmp < 0 || (cmp === 0 && p.strict)) {
        hi = bound;
        hiStrict = cmp < 0 ? p.strict : hiStrict || p.strict;
      }
    }
    for (const n of neg) {
      const bound = ratDiv(ratSub(n.rhs, evalRest(n)), n.coeffs[v] as Rational);
      const cmp = lo === undefined ? 1 : ratCmp(bound, lo);
      if (cmp > 0 || (cmp === 0 && n.strict)) {
        lo = bound;
        loStrict = cmp > 0 ? n.strict : loStrict || n.strict;
      }
    }
    if (lo !== undefined && hi !== undefined) {
      if (ratCmp(lo, hi) === 0) {
        model[v] = lo;
      } else {
        const minInt = loStrict ? ratFloor(lo) + 1n : ratCeil(lo);
        const maxInt = hiStrict ? ratCeil(hi) - 1n : ratFloor(hi);
        model[v] =
          minInt <= maxInt ? rat(minInt) : ratDiv(ratAdd(lo, hi), rat(2n));
      }
    } else if (lo !== undefined) {
      model[v] = rat(loStrict ? ratFloor(lo) + 1n : ratCeil(lo));
    } else if (hi === undefined) {
      model[v] = RAT_ZERO;
    } else {
      model[v] = rat(hiStrict ? ratCeil(hi) - 1n : ratFloor(hi));
    }
  }
  return { status: "sat", model };
};

/* ── 2. Exact Linear Integer Arithmetic (LIA) Branch-and-Bound + GCD Cuts ─ */

const unitIneq = (varIdx: number, coeff: Rational, rhs: Rational): LinIneq => {
  const coeffs: Rational[] = Array.from({ length: varIdx + 1 }, () => RAT_ZERO);
  coeffs[varIdx] = coeff;
  return { coeffs, rhs };
};

const bigGcd = (a: bigint, b: bigint): bigint => {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
};

const dotModel = (
  coeffs: readonly bigint[],
  model: readonly Rational[]
): Rational => {
  let sum = RAT_ZERO;
  for (let i = 0; i < coeffs.length; i++) {
    const ci = coeffs[i] as bigint;
    if (ci !== 0n) {
      sum = ratAdd(sum, ratMul(rat(ci), model[i] ?? RAT_ZERO));
    }
  }
  return sum;
};

const findGcdCut = (
  curSys: readonly LinIneq[],
  model: readonly Rational[],
  usedCuts: ReadonlySet<string>
):
  | {
      readonly bound: bigint;
      readonly coeffs: readonly bigint[];
      readonly key: string;
    }
  | undefined => {
  for (const ineq of curSys) {
    let lcm = 1n;
    for (const c of ineq.coeffs) {
      lcm = (lcm / (bigGcd(lcm, c.den) || 1n)) * c.den;
    }
    const intC = ineq.coeffs.map((c) => (c.num * lcm) / c.den);
    let g = 0n;
    for (const a of intC) {
      if (a !== 0n) {
        g = g === 0n ? (a < 0n ? -a : a) : bigGcd(g, a);
      }
    }
    if (g === 0n) {
      continue;
    }
    const reduced = intC.map((a) => a / g);
    const rhsDiv = ratDiv(ratMul(ineq.rhs, rat(lcm)), rat(g));
    const bound = ineq.strict ? ratCeil(rhsDiv) - 1n : ratFloor(rhsDiv);
    if (
      ratCmp(rhsDiv, rat(bound)) > 0 &&
      ratCmp(dotModel(reduced, model), rat(bound)) > 0
    ) {
      const key = `${reduced.join(",")}<=${bound}`;
      if (!usedCuts.has(key)) {
        return { bound, coeffs: reduced, key };
      }
    }
  }
  return undefined;
};

export const solveLIA = (
  sys: readonly LinIneq[],
  maxNodes = 256
): LinResult => {
  let nodes = 0;
  const search = (
    curSys: readonly LinIneq[],
    usedCuts: ReadonlySet<string>
  ): LinResult => {
    if (nodes >= maxNodes) {
      return {
        status: "unknown",
        reason: `LIA branch-and-bound node budget (${maxNodes}) reached`,
      };
    }
    nodes += 1;
    const lra = solveLRA(curSys);
    if (lra.status !== "sat") {
      return lra;
    }
    let fracIdx = -1;
    for (let i = 0; i < lra.model.length; i++) {
      if (!ratIsInt(lra.model[i] as Rational)) {
        fracIdx = i;
        break;
      }
    }
    if (fracIdx === -1) {
      return lra;
    }
    const cut = findGcdCut(curSys, lra.model, usedCuts);
    if (cut !== undefined) {
      const nextUsed = new Set(usedCuts);
      nextUsed.add(cut.key);
      const le: LinIneq = {
        coeffs: cut.coeffs.map((c) => rat(c)),
        rhs: rat(cut.bound),
      };
      const left = search([le, ...curSys], nextUsed);
      if (left.status !== "unsat") {
        return left;
      }
      const ge: LinIneq = {
        coeffs: cut.coeffs.map((c) => rat(-c)),
        rhs: rat(-(cut.bound + 1n)),
      };
      const right = search([ge, ...curSys], nextUsed);
      if (right.status !== "unsat") {
        return right;
      }
      return {
        status: "unsat",
        cert: {
          tag: "linSplit",
          coeffs: cut.coeffs,
          bound: cut.bound,
          left: left.cert,
          right: right.cert,
        },
      };
    }
    const k = ratFloor(lra.model[fracIdx] as Rational);
    const le = unitIneq(fracIdx, RAT_ONE, rat(k));
    const left = search([le, ...curSys], usedCuts);
    if (left.status !== "unsat") {
      return left;
    }
    const ge = unitIneq(fracIdx, RAT_NEG_ONE, rat(-(k + 1n)));
    const right = search([ge, ...curSys], usedCuts);
    if (right.status !== "unsat") {
      return right;
    }
    return {
      status: "unsat",
      cert: {
        tag: "split",
        varIdx: fracIdx,
        bound: k,
        left: left.cert,
        right: right.cert,
      },
    };
  };
  const res = search(sys, new Set());
  if (res.status === "unsat" && !checkFarkasSplitCert(sys, res.cert, "int")) {
    throw new Error("Internal LIA split verification failure");
  }
  return res;
};
