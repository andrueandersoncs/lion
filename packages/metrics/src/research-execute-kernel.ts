// Generated from specs/metrics/research-execute-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified autonomous research execution kernel enforcing 12-check fail-closed anti-slop + comprehensiveness staging gates, bounded repair retries, non-negative ledger cost accounting, arXiv full-HTML URL resolution, and clean URL validation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] computeAutonomousResearchGate stages iff all 12 mechanical checks pass and fails closed on any single failure (proved: true, proof/valid?: true)
 * - [prove] clampRepairAttempts always yields an integer inside [0, 3] (proved: true, proof/valid?: true)
 * - [prove] classifyArxivHtmlUrl maps arxiv abs links to experimental html links and ignores non-arxiv URLs (proved: true, proof/valid?: true)
 * - [prove] isCleanHttpUrl accepts clean http/https URLs and rejects unsafe schemes or whitespace (proved: true, proof/valid?: true)
 * - [prove] isResearchInboxPending skips staged and running leads while allowing pending and failed retries (proved: true, proof/valid?: true)
 * - [prove] shouldAutoPromoteResearchRun fails closed unless staged, enabled in charter, zero unexamined adoptions, and toBuild > 0 (proved: true, proof/valid?: true)
 */

/** Returns true iff rawUrl trims to a valid http:// or https:// URL with a dotted host and no embedded spaces or newlines. */
export const isCleanHttpUrl = (rawUrl: string): boolean => {
  const s = (rawUrl).trim();
  return ((s).startsWith("https://") || (s).startsWith("http://")) && ((s).length > 10) && (s).includes(".") && !((s).includes(" ")) && !((s).includes("\n")) && !((s).includes("\t"));
};

/** Fail-closed 12-invariant mechanical staging gate: permits stage_branch iff cold replay, verbatim quotes, zero unquoted/misquoted/contradiction/unjudged/unexamined/open-obligation rows, kernel-valid comprehensiveness proof, zero repo policy violations, report presence, and prose verification all pass. */
export const computeAutonomousResearchGate = (replayOk: boolean, quotesOk: boolean, unquotedCount: number, misquotedCount: number, probeContradictionCount: number, unjudgedCount: number, unexaminedCount: number, openObligationCount: number, comprehensivenessValid: boolean, policyViolations: number, reportExists: boolean, reportProseOk: boolean): "discard_branch" | "stage_branch" =>
  replayOk && quotesOk && (unquotedCount === 0) && (misquotedCount === 0) && (probeContradictionCount === 0) && (unjudgedCount === 0) && (unexaminedCount === 0) && (openObligationCount === 0) && comprehensivenessValid && (policyViolations === 0) && reportExists && reportProseOk ? "stage_branch" : "discard_branch";

/** Clamps automatic host-guided research repair attempts into [0, 3]. */
export const clampRepairAttempts = (requested: number): number => {
  if (requested <= 0) {
    return 0;
  }
  if (requested > 3) {
    return 3;
  }
  return Math.floor(requested);
};

/** Converts measured agent USD spend to non-negative integer cents, falling back to fallbackCents when measured spend is zero or negative. */
export const computeRunCostCents = (costUsd: number, fallbackCents: number): number => {
  if (costUsd > 0) {
    return Math.round((costUsd * 100));
  }
  if (fallbackCents < 0) {
    return 0;
  }
  return Math.round(fallbackCents);
};

/** Maps an arXiv abstract URL (https://arxiv.org/abs/<id>) to its experimental full-text HTML URL (https://arxiv.org/html/<id>), or returns empty string for non-arXiv URLs. */
export const classifyArxivHtmlUrl = (rawUrl: string): string => {
  const s = (rawUrl).trim();
  const httpsPref = "https://arxiv.org/abs/";
  const httpPref = "http://arxiv.org/abs/";
  const tail = (s).startsWith(httpsPref) ? (s).slice((httpsPref).length, (s).length) : ((s).startsWith(httpPref) ? (s).slice((httpPref).length, (s).length) : "");
  if ((tail).length === 0) {
    return "";
  }
  const qIdx = (tail).indexOf("?");
  const noQ = qIdx >= 0 ? (tail).slice(0, qIdx) : tail;
  const hIdx = (noQ).indexOf("#");
  const clean = hIdx >= 0 ? (noQ).slice(0, hIdx) : noQ;
  if ((clean).length === 0) {
    return "";
  }
  return `${"https://arxiv.org/html/"}${clean}`;
};

/** Returns true iff an inbox lead status is eligible for automatic cycle selection (excludes already staged or currently running leads). */
export const isResearchInboxPending = (status: string): boolean => {
  const norm = ((status).trim()).toLowerCase();
  return (norm !== "staged") && (norm !== "running");
};

/** Fail-closed auto-promotion gate: permits enqueueing verified to_build research candidates into Lion's CALM work queue iff the 12-invariant gate staged the branch, charter autoPromoteToQueue is enabled, zero unexamined adoptions remain, and at least one to_build candidate exists. */
export const shouldAutoPromoteResearchRun = (decision: "discard_branch" | "stage_branch", autoPromoteToQueue: boolean, unexaminedCount: number, toBuildCount: number): boolean =>
  (decision === "stage_branch") && autoPromoteToQueue && (unexaminedCount === 0) && (toBuildCount > 0);
