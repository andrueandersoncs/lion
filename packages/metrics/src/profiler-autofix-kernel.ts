// Generated from specs/metrics/profiler-autofix-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure-Lion kernel governing opt-in --profile/--stats zero-overhead gating, slow-query threshold clamping and classification, and fail-closed dry-run + lion-check RFC 6902 suggestFixes application decisions.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldCollectEvaluationProfile gates --profile strictly on profileFlag (proved: true, proof/valid?: true)
 */

/** Returns true iff opt-in --profile collection was requested, preserving zero hot-path overhead when disabled. */
export const shouldCollectEvaluationProfile = (profileFlag: boolean): boolean =>
  profileFlag;
