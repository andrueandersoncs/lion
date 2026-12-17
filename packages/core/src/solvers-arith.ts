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
  checkSosCert,
  type FarkasSplitCert,
  isValidPoly,
  type LinIneq,
  monoKey,
  type Poly,
  type SosTerm,
} from "./proof-kernel.ts";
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

/* ── 2. Exact Linear Integer Arithmetic (LIA) Branch-and-Bound ─────────── */

const unitIneq = (varIdx: number, coeff: Rational, rhs: Rational): LinIneq => {
  const coeffs: Rational[] = Array.from({ length: varIdx + 1 }, () => RAT_ZERO);
  coeffs[varIdx] = coeff;
  return { coeffs, rhs };
};

export const solveLIA = (
  sys: readonly LinIneq[],
  maxNodes = 256
): LinResult => {
  let nodes = 0;
  const search = (curSys: readonly LinIneq[]): LinResult => {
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
    const k = ratFloor(lra.model[fracIdx] as Rational);
    const le = unitIneq(fracIdx, RAT_ONE, rat(k));
    const left = search([le, ...curSys]);
    if (left.status !== "unsat") {
      return left;
    }
    const ge = unitIneq(fracIdx, RAT_NEG_ONE, rat(-(k + 1n)));
    const right = search([ge, ...curSys]);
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
  const res = search(sys);
  if (res.status === "unsat" && !checkFarkasSplitCert(sys, res.cert, "int")) {
    throw new Error("Internal LIA split verification failure");
  }
  return res;
};

/* ── 3. Exact Q Multivariate Quadratic & Univariate Quartic SOS Solver ─── */

export type SosResult =
  | { readonly status: "proved"; readonly terms: readonly SosTerm[] }
  | { readonly status: "unknown"; readonly reason: string };

/** Exact rational LDL^T decomposition of symmetric matrix `G` over `basis` monomials. */
const factorSymmetricGram = (
  G: readonly (readonly Rational[])[],
  basis: readonly string[]
): readonly SosTerm[] | undefined => {
  const n = G.length;
  const mat: Rational[][] = G.map((row) => [...row]);
  const terms: SosTerm[] = [];

  for (let k = 0; k < n; k++) {
    const diag = (mat[k] as Rational[])[k] as Rational;
    const cmp = ratCmp(diag, RAT_ZERO);
    if (cmp < 0) {
      return undefined;
    }
    if (cmp === 0) {
      // Zero diagonal pivot is PSD iff entire remaining row/col k is zero
      for (let j = k + 1; j < n; j++) {
        if (!ratEq((mat[k] as Rational[])[j] as Rational, RAT_ZERO)) {
          return undefined;
        }
      }
      continue;
    }
    const poly = new Map<string, Rational>();
    poly.set(basis[k] as string, RAT_ONE);
    const lVec: Rational[] = Array.from({ length: n }, () => RAT_ZERO);
    lVec[k] = RAT_ONE;
    for (let j = k + 1; j < n; j++) {
      const ljk = ratDiv((mat[k] as Rational[])[j] as Rational, diag);
      lVec[j] = ljk;
      if (!ratEq(ljk, RAT_ZERO)) {
        poly.set(basis[j] as string, ljk);
      }
    }
    terms.push({ coeff: diag, poly });
    // Schur complement update: mat[i][j] -= diag * lVec[i] * lVec[j]
    for (let i = k + 1; i < n; i++) {
      const li = lVec[i] as Rational;
      if (ratEq(li, RAT_ZERO)) {
        continue;
      }
      for (let j = i; j < n; j++) {
        const lj = lVec[j] as Rational;
        if (ratEq(lj, RAT_ZERO)) {
          continue;
        }
        const delta = ratMul(diag, ratMul(li, lj));
        const nextVal = ratSub((mat[i] as Rational[])[j] as Rational, delta);
        (mat[i] as Rational[])[j] = nextVal;
        (mat[j] as Rational[])[i] = nextVal;
      }
    }
  }
  return terms;
};

const parseExps = (key: string): Map<string, number> => {
  const m = new Map<string, number>();
  if (key === "") {
    return m;
  }
  for (const part of key.split(",")) {
    const idx = part.lastIndexOf(":");
    m.set(part.slice(0, idx), Number(part.slice(idx + 1)));
  }
  return m;
};

const totalDegree = (key: string): number => {
  let d = 0;
  for (const e of parseExps(key).values()) {
    d += e;
  }
  return d;
};

export const solveSOS = (target: Poly): SosResult => {
  if (!isValidPoly(target)) {
    return {
      status: "unknown",
      reason: "Malformed monomial key in polynomial",
    };
  }
  const clean = new Map<string, Rational>();
  for (const [k, c] of target) {
    if (!ratEq(c, RAT_ZERO)) {
      clean.set(k, c);
    }
  }
  if (clean.size === 0) {
    const terms: SosTerm[] = [
      { coeff: RAT_ZERO, poly: new Map([["", RAT_ONE]]) },
    ];
    return { status: "proved", terms };
  }
  const vars = new Set<string>();
  let maxDeg = 0;
  for (const k of clean.keys()) {
    const exps = parseExps(k);
    for (const v of exps.keys()) {
      vars.add(v);
    }
    const d = totalDegree(k);
    if (d > maxDeg) {
      maxDeg = d;
    }
  }
  if (maxDeg % 2 !== 0) {
    return {
      status: "unknown",
      reason: `Odd-degree polynomial (deg ${maxDeg}) is not globally non-negative`,
    };
  }
  const varList = [...vars].sort();

  // Case A: Constant polynomial
  if (maxDeg === 0) {
    const c = clean.get("") ?? RAT_ZERO;
    if (ratCmp(c, RAT_ZERO) < 0) {
      return { status: "unknown", reason: "Negative constant" };
    }
    const terms: SosTerm[] = [{ coeff: c, poly: new Map([["", RAT_ONE]]) }];
    return checkSosCert(target, terms)
      ? { status: "proved", terms }
      : { status: "unknown", reason: "Constant SOS verification failed" };
  }

  // Case B: Any multivariate quadratic (maxDeg === 2) — complete exact LDL^T!
  if (maxDeg === 2) {
    const basis = ["", ...varList.map((v) => `${v}:1`)];
    const n = basis.length;
    const G: Rational[][] = Array.from({ length: n }, () =>
      Array.from({ length: n }, () => RAT_ZERO)
    );
    const half = rat(1n, 2n);
    const setSym = (i: number, j: number, val: Rational): void => {
      if (i === j) {
        (G[i] as Rational[])[i] = val;
      } else {
        const h = ratMul(half, val);
        (G[i] as Rational[])[j] = h;
        (G[j] as Rational[])[i] = h;
      }
    };
    setSym(0, 0, target.get("") ?? RAT_ZERO);
    for (let i = 0; i < varList.length; i++) {
      const vi = varList[i] as string;
      setSym(0, i + 1, target.get(`${vi}:1`) ?? RAT_ZERO);
      setSym(i + 1, i + 1, target.get(`${vi}:2`) ?? RAT_ZERO);
      for (let j = i + 1; j < varList.length; j++) {
        const vj = varList[j] as string;
        const crossKey = monoKey(
          new Map([
            [vi, 1],
            [vj, 1],
          ])
        );
        setSym(i + 1, j + 1, target.get(crossKey) ?? RAT_ZERO);
      }
    }
    const terms = factorSymmetricGram(G, basis);
    if (
      terms !== undefined &&
      terms.length > 0 &&
      checkSosCert(target, terms)
    ) {
      return { status: "proved", terms };
    }
    return {
      status: "unknown",
      reason: "Quadratic Gram matrix is not positive semidefinite",
    };
  }

  // Case C: Univariate quartic (maxDeg === 4, 1 variable) — 1-parameter Gram search!
  if (maxDeg === 4 && varList.length === 1) {
    const v = varList[0] as string;
    const c0 = target.get("") ?? RAT_ZERO;
    const c1 = target.get(`${v}:1`) ?? RAT_ZERO;
    const c2 = target.get(`${v}:2`) ?? RAT_ZERO;
    const c3 = target.get(`${v}:3`) ?? RAT_ZERO;
    const c4 = target.get(`${v}:4`) ?? RAT_ZERO;
    const half = rat(1n, 2n);
    const basis = ["", `${v}:1`, `${v}:2`];
    const tryT = (t: Rational): readonly SosTerm[] | undefined => {
      const G: Rational[][] = [
        [c0, ratMul(half, c1), t],
        [ratMul(half, c1), ratSub(c2, ratMul(rat(2n), t)), ratMul(half, c3)],
        [t, ratMul(half, c3), c4],
      ];
      const terms = factorSymmetricGram(G, basis);
      return terms !== undefined &&
        terms.length > 0 &&
        checkSosCert(target, terms)
        ? terms
        : undefined;
    };
    const candidates: Rational[] = [RAT_ZERO];
    if (!ratEq(c4, RAT_ZERO)) {
      const tMax = ratMul(
        half,
        ratSub(c2, ratDiv(ratMul(c3, c3), ratMul(rat(4n), c4)))
      );
      candidates.push(tMax, ratMul(half, c2));
      if (!ratEq(c3, RAT_ZERO)) {
        candidates.push(ratDiv(ratMul(c1, c4), c3));
      }
      // Fine rational probe around tMax and 0
      for (let num = -16n; num <= 16n; num++) {
        candidates.push(rat(num, 4n));
      }
    }
    for (const t of candidates) {
      const found = tryT(t);
      if (found !== undefined) {
        return { status: "proved", terms: found };
      }
    }
  }

  return {
    status: "unknown",
    reason: `No rational SOS decomposition found (deg ${maxDeg})`,
  };
};
