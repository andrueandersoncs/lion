import { describe, expect, it } from "@effect/vitest";
import {
  checkFarkasSplitCert,
  type FarkasSplitCert,
  type LinIneq,
  RAT_NEG_ONE,
  RAT_ONE,
  RAT_ZERO,
  type Rational,
  rat,
  ratCmp,
  ratMul,
  ratSub,
} from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import {
  type BBNode,
  budgetLexSelect,
  type CostVec,
  canPruneNode,
  certifyParetoOMT,
  checkRatIneq,
  checkRatSys,
  domConeIneqs,
  domLe,
  domStrict,
  evalMultiObj,
  filterBudget,
  lexLe,
  lexLt,
  lexSelect,
  paretoBranchBound,
  paretoFrontier,
  pruneInsert,
  ratDot,
  type ScoredPlan,
  scalarizeObjs,
  solveCertifiedOMT,
  solveCertifiedWeightedPareto,
  vecEquiv,
  verifyOmtCert,
  verifyParetoOmtCert,
  withinBudget,
} from "../pareto-planner.ts";

const intRange = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ maximum, minimum }));
const ratArb = (minNum: number, maxNum: number, maxDen = 6) =>
  Arbitrary.map(
    Arbitrary.schema(
      Schema.Struct({ den: intRange(1, maxDen), num: intRange(minNum, maxNum) })
    ),
    ({ den, num }) => rat(BigInt(num), BigInt(den))
  );
const costVecArb = (dim: number, lo = -15, hi = 15, maxDen = 4) =>
  Arbitrary.array(ratArb(lo, hi, maxDen), { maxLength: dim, minLength: dim });
const vecsArb = (
  dim: number,
  maxLength: number,
  minLength = 0,
  lo = -15,
  hi = 15
) => Arbitrary.array(costVecArb(dim, lo, hi), { maxLength, minLength });

const q = (n: number, d = 1): Rational => rat(BigInt(n), BigInt(d));
const toR = (v: number | Rational): Rational =>
  typeof v === "number" ? q(v) : v;
const vec = (...ns: (number | Rational)[]): CostVec => ns.map(toR);
const ineq = (
  cs: readonly (number | Rational)[],
  rhs: number | Rational,
  strict?: boolean
): LinIneq => ({
  coeffs: cs.map(toR),
  rhs: toR(rhs),
  ...(strict === undefined ? {} : { strict }),
});
const fk = (weights: readonly Rational[]): FarkasSplitCert => ({
  tag: "farkas",
  weights,
});
const box = (lx: number, ux: number, ly: number, uy: number): LinIneq[] => [
  ineq([-1, 0], -lx),
  ineq([1, 0], ux),
  ineq([0, -1], -ly),
  ineq([0, 1], uy),
];
const nonneg = (n: number): LinIneq[] =>
  Array.from({ length: n }, (_, i) =>
    ineq(
      Array.from({ length: n }, (_v, j) => (i === j ? -1 : 0)),
      0
    )
  );
const minVec = (a: CostVec, b: CostVec): CostVec =>
  a.map((x, i) => (ratCmp(x, b[i] ?? x) <= 0 ? x : (b[i] ?? x)));
const allLeaves = <T>(node: BBNode<T>): ScoredPlan<T>[] =>
  node.tag === "leaf" ? [node.item] : node.children.flatMap(allLeaves);
const leaf = <T>(plan: T, cost: CostVec): BBNode<T> => ({
  item: { cost, plan },
  tag: "leaf",
});
const branch = <T>(
  lowerBound: CostVec,
  children: readonly BBNode<T>[]
): BBNode<T> => ({
  children,
  lowerBound,
  tag: "branch",
});

const assertFrontierInv = <T>(
  frontier: readonly ScoredPlan<T>[],
  seen: readonly ScoredPlan<T>[]
): void => {
  expect(
    frontier.every(
      (p) => seen.includes(p) && !seen.some((x) => domStrict(x.cost, p.cost))
    )
  ).toBe(true);
  expect(seen.every((x) => frontier.some((p) => domLe(p.cost, x.cost)))).toBe(
    true
  );
  expect(
    frontier.every((a, i) =>
      frontier.every(
        (b, j) => i >= j || !(domLe(a.cost, b.cost) || domLe(b.cost, a.cost))
      )
    )
  ).toBe(true);
  expect(seen.length === 0 || frontier.length > 0).toBe(true);
};

const assertSameCostSet = <T>(
  a: readonly ScoredPlan<T>[],
  b: readonly ScoredPlan<T>[]
): void => {
  expect(a.length).toBe(b.length);
  expect(a.every((p) => b.some((r) => vecEquiv(p.cost, r.cost)))).toBe(true);
  expect(b.every((r) => a.some((p) => vecEquiv(p.cost, r.cost)))).toBe(true);
};
const assertOptimal = (
  sys: readonly LinIneq[],
  obj: CostVec,
  expectedOpt?: Rational
) => {
  const res = solveCertifiedOMT(sys, obj);
  if (res.status !== "optimal") {
    expect.fail(`Expected optimal, got ${res.status}`);
  }
  expect(verifyOmtCert(sys, obj, res)).toBe(true);
  if (expectedOpt !== undefined) {
    expect(ratCmp(res.optVal, expectedOpt)).toBe(0);
  }
  return res;
};
const assertParetoOpt = (
  sys: readonly LinIneq[],
  objs: readonly CostVec[],
  primal: CostVec
) => {
  const res = certifyParetoOMT(sys, objs, primal);
  if (res.status !== "paretoOptimal") {
    expect.fail(`Expected paretoOptimal, got ${res.status}`);
  }
  expect(verifyParetoOmtCert(sys, objs, res.cert)).toBe(true);
  return res.cert;
};
const buildAdmissibleTree = (
  costs: readonly CostVec[],
  slacks: readonly CostVec[],
  startIdx: number
): { readonly lb: CostVec; readonly node: BBNode<number> } => {
  if (costs.length === 1) {
    const cost = costs[0] ?? [];
    return { lb: cost, node: leaf(startIdx, cost) };
  }
  const mid = Math.ceil(costs.length / 2);
  const left = buildAdmissibleTree(costs.slice(0, mid), slacks, startIdx);
  const right = buildAdmissibleTree(costs.slice(mid), slacks, startIdx + mid);
  const tightLb = minVec(left.lb, right.lb);
  const slack = slacks[startIdx % slacks.length];
  const lb = slack
    ? tightLb.map((v, i) => ratSub(v, slack[i] ?? RAT_ZERO))
    : tightLb;
  return { lb, node: branch(lb, [left.node, right.node]) };
};

describe("W6 Pareto Planning & Certified Exact-Q OMT Selection", () => {
  it.prop(
    "satisfies partial order, strict dominance, lex totality, and budget downward closure",
    {
      caps: costVecArb(3),
      u: costVecArb(3),
      v: costVecArb(3),
      w: costVecArb(3),
    },
    ({ caps, u, v, w }) => {
      expect(vecEquiv(u, u)).toBe(true);
      expect(vecEquiv(u, v)).toBe(vecEquiv(v, u));
      expect(domLe(u, u)).toBe(true);
      expect(domStrict(u, u)).toBe(false);
      expect(domLe(u, v) && domLe(v, u)).toBe(vecEquiv(u, v));
      expect(domLe(u, v)).toBe(domStrict(u, v) || vecEquiv(u, v));
      expect(!(domLe(u, v) && domLe(v, w)) || domLe(u, w)).toBe(true);
      expect(!domStrict(u, v) || (!domStrict(v, u) && lexLt(u, v))).toBe(true);
      expect(lexLe(u, v) || lexLe(v, u)).toBe(true);
      expect(lexLe(u, u)).toBe(true);
      expect(!(lexLe(u, v) && lexLe(v, w)) || lexLe(u, w)).toBe(true);
      expect(
        !(domLe(u, v) && withinBudget(caps, v)) || withinBudget(caps, u)
      ).toBe(true);
    },
    { arbitrary: { runs: 80 } }
  );

  it.prop(
    "computes sound, complete, strict-antichain Pareto frontier over random 2D/3D plans",
    { c2: vecsArb(2, 20), c3: vecsArb(3, 20) },
    ({ c2, c3 }) => {
      for (const costs of [c2, c3]) {
        const xs = costs.map((cost, plan) => ({ cost, plan }));
        assertFrontierInv(paretoFrontier(xs), xs);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "paretoBranchBound matches flat paretoFrontier on random admissible trees",
    { costs: vecsArb(3, 18, 1), slacks: vecsArb(3, 6, 1, 0, 3) },
    ({ costs, slacks }) => {
      const { node } = buildAdmissibleTree(costs, slacks, 0);
      const leaves = allLeaves(node);
      const bb = paretoBranchBound(node);
      assertFrontierInv(bb.frontier, leaves);
      assertSameCostSet(bb.frontier, paretoFrontier(leaves));
      expect(bb.visitedLeaves).toBeLessThanOrEqual(leaves.length);
      expect(bb.prunedNodes).toBeGreaterThanOrEqual(0);
    },
    { arbitrary: { runs: 60 } }
  );

  it("prunes dominated subtrees at scale (512 leaves, 4D exact-Q) with exact frontier parity", () => {
    let nextId = 0;
    const branches = Array.from({ length: 16 }, (_, b) => {
      const leaves = Array.from({ length: 32 }, (_v, k) => {
        const base = b === 0 ? 1 : 20 + b * 3;
        const c =
          b === 1
            ? [1, 100 - k, 2 + k, 1]
            : [base + k, base + (31 - k), base + (k % 5), base + 2];
        return leaf(
          nextId++,
          c.map((n) => q(n, 3))
        );
      });
      return branch(
        leaves
          .flatMap(allLeaves)
          .map((x) => x.cost)
          .reduce(minVec),
        leaves
      );
    });
    const root = branch(
      branches
        .map((br) => (br.tag === "branch" ? br.lowerBound : br.item.cost))
        .reduce(minVec),
      branches
    );
    const leaves = allLeaves(root);
    const bb = paretoBranchBound(root);
    expect(leaves.length).toBe(512);
    expect(bb.prunedNodes).toBeGreaterThanOrEqual(10);
    expect(bb.visitedLeaves).toBeLessThan(leaves.length);
    assertFrontierInv(bb.frontier, leaves);
    assertSameCostSet(bb.frontier, paretoFrontier(leaves));
  });

  it.prop(
    "commutes filterBudget with paretoFrontier and proves budgetLexSelect optimality",
    { caps: costVecArb(3, -5, 15), costs: vecsArb(3, 20, 0, -10, 15) },
    ({ caps, costs }) => {
      const xs = costs.map((cost, plan) => ({ cost, plan }));
      const feasible = filterBudget(caps, xs);
      const frontThenBud = filterBudget(caps, paretoFrontier(xs));
      assertFrontierInv(frontThenBud, feasible);
      assertSameCostSet(frontThenBud, paretoFrontier(feasible));
      const w = budgetLexSelect(caps, xs);
      expect(w !== undefined).toBe(feasible.length > 0);
      if (w) {
        expect(xs).toContain(w);
        expect(withinBudget(caps, w.cost)).toBe(true);
        expect(xs.some((c) => domStrict(c.cost, w.cost))).toBe(false);
        expect(feasible.every((c) => lexLe(w.cost, c.cost))).toBe(true);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "certifies exact optimum or Farkas infeasibility on random bounded 2-var rational polytopes",
    {
      cuts: costVecArb(4, -3, 3, 3),
      lx: Arbitrary.schema(intRange(-4, 2)),
      ly: Arbitrary.schema(intRange(-4, 2)),
      obj: costVecArb(2, -5, 5, 3),
      rhs: costVecArb(2, -4, 8, 2),
      ux: Arbitrary.schema(intRange(-1, 5)),
      uy: Arbitrary.schema(intRange(-1, 5)),
    },
    ({ cuts, lx, ly, obj, rhs, ux, uy }) => {
      const sys = [
        ...box(lx, ux, ly, uy),
        ineq([cuts[0] ?? RAT_ZERO, cuts[1] ?? RAT_ZERO], rhs[0] ?? RAT_ZERO),
        ineq([cuts[2] ?? RAT_ZERO, cuts[3] ?? RAT_ZERO], rhs[1] ?? RAT_ZERO),
      ];
      const res = solveCertifiedOMT(sys, obj);
      expect(res.status === "optimal" || res.status === "infeasible").toBe(
        true
      );
      const pts: CostVec[] = [];
      for (let ix = lx; ix <= ux; ix++) {
        for (let iy = ly; iy <= uy; iy++) {
          pts.push(vec(ix, iy));
        }
      }
      if (res.status === "optimal") {
        expect(verifyOmtCert(sys, obj, res)).toBe(true);
        for (const pt of pts) {
          if (checkRatSys(pt, sys)) {
            expect(ratCmp(res.optVal, ratDot(obj, pt))).toBeLessThanOrEqual(0);
          }
        }
      } else if (res.status === "infeasible") {
        expect(checkFarkasSplitCert(sys, res.cert, "real")).toBe(true);
        expect(pts.some((pt) => checkRatSys(pt, sys))).toBe(false);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "certifies every positive-weight scalarized OMT solution via weight-free dominance cones",
    { cutRhs: Arbitrary.schema(intRange(1, 6)), w: costVecArb(2, 1, 8, 4) },
    ({ cutRhs, w }) => {
      const sys = [
        ...box(0, 10, 0, 10),
        ineq([-2, -1], -cutRhs),
        ineq([-1, -3], -cutRhs),
      ];
      const objs = [vec(1, 0), vec(0, 1)];
      const wRes = solveCertifiedWeightedPareto(sys, objs, w);
      expect(wRes.status).toBe("optimal");
      if (wRes.status === "optimal") {
        expect(verifyOmtCert(sys, scalarizeObjs(w, objs), wRes)).toBe(true);
        assertParetoOpt(sys, objs, wRes.primal);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it("handles 4-var fractional OMT, equality constraints, short/long objs, unbounded, and strict boundaries", () => {
    const fracSys = [
      ...nonneg(4),
      ineq([-3, -2, 0, 0], -5),
      ineq([0, -1, -4, 0], -7),
      ineq([0, 0, -1, -2], -3),
    ];
    assertOptimal(fracSys, [q(2, 3), q(5, 7), q(1, 2), q(4, 5)]);
    const objs3 = [
      [q(2, 3), q(5, 7), RAT_ZERO, RAT_ZERO],
      [RAT_ZERO, RAT_ZERO, q(1, 2), q(4, 5)],
      [q(1, 3), RAT_ZERO, RAT_ZERO, q(1, 5)],
    ];
    const wRes = solveCertifiedWeightedPareto(fracSys, objs3, [
      q(1),
      q(2),
      q(1, 2),
    ]);
    expect(wRes.status).toBe("optimal");
    if (wRes.status === "optimal") {
      assertParetoOpt(fracSys, objs3, wRes.primal);
    }
    assertOptimal(
      [...nonneg(2), ineq([1, 1], 3), ineq([-1, -1], -3)],
      vec(2, 5),
      q(6)
    );
    assertOptimal([ineq([-1, 0], -2), ineq([0, -1], -3)], vec(1), q(2));
    assertOptimal([], vec(0), RAT_ZERO);
    assertOptimal([ineq([-1], -1), ineq([1], 5, true)], vec(1), RAT_ONE);
    for (const [s, o] of [
      [[ineq([-1], 0)], vec(1, 1)],
      [[ineq([-1], 0)], vec(-1)],
      [[], vec(1)],
    ] as const) {
      expect(solveCertifiedOMT(s, o)).toEqual({ status: "unbounded" });
    }
    expect(solveCertifiedOMT([ineq([-1], 0, true)], vec(1)).status).toBe(
      "unknown"
    );
  });

  it.prop(
    "Control 1: non-convex B=(6,6) stays in paretoFrontier yet EVERY positive weight misses B",
    { w: costVecArb(2, 1, 50, 10) },
    ({ w }) => {
      const [ptA, ptB, ptC] = [vec(0, 10), vec(6, 6), vec(10, 0)];
      const front = paretoFrontier([
        { cost: ptA, plan: "A" },
        { cost: ptB, plan: "B" },
        { cost: ptC, plan: "C" },
      ]);
      expect(front.map((x) => x.plan)).toContain("B");
      expect(front.length).toBe(3);
      const [sA, sB, sC] = [ptA, ptB, ptC].map((p) => ratDot(w, p));
      if (sA && sB && sC) {
        expect(ratCmp(ratCmp(sA, sC) <= 0 ? sA : sC, sB)).toBeLessThan(0);
      }
    },
    { arbitrary: { runs: 80 } }
  );

  it("Controls 2, 3, 6: inadmissible bound prunes optimum, tied optima keep representative, vector B&B keeps trade-offs", () => {
    const mkTree = (lb2: CostVec) =>
      branch(vec(0, 0), [
        leaf(0, vec(5, 5)),
        branch(lb2, [leaf(1, vec(1, 1))]),
      ]);
    const bad = paretoBranchBound(mkTree(vec(6, 6)));
    expect(bad.prunedNodes).toBe(1);
    expect(bad.frontier.map((x) => x.plan)).toEqual([0]);
    expect(
      paretoBranchBound(mkTree(vec(1, 1))).frontier.map((x) => x.plan)
    ).toEqual([1]);
    expect(
      paretoFrontier([
        { cost: vec(4, 4), plan: 1 },
        { cost: vec(4, 4), plan: 2 },
      ])
    ).toEqual([{ cost: vec(4, 4), plan: 1 }]);
    const trade = paretoBranchBound(
      branch(vec(1, 1), [
        leaf(0, vec(1, 10)),
        branch(vec(5, 1), [leaf(1, vec(5, 1))]),
      ])
    );
    expect(trade.prunedNodes).toBe(0);
    expect(trade.frontier.map((x) => x.plan)).toEqual([1, 0]);
  });

  it("Controls 4, 5 & Blocker 1: rejects zero/negative weights, forged/unnormalized-zero duals, cone swaps; finds dominating counterexamples", () => {
    const objs = [vec(1, 0), vec(0, 1)];
    const asymSys = [ineq([-1, 0], -1), ineq([0, -1], -2)];
    for (const badW of [vec(1, 0), vec(0, 1), vec(-1, 2), vec(1)]) {
      expect(() => solveCertifiedWeightedPareto(asymSys, objs, badW)).toThrow(
        RangeError
      );
    }
    const asymCert = assertParetoOpt(asymSys, objs, vec(1, 2));
    const [c0, c1] = asymCert.dualCerts;
    const badParetoCerts = [
      ...(c0 && c1 ? [{ ...asymCert, dualCerts: [c1, c0] }] : []),
      { ...asymCert, refCost: vec(1, 3) },
      { ...asymCert, dualCerts: [c0 ?? fk([])] },
    ];
    for (const badCert of badParetoCerts) {
      expect(verifyParetoOmtCert(asymSys, objs, badCert)).toBe(false);
    }

    const lpSys = [...nonneg(2), ineq([-1, -1], -4)];
    assertParetoOpt(lpSys, objs, vec(2, 2));
    const at33 = certifyParetoOMT(lpSys, objs, vec(3, 3));
    expect(at33.status).toBe("dominated");
    if (at33.status === "dominated") {
      expect(checkRatSys(at33.dominatingPoint, lpSys)).toBe(true);
      expect(
        domStrict(evalMultiObj(objs, at33.dominatingPoint), vec(3, 3))
      ).toBe(true);
    }
    expect(certifyParetoOMT(lpSys, objs, vec(0, 0)).status).toBe("infeasible");

    const nnSys = [ineq([-1], 0)];
    const [z0, badDen]: [Rational, Rational] = [
      { den: 2n, num: 0n },
      { den: -1n, num: 1n },
    ];
    const splitCert: FarkasSplitCert = {
      bound: 0n,
      left: fk([RAT_ONE]),
      right: fk([RAT_ONE]),
      tag: "split",
      varIdx: 0,
    };
    const mkOmt = (
      dualCert: FarkasSplitCert,
      optVal: Rational,
      primal: CostVec
    ) => ({ dualCert, optVal, primal });
    const forgedCases = [
      [vec(1), mkOmt(fk([RAT_NEG_ONE, RAT_NEG_ONE]), q(5), vec(5))],
      [vec(1), mkOmt(fk([z0, RAT_ZERO]), q(5), vec(5))],
      [vec(1), mkOmt(fk([badDen, badDen]), RAT_ZERO, vec(0))],
      [vec(1), mkOmt(splitCert, RAT_ZERO, vec(0))],
      [vec(1), mkOmt(fk([RAT_ONE, RAT_ONE]), RAT_ONE, vec(0))],
      [vec(-1), mkOmt(fk([z0, RAT_ZERO]), RAT_ZERO, vec(0))],
    ] as const;
    for (const [o, forged] of forgedCases) {
      expect(verifyOmtCert(nnSys, o, forged)).toBe(false);
    }
    const z4 = [RAT_ZERO, RAT_ZERO, RAT_ZERO, RAT_ZERO];
    expect(
      verifyParetoOmtCert(lpSys, objs, {
        dualCerts: [fk([z0, ...z4]), fk([RAT_ZERO, z0, ...z4.slice(1)])],
        primal: vec(100, 100),
        refCost: vec(100, 100),
      })
    ).toBe(false);
    const unnormInfeas = solveCertifiedOMT(
      [{ coeffs: [z0], rhs: RAT_NEG_ONE }],
      [RAT_ONE]
    );
    expect(unnormInfeas.status).toBe("infeasible");
    if (unnormInfeas.status === "infeasible") {
      expect(
        checkFarkasSplitCert(
          [{ coeffs: [RAT_ZERO], rhs: RAT_NEG_ONE }],
          unnormInfeas.cert,
          "real"
        )
      ).toBe(true);
    }
  });

  it("Control 7 & Blocker 2: fails closed on mismatched dims, invalid denominators (den <= 0), and preserves BigInt precision", () => {
    const [v2, v3] = [vec(1, 2), vec(1, 2, 3)];
    const preds = [vecEquiv, domLe, domStrict, withinBudget, lexLt, lexLe];
    for (const pred of preds) {
      expect(pred(v2, v3)).toBe(false);
    }
    const p2: ScoredPlan<string> = { cost: v2, plan: "p2" };
    const p3: ScoredPlan<string> = { cost: v3, plan: "p3" };
    const badCalls: (() => unknown)[] = [
      () => pruneInsert(p3, [p2]),
      () => paretoFrontier([p2, p3]),
      () => canPruneNode([p2], v3),
      () => paretoBranchBound(branch(v2, [leaf("p3", v3)])),
      () => filterBudget(v2, [p3]),
      () => lexSelect([p2, p3]),
      () => budgetLexSelect(v2, [p3]),
      () => scalarizeObjs([RAT_ONE], [v2, v2]),
      () => domConeIneqs([v2], [RAT_ONE, RAT_ONE], 0),
      () => domConeIneqs([v2], [RAT_ONE], 1),
      () => solveCertifiedOMT([], [], 0),
      () => solveCertifiedOMT([], [], Number.MAX_SAFE_INTEGER + 1),
      () => certifyParetoOMT([], [], [], -1),
    ];
    const failIneq = ineq([1], 0);
    for (const bad of [
      { den: 0n, num: 0n },
      { den: -1n, num: 1n },
      { den: -5n, num: 0n },
    ] as const) {
      const [bv, bp] = [[bad], { cost: [bad], plan: "bad" }];
      for (const pred of preds) {
        badCalls.push(
          () => pred(bv, [RAT_ZERO]),
          () => pred([RAT_ZERO], bv)
        );
      }
      badCalls.push(
        () => pruneInsert(bp, []),
        () => paretoFrontier([bp]),
        () => canPruneNode([], bv),
        () => paretoBranchBound(leaf("bad", bv)),
        () => filterBudget(bv, []),
        () => lexSelect([bp]),
        () => budgetLexSelect(bv, []),
        () => ratDot(bv, [RAT_ONE]),
        () => checkRatIneq([RAT_ONE], { coeffs: bv, rhs: RAT_ZERO }),
        () => checkRatIneq([RAT_ONE], { coeffs: [RAT_ONE], rhs: bad }),
        () => checkRatSys(bv, []),
        () => checkRatSys([RAT_ONE], [failIneq, { coeffs: bv, rhs: RAT_ZERO }]),
        () =>
          checkRatSys([RAT_ONE], [failIneq, { coeffs: [RAT_ONE], rhs: bad }]),
        () => evalMultiObj([], bv),
        () => domConeIneqs([bv], [RAT_ZERO], 0)
      );
    }
    for (const fn of badCalls) {
      expect(fn).toThrow(RangeError);
    }
    const huge = rat(10n ** 30n + 1n, 3n);
    expect(domStrict([rat(10n ** 30n, 3n)], [huge])).toBe(true);
    expect(ratCmp(ratMul(huge, q(3)), rat(10n ** 30n + 1n))).toBe(0);
  });
});
