// Generated from specs/metrics/quality-metrics-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified exact-rational redundancy, consistency, cohesion, locality, modularity, coverage-gap, partition-residual, and unified 6-cell health scoring kernel for @lionlang/metrics.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] redundancyRatio is total and bounded in [0, 1] for all integers (proved: true, proof/valid?: true)
 * - [prove] consistencyRatio is total and bounded in [0, 1] for all integers (proved: true, proof/valid?: true)
 * - [prove] componentCohesion is total and bounded in [0, 1] for all integers (proved: true, proof/valid?: true)
 * - [prove] clampedModularity is always bounded in [0, 1] (proved: true, proof/valid?: true)
 * - [prove] redundancyRatio is strictly increasing in redundant count (proved: true, proof/valid?: true)
 * - [prove] adding a duplicate clone strictly increases redundancyRatio whenever r < t (proved: true, proof/valid?: true)
 * - [prove] consistencyRatio is strictly increasing in conforming count (proved: true, proof/valid?: true)
 * - [prove] componentCohesion strictly decreases when a cohesive module splits into more components (proved: true, proof/valid?: true)
 * - [prove] localityScore strictly decreases when a concept scatters across more files (proved: true, proof/valid?: true)
 * - [prove] unifiedHealthScore is strictly Pareto-monotone across all 6 cells and equals 1 at ideal and 0 at degenerate bounds (proved: true, proof/valid?: true)
 */

/** Returns the normalized redundancy ratio in [0, 1] (0 = ideal zero redundancy, 1 = maximal redundancy), total for all integer inputs. */
export const redundancyRatio = (redundant: number, total: number): number => {
  if (total <= 0) {
    return 0;
  }
  if (redundant <= 0) {
    return 0;
  }
  if (redundant >= total) {
    return 1;
  }
  return redundant / total;
};

/** Returns the normalized consistency ratio in [0, 1] (1 = ideal full consistency, 0 = zero consistency), total for all integer inputs. */
export const consistencyRatio = (conforming: number, total: number): number => {
  if (total <= 0) {
    return 1;
  }
  if (conforming >= total) {
    return 1;
  }
  if (conforming <= 0) {
    return 0;
  }
  return conforming / total;
};

/** Returns normalized functional-LCOM4 cohesion in [0, 1]: 1 for a single connected component or <= 1 node, decreasing linearly to 0 when all n nodes are disconnected. */
export const componentCohesion = (nodes: number, components: number): number => {
  if (nodes <= 1) {
    return 1;
  }
  if (components <= 1) {
    return 1;
  }
  if (components >= nodes) {
    return 0;
  }
  return (nodes - components) / (nodes - 1);
};

/** Returns inverse-scattering conceptual locality/purity in (0, 1]: 1 when a concept or module has spread <= 1, strictly decreasing as 1 / spread. */
export const localityScore = (spread: number): number =>
  spread <= 1 ? 1 : (1 / spread);

/** Clamps Newman-Girvan modularity Q into [0, 1] for normalized package cohesion scoring. */
export const clampedModularity = (q: number): number => {
  if (q <= 0) {
    return 0;
  }
  if (q >= 1) {
    return 1;
  }
  return q;
};

/** Combines all 6 normalized quality cells (literal & conceptual redundancy, consistency, cohesion) into a single Pareto-monotone health score in [0, 1]. */
export const unifiedHealthScore = (rLit: number, rCon: number, kLit: number, kCon: number, cLit: number, cCon: number): number =>
  ((1 - rLit) + ((1 - rCon) + (kLit + (kCon + (cLit + cCon))))) / 6;

/** Returns total uncovered cells, artifact layers, and workspace packages; equals 0 iff coverage is 100% comprehensive. */
export const coverageCompletenessGap = (totalCells: number, coveredCells: number, totalLayers: number, coveredLayers: number, totalPackages: number, coveredPackages: number): number =>
  (totalCells - coveredCells) + ((totalLayers - coveredLayers) + (totalPackages - coveredPackages));

/** Returns the unaccounted item count for an audited universe; equals 0 iff cleanCount + flaggedCount == totalUniverse. */
export const partitionResidual = (totalUniverse: number, cleanCount: number, flaggedCount: number): number =>
  totalUniverse - (cleanCount + flaggedCount);
