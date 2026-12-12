// Generated from specs/pull-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified declarative pull-projection cycle-guard, recursion-depth, and result-limit kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampPullLimit agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] shouldRecursePull agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isReverseRefName agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] shouldRecursePull always halts on previously visited entities to guarantee cycle safety (proved: true, proof/valid?: true)
 * - [prove] shouldRecursePull never exceeds a non-negative maxDepth bound (proved: true, proof/valid?: true)
 * - [prove] clampPullLimit always returns a count within [0, count] for non-negative count (proved: true, proof/valid?: true)
 */

/** Whether a recursive pull step may expand an entity at `depth` given `maxDepth` (`-1` for unbounded) and whether the entity was already visited on the current path. */
export const shouldRecursePull = (depth: number, maxDepth: number, seenBefore: boolean): boolean =>
  !(seenBefore) && ((maxDepth < 0) || (depth < maxDepth));

/** Clamps a pull cardinality-many result count against an optional non-negative `limit` (`-1` means unlimited). */
export const clampPullLimit = (count: number, limit: number): number => {
  if (count < 0) {
    return 0;
  }
  if (limit < 0) {
    return count;
  }
  if (limit < count) {
    return limit;
  }
  return count;
};

/** Whether a pull reference spec starts with a leading underscore (`_`) indicating reverse FK traversal. */
export const isReverseRefName = (name: string): boolean =>
  ((name).length > 1) && (name).startsWith("_");
