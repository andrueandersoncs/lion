// Generated from specs/metrics/consolidator-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for Lion's Continuous Zero-Loss Consolidation Engine: whole-repo Complexity Vector, Power Density ratio, hard zero-loss capability floor, Pareto anti-smuggling keep/revert classifier, shrink-only ratchet tightening, ROI ranking, and bounded zero-click queue admission.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] complexity_vector_non_negative_and_penalizes_dead_surface (proved: true, proof/valid?: true)
 * - [prove] complexity_vector_strictly_penalizes_ui_duplication_and_schema_overlap (proved: true, proof/valid?: true)
 * - [prove] power_density_fails_closed_on_non_positive_inputs (proved: true, proof/valid?: true)
 * - [prove] zero_loss_refinement_rejects_any_capability_or_verification_drop (proved: true, proof/valid?: true)
 * - [prove] pareto_simplification_forbids_smuggling_and_zero_delta (proved: true, proof/valid?: true)
 * - [prove] outcome_classifier_exact_keep_iff_pareto (proved: true, proof/valid?: true)
 * - [prove] ratchet_tightens_strictly_downward_on_keep_only (proved: true, proof/valid?: true)
 * - [prove] queue_gate_blocks_low_roi_active_witnessed_cap_and_self_recursion (proved: true, proof/valid?: true)
 * - [prove] roi_is_zero_when_no_gain (proved: true, proof/valid?: true)
 */

export const CONSOLIDATION_FRONTIER_CELLS: number = 30;

export const MAX_ACTIVE_CONSOLIDATION_TASKS: number = 2;

export const MIN_CONSOLIDATION_ROI: number = 10;

export const DEAD_SURFACE_PENALTY_WEIGHT: number = 40;

export const UI_DUPLICATION_PENALTY_WEIGHT: number = 35;

export const SCHEMA_OVERLAP_PENALTY_WEIGHT: number = 50;

export const CONSOLIDATION_COOLDOWN_MS: number = 60_000;

/** Clamps negative numeric inputs to zero. */
const clampNonNegative = (n: number): number =>
  n < 0 ? 0 : n;

/** Computes total normalized whole-repo complexity C(R) combining compressed AST MDL (KB), cognitive units, and weighted penalties for dead surfaces, UI multi-homing duplications, and parallel schema overlaps. */
export const computeComplexityVectorScore = (compressedAstKb: number, cognitiveUnits: number, deadSurfaceCount: number, uiDuplicationCount: number, schemaOverlapCount: number): number =>
  clampNonNegative(compressedAstKb) + clampNonNegative(cognitiveUnits) + (clampNonNegative(deadSurfaceCount) * DEAD_SURFACE_PENALTY_WEIGHT) + (clampNonNegative(uiDuplicationCount) * UI_DUPLICATION_PENALTY_WEIGHT) + (clampNonNegative(schemaOverlapCount) * SCHEMA_OVERLAP_PENALTY_WEIGHT);

/** Computes bounded Power Density index in [0, 100] from verified capabilities P(R) and normalized whole-repo complexity C(R); fails closed to 0 when either input is non-positive. */
export const computePowerDensityScore = (verifiedCapabilities: number, normalizedComplexityUnits: number): number => {
  if ((verifiedCapabilities <= 0) || (normalizedComplexityUnits <= 0)) {
    return 0;
  }
  const numer = verifiedCapabilities * 10_000;
  const denom = (verifiedCapabilities * 100) + normalizedComplexityUnits;
  const raw = Math.floor((numer / denom));
  if (raw < 0) {
    return 0;
  }
  if (raw > 100) {
    return 100;
  }
  return raw;
};

/** Hard zero-loss monotonicity gate: returns true iff verified capability count never drops, zero checks fail, mutation kill count never drops, and zero formal proofs fail. */
export const isZeroLossRefinement = (capBefore: number, capAfter: number, failedChecks: number, mutKilledBefore: number, mutKilledAfter: number, proofFailures: number): boolean =>
  (capBefore >= 0) && (capAfter >= capBefore) && (failedChecks === 0) && (mutKilledBefore >= 0) && (mutKilledAfter >= mutKilledBefore) && (proofFailures === 0);

/** Returns true iff a consolidation preserves 100% of capabilities/proofs/mutations, strictly reduces both target complexity and total whole-repo complexity, and introduces zero cross-layer complexity smuggling. */
export const isParetoSimplification = (beforeTotal: number, afterTotal: number, targetBefore: number, targetAfter: number, capBefore: number, capAfter: number, failedChecks: number, mutBefore: number, mutAfter: number, proofFailures: number, worstOtherLayerDelta: number): boolean =>
  isZeroLossRefinement(capBefore, capAfter, failedChecks, mutBefore, mutAfter, proofFailures) && (afterTotal >= 0) && (targetAfter >= 0) && (targetAfter < targetBefore) && (afterTotal < beforeTotal) && (worstOtherLayerDelta <= 0);

/** Classifies a consolidation candidate strictly into keep_and_ratchet, revert_capability_loss, revert_smuggling, or revert_no_simplification. */
export const classifyConsolidationOutcome = (beforeTotal: number, afterTotal: number, targetBefore: number, targetAfter: number, capBefore: number, capAfter: number, failedChecks: number, mutBefore: number, mutAfter: number, proofFailures: number, worstOtherLayerDelta: number): "keep_and_ratchet" | "revert_capability_loss" | "revert_no_simplification" | "revert_smuggling" => {
  if (!(isZeroLossRefinement(capBefore, capAfter, failedChecks, mutBefore, mutAfter, proofFailures))) {
    return "revert_capability_loss";
  }
  if (worstOtherLayerDelta > 0) {
    return "revert_smuggling";
  }
  if ((afterTotal >= 0) && (targetAfter >= 0) && (targetAfter < targetBefore) && (afterTotal < beforeTotal)) {
    return "keep_and_ratchet";
  }
  return "revert_no_simplification";
};

/** Shrink-only ratchet gate: lowers a policy ceiling strictly when a consolidation is kept and the measured complexity dropped below the previous ceiling. */
export const shouldAutoTightenRatchet = (isKeepOutcome: boolean, prevCeiling: number, newActual: number): boolean =>
  isKeepOutcome && (prevCeiling > 0) && (newActual >= 0) && (newActual < prevCeiling);

/** Computes deterministic ROI for a consolidation opportunity from predicted complexity drop, capability gain, and affected blast radius (>= 1 file). */
export const computeConsolidationRoi = (predictedDeltaC: number, predictedDeltaP: number, blastRadiusFiles: number): number => {
  const dc = clampNonNegative(predictedDeltaC);
  const dp = clampNonNegative(predictedDeltaP);
  const gain = dc + (dp * 50);
  const blast = blastRadiusFiles < 1 ? 1 : blastRadiusFiles;
  if (gain <= 0) {
    return 0;
  }
  return Math.floor(((gain * 10) / blast));
};

/** Bounded zero-click Conductor admission gate: queues a mined consolidation task iff ROI meets floor, no active task exists, no keepDistinct witness suppresses it, cooldown elapsed, active count < maxConcurrent, and it is not self-recursing. */
export const shouldQueueConsolidationOpportunity = (roi: number, minRoi: number, hasActiveTask: boolean, isWitnessedDistinct: boolean, cooldownElapsed: boolean, activeConsolidationCount: number, maxConcurrent: number, isSelfSameTarget: boolean): boolean =>
  (minRoi > 0) && (roi >= minRoi) && !(hasActiveTask) && !(isWitnessedDistinct) && cooldownElapsed && (maxConcurrent > 0) && (activeConsolidationCount >= 0) && (activeConsolidationCount < maxConcurrent) && !(isSelfSameTarget);
