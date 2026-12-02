// Generated from specs/spine-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified DBSP Z-set spine weight algebra, LSM flush/compaction threshold bounds, and semi-join pushdown probe budget kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] Z-set weight cancellation, retraction non-positivity, and live-weight non-negativity hold for all integers w, d (proved: true, proof/valid?: true)
 * - [prove] LSM configuration clamps enforce lower bounds (1, 2, 1) and are idempotent for all integers m, c, b (proved: true, proof/valid?: true)
 * - [prove] Pushdown probe budget preserves single-candidate bounds and flush/compaction triggers are monotone (proved: true, proof/valid?: true)
 * - [prove] zoneMayOverlap and zoneContainsPoint never produce false negatives for any shared integer witness (proved: true, proof/valid?: true)
 */

/** Clamps the LSM memtable flush limit to at least 1 entry. */
export const clampMemtableLimit = (limit: number): number =>
  Math.max(1, limit);

/** Clamps the LSM tiered compaction run-count threshold to at least 2 runs. */
export const clampCompactionThreshold = (threshold: number): number =>
  Math.max(2, threshold);

/** Clamps the LRU block cache capacity to at least 1 block. */
export const clampMaxCachedBlocks = (blocks: number): number =>
  Math.max(1, blocks);

/** Accumulates a signed Z-set weight delta onto a tuple's current weight. */
export const zsetWeightStep = (current: number, delta: number): number =>
  current + delta;

/** Converts a retraction weight into a non-positive Z-set delta (`-|weight|`). */
export const retractWeightDelta = (weight: number): number =>
  0 - Math.abs(weight);

/** Floors a summed Z-set weight at 0 so tombstoned tuples report 0 live multiplicity. */
export const clampLiveWeight = (total: number): number =>
  Math.max(0, total);

/** True when the resident memtable size has reached or exceeded the flush limit. */
export const shouldFlushMemtable = (memtableSize: number, limit: number): boolean =>
  memtableSize >= limit;

/** True when the SST run count has reached or exceeded the compaction threshold. */
export const shouldCompactRuns = (runCount: number, threshold: number): boolean =>
  runCount >= threshold;

/** True when expanding `currentProbes` by `candidates` stays within `maxProbes`. */
export const probeBudgetFits = (currentProbes: number, candidates: number, maxProbes: number): boolean =>
  (currentProbes * candidates) <= maxProbes;

/** True when a run's numeric min/max zone `[zoneMin, zoneMax]` can overlap query interval `[queryMin, queryMax]`. */
export const zoneMayOverlap = (zoneMin: number, zoneMax: number, queryMin: number, queryMax: number): boolean =>
  (zoneMin <= queryMax) && (queryMin <= zoneMax);

/** True when a numeric point `value` lies within a run's `[zoneMin, zoneMax]` zone map. */
export const zoneContainsPoint = (zoneMin: number, zoneMax: number, value: number): boolean =>
  zoneMayOverlap(zoneMin, zoneMax, value, value);
