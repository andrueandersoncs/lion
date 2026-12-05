// Generated from specs/metrics/research-exec-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified execution bounds, semantic lead slugging, run prefix derivation, research cost accounting, and mechanical quality-gate evaluation kernel for autonomous Lion research runs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampResearchRepairs always yields an integer inside [0, 3] (proved: true, proof/valid?: true)
 * - [prove] computeResearchCostCents is always non-negative and positive for positive fallback (proved: true, proof/valid?: true)
 * - [prove] deriveSemanticLeadSlug normalizes GitHub titles and URLs into clean slugs (proved: true, proof/valid?: true)
 * - [prove] deriveRunPrefix yields compact 2-4 char prefixes cleanly (proved: true, proof/valid?: true)
 * - [prove] evaluateResearchQualityGate returns empty iff every integrity and depth gate passes (proved: true, proof/valid?: true)
 * - [prove] classifyResearchRunOutcome returns passed strictly when agentOk, committed, and missingGatesCount === 0 (proved: true, proof/valid?: true)
 * - [prove] resolveResearchModelDefault uses gemini-4-neon-xhigh for agy and honors explicit overrides (proved: true, proof/valid?: true)
 */

export type ResearchRunOutcome = "passed" | "needs_review" | "failed";

export const DEFAULT_RESEARCH_MODEL: string = "gemini-4-neon-xhigh";

/** Clamps bounded mechanical repair passes for an autonomous research run into [0, 3]. */
export const clampResearchRepairs = (maxRepairs: number): number => {
  if (maxRepairs <= 0) {
    return 0;
  }
  if (maxRepairs >= 3) {
    return 3;
  }
  return Math.floor(maxRepairs);
};

/** Converts observed agent USD spend into non-negative integer cents (at least 1 cent for any positive spend), falling back to charter Tier-2 cost when telemetry cost is zero. */
export const computeResearchCostCents = (costUsd: number, fallbackTier2Cents: number): number => {
  const rawCents = Math.round((costUsd * 100));
  if (costUsd > 0) {
    if (rawCents > 0) {
      return rawCents;
    }
    return 1;
  }
  if (fallbackTier2Cents > 0) {
    return Math.floor(fallbackTier2Cents);
  }
  return 0;
};

/** Selects the default deep-reasoning model for autonomous research runs (gemini-4-neon-xhigh for agy, sonnet for claude) when no explicit model override is passed. */
export const resolveResearchModelDefault = (runner: string, requestedModel: string): string => {
  const clean = (requestedModel).trim();
  if ((clean).length > 0) {
    return clean;
  }
  if (runner === "claude") {
    return "sonnet";
  }
  return DEFAULT_RESEARCH_MODEL;
};

/** Derives a clean, URL-safe, branch-safe semantic slug (e.g. posthog-coherence) from lead title, URL path, or fallback ID without ugly numeric inbox timestamps. */
export const deriveSemanticLeadSlug = (title: string, url: string, fallbackId: string): string => {
  const tTrim = (title).trim();
  const titleUsable = ((tTrim).length > 0) && !((tTrim).startsWith("http://")) && !((tTrim).startsWith("https://"));
  const uTrim = (url).trim();
  const uNoScheme = (uTrim).startsWith("https://") ? (uTrim).slice(8, (uTrim).length) : ((uTrim).startsWith("http://") ? (uTrim).slice(7, (uTrim).length) : uTrim);
  const uParts = (uNoScheme).split("/");
  const uPathParts = (uParts).length > 1 ? ((uParts).slice(1, (uParts).length)).filter(((seg) => ((seg).trim()).length > 0)) : [];
  const rawSource = titleUsable ? tTrim : ((uPathParts).length > 0 ? (uPathParts).join("-") : (fallbackId).trim());
  const lower = (rawSource).toLowerCase();
  const mappedChars = ((lower).split("")).map(((ch) => ("abcdefghijklmnopqrstuvwxyz0123456789").includes(ch) ? ch : "-"));
  const cleanParts = (((mappedChars).join("")).split("-")).filter(((seg) => (seg).length > 0));
  const joined = (cleanParts).join("-");
  const bounded = (joined).length > 40 ? (joined).slice(0, 40) : joined;
  const trimmedEnd = ((bounded).length > 0) && (bounded).endsWith("-") ? (bounded).slice(0, ((bounded).length - 1)) : bounded;
  if ((trimmedEnd).length > 0) {
    return trimmedEnd;
  }
  return "lead";
};

/** Derives a compact 2-to-4 character lowercase alphanumeric ID prefix for a research run's claims, obligations, and assumptions. */
export const deriveRunPrefix = (slug: string): string => {
  const parts = ((((slug).trim()).toLowerCase()).split("-")).filter(((seg) => (seg).length > 0));
  const raw = (parts).length >= 2 ? (((parts).slice(0, 2)).map(((seg) => (seg).slice(0, 2)))).join("") : ((parts).length === 1 ? (((parts).slice(0, 1)).map(((seg) => (seg).slice(0, 4)))).join("") : "rs");
  if ((raw).length >= 2) {
    return raw;
  }
  return "rs";
};

/** Mechanically evaluates every hard epistemic, policy, proof, corroboration, live-probe, and artifact gate for an autonomous research run, returning an empty list iff every gate passes. */
export const evaluateResearchQualityGate = (replayOk: boolean, quotesOk: boolean, reportCheckOk: boolean, policyOk: boolean, openObligations: number, unexaminedAdoptions: number, unquotedCount: number, misquotedCount: number, probeContradictions: number, unrelatedModifiedCount: number, candidatesCount: number, closedObligations: number, independentPublishers: number, liveProbesCount: number, formalProofCount: number, assumptionsCount: number, hasReportMd: boolean, hasPageJson: boolean, hasExplorerHtml: boolean, hasReadmeEntry: boolean, hasTaxonomyEntry: boolean): readonly string[] =>
  [...((replayOk ? [] : ["replay_failed"])), ...((quotesOk ? [] : ["quotes_failed"])), ...((reportCheckOk ? [] : ["report_prose_failed"])), ...((policyOk ? [] : ["policy_failed"])), ...((openObligations === 0 ? [] : ["open_obligations"])), ...((unexaminedAdoptions === 0 ? [] : ["unexamined_adoptions"])), ...((unquotedCount === 0 ? [] : ["unquoted_numbers"])), ...((misquotedCount === 0 ? [] : ["misquoted_claims"])), ...((probeContradictions === 0 ? [] : ["probe_contradictions"])), ...((unrelatedModifiedCount === 0 ? [] : ["unrelated_files_modified"])), ...((candidatesCount >= 3 ? [] : ["too_few_candidates"])), ...((closedObligations >= 2 ? [] : ["too_few_closed_obligations"])), ...((independentPublishers >= 2 ? [] : ["single_publisher_only"])), ...((liveProbesCount >= 1 ? [] : ["missing_live_capability_probes"])), ...((formalProofCount >= 1 ? [] : ["missing_formal_proofs"])), ...((assumptionsCount >= 2 ? [] : ["too_few_assumptions"])), ...((hasReportMd ? [] : ["missing_report_md"])), ...((hasPageJson ? [] : ["missing_page_json"])), ...((hasExplorerHtml ? [] : ["missing_explorer_html"])), ...((hasReadmeEntry ? [] : ["missing_readme_entry"])), ...((hasTaxonomyEntry ? [] : ["missing_taxonomy_entry"]))];

/** Maps mechanical quality-gate count, agent exit status, and branch commit status into passed, needs_review, or failed. */
export const classifyResearchRunOutcome = (missingGatesCount: number, agentOk: boolean, committed: boolean): ResearchRunOutcome => {
  if (agentOk && committed && (missingGatesCount === 0)) {
    return "passed";
  }
  if (committed) {
    return "needs_review";
  }
  return "failed";
};
