/**
 * Property-based, scaling, and negative-control tests for Workstream W8
 * (`packages/typesafe-ai/src/uncertainty.ts`), mirroring `.lion/proofs/kernel-v2/Uncertainty.lean`.
 */

import { describe, expect, it } from "@effect/vitest";
import {
  BEL_F,
  BEL_T,
  BEL_U,
  belCertifies,
  belConsistent,
  belLeK,
  RAT_ONE,
  RAT_ZERO,
  type Rational,
  rat,
  ratAdd,
  ratCmp,
  ratEq,
  ratMul,
  ratSub,
  zAdd,
  zEq,
  zIsPos,
  zJoin,
} from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import {
  BOOL_SEMIRING,
  bayesCertainty,
  bayesPosterior,
  conformalPredictSet,
  conformalQuantile,
  conformalRank,
  type KHom,
  type KRelation,
  type KSemiring,
  kEmpty,
  kJoin,
  kMapHom,
  kProject,
  kRelEq,
  kRelFromEntries,
  kRelNatToZSet,
  kRelWeight,
  kSelect,
  kUnion,
  looConformalCoverage,
  mkTTInterval,
  NAT_SEMIRING,
  NAT_TO_BOOL_HOM,
  NAT_TO_QPOS_HOM,
  QPOS_SEMIRING,
  QPOS_TO_BOOL_HOM,
  TROPICAL_INF,
  TROPICAL_SEMIRING,
  type TropicalValue,
  type TTInterval,
  tropicalFin,
  ttBefore,
  ttCommitWaitSatisfied,
  ttContains,
  ttRefines,
  ttTighten,
} from "../uncertainty.ts";

type KTriple<K> = readonly [KRelation<K>, KRelation<K>, KRelation<K>];
const yes = (cond: boolean) => expect(cond).toBe(true);
const intB = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ maximum, minimum }));
const qSchema = (minN: number, maxN: number, maxD: number) =>
  Schema.Struct({ den: intB(1, maxD), num: intB(minN, maxN) });
const toRat = (p: { readonly den: number; readonly num: number }): Rational =>
  rat(BigInt(p.num), BigInt(p.den));
const scoreArb = Arbitrary.map(Arbitrary.schema(qSchema(-6, 6, 4)), toRat);
const alphaArb = Arbitrary.map(
  Arbitrary.schema(Schema.Struct({ den: intB(1, 12), n: intB(0, 12) })),
  ({ n, den }): Rational => rat(BigInt(n % (den + 1)), BigInt(den))
);
const qPosSchema = qSchema(0, 6, 5);
const thresholdArb = Arbitrary.map(
  Arbitrary.schema(Schema.Struct({ den: intB(1, 10), n: intB(0, 10) })),
  ({ n, den }): Rational => {
    const lo = Math.floor(den / 2) + 1;
    return rat(BigInt(lo + (n % (den - lo + 1))), BigInt(den));
  }
);
const bayesPairArb = Arbitrary.map(
  Arbitrary.schema(Schema.Struct({ l: qPosSchema, p: qPosSchema })),
  ({ p, l }): readonly [Rational, Rational] => [toRat(p), toRat(l)]
);
const intervalArb = Arbitrary.map(
  Arbitrary.schema(Schema.Struct({ e: intB(-50, 50), w: intB(0, 30) })),
  ({ e, w }): TTInterval => mkTTInterval(BigInt(e), BigInt(e + w))
);
const keySchema = Schema.Literals(["a", "b", "c", "d"]);
const relArb = <K, SOut>(
  S: KSemiring<K>,
  wSchema: Schema.Schema<SOut>,
  decode: (raw: SOut) => K
) =>
  Arbitrary.map(
    Arbitrary.array(
      Arbitrary.schema(Schema.Struct({ k: keySchema, w: wSchema })),
      { maxLength: 6, minLength: 0 }
    ),
    (es): KRelation<K> =>
      kRelFromEntries(
        S,
        es.map(({ k, w }) => [k, decode(w)])
      )
  );
const triple = <K>(arb: Arbitrary.Arbitrary<KRelation<K>>) =>
  Arbitrary.map(
    Arbitrary.array(arb, { maxLength: 3, minLength: 3 }),
    (xs): KTriple<K> => [
      xs[0] ?? kEmpty(),
      xs[1] ?? kEmpty(),
      xs[2] ?? kEmpty(),
    ]
  );
const boolRelArb = relArb(BOOL_SEMIRING, Schema.Boolean, (b) => b);
const natRelArb = relArb(NAT_SEMIRING, intB(0, 5), (n) => BigInt(n));
const tropicalRelArb = relArb(
  TROPICAL_SEMIRING,
  Schema.Struct({ isInf: Schema.Boolean, val: intB(-5, 10) }),
  ({ isInf, val }): TropicalValue =>
    isInf ? TROPICAL_INF : tropicalFin(BigInt(val))
);
const qPosRelArb = relArb(QPOS_SEMIRING, qPosSchema, toRat);

const assertSparse = <K>(S: KSemiring<K>, r: KRelation<K>): void => {
  for (const [, w] of r) {
    expect(S.isZero(w)).toBe(false);
  }
};
const bruteForceLoo = (xs: readonly Rational[], alpha: Rational): number =>
  xs.filter((x, i) => {
    const q = conformalQuantile(
      xs.filter((_, j) => j !== i),
      alpha
    );
    return (
      q.tag === "unbounded" ||
      (q.tag === "finite" && ratCmp(x, q.threshold) <= 0)
    );
  }).length;

describe("W8.1 Exact-Q Split Conformal Prediction (P-09)", () => {
  it.prop(
    "guarantees exact finite-sample LOO coverage >= 1 - alpha, brute-force equivalence, and permutation invariance",
    {
      allScores: Arbitrary.array(scoreArb, { maxLength: 14, minLength: 1 }),
      alpha: alphaArb,
      rot: intB(0, 20),
    },
    ({ allScores, alpha, rot }) => {
      const n = allScores.length - 1;
      const rank = conformalRank(n, alpha);
      const scaled = BigInt(n + 1) * (alpha.den - alpha.num);
      yes(rank >= 0 && rank <= n + 1 && scaled <= BigInt(rank) * alpha.den);
      if (rank > 0) {
        yes(BigInt(rank - 1) * alpha.den < scaled);
      }
      const res = looConformalCoverage(allScores, alpha);
      const wantCov = rat(BigInt(res.covered), BigInt(res.total));
      yes(
        res.total === allScores.length &&
          res.rank === rank &&
          res.meetsGuarantee
      );
      yes(
        ratCmp(res.coverage, ratSub(RAT_ONE, alpha)) >= 0 &&
          ratEq(res.coverage, wantCov)
      );
      expect(res.covered).toBe(bruteForceLoo(allScores, alpha));

      const shift = rot % allScores.length;
      const perm = [
        ...allScores.slice(shift),
        ...allScores.slice(0, shift),
      ].reverse();
      const permRes = looConformalCoverage(perm, alpha);
      yes(
        permRes.covered === res.covered && ratEq(permRes.coverage, res.coverage)
      );
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "satisfies alpha-monotonicity C(alpha2) <= C(alpha1) and consistent Bel bridging",
    {
      a1: alphaArb,
      a2: alphaArb,
      calScores: Arbitrary.array(scoreArb, { maxLength: 12, minLength: 0 }),
      candScores: Arbitrary.array(scoreArb, { maxLength: 8, minLength: 0 }),
    },
    ({ a1, a2, calScores, candScores }) => {
      const [loAlpha, hiAlpha] = ratCmp(a1, a2) <= 0 ? [a1, a2] : [a2, a1];
      const snap = calScores.map((s) => `${s.num}/${s.den}`);
      const cands = candScores.map((score, i) => ({ label: `y${i}`, score }));
      const wide = conformalPredictSet(calScores, loAlpha, cands);
      const narrow = conformalPredictSet(calScores, hiAlpha, cands);
      expect(narrow.threshold.rank).toBeLessThanOrEqual(wide.threshold.rank);
      const wideSet = new Set(wide.set);
      yes(narrow.set.every((lbl) => wideSet.has(lbl)));
      for (const p of [wide, narrow]) {
        const want =
          p.set.length === 1 ? BEL_T : p.set.length === 0 ? BEL_F : BEL_U;
        yes(
          belConsistent(p.predictionBel) &&
            belCertifies(p.predictionBel) === (p.set.length === 1)
        );
        expect(p.predictionBel).toEqual(want);
      }
      expect(calScores.map((s) => `${s.num}/${s.den}`)).toEqual(snap);
    },
    { arbitrary: { runs: 60 } }
  );

  it("scales cleanly to 2000 exact-Q scores with ties and bridges singleton/ambiguous/empty to Bel", () => {
    const scores = Array.from({ length: 2000 }, (_, i) =>
      rat(BigInt((i * 37) % 101), 100n)
    );
    for (const a of [rat(1, 10), rat(1, 20), rat(1, 100), rat(1, 3)]) {
      const cov = looConformalCoverage(scores, a);
      yes(cov.meetsGuarantee && ratCmp(cov.coverage, ratSub(RAT_ONE, a)) >= 0);
    }
    const cal = [rat(1, 10), rat(2, 10), rat(5, 10), rat(8, 10), rat(9, 10)];
    const c1 = { label: "cat", score: rat(2, 10) };
    const c2 = { label: "dog", score: rat(4, 10) };
    const c3 = { label: "ood", score: rat(95, 100) };
    for (const [cs, set, bel] of [
      [[c1, c3], ["cat"], BEL_T],
      [[c1, c2], ["cat", "dog"], BEL_U],
      [[c3], [], BEL_F],
    ] as const) {
      const r = conformalPredictSet(cal, rat(1, 3), cs);
      expect(r.set).toEqual(set);
      expect(r.predictionBel).toEqual(bel);
    }
  });
});

describe("W8.2 TrueTime Clock-Uncertainty Interval Algebra (T-05)", () => {
  it.prop(
    "is causally sound for all physical timestamps, transitive on BEL_T, monotone in belLeK, and commit-wait sound",
    {
      a: intervalArb,
      b: intervalArb,
      c: intervalArb,
      extraA: intervalArb,
      extraB: intervalArb,
      fracA: intB(0, 100),
      fracB: intB(0, 100),
    },
    ({ a, b, c, extraA, extraB, fracA, fracB }) => {
      const tA = a.earliest + ((a.latest - a.earliest) * BigInt(fracA)) / 100n;
      const tB = b.earliest + ((b.latest - b.earliest) * BigInt(fracB)) / 100n;
      yes(ttContains(a, tA) && ttContains(b, tB));
      const relAB = ttBefore(a, b);
      const relBA = ttBefore(b, a);
      yes(belConsistent(relAB) && belCertifies(relAB) === (relAB === BEL_T));
      expect(ttBefore(a, a)).toEqual(BEL_U);
      const wantBA = relAB === BEL_T ? BEL_F : relAB === BEL_F ? BEL_T : BEL_U;
      expect(relBA).toEqual(wantBA);
      yes(
        relAB === BEL_T
          ? tA < tB
          : relAB === BEL_F
            ? tB < tA
            : a.earliest <= b.latest && b.earliest <= a.latest
      );
      if (relAB === BEL_T && ttBefore(b, c) === BEL_T) {
        expect(ttBefore(a, c)).toEqual(BEL_T);
      }
      expect(ttCommitWaitSatisfied(a, b)).toBe(relAB === BEL_T);
      if (ttCommitWaitSatisfied(a, b) && b.earliest <= c.earliest) {
        expect(ttBefore(a, c)).toEqual(BEL_T);
      }
      const tightAB = ttTighten(a, b);
      expect(tightAB !== undefined).toBe(relAB === BEL_U);
      if (tightAB !== undefined) {
        yes(ttRefines(a, tightAB) && ttRefines(b, tightAB));
      }
      const aPrime = ttTighten(a, extraA) ?? a;
      const bPrime = ttTighten(b, extraB) ?? b;
      yes(ttRefines(a, aPrime) && ttRefines(b, bPrime));
      yes(belLeK(relAB, ttBefore(aPrime, bPrime)));
    },
    { arbitrary: { runs: 80 } }
  );
});

describe("W8.3 Commutative Provenance Semirings & K-Relations (S-05)", () => {
  const checkLaws = <K>(S: KSemiring<K>, [r1, r2, r3]: KTriple<K>): void => {
    const ldL = kJoin(S, r1, kUnion(S, r2, r3));
    const ldR = kUnion(S, kJoin(S, r1, r2), kJoin(S, r1, r3));
    const rdL = kJoin(S, kUnion(S, r1, r2), r3);
    const rdR = kUnion(S, kJoin(S, r1, r3), kJoin(S, r2, r3));
    yes(kRelEq(S, ldL, ldR) && kRelEq(S, rdL, rdR));
    const e = kEmpty<K>();
    yes(kRelEq(S, kUnion(S, r1, r2), kUnion(S, r2, r1)));
    yes(kRelEq(S, kUnion(S, r1, e), r1) && kRelEq(S, kJoin(S, r1, e), e));
    for (const rel of [ldL, ldR, rdL, rdR]) {
      assertSparse(S, rel);
    }
  };

  it.prop(
    "satisfies kJoin distributivity over kUnion and sparsity across BOOL, NAT, TROPICAL, and QPOS",
    {
      b: triple(boolRelArb),
      n: triple(natRelArb),
      q: triple(qPosRelArb),
      t: triple(tropicalRelArb),
    },
    ({ b, n, q, t }) => {
      checkLaws(BOOL_SEMIRING, b);
      checkLaws(NAT_SEMIRING, n);
      checkLaws(TROPICAL_SEMIRING, t);
      checkLaws(QPOS_SEMIRING, q);
    },
    { arbitrary: { runs: 40 } }
  );

  const z2Semiring: KSemiring<number> = {
    zero: 0,
    one: 1,
    add: (a, b) => (a + b) % 2,
    mul: (a, b) => (a * b) % 2,
    eq: (a, b) => a === b,
    isZero: (a) => a === 0,
  };
  const natToZ2Hom: KHom<bigint, number> = {
    source: NAT_SEMIRING,
    target: z2Semiring,
    map: (n) => Number(n % 2n),
  };

  it.prop(
    "commutes with semiring homomorphisms on all RA+ queries (kHom_preserves_eval) and bridges NAT to CalmZSet",
    { n: triple(natRelArb), q: triple(qPosRelArb) },
    ({ n, q }) => {
      const pred = (k: string) => k.includes("a") || k.includes("c");
      const proj = (k: string) => (k.length % 2 === 0 ? "even" : "odd");
      const query = <K>(S: KSemiring<K>, [a, b, c]: KTriple<K>) =>
        kProject(S, kSelect(S, kJoin(S, kUnion(S, a, b), c), pred), proj);
      const checkHom = <K1, K2>(hom: KHom<K1, K2>, rs: KTriple<K1>) => {
        const { source: S1, target: S2 } = hom;
        const ms: KTriple<K2> = [
          kMapHom(hom, rs[0]),
          kMapHom(hom, rs[1]),
          kMapHom(hom, rs[2]),
        ];
        const eq = (a: KRelation<K2>, b: KRelation<K2>) =>
          yes(kRelEq(S2, a, b));
        eq(kMapHom(hom, kUnion(S1, rs[0], rs[1])), kUnion(S2, ms[0], ms[1]));
        eq(kMapHom(hom, kJoin(S1, rs[0], rs[1])), kJoin(S2, ms[0], ms[1]));
        eq(kMapHom(hom, kSelect(S1, rs[0], pred)), kSelect(S2, ms[0], pred));
        eq(kMapHom(hom, kProject(S1, rs[0], proj)), kProject(S2, ms[0], proj));
        const eval2 = query(S2, ms);
        eq(kMapHom(hom, query(S1, rs)), eval2);
        assertSparse(S2, eval2);
      };
      checkHom(NAT_TO_BOOL_HOM, n);
      checkHom(NAT_TO_QPOS_HOM, n);
      checkHom(natToZ2Hom, n);
      checkHom(QPOS_TO_BOOL_HOM, q);

      const z1 = kRelNatToZSet(n[0]);
      const z2 = kRelNatToZSet(n[1]);
      const pair = (a: string, b: string) => `${a}\u0000${b}`;
      const zU = kRelNatToZSet(kUnion(NAT_SEMIRING, n[0], n[1]));
      const zJ = kRelNatToZSet(kJoin(NAT_SEMIRING, n[0], n[1], pair));
      yes(zIsPos(z1) && zEq(zU, zAdd(z1, z2)) && zEq(zJ, zJoin(z1, z2, pair)));
    },
    { arbitrary: { runs: 40 } }
  );

  it("normalizes QPOS weights to coprime Rationals and drops mapped zeros in NAT -> Z/2Z hom", () => {
    const raw: Rational = { num: 2n, den: 4n };
    const half = rat(1, 2);
    const rawMap = new Map([["x", raw]]);
    const stored = kRelFromEntries(QPOS_SEMIRING, [["x", raw]]).get("x");
    const sel = kSelect(QPOS_SEMIRING, rawMap, () => true).get("x");
    yes(stored !== undefined && ratEq(stored, half));
    yes(ratEq(kRelWeight(QPOS_SEMIRING, rawMap, "x"), half));
    yes(sel !== undefined && ratEq(sel, half));

    const rn = kRelFromEntries(NAT_SEMIRING, [
      ["even", 2n],
      ["four", 4n],
      ["odd", 3n],
    ]);
    const mapped = kMapHom(natToZ2Hom, rn);
    expect([...mapped.entries()]).toEqual([["odd", 1]]);
    assertSparse(z2Semiring, mapped);
  });
});

describe("W8.4 Exact-Q Discrete Bayesian Update (S-05)", () => {
  it.prop(
    "normalizes posterior to exact 1/1 in Q, stays in [0, 1], obeys exact Bayes' law, and certifies <= 1 hypothesis for any threshold in (1/2, 1]",
    {
      pairs: Arbitrary.array(bayesPairArb, { maxLength: 8, minLength: 1 }),
      threshold: thresholdArb,
    },
    ({ pairs, threshold }) => {
      const prior = pairs.map(([p]) => p);
      const lik = pairs.map(([, l]) => l);
      const expectedZ = pairs.reduce(
        (acc, [p, l]) => ratAdd(acc, ratMul(p, l)),
        RAT_ZERO
      );
      const res = bayesPosterior(prior, lik);
      if (expectedZ.num === 0n) {
        const c = bayesCertainty(prior, lik, 0, threshold);
        yes(res === undefined && !belCertifies(c));
        expect(c).toEqual(BEL_U);
        return;
      }
      expect(res).toBeDefined();
      if (res === undefined) {
        return;
      }
      const zSum = res.posterior.reduce(ratAdd, RAT_ZERO);
      yes(ratEq(res.evidence, expectedZ) && ratEq(zSum, RAT_ONE));
      const wantBel = (p: Rational, th: Rational) =>
        ratCmp(p, th) >= 0 ? BEL_T : p.num === 0n ? BEL_F : BEL_U;
      let certifiedCount = 0;
      for (const [i, postI] of res.posterior.entries()) {
        const pair = pairs[i];
        if (pair === undefined) {
          throw new Error("Missing pair");
        }
        yes(ratCmp(postI, RAT_ZERO) >= 0 && ratCmp(postI, RAT_ONE) <= 0);
        yes(ratEq(ratMul(postI, res.evidence), ratMul(pair[0], pair[1])));
        expect(bayesCertainty(prior, lik, i)).toEqual(wantBel(postI, RAT_ONE));
        const tCert = bayesCertainty(prior, lik, i, threshold);
        yes(belConsistent(tCert));
        expect(tCert).toEqual(wantBel(postI, threshold));
        if (belCertifies(tCert)) {
          certifiedCount += 1;
        }
      }
      expect(certifiedCount).toBeLessThanOrEqual(1);
      expect(bayesCertainty(prior, lik, prior.length, threshold)).toEqual(
        BEL_U
      );
    },
    { arbitrary: { runs: 80 } }
  );

  it("supports custom thresholds in (1/2, 1] for bayesCertainty", () => {
    const prior = [rat(1, 2), rat(1, 2)];
    const lik = [rat(3, 4), rat(1, 4)];
    expect(bayesCertainty(prior, lik, 0)).toEqual(BEL_U);
    expect(bayesCertainty(prior, lik, 0, rat(2, 3))).toEqual(BEL_T);
    expect(bayesCertainty(prior, lik, 0, rat(3, 4))).toEqual(BEL_T);
    expect(bayesCertainty(prior, lik, 0, rat(4, 5))).toEqual(BEL_U);
    expect(bayesCertainty(prior, [RAT_ONE, RAT_ZERO], 1, rat(2, 3))).toEqual(
      BEL_F
    );
  });
});

describe("W8.5 Constructive Negative Controls & Fail-Closed Rejections", () => {
  it("Control 1a & 1b: naive floor/ceil n-quantiles miss coverage while split conformal passes", () => {
    const all = [rat(10), rat(20), rat(30), rat(40)];
    const naiveLoo = (ceilBias: bigint, a: Rational) =>
      all.filter((x, i) => {
        const cal = all.filter((_, j) => j !== i).sort(ratCmp);
        const k = Number(
          (BigInt(cal.length) * (a.den - a.num) + ceilBias * (a.den - 1n)) /
            a.den
        );
        const th = k >= 1 && k <= cal.length ? cal[k - 1] : undefined;
        return k > cal.length || (th !== undefined && ratCmp(x, th) <= 0);
      }).length;
    expect(naiveLoo(0n, rat(1, 4))).toBe(2);
    expect(looConformalCoverage(all, rat(1, 4)).covered).toBe(3);
    expect(naiveLoo(1n, rat(1, 3))).toBe(2);
    expect(looConformalCoverage(all, rat(1, 3)).covered).toBe(3);
  });

  it("Control 2: midpoint clock comparison breaks causality on [0,10] vs [4,12], while ttBefore returns BEL_U", () => {
    const ivA = mkTTInterval(0n, 10n);
    const ivB = mkTTInterval(4n, 12n);
    const midLt =
      (ivA.earliest + ivA.latest) / 2n < (ivB.earliest + ivB.latest) / 2n;
    yes(midLt && ttContains(ivA, 9n) && ttContains(ivB, 5n) && 5n < 9n);
    expect(ttBefore(ivA, ivB)).toEqual(BEL_U);
    expect(belCertifies(ttBefore(ivA, ivB))).toBe(false);
    expect(ttTighten(ivA, ivB)).toEqual(mkTTInterval(4n, 10n));
    const t1 = mkTTInterval(0n, 5n);
    const t2 = mkTTInterval(5n, 10n);
    expect(ttBefore(t1, t2)).toEqual(BEL_U);
    expect(ttCommitWaitSatisfied(t1, t2)).toBe(false);
  });

  it("Control 3 & 4: zero-evidence Bayes fails closed; non-distributive join/union fails distributivity", () => {
    const u2 = [rat(1, 2), rat(1, 2)];
    const z2 = [RAT_ZERO, RAT_ZERO];
    expect(bayesPosterior(u2, z2)).toBeUndefined();
    expect(bayesCertainty(u2, z2, 0)).toEqual(BEL_U);
    expect(bayesPosterior([], [])).toBeUndefined();
    expect(bayesCertainty([], [], 0)).toEqual(BEL_U);

    const brokenS: KSemiring<bigint> = {
      zero: 0n,
      one: 0n,
      add: (a, b) => a + b,
      mul: (a, b) => (a > b ? a : b),
      eq: (a, b) => a === b,
      isZero: (a) => a === 0n,
    };
    const r2 = kRelFromEntries(brokenS, [["x", 2n]]);
    const r1 = kRelFromEntries(brokenS, [["y", 1n]]);
    const lhs = kJoin(brokenS, r2, kUnion(brokenS, r1, r1));
    const rhs = kUnion(brokenS, kJoin(brokenS, r2, r1), kJoin(brokenS, r2, r1));
    const key = JSON.stringify(["x", "y"]);
    expect([
      kRelWeight(brokenS, lhs, key),
      kRelWeight(brokenS, rhs, key),
    ]).toEqual([2n, 4n]);
    expect(kRelEq(brokenS, lhs, rhs)).toBe(false);
  });

  it("Control 5 & adversarial inputs: rejects inverted intervals, bad alpha/n, mismatched/negative Bayes, threshold <= 1/2, negative semiring weights, and bad homs", () => {
    const forged: TTInterval = { earliest: 10n, latest: 5n };
    const good = mkTTInterval(0n, 10n);
    const badDen: Rational = { num: 1n, den: 0n };
    const negDen: Rational = { num: 1n, den: -2n };
    const u2 = [rat(1, 2), rat(1, 2)];
    const ones = [RAT_ONE, RAT_ONE];
    const fails = (fn: () => unknown) => expect(fn).toThrow(RangeError);

    for (const n of [-1, 1.5, Number.MAX_SAFE_INTEGER]) {
      fails(() => conformalRank(n, rat(1, 10)));
    }
    for (const a of [rat(-1, 10), rat(11, 10), badDen, negDen]) {
      fails(() => conformalRank(5, a));
    }
    for (const t of [RAT_ZERO, rat(1, 2), rat(1, 3), rat(2, 1)]) {
      fails(() => bayesCertainty(u2, ones, 0, t));
    }
    for (const idx of [-1, 0.5]) {
      fails(() => bayesCertainty([RAT_ONE], [RAT_ONE], idx));
    }
    for (const map of [() => true, () => false, (n: bigint) => n === 1n]) {
      fails(() =>
        kMapHom({ source: NAT_SEMIRING, target: BOOL_SEMIRING, map }, kEmpty())
      );
    }
    const badBayes: readonly (readonly [
      readonly Rational[],
      readonly Rational[],
    ])[] = [
      [[rat(1, 2)], u2],
      [[rat(-1, 2), RAT_ONE], ones],
      [[RAT_ZERO], [rat(-1, 2)]],
      [[badDen], [RAT_ONE]],
    ];
    for (const [p, l] of badBayes) {
      fails(() => bayesPosterior(p, l));
    }
    const badSq: KHom<bigint, bigint> = {
      source: NAT_SEMIRING,
      target: NAT_SEMIRING,
      map: (n) => n * n,
    };
    const badCand = [{ label: "a", score: badDen }];
    for (const fn of [
      () => mkTTInterval(10n, 5n),
      () => ttBefore(forged, forged),
      () => ttCommitWaitSatisfied(forged, good),
      () => ttContains(forged, 7n),
      () => ttRefines(forged, good),
      () => ttTighten(forged, good),
      () => conformalQuantile([badDen], rat(1, 10)),
      () => conformalPredictSet([RAT_ONE], rat(1, 2), badCand),
      () => looConformalCoverage([], rat(1, 10)),
      () => NAT_SEMIRING.add(-1n, 2n),
      () => QPOS_SEMIRING.mul(rat(-1, 3), RAT_ONE),
      () => kRelFromEntries(NAT_SEMIRING, [["a", -1n]]),
      () => kRelFromEntries(QPOS_SEMIRING, [["a", rat(-1, 2)]]),
      () => kRelNatToZSet(new Map([["a", -2n]])),
      () => kMapHom(badSq, kEmpty()),
    ]) {
      fails(fn);
    }
  });
});
