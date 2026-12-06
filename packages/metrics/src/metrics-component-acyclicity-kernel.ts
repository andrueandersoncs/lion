// Generated from specs/metrics/metrics-component-acyclicity-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified stratification kernel proving that ordering @lionlang/metrics intra-package components into layers metrics/(root) = 0, metrics/policy = 1, and metrics/(top) = 2 with strictly downward/intra-layer edges (srcLayer >= tgtLayer) eliminates all 2-cycles and 3-cycles between metrics components.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] upward-metrics-root-to-policy-is-disallowed (proved: true, proof/valid?: true)
 * - [prove] downward-and-intra-edges-allowed (proved: true, proof/valid?: true)
 * - [prove] strict-stratification-forbids-2-cycles (proved: true, proof/valid?: true)
 * - [prove] strict-stratification-forbids-3-cycles (proved: true, proof/valid?: true)
 * - [prove] allowed-and-disallowed-are-complements (proved: true, proof/valid?: true)
 * - [prove] edge-removal-monotonically-shrinks-toward-zero (proved: true, proof/valid?: true)
 */

export const METRICS_EXTERNAL_LAYER: number = -1;

export const METRICS_ROOT_LAYER: number = 0;

export const METRICS_POLICY_LAYER: number = 1;

export const METRICS_TOP_LAYER: number = 2;

/** True iff an intra-package metrics component edge stays within the same layer or points strictly downward (srcLayer >= tgtLayer). */
export const isMetricsComponentEdgeAllowed = (srcLayer: number, tgtLayer: number): boolean =>
  srcLayer >= tgtLayer;

/** True iff an intra-package metrics component edge points upward (srcLayer < tgtLayer), e.g., metrics/(root) [0] importing metrics/policy [1]. */
export const isDisallowedMetricsComponentEdge = (srcLayer: number, tgtLayer: number): boolean =>
  srcLayer < tgtLayer;

/** Remaining upward edges after removing `removed` upward imports, clamped at zero. */
export const metricsCycleEdgeCountAfterRemoval = (upwardEdges: number, removed: number): number =>
  upwardEdges > removed ? (upwardEdges - removed) : 0;
