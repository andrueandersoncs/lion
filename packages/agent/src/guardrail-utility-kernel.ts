// Generated from specs/agent/guardrail-utility-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure Lion kernel governing guardrail utility scoring, auto-decay demotion thresholds, health classification, and fail-closed contrastive bounce-to-fix distillation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldAutoFlagDemotion never flags prematurely below minimum sample count 3 (proved: true, proof/valid?: true)
 * - [prove] shouldAutoFlagDemotion always flags when applied >= 3 and bounces strictly exceed passes (proved: true, proof/valid?: true)
 * - [prove] shouldAutoFlagDemotion never flags healthy guardrails with >= 3 samples, passes >= bounces, and pass rate >= 40% (proved: true, proof/valid?: true)
 * - [prove] shouldDistillContrastiveBounce fails closed when bounceCount < 1, finalPassed is false, or hasVerifiedDiff is false (proved: true, proof/valid?: true)
 * - [prove] computeGuardrailPriorityScore returns 0 for demoted guardrails and strictly positive priority otherwise (proved: true, proof/valid?: true)
 */

/** Computes bounded [0, 1000] permille utility score for an injected guardrail from applied, pass, and bounce counts (500 neutral prior when appliedCount <= 0). */
export const computeGuardrailUtilityPermille = (appliedCount: number, passAfterInject: number, bounceAfterInject: number): number => {
  if (appliedCount <= 0) {
    return 500;
  }
  const clampedPass = Math.min(appliedCount, Math.max(0, passAfterInject));
  const clampedBounce = Math.min(appliedCount, Math.max(0, bounceAfterInject));
  const neutral = Math.max(0, ((appliedCount - clampedPass) - clampedBounce));
  const numerator = (clampedPass * 1000) + (neutral * 500);
  return Math.min(1000, Math.max(0, Math.floor((numerator / appliedCount))));
};

/** Returns true iff a guardrail has at least 3 observed applications and either bounces strictly exceed passes or pass rate is strictly below 40% (10 * pass < 4 * applied). */
export const shouldAutoFlagDemotion = (appliedCount: number, passAfterInject: number, bounceAfterInject: number): boolean =>
  (appliedCount >= 3) && ((bounceAfterInject > passAfterInject) || ((passAfterInject * 10) < (appliedCount * 4)));

/** Classifies an active guardrail into flagged_demote, warming (<3 samples), flagged_stale (>=25 idle runs), or healthy. */
export const classifyGuardrailHealth = (appliedCount: number, passAfterInject: number, bounceAfterInject: number, idleRunsSinceLastHit: number): string => {
  if (shouldAutoFlagDemotion(appliedCount, passAfterInject, bounceAfterInject)) {
    return "flagged_demote";
  }
  if (appliedCount < 3) {
    return "warming";
  }
  if (idleRunsSinceLastHit >= 25) {
    return "flagged_stale";
  }
  return "healthy";
};

/** Fail-closed gate returning true iff a worker run experienced at least one verification bounce, subsequently achieved a verified final pass, and produced a non-empty verified diff. */
export const shouldDistillContrastiveBounce = (bounceCount: number, finalPassed: boolean, hasVerifiedDiff: boolean): boolean =>
  (bounceCount >= 1) && finalPassed && hasVerifiedDiff;

/** Computes ranking priority for guardrail retrieval: 0 if demoted, else max(1, baseWeight) + clamped utilityPermille. */
export const computeGuardrailPriorityScore = (utilityPermille: number, baseWeight: number, demoted: boolean): number =>
  demoted ? 0 : (Math.max(1, baseWeight) + Math.min(1000, Math.max(0, utilityPermille)));
