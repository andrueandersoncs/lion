// Generated from specs/ltl-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified LTL De Morgan / temporal duality laws and product-graph certificate bounds checker.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isValidProductEdgeIndices agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] De Morgan duality is an involution: dualOp(dualOp(op, true), true) = op and dualOp(op, false) = op (proved: true, proof/valid?: true)
 * - [prove] LTL temporal duality (U <-> R) is an involution and flips operator under negation (proved: true, proof/valid?: true)
 * - [prove] isValidProductEdgeIndices enforces 0 <= from, to < stateCount and 0 <= actIdx < actionCount for all integers (proved: true, proof/valid?: true)
 */

export type BoolConnective = "and" | "or";

export type TemporalBinaryOp = "release" | "until";

/** Applies De Morgan duality to a boolean connective when negated. */
export const dualOp = (op: BoolConnective, neg: boolean): BoolConnective => {
  if (!(neg)) {
    return op;
  }
  if (op === "and") {
    return "or";
  }
  return "and";
};

/** Applies LTL temporal duality (Until <-> Release) when negated. */
export const dualTemporalOp = (op: TemporalBinaryOp, neg: boolean): TemporalBinaryOp => {
  if (!(neg)) {
    return op;
  }
  if (op === "until") {
    return "release";
  }
  return "until";
};

/** Checks that a product-graph edge (from, actIdx, to) lies within valid state and action bounds. */
export const isValidProductEdgeIndices = (fromIdx: number, actIdx: number, toIdx: number, stateCount: number, actionCount: number): boolean =>
  (fromIdx >= 0) && (fromIdx < stateCount) && (toIdx >= 0) && (toIdx < stateCount) && (actIdx >= 0) && (actIdx < actionCount);
