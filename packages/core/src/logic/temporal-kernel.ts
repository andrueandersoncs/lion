// Generated from specs/temporal-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified TLA+ symbolic liveness and refinement accounting proof-kernel checkers.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] refinementCountsValid agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] checkSymbolicLivenessCertificate accepts all valid rankArity >= 1 certificates and rejects rankArity < 1 or proved:false (proved: true, proof/valid?: true)
 * - [prove] checkSymbolicLivenessCertificate rejects any failing subproof (nonNeg, nonIncrease, decrease, or enabled) (proved: true, proof/valid?: true)
 * - [prove] refinementCountsValid enforces non-vacuous checkedStates >= initialChecked >= 1 and abstract + stuttering = transitions for all integers (proved: true, proof/valid?: true)
 */

/** Checks that a symbolic liveness certificate has a positive integer rank arity. */
const hasValidRankArity = (arity: unknown): boolean =>
  (typeof (arity) === "number" && Number.isFinite(arity)) && Number.isInteger(arity) && (arity >= 1);

/** Verifies nonNeg, nonIncrease, decrease, and optional enabled subproofs. */
const verifyLivenessSubproofs = (cert: Record<string, unknown>, verifySub: (sub: unknown) => boolean): boolean => {
  const enabledProof = Object.hasOwn(cert, "enabled") ? (cert).enabled : undefined;
  return verifySub((Object.hasOwn(cert, "nonNeg") ? (cert).nonNeg : undefined)) && verifySub((Object.hasOwn(cert, "nonIncrease") ? (cert).nonIncrease : undefined)) && verifySub((Object.hasOwn(cert, "decrease") ? (cert).decrease : undefined)) && ((enabledProof === undefined) || verifySub(enabledProof));
};

/** Trusted kernel verifier for `kind: "symbolic-liveness"` ranking-function certificates. */
export const checkSymbolicLivenessCertificate = (cert: Record<string, unknown>, verifySub: (sub: unknown) => boolean): boolean =>
  ((Object.hasOwn(cert, "kind") ? (cert).kind : undefined) === "symbolic-liveness") && ((Object.hasOwn(cert, "proved") ? (cert).proved : undefined) === true) && hasValidRankArity((Object.hasOwn(cert, "rankArity") ? (cert).rankArity : 0)) && verifyLivenessSubproofs(cert, verifySub);

/** Unbounded non-vacuous accounting invariant for finite TLA+ refinement certificates (requires checkedStates >= initialChecked >= 1). */
export const refinementCountsValid = (checkedStates: number, initialChecked: number, checkedTransitions: number, abstractSteps: number, stutteringSteps: number): boolean =>
  (checkedStates >= 1) && (initialChecked >= 1) && (checkedTransitions >= 0) && (abstractSteps >= 0) && (stutteringSteps >= 0) && (checkedStates >= initialChecked) && ((abstractSteps + stutteringSteps) === checkedTransitions);
