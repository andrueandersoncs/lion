// Generated from specs/weights-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified stage/level arithmetic, half-open answer-interval intersection, and internal-relation classification kernel for incremental Datalog maintenance.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] intervalHoldsAt agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] Stage boundaries partition non-negative levels cleanly and nextStageStart strictly advances every level into stage + 1 (proved: true, proof/valid?: true)
 * - [prove] Half-open answer interval intersection holds at level t iff both input intervals hold at t for all integers (proved: true, proof/valid?: true)
 * - [prove] candidateLevel strictly increases non-negative from levels and isHiddenRelation separates internal from user relations (proved: true, proof/valid?: true)
 */

/** The invention stage containing `level` (`Math.floor(level / 2**32)`). */
export const stageOf = (level: number): number =>
  Math.floor((level / 4_294_967_296));

/** The last level of `stage`, where rules that invent values are evaluated. */
export const endOf = (stage: number): number =>
  ((stage * 4_294_967_296) + 4_294_967_296) - 1;

/** The first level of the stage strictly following the stage of `level`. */
export const nextStageStart = (level: number): number =>
  (stageOf(level) + 1) * 4_294_967_296;

/** Lower bound of the intersection of two answer validity intervals. */
export const intersectFrom = (since: number, seen: number): number =>
  Math.max(since, seen);

/** Exclusive upper bound of the intersection of two answer validity intervals. */
export const intersectUntil = (before: number, until: number): number =>
  Math.min(before, until);

/** Whether half-open validity interval `[from, until)` holds at `level`. */
export const intervalHoldsAt = (from: number, until: number, level: number): boolean =>
  (from <= level) && (level < until);

/** Derivation level of a candidate answer (`0` when no group row was read, else `from + 1`). */
export const candidateLevel = (from: number | undefined): number =>
  from === undefined ? 0 : (from + 1);

/** True for internal maintenance relations (`\u0000edge`, `\u0000trigger^...`, `\u0000match^...`). */
export const isHiddenRelation = (relation: string): boolean =>
  (relation === "\u0000edge") || (relation).startsWith("\u0000trigger^") || (relation).startsWith("\u0000match^");
