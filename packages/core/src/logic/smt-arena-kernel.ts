// Generated from specs/smt-arena-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified kernel for hash-consed SMT term arena deduplication bounds and deterministic rlimit solver budgets.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] nextRlimitUsed agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isValidRlimit agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] rlimitExceeded holds iff used > limit for all integers (proved: true, proof/valid?: true)
 * - [prove] nextRlimitUsed is monotonic for all non-negative step costs (proved: true, proof/valid?: true)
 * - [prove] arenaNextSize never shrinks and grows by at most 1, staying invariant on duplicate intern (proved: true, proof/valid?: true)
 */

/** Whether a solver resource-unit budget (rlimit) is positive. */
export const isValidRlimit = (limit: number): boolean =>
  limit > 0;

/** Advances deterministic rlimit usage by a non-negative step cost. */
export const nextRlimitUsed = (used: number, cost: number): number =>
  used + cost;

/** Whether deterministic resource usage has exceeded the configured rlimit budget. */
export const rlimitExceeded = (used: number, limit: number): boolean =>
  used > limit;

/** Returns the hash-consed arena node count after interning a term: unchanged when already present, +1 when new. */
export const arenaNextSize = (size: number, alreadyPresent: boolean): number =>
  alreadyPresent === true ? size : (size + 1);
