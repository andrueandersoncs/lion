// Generated from specs/metrics/profiler-autofix-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure-Lion kernel governing opt-in --profile/--stats zero-overhead gating, slow-query threshold clamping and classification, and fail-closed dry-run + lion-check RFC 6902 suggestFixes application decisions.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] opt-in profile and stats gates are strictly disabled when flags are false (proved: true, proof/valid?: true)
 * - [prove] clampSlowQueryThresholdMs always produces a threshold strictly within [1, 60000] (proved: true, proof/valid?: true)
 * - [prove] isSlowQueryReport always flags positive warning counts or latency at/above threshold (proved: true, proof/valid?: true)
 * - [prove] decideAutofixApplyAction never applies patches on dry-run, zero patches, failed check, or regressive delta (proved: true, proof/valid?: true)
 * - [prove] decideAutofixApplyAction applies iff patches are positive, not dry-run, checks pass, and delta <= 0 (proved: true, proof/valid?: true)
 */

/** Returns true iff opt-in --profile collection was requested, preserving zero hot-path overhead when disabled. */
export const shouldCollectEvaluationProfile = (profileFlag: boolean): boolean =>
  profileFlag;

/** Returns true iff opt-in --stats query diagnostics collection was requested, preserving zero hot-path overhead when disabled. */
export const shouldCollectQueryStats = (statsFlag: boolean): boolean =>
  statsFlag;

/** Clamps slow-query diagnostic latency threshold into [1, 60000] ms, defaulting to 25 ms when requested <= 0. */
export const clampSlowQueryThresholdMs = (requestedMs: number): number => {
  if (requestedMs <= 0) {
    return 25;
  }
  if (requestedMs < 1) {
    return 1;
  }
  if (requestedMs > 60_000) {
    return 60_000;
  }
  return requestedMs;
};

/** Returns true iff a QueryStatsReport has any Cartesian/unbound-vars warnings or meets/exceeds the clamped slow-query latency threshold. */
export const isSlowQueryReport = (totalMs: number, warningCount: number, thresholdMs: number): boolean =>
  (warningCount > 0) || (totalMs >= clampSlowQueryThresholdMs(thresholdMs));

/** Computes postIssueCount minus preIssueCount so negative or zero deltas indicate non-regressive RFC 6902 patches. */
export const computeAutofixIssueDelta = (preIssueCount: number, postIssueCount: number): number =>
  postIssueCount - preIssueCount;

/** Fail-closed RFC 6902 autofix gate: returns noop on zero patches, dry_run in dry-run mode, reject if pre/post lion check fails or introduces new issues, and apply strictly when verified safe. */
export const decideAutofixApplyAction = (patchCount: number, dryRun: boolean, preCheckOk: boolean, postCheckOk: boolean, postIssueDelta: number): "noop" | "dry_run" | "apply" | "reject" => {
  if (patchCount <= 0) {
    return "noop";
  }
  if (dryRun) {
    return "dry_run";
  }
  if (!(preCheckOk) || !(postCheckOk) || (postIssueDelta > 0)) {
    return "reject";
  }
  return "apply";
};
