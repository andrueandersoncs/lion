// Generated from specs/rex/supervision-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified Rex command timeout forwarding, env allowlist matching, supervision gating, and progress calculation for @lionlang/rex.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampRexShellTimeoutS stays within [1, maxTimeoutS] and is idempotent (proved: true, proof/valid?: true)
 * - [prove] computeRexCommandTimeoutMs forwards exact milliseconds up to 600s without 15s drop (proved: true, proof/valid?: true)
 * - [prove] matchesRexEnvAllowlistEntry matches exact keys and wildcard prefixes (proved: true, proof/valid?: true)
 */

/** Minimum per-command timeout in seconds. */
export const REX_MIN_TIMEOUT_S: number = 1;

/** Default upper bound in seconds for RexShellAdapter per-command timeouts. */
export const REX_DEFAULT_MAX_TIMEOUT_S: number = 600;

/** Clamps a requested command timeout in seconds into [1, max(1, maxTimeoutS)]. */
export const clampRexShellTimeoutS = (timeoutS: number, maxTimeoutS: number): number => {
  if (maxTimeoutS < 1) {
    return 1;
  }
  if (timeoutS < 1) {
    return 1;
  }
  if (timeoutS > maxTimeoutS) {
    return maxTimeoutS;
  }
  return timeoutS;
};

/** Computes the exact per-command timeout in milliseconds forwarded to RexClient.runCommand without 15s truncation. */
export const computeRexCommandTimeoutMs = (timeoutS: number, maxTimeoutS: number): number =>
  clampRexShellTimeoutS(timeoutS, maxTimeoutS) * 1000;

/** Matches an environment variable name against an exact key or trailing-* prefix allowlist pattern (e.g. "LION_*"). */
export const matchesRexEnvAllowlistEntry = (key: string, pattern: string): boolean => {
  if ((pattern).length === 0) {
    return false;
  }
  if ((pattern).endsWith("*")) {
    return (key).startsWith((pattern).slice(0, ((pattern).length - 1)));
  }
  return key === pattern;
};
