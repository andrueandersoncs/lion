// Generated from specs/cli/vector-ann-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified SPANN/IVF+RaBitQ object-store ANN parameter clamping, rerank candidate budgeting, error-bounded pruning, paged slab directory gating, and <= 4 cold-wave budget kernel for @lionlang/cli.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampAnnNprobe stays within [1, clusterCount] whenever clusterCount >= 1 and returns 0 when empty (proved: true, proof/valid?: true)
 * - [prove] clampAnnTopK stays within [1, maxLimit] whenever maxLimit >= 1 and returns 0 otherwise (proved: true, proof/valid?: true)
 * - [prove] annRerankBudget never exceeds maxCandidates and never under-allocates below topK when maxCandidates >= topK (proved: true, proof/valid?: true)
 * - [prove] shouldUsePagedDirectory never activates below pagedMinEntries or on empty cluster sets (proved: true, proof/valid?: true)
 * - [prove] waveBudgetWithinLimit rejects any query exceeding maxWaves or with negative waves (proved: true, proof/valid?: true)
 * - [prove] rabitqCandidateSurvivesPruning never prunes any candidate whose lower bound can tie or beat the k-th upper bound (proved: true, proof/valid?: true)
 */

/** Clamps IVF/SPANN cluster probe count into [1, clusterCount] when clusters exist, or 0 when empty. */
export const clampAnnNprobe = (nprobe: number, clusterCount: number): number => {
  if (clusterCount <= 0) {
    return 0;
  }
  if (nprobe < 1) {
    return 1;
  }
  if (nprobe > clusterCount) {
    return clusterCount;
  }
  return nprobe;
};

/** Clamps requested top-k result limit into [1, maxLimit] when maxLimit >= 1, or 0 otherwise. */
export const clampAnnTopK = (limit: number, maxLimit: number): number => {
  if (maxLimit <= 0) {
    return 0;
  }
  if (limit < 1) {
    return 1;
  }
  if (limit > maxLimit) {
    return maxLimit;
  }
  return limit;
};

/** Computes bounded exact-vector rerank candidate count: at least topK (when maxCandidates permits) and never exceeding maxCandidates. */
export const annRerankBudget = (topK: number, requestedRerank: number, maxCandidates: number): number => {
  const cap = maxCandidates < 0 ? 0 : maxCandidates;
  const floorK = topK < 0 ? 0 : topK;
  const desired = requestedRerank < floorK ? floorK : requestedRerank;
  if (desired > cap) {
    return cap;
  }
  return desired;
};

/** Computes exact number of fixed-size directory pages needed to cover clusterCount leaf clusters (0 if empty; pageSize clamped to >= 1). */
export const pagedSlabPageCount = (clusterCount: number, pageSize: number): number => {
  if (clusterCount <= 0) {
    return 0;
  }
  if (pageSize <= 1) {
    return clusterCount;
  }
  return Math.floor(((clusterCount + (pageSize - 1)) / pageSize));
};

/** Returns true iff leaf cluster count reaches the paged slab directory threshold (Blowfish Iteration 17 two-level directory). */
export const shouldUsePagedDirectory = (clusterCount: number, pagedMinEntries: number): boolean =>
  (clusterCount >= 1) && (pagedMinEntries >= 1) && (clusterCount >= pagedMinEntries);

/** Returns true iff cold object-store sequential wave count is non-negative and obeys the maxWaves cap (4 waves for cold paged ANN). */
export const waveBudgetWithinLimit = (waves: number, maxWaves: number): boolean =>
  (waves >= 0) && (maxWaves >= 1) && (waves <= maxWaves);

/** Error-bounded RaBitQ rerank gate: keeps every candidate whose distance lower bound does not strictly exceed the current k-th exact distance upper bound. */
export const rabitqCandidateSurvivesPruning = (estLowerBoundMilli: number, kthUpperBoundMilli: number): boolean =>
  estLowerBoundMilli <= kthUpperBoundMilli;
