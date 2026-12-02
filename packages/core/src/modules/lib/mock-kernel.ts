// Generated from specs/mock-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified kernel for test-only contract mock gating, monotonic VirtualClock advancement, and single-step shared-interface write limits.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] mockAllowed is always false outside testMode (proved: true, proof/valid?: true)
 * - [prove] virtualClockAdvance never moves time backwards (proved: true, proof/valid?: true)
 * - [prove] sharedStepValid rejects two writes or a read-then-write race (proved: true, proof/valid?: true)
 */

/** Whether contract mock instantiation is permitted: strictly true only inside testMode. */
export const mockAllowed = (testMode: boolean): boolean =>
  testMode === true;

/** Advances a deterministic VirtualClock to targetMs without ever moving time backwards. */
export const virtualClockAdvance = (nowMs: number, targetMs: number): number =>
  targetMs > nowMs ? targetMs : nowMs;

/** Whether a shared-interface method path obeys single-step atomicity: at most one external write and no read-before-write TOCTOU pair. */
export const sharedStepValid = (readsBeforeWrite: number, externalWrites: number): boolean =>
  (externalWrites <= 1) && ((externalWrites === 0) || (readsBeforeWrite === 0));
