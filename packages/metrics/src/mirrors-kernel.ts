// Generated from specs/metrics/mirrors-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified kernel for IDF-surprisal restatements (18-bit Laplace smoothing with own-occurrence subtraction), strict 4-class + migration-arrow advice allowlist, scoped git migration directionality (>=85% and file/commit thresholds), linear direct-edge snapshot admission, and strictly advisory once-per-session PreToolUse emission.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] own-occurrence subtraction prevents copies from vouching for their own rarity and keeps effective counts >= prior >= 0 (proved: true, proof/valid?: true)
 * - [prove] Laplace IDF denominator is strictly positive (>= 0.5) for all non-negative counts (proved: true, proof/valid?: true)
 * - [prove] hand-list detector rejects any list with fewer than 3 items or fewer than 18 surprisal bits (proved: true, proof/valid?: true)
 * - [prove] raw heuristic and off-loop motif classes are never admitted into PreToolUse verified advice classes (proved: true, proof/valid?: true)
 * - [prove] symmetric or reverse-dominant git import swaps (forward <= reverse) can never produce an accepted migration arrow (proved: true, proof/valid?: true)
 * - [prove] shouldEmitAdviceForFamily suppresses advice whenever already advised, canonical home, excluded path, unsupported version, or unverified class (proved: true, proof/valid?: true)
 * - [prove] write-time mirror advice always exits 0 (strictly advisory, never blocking) (proved: true, proof/valid?: true)
 */

export type VerifiedAdviceClass = "hand-list" | "exact-rule" | "structured-scalar" | "json-parser" | "migration-arrow";

export const MIRRORS_RARITY_MIN_BITS: number = 18;

export const MIRRORS_MARK_BITS: number = 2;

export const MIRRORS_DIGITS_BITS: number = 3;

export const MIRRORS_SMOOTHING: number = 0.5;

export const MIRRORS_MIN_HAND_LIST_ITEMS: number = 3;

export const MIRRORS_MIN_DIRECTIONALITY_BPS: number = 8500;

export const MIRRORS_SAME_SYMBOL_MIN_FILES: number = 3;

export const MIRRORS_EXTERNAL_WRAP_MIN_FILES: number = 2;

export const MIRRORS_GENERAL_MIN_FILES: number = 4;

export const MIRRORS_GENERAL_MIN_COMMITS: number = 2;

export const MIRRORS_DEFAULT_COMMIT_HORIZON: number = 2500;

export const MIRRORS_ADVICE_VERSION: number = 2;

export const MIRRORS_PRETOOL_BUDGET_MS: number = 10;

/** Subtracts own-group occurrences from project count (clamped at 0) and adds library prior so repeated copies never vouch for their own rarity. */
export const laplaceEffectiveCount = (projectCount: number, ownCount: number, priorCount: number): number => {
  const adjProject = projectCount > ownCount ? (projectCount - ownCount) : 0;
  const safePrior = priorCount > 0 ? priorCount : 0;
  return adjProject + safePrior;
};

/** Computes the strictly positive Laplace-smoothed IDF denominator: projectTotal + priorTotal + 0.5 * max(uniqueTokens, 1). */
export const laplaceDenominator = (projectTotal: number, priorTotal: number, uniqueTokens: number): number => {
  const pTot = projectTotal > 0 ? projectTotal : 0;
  const prTot = priorTotal > 0 ? priorTotal : 0;
  const uniq = uniqueTokens > 1 ? uniqueTokens : 1;
  return (pTot + prTot) + (0.5 * uniq);
};

/** Returns true iff an advice class is one of the 4 verified PreToolUse restatement classes or scoped migration arrows (rejecting raw heuristics, Tailwind literals, story fixtures, and off-loop motifs). */
export const isVerifiedAdviceClass = (cls: string): boolean =>
  (cls === "hand-list") || (cls === "exact-rule") || (cls === "structured-scalar") || (cls === "json-parser") || (cls === "migration-arrow");

/** Returns true iff a repeated string hand-list has at least 3 distinct rare non-platform items and at least 18 bits of Laplace-smoothed IDF surprisal. */
export const isHandListCandidate = (itemCount: number, totalBits: number): boolean =>
  (itemCount >= 3) && (totalBits >= 18);

/** Returns directional consistency in integer basis points [0, 10000] for forward vs reverse import swaps (0 when total swaps <= 0). */
export const migrationDirectionalityBps = (forwardCount: number, reverseCount: number): number => {
  const f = forwardCount > 0 ? forwardCount : 0;
  const r = reverseCount > 0 ? reverseCount : 0;
  const total = f + r;
  if (total <= 0) {
    return 0;
  }
  return Math.floor(((f * 10_000) / total));
};

/** Returns true iff a mined import replacement A ==> B meets >= 85% directionality (8500 bps) and the cohort file/commit evidence bar. */
export const isAcceptedMigrationArrow = (forwardCount: number, reverseCount: number, distinctFiles: number, distinctCommits: number, sameSymbol: boolean, externalWrap: boolean): boolean => {
  const dirBps = migrationDirectionalityBps(forwardCount, reverseCount);
  return (dirBps >= 8500) && ((sameSymbol && (distinctFiles >= 3)) || (externalWrap && (distinctFiles >= 2)) || ((distinctFiles >= 4) && (distinctCommits >= 2)));
};

/** Returns true iff a precomputed .lion/advice.json snapshot matches supported schema version 2. */
export const isSupportedAdviceVersion = (version: number): boolean =>
  version === 2;

/** Returns true iff write-time advice may be emitted: supported snapshot version, verified advice class, non-excluded path, not already the canonical home, and not yet advised for this family in the session. */
export const shouldEmitAdviceForFamily = (version: number, adviceClass: string, alreadyAdvisedInSession: boolean, isCanonicalHome: boolean, isExcludedPath: boolean): boolean =>
  isSupportedAdviceVersion(version) && isVerifiedAdviceClass(adviceClass) && !(alreadyAdvisedInSession) && !(isCanonicalHome) && !(isExcludedPath);

/** Write-time mirror advice is strictly advisory and always returns exit code 0 regardless of match or snapshot staleness. */
export const mirrorsWriteTimeExitCode = (hasMatch: boolean, isStaleHead: boolean): number => {
  if (hasMatch) {
    return 0;
  }
  if (isStaleHead) {
    return 0;
  }
  return 0;
};
