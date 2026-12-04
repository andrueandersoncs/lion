// Generated from specs/metrics/research-frontier-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified MAP-Elites research frontier scheduler kernel computing niche keys, guaranteed uncovered-niche exploration quotas, priority scores, and deterministic batch selection across domains and 6 abstraction levels.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] computeExploreQuota enforces exact 20 percent ceiling bounds across weekly batch sizes (proved: true, proof/valid?: true)
 * - [prove] computeFrontierPriority strictly elevates human inbox and uncovered MAP-Elites niches (proved: true, proof/valid?: true)
 * - [prove] nicheKey builds unambiguous domain::level keys (proved: true, proof/valid?: true)
 * - [prove] selectFrontierBatch orders by descending priority and reserves uncovered exploration quota (proved: true, proof/valid?: true)
 */

export interface FrontierCandidate {
  readonly domain: string;
  readonly id: string;
  readonly isInbox: boolean;
  readonly level: string;
  readonly leverageScore: number;
  readonly noveltyScore: number;
  readonly outOfModelMass: number;
}

export interface ScoredCandidate {
  readonly explore: boolean;
  readonly id: string;
  readonly score: number;
}

/** Returns the canonical composite key for a (domain, level) niche in the MAP-Elites archive. */
export const nicheKey = (domain: string, level: string): string =>
  `${domain}${"::"}${level}`;

/** Computes the exact integer minimum exploration slots ceil(totalSlots * minExplorePct / 100), clamped to [0, totalSlots]. */
export const computeExploreQuota = (totalSlots: number, minExplorePct: number): number => {
  if ((totalSlots <= 0) || (minExplorePct <= 0)) {
    return 0;
  }
  if (minExplorePct >= 100) {
    return totalSlots;
  }
  const numer = (totalSlots * minExplorePct) + 99;
  const q = Math.floor((numer / 100));
  if (q > totalSlots) {
    return totalSlots;
  }
  return q;
};

/** Computes deterministic frontier priority weighting human inbox overrides, uncovered MAP-Elites niches, novelty, Lion leverage, and Bayesian out-of-model mass. */
export const computeFrontierPriority = (isInbox: boolean, isUncoveredNiche: boolean, noveltyScore: number, leverageScore: number, outOfModelMass: number): number => {
  const inboxBonus = isInbox ? 100 : 0;
  const nicheBonus = isUncoveredNiche ? 40 : 0;
  return inboxBonus + nicheBonus + (noveltyScore * 25) + (leverageScore * 25) + (outOfModelMass * 20);
};

/** Returns true iff a candidate targets an uncovered niche or carries Bayesian out-of-model mass >= 0.35. */
export const isExplorationCandidate = (candidate: FrontierCandidate, exploredNicheKeys: readonly string[]): boolean => {
  const key = nicheKey((candidate).domain, (candidate).level);
  return !((exploredNicheKeys).includes(key)) || ((candidate).outOfModelMass >= 0.35);
};

/** Returns true iff candidate a ranks strictly ahead of b (higher priority score, breaking ties by ascending id). */
export const scoredBefore = (a: ScoredCandidate, b: ScoredCandidate): boolean => {
  const sa = (a).score;
  const sb = (b).score;
  return (sa > sb) || ((sa === sb) && ((a).id < (b).id));
};

/** Selects up to maxSlots unique frontier candidate IDs, filling at least computeExploreQuota(maxSlots, minExplorePct) exploration slots first before filling remaining slots by priority. */
export const selectFrontierBatch = (candidates: readonly FrontierCandidate[], exploredNicheKeys: readonly string[], maxSlots: number, minExplorePct: number): readonly string[] => {
  if (maxSlots <= 0) {
    return [];
  }
  const quota = computeExploreQuota(maxSlots, minExplorePct);
  const scored = (candidates).map(((c) => {
  const key = nicheKey((c).domain, (c).level);
  const uncovered = !((exploredNicheKeys).includes(key));
  const explore = isExplorationCandidate(c, exploredNicheKeys);
  const score = computeFrontierPriority((c).isInbox, uncovered, (c).noveltyScore, (c).leverageScore, (c).outOfModelMass);
  return { explore, "id": (c).id, score };
}));
  const sorted = [...(scored)].sort((__a, __b) => { const __before = scoredBefore; if (__before(__a, __b)) { return -1; } return __before(__b, __a) ? 1 : 0; });
  const exploreIds = (((sorted).filter(((item) => (item).explore))).map(((item) => (item).id))).slice(0, quota);
  const restIds = ((sorted).filter(((item) => !((exploreIds).includes((item).id))))).map(((item) => (item).id));
  return ([...(exploreIds), ...(restIds)]).slice(0, maxSlots);
};
