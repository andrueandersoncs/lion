// Generated from specs/typesafe-ai/shadow-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified Understudy shadow-graduation gating, calibrated abstention, continuous drift-audit demotion, and audit-rate clamping kernel for @lionlang/typesafe-ai.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] meetsGraduationGate agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] shouldAbstainConfidence agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] shouldDemoteOnDrift agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] clampAuditRatePermille always stays within [100, 1000] (proved: true, proof/valid?: true)
 * - [prove] meetsGraduationGate rejects any candidate below minSamples or below thresholdPermille (proved: true, proof/valid?: true)
 * - [prove] shouldDemoteOnDrift never ignores excess disagreements once audit window is reached (proved: true, proof/valid?: true)
 * - [prove] shouldAbstainConfidence always abstains whenever confidence is strictly below floor (proved: true, proof/valid?: true)
 */

/** Clamps continuous drift-audit rate in permille [0..1000] to stay within [max(100, minRatePermille), 1000]. */
export const clampAuditRatePermille = (ratePermille: number, minRatePermille: number): number => {
  const floor = minRatePermille < 100 ? 100 : (minRatePermille > 1000 ? 1000 : minRatePermille);
  if (ratePermille < floor) {
    return floor;
  }
  if (ratePermille > 1000) {
    return 1000;
  }
  return ratePermille;
};

/** Returns true iff shadow observations meet both minimum sample count and Wilson lower-bound permille floor. */
export const meetsGraduationGate = (samples: number, minSamples: number, wilsonPermille: number, thresholdPermille: number): boolean =>
  (samples >= minSamples) && (wilsonPermille >= thresholdPermille);

/** Returns true iff continuous drift audits have reached the evaluation window and disagreements strictly exceed the allowed cap. */
export const shouldDemoteOnDrift = (auditCount: number, minAudits: number, disagreements: number, maxDisagreements: number): boolean =>
  (auditCount >= minAudits) && (disagreements > maxDisagreements);

/** Returns true iff a local graduated student's calibrated confidence permille falls below minConfidencePermille, forcing teacher fallback. */
export const shouldAbstainConfidence = (confidencePermille: number, minConfidencePermille: number): boolean =>
  confidencePermille < minConfidencePermille;
