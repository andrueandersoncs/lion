/**
 * Exact-Q Multivariate Quadratic & Univariate Quartic Sum-of-Squares (SOS) Solver.
 * Every proved decomposition is verified mechanically by `checkSosCert` in `proof-kernel.ts`.
 */
import {
  checkSosCert,
  isValidPoly,
  monoKey,
  type Poly,
  type SosTerm,
} from "./proof-kernel.ts";
import {
  RAT_ONE,
  RAT_ZERO,
  type Rational,
  rat,
  ratCmp,
  ratDiv,
  ratEq,
  ratMul,
  ratSub,
} from "./rational.ts";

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
