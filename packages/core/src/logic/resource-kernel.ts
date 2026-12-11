// Generated from specs/resource-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified cooperative Datalog cancellation stride, structural slot accounting, and bounded resource-budget clamping kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] checkedSlotBudget rejects negative inputs and budgets where used + added > maxSlots (proved: true, proof/valid?: true)
 * - [prove] effectiveSlotLimit stays in [0, hardMax] and never exceeds requested when positive (proved: true, proof/valid?: true)
 * - [prove] tupleSlotCost is non-negative and grows monotonically with rowCount for positive arity (proved: true, proof/valid?: true)
 * - [prove] shouldPollBudget triggers on positive multiples of stride and always when stride <= 1 (proved: true, proof/valid?: true)
 */

/** Default cooperative cancellation and clock polling stride (power of two). */
export const WORK_TICK_STRIDE: number = 512;

/** Default structural intermediate slot ceiling when bounded execution is requested. */
export const DEFAULT_MAX_SLOTS: number = 2_000_000;

/** True iff non-negative `usedSlots + addedSlots` fits within positive `maxSlots` without underflow or negative bypass. */
export const checkedSlotBudget = (usedSlots: number, addedSlots: number, maxSlots: number): boolean =>
  (usedSlots >= 0) && (addedSlots >= 0) && (maxSlots > 0) && ((usedSlots + addedSlots) <= maxSlots);

/** Clamps a requested slot budget against a hard upper ceiling, returning `0` when either bound is non-positive. */
export const effectiveSlotLimit = (requested: number, hardMax: number): number =>
  (requested <= 0) || (hardMax <= 0) ? 0 : Math.min(requested, hardMax);

/** Structural slot cost of `rowCount` tuples of `arity` columns (`0` when either is non-positive). */
export const tupleSlotCost = (arity: number, rowCount: number): number =>
  (arity <= 0) || (rowCount <= 0) ? 0 : (arity * rowCount);

/** True when cooperative work ticker at `ticks` should poll wall-clock deadline / cancellation for `stride`. */
export const shouldPollBudget = (ticks: number, stride: number): boolean =>
  (stride <= 1) || (!(ticks <= 0) && ((Math.floor((ticks / stride)) * stride) === ticks));
