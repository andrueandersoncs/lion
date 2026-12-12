// Generated from specs/metrics/vocabulary-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for project-scoped settled vocabulary lexicons: <=2000-token budgeting, 3-tier recency-decayed degradation, project-over-tool default silencing, and cited-decision gating for lifting rejected names.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampLexiconBudget agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] compareLexiconPriority agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] fitsLexiconBudget agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] clampLexiconBudget always returns an integer in [0, 2000] (proved: true, proof/valid?: true)
 * - [prove] estimateLexiconTokens is non-negative and monotone with 4 chars per token (proved: true, proof/valid?: true)
 * - [prove] fitsLexiconBudget never admits tokens above maxTokens or negative budgets (proved: true, proof/valid?: true)
 * - [prove] canLiftLexiconRejection denies any uncited override and allows only cited decisions (proved: true, proof/valid?: true)
 * - [prove] shouldSilenceToolDefault lets project overrides and project-owned lexicons silence tool defaults (proved: true, proof/valid?: true)
 * - [prove] nextDegradedLexiconTier strictly lowers rank for non-dropped tiers and preserves dropped (proved: true, proof/valid?: true)
 * - [prove] compareLexiconPriority always puts protected ahead of unprotected and newer ahead of older (proved: true, proof/valid?: true)
 */

export type LexiconRenderTier = "full" | "name" | "dropped";

export const LEXICON_MAX_TOKENS: number = 2000;

export const LEXICON_CHARS_PER_TOKEN: number = 4;

/** Estimates token count from character length using ceiling division by 4 (clamped to >= 0). */
export const estimateLexiconTokens = (charLen: number): number =>
  charLen <= 0 ? 0 : Math.floor(((Math.floor(charLen) + 3) / 4));

/** Clamps a requested vocabulary injection budget into [0, LEXICON_MAX_TOKENS] (2000 tokens). */
export const clampLexiconBudget = (requestedTokens: number): number => {
  if (requestedTokens <= 0) {
    return 0;
  }
  if (requestedTokens > 2000) {
    return 2000;
  }
  return Math.floor(requestedTokens);
};

/** Returns true iff tokens is non-negative and within maxTokens (with maxTokens >= 0). */
export const fitsLexiconBudget = (tokens: number, maxTokens: number): boolean =>
  (maxTokens >= 0) && (tokens >= 0) && (tokens <= maxTokens);

/** Returns true iff lifting a rejected-name rule is backed by a non-empty cited human decision. */
export const canLiftLexiconRejection = (hasDecisionCitation: boolean): boolean =>
  hasDecisionCitation;

/** Returns true iff a tool-owned default lexicon term must be silenced by project precedence, explicit silencing, or default suppression when a project defines its own lexicon. */
export const shouldSilenceToolDefault = (hasProjectOverride: boolean, explicitlySilenced: boolean, hasProjectTerms: boolean, includeToolDefaults: boolean): boolean =>
  hasProjectOverride || explicitlySilenced || (hasProjectTerms && !(includeToolDefaults));

const LEXICON_RENDER_TIER_RANK_TABLE: Readonly<Record<string, number>> = {
  "full": 2,
  "name": 1,
};

/** Maps lexicon rendering tiers to their strict degradation rank: full=2, name=1, dropped=0. */
export const lexiconRenderTierRank = (tier: LexiconRenderTier): number =>
  LEXICON_RENDER_TIER_RANK_TABLE[tier] ?? 0;

/** Steps a lexicon entry one level down the graceful degradation ladder: full -> name -> dropped. */
export const nextDegradedLexiconTier = (tier: LexiconRenderTier): LexiconRenderTier =>
  tier === "full" ? "name" : "dropped";

/** Orders protected terms ahead of non-protected terms, then most-recently-named terms first (-1 means A before B, 1 means B before A, 0 means tie). */
export const compareLexiconPriority = (aProtected: boolean, aLastNamedAt: number, bProtected: boolean, bLastNamedAt: number): number => {
  if (aProtected && !(bProtected)) {
    return -1;
  }
  if (!(aProtected) && bProtected) {
    return 1;
  }
  if (aLastNamedAt > bLastNamedAt) {
    return -1;
  }
  if (aLastNamedAt < bLastNamedAt) {
    return 1;
  }
  return 0;
};
