// Generated from specs/metrics/worker-procedure-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified Lion Procedure deliverable checks, AFI bounce computation, and live blog URL extraction kernel for autonomous bun run worker runs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isFeatureMagnitude partitions M/L/P-N feature tasks from XS/S quick tasks (proved: true, proof/valid?: true)
 * - [prove] computeWorkerAfi is always non-negative for any integer bounce counts and boolean QBA flag (proved: true, proof/valid?: true)
 * - [prove] extractBlogSlugsFromPaths extracts only docs-model/blog/<slug>.json paths cleanly (proved: true, proof/valid?: true)
 * - [prove] formatBlogLiveUrl formats canonical lionlang.dev blog URLs (proved: true, proof/valid?: true)
 * - [prove] collectMissingProcedureDeliverables returns empty for XS/S non-research tasks and exact missing deliverables for M/L/research tasks (proved: true, proof/valid?: true)
 * - [prove] clampMaxFollowups always returns an integer inside [0, 3] (proved: true, proof/valid?: true)
 * - [prove] canEnqueueReconcile never allows attempt <= 0 or attempt > 2 or attempt > maxAttempts (proved: true, proof/valid?: true)
 */

/** Returns true when a queued task magnitude (M, L, or P-N) requires full Lion Procedure deliverables (reified history plan, live blog post, and property tests). */
export const isFeatureMagnitude = (magnitude: string): boolean =>
  (magnitude === "M") || (magnitude === "L") || (magnitude === "P-N");

/** Computes deterministic Agent Friction Index (AFI >= 0) from parsed extract, policy, and lint bounces plus missing query-before-edit discipline. */
export const computeWorkerAfi = (extractBounces: number, policyBounces: number, lintBounces: number, queriedBeforeFirstEdit: boolean): number => {
  const e = extractBounces > 0 ? extractBounces : 0;
  const p = policyBounces > 0 ? policyBounces : 0;
  const l = lintBounces > 0 ? lintBounces : 0;
  const qPenalty = queriedBeforeFirstEdit ? 0 : 1;
  return e + (p + (l + qPenalty));
};

/** Formats the live lionlang.dev blog URL for a published docs-model/blog/<slug>.json post. */
export const formatBlogLiveUrl = (slug: string): string =>
  `${"https://lionlang.dev/blog/"}${slug}${".html"}`;

/** Extracts sorted-order blog post slugs from repository paths matching docs-model/blog/<slug>.json. */
export const extractBlogSlugsFromPaths = (changedPaths: readonly string[]): readonly string[] =>
  ((changedPaths).filter(((p) => (p).startsWith("docs-model/blog/") && (p).endsWith(".json") && ((p).length > 21)))).map(((p) => (p).slice(16, ((p).length - 5))));

/** Returns missing Lion Procedure deliverables for M/L/P-N or research-promoted tasks (history-note, blog-post, property-tests), or empty list for XS/S maintenance tasks. */
export const collectMissingProcedureDeliverables = (magnitude: string, isResearchTask: boolean, hasHistoryNote: boolean, hasBlogPost: boolean, hasTestFile: boolean): readonly string[] =>
  !(isFeatureMagnitude(magnitude)) && !(isResearchTask) ? [] : [...((hasHistoryNote ? [] : ["history-note"])), ...([...((hasBlogPost ? [] : ["blog-post"])), ...((hasTestFile ? [] : ["property-tests"]))])];

/** Clamps the maximum number of auto-enqueued follow-up tasks per completed worker run into [0, 3] to prevent runaway queue amplification. */
export const clampMaxFollowups = (limit: number): number => {
  if (limit <= 0) {
    return 0;
  }
  if (limit > 3) {
    return 3;
  }
  return limit;
};

/** Fail-closed guard for automatic merge-queue reconciliation tasks: allows only attempts in [1, min(2, max(0, maxAttempts))] so conflicting branches never cause infinite retry storms. */
export const canEnqueueReconcile = (attempt: number, maxAttempts: number): boolean => {
  const cap = maxAttempts <= 0 ? 0 : (maxAttempts > 2 ? 2 : maxAttempts);
  return (attempt >= 1) && (attempt <= cap);
};
