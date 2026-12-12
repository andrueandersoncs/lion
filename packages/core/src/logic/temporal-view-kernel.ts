// Generated from specs/temporal-view-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified temporal database view (as-of, since, tx-range) visibility and assertion/retraction weight kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] applyDatomAdded agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] visibleAsOf and visibleSince strictly partition all integer transaction ids (proved: true, proof/valid?: true)
 * - [prove] txInRange holds iff startTx <= tx <= endTx for finite bounds (proved: true, proof/valid?: true)
 */

/** Whether a transaction at `tx` is visible in an `as-of` view at `cutoff` (`tx <= cutoff`). */
export const visibleAsOf = (tx: number, cutoff: number): boolean =>
  tx <= cutoff;

/** Whether a transaction at `tx` is visible in a `since` view after `cutoff` (`tx > cutoff`). */
export const visibleSince = (tx: number, cutoff: number): boolean =>
  tx > cutoff;

/** Whether transaction `tx` falls within the inclusive `[startTx, endTx]` range (with `null` meaning unbounded on that side). */
export const txInRange = (tx: number, startTx: number | undefined, endTx: number | undefined): boolean =>
  ((startTx === undefined) || (tx >= startTx)) && ((endTx === undefined) || (tx <= endTx));

/** Updates presence flag for a fact given an ordered history datom (`added = true` asserts, `added = false` retracts). */
export const applyDatomAdded = (added: boolean): boolean =>
  added;
