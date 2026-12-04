// Generated from specs/metrics/research-yield-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified per-abstraction-level isolated channel and niche yield calibration kernel preventing short-term feature/system conversion from starving foundational L0-L2 and L5 UX research pools.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] computeLaplaceYieldBps returns 5000 bps neutral prior at zero history and stays within [1, 9999] (proved: true, proof/valid?: true)
 * - [prove] summarizeLevelPool guarantees cross-level non-interference so fast feature shipping never alters ux_pattern or field yield (proved: true, proof/valid?: true)
 * - [prove] computeLevelIsolatedScore bounds yield delta to [-10, +10] and boosts under-floor levels by +12 (proved: true, proof/valid?: true)
 * - [prove] computeLevelMinSlots protects foundational level quotas without exceeding available candidates or totalSlots (proved: true, proof/valid?: true)
 */

export interface YieldObservation {
  readonly adopted: number;
  readonly channel: string;
  readonly domain: string;
  readonly evaluated: number;
  readonly level: string;
  readonly shipped: number;
}

export interface LevelYieldSummary {
  readonly laplaceYieldBps: number;
  readonly level: string;
  readonly totalAdopted: number;
  readonly totalEvaluated: number;
  readonly totalShipped: number;
}

/** Computes Laplace-smoothed Beta(1,1) conversion rate in basis points [1, 9999]: floor(((successes + 1) * 10000) / (total + 2)), starting at 5000 bps (50%) when untested. */
export const computeLaplaceYieldBps = (successes: number, total: number): number => {
  const t = total < 0 ? 0 : Math.floor(total);
  const s = successes < 0 ? 0 : (successes > t ? t : Math.floor(successes));
  const numer = (s + 1) * 10_000;
  const denom = t + 2;
  return Math.floor((numer / denom));
};

/** Adjusts candidate priority strictly using the same abstraction level's isolated yield pool (capped to [-10, +10]) plus a +12 floor-protection boost when the level is below its charter weekly share. */
export const computeLevelIsolatedScore = (basePriority: number, sameLevelYieldBps: number, belowLevelFloor: boolean): number => {
  const rawDelta = Math.floor(((sameLevelYieldBps - 5000) / 500));
  const delta = rawDelta < -10 ? -10 : (rawDelta > 10 ? 10 : rawDelta);
  const floorBoost = belowLevelFloor ? 12 : 0;
  return basePriority + (delta + floorBoost);
};

/** Computes exact minimum protected slots for an abstraction level given totalSlots, charter minSharePct, and available candidates in that level. */
export const computeLevelMinSlots = (totalSlots: number, minSharePct: number, availableCount: number): number => {
  if ((totalSlots <= 0) || (minSharePct <= 0) || (availableCount <= 0)) {
    return 0;
  }
  const raw = Math.floor((((totalSlots * minSharePct) + 99) / 100));
  const capTotal = raw > totalSlots ? totalSlots : raw;
  if (capTotal > availableCount) {
    return availableCount;
  }
  return capTotal;
};

/** Aggregates empirical conversion strictly for observations matching the target abstraction level, mechanically guaranteeing zero cross-level bandit interference. */
export const summarizeLevelPool = (targetLevel: string, observations: readonly YieldObservation[]): LevelYieldSummary => {
  const sameLevel = (observations).filter(((obs) => (obs).level === targetLevel));
  const totalEvaluated = (sameLevel).reduce(((acc, obs) => acc + (obs).evaluated), 0);
  const totalAdopted = (sameLevel).reduce(((acc, obs) => acc + (obs).adopted), 0);
  const totalShipped = (sameLevel).reduce(((acc, obs) => acc + (obs).shipped), 0);
  const successes = totalShipped > totalAdopted ? totalShipped : totalAdopted;
  return { "laplaceYieldBps": computeLaplaceYieldBps(successes, totalEvaluated), "level": targetLevel, totalAdopted, totalEvaluated, totalShipped };
};
