// Generated from specs/metrics/codelet-credit-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified pure counterfactual codelet overfitting and recommendation decision kernel for @lionlang/metrics.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] overfit codelets are always disabled and zero held-out tasks always require held-out confirmation (proved: true, proof/valid?: true)
 */

/** True iff held-out tasks exist, training lift is positive, and held-out lift is negative. */
export const isCodeletOverfit = (heldOutCount: number, trainLift: number, heldOutLift: number): boolean =>
  (heldOutCount > 0) && (trainLift > 0) && (heldOutLift < 0);

/** Decides whether to keep, disable, or require held-out evaluation for a codelet. */
export const recommendCodelet = (heldOutCount: number, heldOutLift: number, tokensSaved: number): "disable" | "keep" | "needs-held-out" => {
  if (heldOutCount === 0) {
    return "needs-held-out";
  }
  if ((heldOutLift < 0) || ((heldOutLift === 0) && (tokensSaved <= 0))) {
    return "disable";
  }
  return "keep";
};
