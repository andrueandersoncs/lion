// Generated from specs/bitemporal-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified bitemporal half-open valid-time interval (`valid-at`, `valid-between`, `valid-during`) and transaction supersession kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isValidTimeWindow is strict irreflexive and asymmetric over all integers (proved: true, proof/valid?: true)
 * - [prove] validWindowCoversPoint enforces half-open [validFrom, validTo) semantics (proved: true, proof/valid?: true)
 * - [prove] validWindowCoversRange strictly implies validWindowOverlaps and point coverage at rangeStart, and validWindowOverlaps rejects inverted or empty windows (proved: true, proof/valid?: true)
 * - [prove] supersedesEarlierTx is strict total order antisymmetric on integers (proved: true, proof/valid?: true)
 */

/** True iff half-open valid-time window `[validFrom, validTo)` is non-empty (`validFrom < validTo`). */
export const isValidTimeWindow = (validFrom: number, validTo: number): boolean =>
  validFrom < validTo;

/** True iff half-open valid-time window (with optional lower/upper bounds) covers instant `at` (`validFrom <= at < validTo`). */
export const validWindowCoversPoint = (hasFrom: boolean, validFrom: number, hasTo: boolean, validTo: number, at: number): boolean =>
  (!(hasFrom) || (validFrom <= at)) && (!(hasTo) || (at < validTo));

/** True iff half-open valid-time window overlaps non-empty query range `[rangeStart, rangeEnd)` (`valid-between`). */
export const validWindowOverlaps = (hasFrom: boolean, validFrom: number, hasTo: boolean, validTo: number, rangeStart: number, rangeEnd: number): boolean =>
  (rangeStart < rangeEnd) && (!(hasFrom) || !(hasTo) || (validFrom < validTo)) && (!(hasFrom) || (validFrom < rangeEnd)) && (!(hasTo) || (rangeStart < validTo));

/** True iff half-open valid-time window contains the entire non-empty query range `[rangeStart, rangeEnd)` (`valid-during`). */
export const validWindowCoversRange = (hasFrom: boolean, validFrom: number, hasTo: boolean, validTo: number, rangeStart: number, rangeEnd: number): boolean =>
  (rangeStart < rangeEnd) && (!(hasFrom) || !(hasTo) || (validFrom < validTo)) && (!(hasFrom) || (validFrom <= rangeStart)) && (!(hasTo) || (rangeEnd <= validTo));

/** True iff transaction `candidateTx` strictly supersedes `priorTx`. */
export const supersedesEarlierTx = (candidateTx: number, priorTx: number): boolean =>
  candidateTx > priorTx;
