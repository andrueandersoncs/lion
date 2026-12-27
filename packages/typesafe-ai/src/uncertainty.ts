/**
 * Workstream W8: Calibrated Uncertainty, Split Conformal Prediction, TrueTime
 * Clock-Uncertainty Intervals, Exact-Q Provenance Semirings (K-Relations), and
 * Exact-Q Discrete Bayesian Inference (`P-09`, `S-05`, `T-05`).
 *
 * Mapped 1:1 to `.lion/proofs/kernel-v2/Uncertainty.lean`. Fail-closed, zero
 * floating-point drift.
 */

import {
  BEL_F,
  BEL_T,
  BEL_U,
  type Bel,
  RAT_ONE,
  RAT_ZERO,
  type Rational,
  rat,
  ratAdd,
  ratCmp,
  ratDiv,
  ratMul,
  ratSub,
  type ZSet,
} from "@lionlang/core";

/* ── Fail-Closed Domain Guards ─────────────────────────────────────────── */

const assertRange = (ok: boolean, msg: string): void => {
  if (!ok) {
    throw new RangeError(msg);
  }
};
const checkRat = (r: Rational, label = "rational"): Rational => {
  assertRange(r.den > 0n, `${label}: den <= 0`);
  return r;
};
const checkQPos = (r: Rational, label = "QPos"): Rational => {
  assertRange(checkRat(r, label).num >= 0n, `${label}: negative rational`);
  return rat(r.num, r.den);
};
const checkNat = (n: bigint, label = "Nat"): bigint => {
  assertRange(n >= 0n, `${label}: negative bigint`);
  return n;
};
const checkTT = (iv: TTInterval, label = "TTInterval"): TTInterval => {
  assertRange(iv.earliest <= iv.latest, `${label}: inverted interval`);
  return iv;
};

/* ── 1. Exact-Q Split Conformal Prediction (`P-09`) ────────────────────── */

export type ConformalQuantileResult =
  | {
      readonly tag: "finite";
      readonly threshold: Rational;
      readonly rank: number;
    }
  | { readonly tag: "unbounded"; readonly rank: number }
  | { readonly tag: "empty"; readonly rank: number };

export interface ConformalCandidate<T> {
  readonly label: T;
  readonly score: Rational;
}

export interface ConformalPredictionResult<T> {
  readonly predictionBel: Bel;
  readonly set: readonly T[];
  readonly threshold: ConformalQuantileResult;
}

export interface LooConformalCoverageResult {
  readonly coverage: Rational;
  readonly covered: number;
  readonly meetsGuarantee: boolean;
  readonly rank: number;
  readonly target: Rational;
  readonly total: number;
}

const checkScores = (xs: readonly Rational[], label: string): void => {
  for (const s of xs) {
    checkRat(s, label);
  }
};
const kthScore = (scores: readonly Rational[], rank: number): Rational => {
  const raw = [...scores].sort(ratCmp)[rank - 1];
  if (raw === undefined) {
    throw new RangeError(`Rank ${rank} out of bounds`);
  }
  return rat(raw.num, raw.den);
};

/** Exact BigInt ceiling rank `ceil((1 - alpha) * (n + 1))` (`Uncertainty.conformalRank`). */
export const conformalRank = (n: number, alpha: Rational): number => {
  const okN = Number.isSafeInteger(n) && n >= 0 && Number.isSafeInteger(n + 1);
  assertRange(okN, "Invalid n");
  checkRat(alpha, "alpha");
  const okA = ratCmp(alpha, RAT_ZERO) >= 0 && ratCmp(alpha, RAT_ONE) <= 0;
  assertRange(okA, "alpha not in [0, 1]");
  const num = BigInt(n + 1) * (alpha.den - alpha.num);
  return Number((num + alpha.den - 1n) / alpha.den);
};

/** Exact split-conformal quantile threshold over calibration scores. */
export const conformalQuantile = (
  calScores: readonly Rational[],
  alpha: Rational
): ConformalQuantileResult => {
  checkScores(calScores, "calScore");
  const rank = conformalRank(calScores.length, alpha);
  return rank === 0
    ? { tag: "empty", rank: 0 }
    : rank > calScores.length
      ? { tag: "unbounded", rank }
      : { tag: "finite", threshold: kthScore(calScores, rank), rank };
};

/** Calibrated conformal prediction set bridged to `Bel`: singleton=`BEL_T`, empty=`BEL_F`, ambiguous=`BEL_U`. */
export const conformalPredictSet = <T>(
  calScores: readonly Rational[],
  alpha: Rational,
  candidates: readonly ConformalCandidate<T>[]
): ConformalPredictionResult<T> => {
  const threshold = conformalQuantile(calScores, alpha);
  for (const c of candidates) {
    checkRat(c.score, "candidate.score");
  }
  const set =
    threshold.tag === "empty"
      ? []
      : threshold.tag === "unbounded"
        ? candidates.map((c) => c.label)
        : candidates
            .filter((c) => ratCmp(c.score, threshold.threshold) <= 0)
            .map((c) => c.label);
  const predictionBel =
    set.length === 1 ? BEL_T : set.length === 0 ? BEL_F : BEL_U;
  return { threshold, set, predictionBel };
};

/** Exact LOO coverage count & rational ratio `covered / (n + 1) >= 1 - alpha`. */
export const looConformalCoverage = (
  allScores: readonly Rational[],
  alpha: Rational
): LooConformalCoverageResult => {
  assertRange(allScores.length > 0, "looConformalCoverage requires >= 1 score");
  checkScores(allScores, "score");
  const total = allScores.length;
  const n = total - 1;
  const rank = conformalRank(n, alpha);
  // Equivalent to LOO threshold by `Uncertainty.loo_threshold_iff_pooled`.
  let covered = 0;
  if (rank > n) {
    covered = total;
  } else if (rank >= 1) {
    const pooled = kthScore(allScores, rank);
    covered = allScores.filter((s) => ratCmp(s, pooled) <= 0).length;
  }
  const coverage = rat(BigInt(covered), BigInt(total));
  const target = ratSub(RAT_ONE, rat(alpha.num, alpha.den));
  return {
    covered,
    total,
    coverage,
    target,
    rank,
    meetsGuarantee: ratCmp(coverage, target) >= 0,
  };
};

/* ── 2. TrueTime Clock-Uncertainty Interval Algebra (`T-05`) ───────────── */

export interface TTInterval {
  readonly earliest: bigint;
  readonly latest: bigint;
}

/** Validated TrueTime interval `[earliest, latest]`; throws if inverted. */
export const mkTTInterval = (earliest: bigint, latest: bigint): TTInterval =>
  Object.freeze(checkTT({ earliest, latest }));
/** Membership predicate `earliest <= t <= latest` (`Uncertainty.ttContains`). */
export const ttContains = (iv: TTInterval, t: bigint): boolean =>
  checkTT(iv).earliest <= t && t <= iv.latest;
/** Precision refinement `wide.earliest <= narrow.earliest && narrow.latest <= wide.latest`. */
export const ttRefines = (wide: TTInterval, narrow: TTInterval): boolean =>
  checkTT(wide, "wide").earliest <= checkTT(narrow, "narrow").earliest &&
  narrow.latest <= wide.latest;
/** Causal precedence bridged to `Bel`: strictly before=`BEL_T`, after=`BEL_F`, overlap/touch=`BEL_U`. */
export const ttBefore = (a: TTInterval, b: TTInterval): Bel => {
  checkTT(a, "a");
  checkTT(b, "b");
  return a.latest < b.earliest ? BEL_T : b.latest < a.earliest ? BEL_F : BEL_U;
};
/** Spanner commit-wait predicate (`commit.latest < now.earliest`). */
export const ttCommitWaitSatisfied = (
  commit: TTInterval,
  now: TTInterval
): boolean => checkTT(commit, "commit").latest < checkTT(now, "now").earliest;
/** Tightens two readings of one instant via intersection; `undefined` if disjoint. */
export const ttTighten = (
  a: TTInterval,
  b: TTInterval
): TTInterval | undefined => {
  checkTT(a, "a");
  checkTT(b, "b");
  const earliest = a.earliest > b.earliest ? a.earliest : b.earliest;
  const latest = a.latest < b.latest ? a.latest : b.latest;
  return earliest <= latest ? mkTTInterval(earliest, latest) : undefined;
};

/* ── 3. Commutative Provenance Semirings (`K`-Relations, `S-05`) ───────── */

export interface KSemiring<K> {
  readonly add: (a: K, b: K) => K;
  readonly eq: (a: K, b: K) => boolean;
  readonly isZero: (a: K) => boolean;
  readonly mul: (a: K, b: K) => K;
  readonly one: K;
  readonly zero: K;
}

export type TropicalValue =
  | { readonly tag: "inf" }
  | { readonly tag: "fin"; readonly value: bigint };

export const TROPICAL_INF: TropicalValue = Object.freeze({ tag: "inf" });
export const tropicalFin = (value: bigint): TropicalValue =>
  Object.freeze({ tag: "fin", value });

const mkSemiring = <K>(s: KSemiring<K>): KSemiring<K> => Object.freeze(s);
const mkHom = <K1, K2>(h: KHom<K1, K2>): KHom<K1, K2> => Object.freeze(h);

export const BOOL_SEMIRING: KSemiring<boolean> = mkSemiring({
  zero: false,
  one: true,
  add: (a, b) => a || b,
  mul: (a, b) => a && b,
  eq: (a, b) => a === b,
  isZero: (a) => !a,
});

export const NAT_SEMIRING: KSemiring<bigint> = mkSemiring({
  zero: 0n,
  one: 1n,
  add: (a, b) => checkNat(a) + checkNat(b),
  mul: (a, b) => checkNat(a) * checkNat(b),
  eq: (a, b) => checkNat(a) === checkNat(b),
  isZero: (a) => checkNat(a) === 0n,
});

export const TROPICAL_SEMIRING: KSemiring<TropicalValue> = mkSemiring({
  zero: TROPICAL_INF,
  one: tropicalFin(0n),
  add: (a, b) =>
    a.tag === "inf" ? b : b.tag === "inf" ? a : a.value <= b.value ? a : b,
  mul: (a, b) =>
    a.tag === "inf" || b.tag === "inf"
      ? TROPICAL_INF
      : tropicalFin(a.value + b.value),
  eq: (a, b) =>
    a.tag === "inf" ? b.tag === "inf" : b.tag === "fin" && a.value === b.value,
  isZero: (a) => a.tag === "inf",
});

export const QPOS_SEMIRING: KSemiring<Rational> = mkSemiring({
  zero: RAT_ZERO,
  one: RAT_ONE,
  add: (a, b) => ratAdd(checkQPos(a), checkQPos(b)),
  mul: (a, b) => ratMul(checkQPos(a), checkQPos(b)),
  eq: (a, b) => ratCmp(checkQPos(a), checkQPos(b)) === 0,
  isZero: (a) => checkQPos(a).num === 0n,
});

export type KRelation<K> = ReadonlyMap<string, K>;
export interface KHom<K1, K2> {
  readonly map: (value: K1) => K2;
  readonly source: KSemiring<K1>;
  readonly target: KSemiring<K2>;
}

const defaultPairKey = (a: string, b: string): string => JSON.stringify([a, b]);
const nonZero = <K>(S: KSemiring<K>, r: KRelation<K>): [string, K][] =>
  [...r].filter(([, w]) => !S.isZero(w));
const addK = <K>(S: KSemiring<K>, m: Map<string, K>, k: string, w: K): void => {
  if (S.isZero(w)) {
    return;
  }
  const prev = m.get(k);
  const next = prev === undefined ? S.add(S.zero, w) : S.add(prev, w);
  if (S.isZero(next)) {
    m.delete(k);
  } else {
    m.set(k, next);
  }
};

export const kEmpty = <K>(): KRelation<K> => new Map();
export const kRelFromEntries = <K>(
  S: KSemiring<K>,
  entries: Iterable<readonly [string, K]>
): KRelation<K> => {
  const out = new Map<string, K>();
  for (const [k, w] of entries) {
    addK(S, out, k, w);
  }
  return out;
};
export const kRelWeight = <K>(
  S: KSemiring<K>,
  r: KRelation<K>,
  k: string
): K => {
  const w = r.get(k);
  return w === undefined || S.isZero(w) ? S.zero : S.add(S.zero, w);
};
export const kRelEq = <K>(
  S: KSemiring<K>,
  r1: KRelation<K>,
  r2: KRelation<K>
): boolean =>
  [...r1].every(([k, w]) => S.eq(w, r2.get(k) ?? S.zero)) &&
  [...r2].every(([k, w]) => r1.has(k) || S.eq(S.zero, w));
export const kUnion = <K>(
  S: KSemiring<K>,
  r1: KRelation<K>,
  r2: KRelation<K>
): KRelation<K> => kRelFromEntries(S, [...r1, ...r2]);
export const kJoin = <K>(
  S: KSemiring<K>,
  r1: KRelation<K>,
  r2: KRelation<K>,
  pairKey: (a: string, b: string) => string = defaultPairKey
): KRelation<K> => {
  const [e1, e2, out] = [nonZero(S, r1), nonZero(S, r2), new Map<string, K>()];
  for (const [ka, wa] of e1) {
    for (const [kb, wb] of e2) {
      addK(S, out, pairKey(ka, kb), S.mul(wa, wb));
    }
  }
  return out;
};
export const kSelect = <K>(
  S: KSemiring<K>,
  r: KRelation<K>,
  pred: (key: string) => boolean
): KRelation<K> =>
  kRelFromEntries(
    S,
    nonZero(S, r).filter(([k]) => pred(k))
  );
export const kProject = <K>(
  S: KSemiring<K>,
  r: KRelation<K>,
  proj: (key: string) => string
): KRelation<K> =>
  kRelFromEntries(
    S,
    [...r].map(([k, w]) => [proj(k), w])
  );
export const kMapHom = <K1, K2>(
  hom: KHom<K1, K2>,
  r: KRelation<K1>
): KRelation<K2> => {
  const { source: S1, target: S2, map } = hom;
  const okHom =
    S2.isZero(map(S1.zero)) &&
    S2.eq(map(S1.one), S2.one) &&
    S2.eq(map(S1.add(S1.one, S1.one)), S2.add(S2.one, S2.one));
  assertRange(okHom, "Hom must preserve 0, 1, and 1 + 1");
  return kRelFromEntries(
    S2,
    nonZero(S1, r).map(([k, w]) => [k, map(w)])
  );
};

export const NAT_TO_BOOL_HOM: KHom<bigint, boolean> = mkHom({
  source: NAT_SEMIRING,
  target: BOOL_SEMIRING,
  map: (n) => checkNat(n) > 0n,
});
export const QPOS_TO_BOOL_HOM: KHom<Rational, boolean> = mkHom({
  source: QPOS_SEMIRING,
  target: BOOL_SEMIRING,
  map: (q) => checkQPos(q).num > 0n,
});
export const NAT_TO_QPOS_HOM: KHom<bigint, Rational> = mkHom({
  source: NAT_SEMIRING,
  target: QPOS_SEMIRING,
  map: (n) => rat(checkNat(n), 1n),
});
/** Exact bridge from `NAT_SEMIRING` K-relations to positive `@lionlang/core` `ZSet`. */
export const kRelNatToZSet = (r: KRelation<bigint>): ZSet<string> =>
  new Map(nonZero(NAT_SEMIRING, r));

/* ── 4. Exact-Q Discrete Bayesian Update (`S-05`) ──────────────────────── */

export interface BayesPosteriorResult {
  readonly evidence: Rational;
  readonly posterior: readonly Rational[];
}

/** Exact-Q Bayes posterior; throws on length mismatch or negative entries; `undefined` when `Z = 0`. */
export const bayesPosterior = (
  prior: readonly Rational[],
  likelihood: readonly Rational[]
): BayesPosteriorResult | undefined => {
  assertRange(
    prior.length === likelihood.length,
    "Prior/likelihood length mismatch"
  );
  let evidence = RAT_ZERO;
  const joint = prior.map((p, i) => {
    const l = likelihood[i];
    if (l === undefined) {
      throw new RangeError(`Missing likelihood[${i}]`);
    }
    const w = ratMul(checkQPos(p, "prior"), checkQPos(l, "likelihood"));
    evidence = ratAdd(evidence, w);
    return w;
  });
  return evidence.num === 0n
    ? undefined
    : { posterior: joint.map((w) => ratDiv(w, evidence)), evidence };
};

const RAT_HALF: Rational = rat(1n, 2n);

/** Exact-Q Bayes certainty (`threshold` in `(1/2, 1]`) bridged to `Bel`: `undefined`/ambiguous=`BEL_U`, `>= threshold`=`BEL_T`, `0`=`BEL_F`. */
export const bayesCertainty = (
  prior: readonly Rational[],
  likelihood: readonly Rational[],
  hypothesisIdx: number,
  threshold: Rational = RAT_ONE
): Bel => {
  const okIdx = Number.isSafeInteger(hypothesisIdx) && hypothesisIdx >= 0;
  assertRange(okIdx, "Invalid hypothesisIdx");
  checkRat(threshold, "threshold");
  const okT =
    ratCmp(threshold, RAT_HALF) > 0 && ratCmp(threshold, RAT_ONE) <= 0;
  assertRange(okT, "threshold not in (1/2, 1]");
  const prob = bayesPosterior(prior, likelihood)?.posterior[hypothesisIdx];
  if (prob === undefined) {
    return BEL_U;
  }
  return ratCmp(prob, threshold) >= 0 ? BEL_T : prob.num === 0n ? BEL_F : BEL_U;
};
