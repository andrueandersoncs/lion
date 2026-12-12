// Generated from specs/mock-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified kernel for test-only contract mock gating, monotonic VirtualClock advancement, and single-step shared-interface write limits.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] mockAllowed agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] virtualClockAdvance agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] mockAllowed is always false outside testMode (proved: true, proof/valid?: true)
 * - [prove] virtualClockAdvance never moves time backwards (proved: true, proof/valid?: true)
 */

/** Whether contract mock instantiation is permitted: strictly true only inside testMode. */
export const mockAllowed = (testMode: boolean): boolean =>
  testMode === true;

/** Advances a deterministic VirtualClock to targetMs without ever moving time backwards. */
export const virtualClockAdvance = (nowMs: number, targetMs: number): number =>
  targetMs > nowMs ? targetMs : nowMs;
