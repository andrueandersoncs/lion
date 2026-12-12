// Generated from specs/journal-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified write-ahead journal range-filtering, copy-on-write fork partition, checkpoint capping, and optimistic-concurrency conflict kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] entryInRange agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] shouldReadOverlay agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] Forked WAL partition is exact and disjoint across parent and overlay for all revisions after >= 0, base >= 0, upTo >= after, r >= 0 (proved: true, proof/valid?: true)
 * - [prove] forkedCheckpointCap never exceeds baseRevision or atOrBeforeRevision and is exact below baseRevision (proved: true, proof/valid?: true)
 * - [prove] Adjacent journal ranges (a, b] and (b, c] partition (a, c] disjointly for all integers a <= b <= c and r (proved: true, proof/valid?: true)
 * - [prove] hasRevisionConflict is false when absent or matching and true whenever expected differs from current (proved: true, proof/valid?: true)
 */

/** Whether a journal entry at `revision` falls within `(afterRevision, upToRevision]` (unbounded above when `upToRevision` is undefined). */
export const entryInRange = (revision: number, afterRevision: number, upToRevision: number | undefined): boolean =>
  (revision > afterRevision) && ((upToRevision === undefined) || (revision <= upToRevision));

/** Upper revision cap when falling back from a forked overlay to its parent store's checkpoints. */
export const forkedCheckpointCap = (baseRevision: number, atOrBeforeRevision: number | undefined): number =>
  atOrBeforeRevision === undefined ? baseRevision : Math.min(atOrBeforeRevision, baseRevision);

/** Upper revision bound for reading the parent store on a forked branch, or -1 when `afterRevision >= baseRevision`. */
export const forkedParentReadCap = (afterRevision: number, baseRevision: number, upToRevision: number | undefined): number => {
  if (afterRevision >= baseRevision) {
    return -1;
  }
  if (upToRevision === undefined) {
    return baseRevision;
  }
  return Math.min(upToRevision, baseRevision);
};

/** Exclusive lower revision bound for reading a forked branch's overlay store. */
export const forkedOverlayAfter = (afterRevision: number, baseRevision: number): number =>
  Math.max(afterRevision, baseRevision);

/** Whether a forked range read `(afterRevision, upToRevision]` can contain entries in the overlay (`> baseRevision`). */
export const shouldReadOverlay = (baseRevision: number, upToRevision: number | undefined): boolean =>
  (upToRevision === undefined) || (upToRevision > baseRevision);

/** True when an optimistic concurrency `expectedRevision` is supplied and differs from `currentRevision`. */
export const hasRevisionConflict = (expectedRevision: number | undefined, currentRevision: number): boolean =>
  (expectedRevision !== undefined) && (expectedRevision !== currentRevision);
