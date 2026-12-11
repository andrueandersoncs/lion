// Generated from specs/optimistic-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified optimistic transaction overlay queue-bounding, watermark supersession, and status transition kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] canEnqueueOptimistic never admits when pendingCount >= maxPending or maxPending <= 0 (proved: true, proof/valid?: true)
 * - [prove] isPendingSuperseded holds iff confirmedAtTx > 0 and baseTx >= confirmedAtTx (proved: true, proof/valid?: true)
 * - [prove] nextOverlayStatus exhaustively partitions all 8 boolean lifecycle combinations with exact precedence (proved: true, proof/valid?: true)
 */

/** True iff pending optimistic queue size is non-negative and strictly below positive `maxPending`. */
export const canEnqueueOptimistic = (pendingCount: number, maxPending: number): boolean =>
  (pendingCount >= 0) && (maxPending > 0) && (pendingCount < maxPending);

/** True iff confirmed `baseTx` has reached or passed a positive `confirmedAtTx` watermark. */
export const isPendingSuperseded = (confirmedAtTx: number, baseTx: number): boolean =>
  (confirmedAtTx > 0) && (baseTx >= confirmedAtTx);

/** Determines canonical optimistic tx lifecycle status (`abandoned` > `conflict` > `confirmed` > `pending`). */
export const nextOverlayStatus = (confirmed: boolean, conflict: boolean, abandoned: boolean): string => {
  if (abandoned) {
    return "abandoned";
  }
  if (conflict) {
    return "conflict";
  }
  if (confirmed) {
    return "confirmed";
  }
  return "pending";
};
