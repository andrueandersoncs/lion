// Generated from specs/metrics/research-quality-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified autonomous research quality gate, rubric scoring, bounded reflexion repair termination, and clean run-slug derivation kernel ensuring autonomous runs match or exceed manual Lion proof-building research.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampMaxRepairRounds always returns an integer in [0, 3] (proved: true, proof/valid?: true)
 * - [prove] shouldRunRepairRound never fires when gate already passed or round >= 3 (proved: true, proof/valid?: true)
 * - [prove] deriveCleanRunSlug produces clean slugs for titles and URLs and never returns reserved names (proved: true, proof/valid?: true)
 * - [prove] evaluateResearchQualityGate reaches score 100 when passing and rejects any single failed hard gate (proved: true, proof/valid?: true)
 */

export interface ResearchQualityMetrics {
  readonly assumptionsTested: number;
  readonly candidatesWeighed: number;
  readonly closedObligations: number;
  readonly comprehensivenessProofValid: boolean;
  readonly docsSynced: boolean;
  readonly explorerOk: boolean;
  readonly incompleteComprehensivenessCount: number;
  readonly independentPublishers: number;
  readonly invertedConcernCount: number;
  readonly liveCapabilityProbes: number;
  readonly misquotedCount: number;
  readonly openObligationsCount: number;
  readonly policyOk: boolean;
  readonly probeContradictionCount: number;
  readonly quoteCount: number;
  readonly quotesOk: boolean;
  readonly replayOk: boolean;
  readonly reportProseOk: boolean;
  readonly unexaminedAdoptionCount: number;
  readonly unmappedClaimsCount: number;
  readonly unquotedCount: number;
  readonly unreadCount: number;
}

/** Clamps autonomous reflexion self-repair rounds into [0, 3] so repair loops always terminate deterministically. */
export const clampMaxRepairRounds = (rounds: number): number => {
  if (rounds <= 0) {
    return 0;
  }
  if (rounds >= 3) {
    return 3;
  }
  return Math.floor(rounds);
};

/** Returns true iff the mechanical quality gate has not yet passed and current round is strictly below clampMaxRepairRounds(maxRounds). */
export const shouldRunRepairRound = (gatePassed: boolean, round: number, maxRounds: number): boolean =>
  !(gatePassed) && (round >= 0) && (round < clampMaxRepairRounds(maxRounds));

/** Returns true iff a single-character string is lowercase alphanumeric. */
const isSafeSlugChar = (ch: string): boolean =>
  ("abcdefghijklmnopqrstuvwxyz0123456789").includes(ch);

/** Normalizes raw text into a safe lowercase hyphenated slug of at most 36 characters using pure character filtering. */
const normalizeSlugWords = (raw: string): string => {
  const lower = ((raw).trim()).toLowerCase();
  const chars = (lower).split("");
  const mapped = (chars).map(((ch) => isSafeSlugChar(ch) ? ch : "-"));
  const parts = (((mapped).join("")).split("-")).filter(((p) => (p).length > 0));
  const joined = (parts).join("-");
  const clipped = (joined).length > 36 ? (joined).slice(0, 36) : joined;
  if (((clipped).length > 1) && (clipped).endsWith("-")) {
    return (clipped).slice(0, ((clipped).length - 1));
  }
  return clipped;
};

/** Extracts the primary domain stem from an http/https URL (e.g. https://www.eventcatalog.dev/docs -> eventcatalog). */
const extractHostStem = (rawUrl: string): string => {
  const t = ((rawUrl).trim()).toLowerCase();
  const noScheme = (t).startsWith("https://") ? (t).slice(8, (t).length) : ((t).startsWith("http://") ? (t).slice(7, (t).length) : t);
  const slashIdx = (noScheme).indexOf("/");
  const host = slashIdx >= 0 ? (noScheme).slice(0, slashIdx) : noScheme;
  const noWww = (host).startsWith("www.") ? (host).slice(4, (host).length) : host;
  const dotIdx = (noWww).indexOf(".");
  if (dotIdx > 0) {
    return (noWww).slice(0, dotIdx);
  }
  return noWww;
};

/** Returns true iff a slug is empty or collides with reserved branch names. */
const isReservedSlug = (slug: string): boolean =>
  ((slug).length === 0) || (slug === "main") || (slug === "master") || (slug === "head") || (slug === "lead");

/** Derives a clean, branch-safe lowercase run slug from title (unless title is a URL), falling back to URL host stem and fallbackId. */
export const deriveCleanRunSlug = (title: string, url: string, fallbackId: string): string => {
  const trimTitle = (title).trim();
  const titleIsUrl = ((trimTitle).toLowerCase()).startsWith("http://") || ((trimTitle).toLowerCase()).startsWith("https://");
  const fromTitle = titleIsUrl ? "" : normalizeSlugWords(trimTitle);
  const fromUrl = normalizeSlugWords(extractHostStem(url));
  const fromFallback = normalizeSlugWords(fallbackId);
  if (!(isReservedSlug(fromTitle))) {
    return fromTitle;
  }
  if (!(isReservedSlug(fromUrl))) {
    return fromUrl;
  }
  if (!(isReservedSlug(fromFallback))) {
    return fromFallback;
  }
  return "research-run";
};

/** Derives a compact 2-6 char claim/assumption prefix from a clean run slug (e.g. eventcatalog -> ec, moldable-ux -> mux). */
export const deriveShortPrefix = (slug: string): string => {
  const norm = normalizeSlugWords(slug);
  const parts = (norm).split("-");
  if ((parts).length > 1) {
    const initials = ((parts).map(((p) => (p).slice(0, 1)))).join("");
    if ((initials).length > 5) {
      return (initials).slice(0, 5);
    }
    return initials;
  }
  if ((norm).length > 4) {
    return (norm).slice(0, 4);
  }
  if ((norm).length > 0) {
    return norm;
  }
  return "run";
};

/** Fail-closed quality gate requiring replay, verbatim quotes, zero epistemic/policy violations, grounded report prose, working explorer page, verified comprehensiveness proof, live capability probes, >= 2 independent publishers, >= 2 closed formal obligations, >= 2 tested assumptions, >= 2 weighed candidates, and docs sync. */
export const evaluateResearchQualityGate = (m: ResearchQualityMetrics): boolean =>
  ((m).replayOk === true) && ((m).quotesOk === true) && ((m).quoteCount >= 10) && ((m).unquotedCount === 0) && ((m).misquotedCount === 0) && ((m).unreadCount === 0) && ((m).openObligationsCount === 0) && ((m).probeContradictionCount === 0) && ((m).unexaminedAdoptionCount === 0) && ((m).incompleteComprehensivenessCount === 0) && ((m).invertedConcernCount === 0) && ((m).unmappedClaimsCount === 0) && ((m).reportProseOk === true) && ((m).explorerOk === true) && ((m).policyOk === true) && ((m).comprehensivenessProofValid === true) && ((m).docsSynced === true) && ((m).independentPublishers >= 2) && ((m).closedObligations >= 2) && ((m).assumptionsTested >= 2) && ((m).liveCapabilityProbes >= 1) && ((m).candidatesWeighed >= 2);

/** Computes a deterministic 0-100 quality scorecard across mechanical soundness (50 pts) and proof-building depth (50 pts). */
export const computeResearchQualityScore = (m: ResearchQualityMetrics): number => {
  const sReplay = (m).replayOk === true ? 10 : 0;
  const sQuotes = ((m).quotesOk === true) && ((m).quoteCount >= 10) ? 10 : 0;
  const epistemicClean = ((m).unquotedCount === 0) && ((m).misquotedCount === 0) && ((m).unreadCount === 0) && ((m).openObligationsCount === 0) && ((m).probeContradictionCount === 0) && ((m).unexaminedAdoptionCount === 0) && ((m).incompleteComprehensivenessCount === 0) && ((m).invertedConcernCount === 0) && ((m).unmappedClaimsCount === 0);
  const sEpistemic = epistemicClean ? 10 : 0;
  const sProse = (m).reportProseOk === true ? 10 : 0;
  const sPolicy = ((m).policyOk === true) && ((m).explorerOk === true) ? 10 : 0;
  const sComp = (m).comprehensivenessProofValid === true ? 10 : 0;
  const sPubs = (m).independentPublishers >= 2 ? 10 : 0;
  const sOblig = (m).closedObligations >= 2 ? 10 : 0;
  const sProbes = ((m).liveCapabilityProbes >= 1) && ((m).assumptionsTested >= 2) ? 10 : 0;
  const sDocs = ((m).docsSynced === true) && ((m).candidatesWeighed >= 2) ? 10 : 0;
  return sReplay + sQuotes + sEpistemic + sProse + sPolicy + sComp + sPubs + sOblig + sProbes + sDocs;
};

/** Formats a canonical research run report identifier YYYYMMDD-slug. */
export const formatResearchRunId = (dateCompact: string, slug: string): string =>
  `${(dateCompact).trim()}${"-"}${normalizeSlugWords(slug)}`;
