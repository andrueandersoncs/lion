/**
 * Workstream W6: Global Multi-Objective Pareto Planning & Certified Exact-Q OMT
 * Selection (`S-07`, `T-09`), mapped 1:1 to `.lion/proofs/kernel-v2/ParetoPlan.lean`.
 */
import {
  checkFarkasSplitCert,
  type FarkasSplitCert,
  type LinIneq,
  RAT_NEG_ONE,
  RAT_ONE,
  RAT_ZERO,
  type Rational,
  rat,
  ratAdd,
  ratCmp,
  ratMul,
  ratNeg,
  solveLRA,
} from "@lionlang/core";

/* ── 1. Exact-Q Cost Vectors & Dominance Algebra ─────────────────────────── */

export type CostVec = readonly Rational[];
export type RatVec = readonly Rational[];
type LinSys = readonly LinIneq[];
type ObjList = readonly RatVec[];

const assertRange = (ok: boolean, msg: string): void => {
  if (!ok) {
    throw new RangeError(msg);
  }
};
const validRat = (r: Rational): boolean => r.den > 0n;
const validVec = (v: RatVec): boolean => v.every(validRat);
const validSys = (sys: LinSys): boolean =>
  sys.every((q) => validRat(q.rhs) && validVec(q.coeffs));
const checkVec = (v: RatVec, ctx: string): void =>
  assertRange(validVec(v), `${ctx}: invalid rational denominator`);
const normRat = (r: Rational): Rational => {
  assertRange(validRat(r), `invalid rational denominator ${r.den}`);
  return rat(r.num, r.den);
};
const normVec = (v: RatVec): Rational[] => v.map(normRat);
const normIneq = (q: LinIneq): LinIneq => ({
  coeffs: normVec(q.coeffs),
  rhs: normRat(q.rhs),
  ...(q.strict === undefined ? {} : { strict: q.strict }),
});
const normSys = (sys: LinSys): LinIneq[] => sys.map(normIneq);
const normFarkas = (
  c: FarkasSplitCert | undefined
): FarkasSplitCert | undefined =>
  c !== undefined && c.tag === "farkas" && validVec(c.weights)
    ? { tag: "farkas", weights: normVec(c.weights) }
    : undefined;
const zeroVec = (len: number): Rational[] =>
  Array.from({ length: len }, () => RAT_ZERO);
const padVec = (v: RatVec, len: number): Rational[] =>
  Array.from({ length: len }, (_, i) => v[i] ?? RAT_ZERO);
const maxVars = (sys: LinSys, vecs: ObjList): number =>
  vecs.reduce(
    (m, v) => Math.max(m, v.length),
    sys.reduce((m, q) => Math.max(m, q.coeffs.length), 0)
  );
const assertDim = (e: number, a: number, ctx: string): void =>
  assertRange(a === e, `${ctx}: dimension mismatch (${e} vs ${a})`);
const assertMaxIters = (n: number | undefined, ctx: string): void =>
  assertRange(
    n === undefined || (Number.isSafeInteger(n) && n > 0),
    `${ctx}: invalid maxIters ${n}`
  );
const checkPair = (u: CostVec, v: CostVec, ctx: string): boolean => {
  checkVec(u, ctx);
  checkVec(v, ctx);
  return u.length === v.length;
};

export const vecEquiv = (u: CostVec, v: CostVec): boolean =>
  checkPair(u, v, "vecEquiv") &&
  u.every((a, i) => ratCmp(a, v[i] ?? RAT_ZERO) === 0);
export const domLe = (u: CostVec, v: CostVec): boolean =>
  checkPair(u, v, "domLe") &&
  u.every((a, i) => ratCmp(a, v[i] ?? RAT_ZERO) <= 0);
export const domStrict = (u: CostVec, v: CostVec): boolean =>
  domLe(u, v) && u.some((a, i) => ratCmp(a, v[i] ?? RAT_ZERO) < 0);
export const withinBudget = (caps: CostVec, v: CostVec): boolean =>
  domLe(v, caps);

const lexCmp = (u: CostVec, v: CostVec): -1 | 0 | 1 | undefined => {
  if (!checkPair(u, v, "lexCmp")) {
    return undefined;
  }
  for (let i = 0; i < u.length; i++) {
    const cmp = ratCmp(u[i] ?? RAT_ZERO, v[i] ?? RAT_ZERO);
    if (cmp !== 0) {
      return cmp;
    }
  }
  return 0;
};

export const lexLt = (u: CostVec, v: CostVec): boolean => lexCmp(u, v) === -1;
export const lexLe = (u: CostVec, v: CostVec): boolean =>
  (lexCmp(u, v) ?? 1) <= 0;

/* ── 2. Incremental Pareto Frontier & Admissible Branch-and-Bound ────────── */

export interface ScoredPlan<P> {
  readonly cost: CostVec;
  readonly plan: P;
}
type Frontier<P> = readonly ScoredPlan<P>[];
export type BBNode<P> =
  | { readonly item: ScoredPlan<P>; readonly tag: "leaf" }
  | {
      readonly children: readonly BBNode<P>[];
      readonly lowerBound: CostVec;
      readonly tag: "branch";
    };
export interface BranchBoundResult<P> {
  readonly frontier: Frontier<P>;
  readonly prunedNodes: number;
  readonly visitedLeaves: number;
}

const checkFrontier = <P>(xs: Frontier<P>, d: number, ctx: string): void => {
  for (const q of xs) {
    assertDim(d, q.cost.length, ctx);
    checkVec(q.cost, ctx);
  }
};

export const pruneInsert = <P>(
  cand: ScoredPlan<P>,
  frontier: Frontier<P>
): ScoredPlan<P>[] => {
  checkVec(cand.cost, "pruneInsert");
  const first = frontier[0];
  if (first === undefined) {
    return [cand];
  }
  assertDim(first.cost.length, cand.cost.length, "pruneInsert");
  checkFrontier(frontier, first.cost.length, "pruneInsert");
  if (frontier.some((q) => domLe(q.cost, cand.cost))) {
    return [...frontier];
  }
  return [cand, ...frontier.filter((q) => !domStrict(cand.cost, q.cost))];
};

export const paretoFrontier = <P>(xs: Frontier<P>): ScoredPlan<P>[] =>
  xs.reduce<ScoredPlan<P>[]>((f, cand) => pruneInsert(cand, f), []);

export const canPruneNode = <P>(
  frontier: Frontier<P>,
  lb: CostVec
): boolean => {
  checkVec(lb, "canPruneNode");
  checkFrontier(frontier, lb.length, "canPruneNode");
  return frontier.some((q) => domStrict(q.cost, lb));
};

export const paretoBranchBound = <P>(root: BBNode<P>): BranchBoundResult<P> => {
  let dim: number | undefined;
  let frontier: ScoredPlan<P>[] = [];
  let prunedNodes = 0;
  let visitedLeaves = 0;
  const stack: BBNode<P>[] = [root];

  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    const cost = node.tag === "leaf" ? node.item.cost : node.lowerBound;
    dim ??= cost.length;
    assertDim(dim, cost.length, "paretoBranchBound");
    if (node.tag === "leaf") {
      visitedLeaves += 1;
      frontier = pruneInsert(node.item, frontier);
    } else if (canPruneNode(frontier, node.lowerBound)) {
      prunedNodes += 1;
    } else {
      for (let i = node.children.length - 1; i >= 0; i--) {
        const child = node.children[i];
        if (child !== undefined) {
          stack.push(child);
        }
      }
    }
  }
  return { frontier, prunedNodes, visitedLeaves };
};

/* ── 3. Budget-Constrained & Lexicographic Portfolio Selection ───────────── */

export const filterBudget = <P>(
  caps: CostVec,
  xs: Frontier<P>
): ScoredPlan<P>[] => {
  checkVec(caps, "filterBudget");
  return xs.filter((item) => {
    assertDim(caps.length, item.cost.length, "filterBudget");
    return withinBudget(caps, item.cost);
  });
};

export const lexSelect = <P>(xs: Frontier<P>): ScoredPlan<P> | undefined => {
  const first = xs[0];
  if (first === undefined) {
    return undefined;
  }
  checkVec(first.cost, "lexSelect");
  return xs.slice(1).reduce((best, cand) => {
    assertDim(first.cost.length, cand.cost.length, "lexSelect");
    return lexLt(cand.cost, best.cost) ? cand : best;
  }, first);
};

export const budgetLexSelect = <P>(
  caps: CostVec,
  xs: Frontier<P>
): ScoredPlan<P> | undefined =>
  lexSelect(filterBudget(caps, paretoFrontier(xs)));

/* ── 4. Certified Exact-Q OMT & Dominance-Cone Pareto Verification ───────── */

export const ratDot = (a: RatVec, b: RatVec): Rational => {
  checkPair(a, b, "ratDot");
  return a.reduce((s, ai, i) => {
    const bi = b[i];
    return bi && ai.num !== 0n && bi.num !== 0n ? ratAdd(s, ratMul(ai, bi)) : s;
  }, RAT_ZERO);
};
export const checkRatIneq = (x: RatVec, ineq: LinIneq): boolean => {
  assertRange(validRat(ineq.rhs), "checkRatIneq: invalid rational denominator");
  const cmp = ratCmp(ratDot(ineq.coeffs, x), ineq.rhs);
  return ineq.strict === true ? cmp < 0 : cmp <= 0;
};
export const checkRatSys = (x: RatVec, sys: LinSys): boolean => {
  checkVec(x, "checkRatSys");
  assertRange(validSys(sys), "checkRatSys: invalid rational denominator");
  return sys.every((ineq) => checkRatIneq(x, ineq));
};
export const evalMultiObj = (objs: ObjList, x: RatVec): CostVec => {
  checkVec(x, "evalMultiObj");
  return objs.map((obj) => ratDot(obj, x));
};

export const scalarizeObjs = (weights: RatVec, objs: ObjList): Rational[] => {
  assertDim(objs.length, weights.length, "scalarizeObjs");
  const [nw, no] = [normVec(weights), objs.map(normVec)];
  return Array.from({ length: maxVars([], no) }, (_, j) =>
    no.reduce(
      (s, o, i) => ratAdd(s, ratMul(nw[i] ?? RAT_ZERO, o[j] ?? RAT_ZERO)),
      RAT_ZERO
    )
  );
};

export const domConeIneqs = (
  objs: ObjList,
  refCost: CostVec,
  strictIdx: number
): LinIneq[] => {
  assertDim(objs.length, refCost.length, "domConeIneqs");
  assertRange(
    Number.isInteger(strictIdx) && strictIdx >= 0 && strictIdx < objs.length,
    `domConeIneqs: invalid strictIdx ${strictIdx}`
  );
  const nRef = normVec(refCost);
  return objs.map((coeffs, i) => ({
    coeffs: normVec(coeffs),
    rhs: nRef[i] ?? RAT_ZERO,
    strict: i === strictIdx,
  }));
};

export interface OmtCert {
  readonly dualCert: FarkasSplitCert;
  readonly optVal: Rational;
  readonly primal: RatVec;
}
export type OmtResult =
  | ({ readonly status: "optimal" } & OmtCert)
  | { readonly cert: FarkasSplitCert; readonly status: "infeasible" }
  | { readonly status: "unbounded" }
  | { readonly reason: string; readonly status: "unknown" };
export interface ParetoOmtCert {
  readonly dualCerts: readonly FarkasSplitCert[];
  readonly primal: RatVec;
  readonly refCost: CostVec;
}
export type ParetoOmtResult =
  | { readonly cert: ParetoOmtCert; readonly status: "paretoOptimal" }
  | { readonly dominatingPoint: RatVec; readonly status: "dominated" }
  | { readonly reason: string; readonly status: "infeasible" }
  | { readonly reason: string; readonly status: "unknown" };

const validOmt = (sys: LinSys, vecs: ObjList): boolean =>
  validSys(sys) && vecs.every(validVec);

export const verifyOmtCert = (
  sys: LinSys,
  obj: RatVec,
  cert: OmtCert
): boolean => {
  const dc = normFarkas(cert.dualCert);
  if (!(dc && validRat(cert.optVal) && validOmt(sys, [obj, cert.primal]))) {
    return false;
  }
  const nSys = normSys(sys);
  const [nObj, nP, nO] = [
    normVec(obj),
    normVec(cert.primal),
    normRat(cert.optVal),
  ];
  return (
    checkRatSys(nP, nSys) &&
    ratCmp(ratDot(nObj, nP), nO) === 0 &&
    checkFarkasSplitCert(
      [{ coeffs: nObj, rhs: nO, strict: true }, ...nSys],
      dc,
      "real"
    )
  );
};

const buildDual = (sys: LinSys, obj: RatVec, n: number, off: number) => {
  const m = sys.length;
  const rows: LinIneq[] = sys.map((_, i) => ({
    coeffs: [...zeroVec(off + i), RAT_NEG_ONE],
    rhs: RAT_ZERO,
  }));
  for (let j = 0; j < n; j++) {
    const cj = obj[j] ?? RAT_ZERO;
    const col = Array.from({ length: off + m }, (_, k) =>
      k < off ? RAT_ZERO : (sys[k - off]?.coeffs[j] ?? RAT_ZERO)
    );
    rows.push(
      { coeffs: col, rhs: ratNeg(cj) },
      { coeffs: col.map(ratNeg), rhs: cj }
    );
  }
  return rows;
};

const nonSatOmt = (
  r: Exclude<ReturnType<typeof solveLRA>, { readonly status: "sat" }>
): OmtResult =>
  r.status === "unsat"
    ? { cert: r.cert, status: "infeasible" }
    : { reason: r.reason, status: "unknown" };

export const solveCertifiedOMT = (
  sys: LinSys,
  obj: RatVec,
  maxIters?: number
): OmtResult => {
  assertMaxIters(maxIters, "solveCertifiedOMT");
  const [nSys, nObj] = [normSys(sys), normVec(obj)];
  const [m, n] = [nSys.length, maxVars(nSys, [nObj])];
  const emitOptimal = (primal: Rational[], weights: Rational[]): OmtResult => {
    const [optVal, dualCert] = [
      ratDot(nObj, primal),
      { tag: "farkas", weights } as const,
    ];
    if (!verifyOmtCert(nSys, nObj, { dualCert, optVal, primal })) {
      throw new Error("Internal OMT certificate verification failure");
    }
    return { dualCert, optVal, primal, status: "optimal" };
  };
  if (nObj.every((c) => c.num === 0n)) {
    const feas = solveLRA(nSys, maxIters);
    return feas.status === "sat"
      ? emitOptimal(padVec(feas.model, n), [RAT_ONE, ...zeroVec(m)])
      : nonSatOmt(feas);
  }
  if (m === 0) {
    return { status: "unbounded" };
  }
  const gap = Array.from({ length: n + m }, (_, k) =>
    k < n ? (nObj[k] ?? RAT_ZERO) : (nSys[k - n]?.rhs ?? RAT_ZERO)
  );
  const pd = solveLRA(
    [...nSys, ...buildDual(nSys, nObj, n, n), { coeffs: gap, rhs: RAT_ZERO }],
    maxIters
  );
  if (pd.status === "sat") {
    return emitOptimal(padVec(pd.model.slice(0, n), n), [
      RAT_ONE,
      ...padVec(pd.model.slice(n, n + m), m),
    ]);
  }
  const feas = solveLRA(nSys, maxIters);
  if (feas.status !== "sat") {
    return nonSatOmt(feas);
  }
  if (pd.status === "unknown") {
    return { reason: pd.reason, status: "unknown" };
  }
  const dual = solveLRA(buildDual(nSys, nObj, n, 0), maxIters);
  return dual.status === "unsat"
    ? { status: "unbounded" }
    : {
        reason:
          dual.status === "unknown"
            ? dual.reason
            : "Objective infimum is unattained on strict inequality boundary",
        status: "unknown",
      };
};

export const solveCertifiedWeightedPareto = (
  sys: LinSys,
  objs: ObjList,
  weights: RatVec,
  maxIters?: number
): OmtResult => {
  assertMaxIters(maxIters, "solveCertifiedWeightedPareto");
  assertDim(objs.length, weights.length, "solveCertifiedWeightedPareto");
  const nw = normVec(weights);
  assertRange(
    nw.every((w) => ratCmp(w, RAT_ZERO) > 0),
    "solveCertifiedWeightedPareto: weights must be > 0"
  );
  return solveCertifiedOMT(sys, scalarizeObjs(nw, objs), maxIters);
};

const coneSys = (objs: ObjList, ref: CostVec, k: number, sys: LinSys) => [
  ...domConeIneqs(objs, ref, k),
  ...sys,
];

export const verifyParetoOmtCert = (
  sys: LinSys,
  objs: ObjList,
  cert: ParetoOmtCert
): boolean => {
  if (
    cert.refCost.length !== objs.length ||
    cert.dualCerts.length !== objs.length ||
    !validOmt(sys, [cert.primal, cert.refCost]) ||
    !objs.every(validVec)
  ) {
    return false;
  }
  const nSys = normSys(sys);
  const nObjs = objs.map(normVec);
  const nP = normVec(cert.primal);
  if (!checkRatSys(nP, nSys)) {
    return false;
  }
  const ref = evalMultiObj(nObjs, nP);
  return (
    vecEquiv(normVec(cert.refCost), ref) &&
    nObjs.every((_, k) => {
      const dc = normFarkas(cert.dualCerts[k]);
      return (
        dc !== undefined &&
        checkFarkasSplitCert(coneSys(nObjs, ref, k, nSys), dc, "real")
      );
    })
  );
};

export const certifyParetoOMT = (
  sys: LinSys,
  objs: ObjList,
  primal: RatVec,
  maxIters?: number
): ParetoOmtResult => {
  assertMaxIters(maxIters, "certifyParetoOMT");
  const nSys = normSys(sys);
  const [nObjs, nP] = [objs.map(normVec), normVec(primal)];
  if (!checkRatSys(nP, nSys)) {
    return { reason: "Candidate primal is infeasible", status: "infeasible" };
  }
  const n = Math.max(nP.length, maxVars(nSys, nObjs));
  const refCost = evalMultiObj(nObjs, nP);
  const dualCerts: FarkasSplitCert[] = [];
  for (let k = 0; k < nObjs.length; k++) {
    const res = solveLRA(coneSys(nObjs, refCost, k, nSys), maxIters);
    if (res.status === "sat") {
      const dom = padVec(res.model, n);
      const ok =
        checkRatSys(dom, nSys) && domStrict(evalMultiObj(nObjs, dom), refCost);
      if (!ok) {
        throw new Error("Internal Pareto counterexample verification failure");
      }
      return { dominatingPoint: dom, status: "dominated" };
    }
    if (res.status === "unknown") {
      return { reason: res.reason, status: "unknown" };
    }
    dualCerts.push(res.cert);
  }
  const cert: ParetoOmtCert = { dualCerts, primal: nP, refCost };
  if (!verifyParetoOmtCert(nSys, nObjs, cert)) {
    throw new Error("Internal Pareto OMT certificate verification failure");
  }
  return { cert, status: "paretoOptimal" };
};
