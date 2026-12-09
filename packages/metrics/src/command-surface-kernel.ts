// Generated from specs/metrics/command-surface-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for Lion's Command Surface Parsimony metric, explicit-need excess calculation, fail-closed surface regression gating, CLI positional-argument ordering safety, and compound-script hook safety.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] unjustified_excess_is_non_negative_and_exact (proved: true, proof/valid?: true)
 * - [prove] parsimony_pct_is_100_iff_zero_excess_and_zero_defects (proved: true, proof/valid?: true)
 * - [prove] parsimony_pct_fails_closed_on_invalid_inputs (proved: true, proof/valid?: true)
 * - [prove] surface_audit_clean_requires_all_four_zeros (proved: true, proof/valid?: true)
 * - [prove] regression_gate_blocks_any_ceiling_excess_or_defect (proved: true, proof/valid?: true)
 * - [prove] variadic_positional_arg_must_be_last (proved: true, proof/valid?: true)
 * - [prove] compound_script_forbids_forwarded_flags (proved: true, proof/valid?: true)
 */

export const UNJUSTIFIED_SURFACE_PENALTY_WEIGHT: number = 3;

export const SURFACE_DEFECT_PENALTY_WEIGHT: number = 5;

export const PARSIMONY_TARGET_PCT: number = 100;

/** Clamps negative numbers to zero. */
const clampZero = (n: number): number =>
  n < 0 ? 0 : n;

/** Returns the non-negative excess count of actual surface items above the explicitly needed count. */
export const computeUnjustifiedExcess = (actualCount: number, explicitlyNeededCount: number): number => {
  const act = clampZero(actualCount);
  const need = clampZero(explicitlyNeededCount);
  if (act > need) {
    return act - need;
  }
  return 0;
};

/** Computes bounded Command Surface Parsimony percentage in [0, 100] comparing actual commands/scripts and defects against explicitly needed commands/scripts; returns 100 iff actualTotal <= explicitlyNeededTotal and defectCount === 0, and fails closed to 0 on invalid inputs. */
export const computeSurfaceParsimonyPct = (explicitlyNeededTotal: number, actualTotal: number, defectCount: number): number => {
  if ((explicitlyNeededTotal <= 0) || (actualTotal < 0) || (defectCount < 0)) {
    return 0;
  }
  const excess = computeUnjustifiedExcess(actualTotal, explicitlyNeededTotal);
  const penalty = (excess * UNJUSTIFIED_SURFACE_PENALTY_WEIGHT) + (defectCount * SURFACE_DEFECT_PENALTY_WEIGHT);
  if (penalty === 0) {
    return PARSIMONY_TARGET_PCT;
  }
  const denom = explicitlyNeededTotal + penalty;
  const raw = Math.floor(((explicitlyNeededTotal * 100) / denom));
  if (raw < 0) {
    return 0;
  }
  if (raw >= 100) {
    return 99;
  }
  return raw;
};

/** Returns true iff there are zero unjustified root scripts, zero unjustified workspace scripts, zero unjustified CLI subcommands, and zero live command surface defects. */
export const isSurfaceAuditClean = (unjustifiedRootScripts: number, unjustifiedWorkspaceScripts: number, unjustifiedCliCommands: number, defectCount: number): boolean =>
  (unjustifiedRootScripts === 0) && (unjustifiedWorkspaceScripts === 0) && (unjustifiedCliCommands === 0) && ((unjustifiedRootScripts + (unjustifiedWorkspaceScripts + unjustifiedCliCommands)) === 0) && (defectCount === 0);

/** Fail-closed policy gate: blocks any commit where actual surface count exceeds the shrink-only ceiling, or where any unjustified script/command or live defect exists. */
export const shouldBlockSurfaceRegression = (actualCount: number, shrinkCeiling: number, unjustifiedCount: number, defectCount: number): boolean =>
  (shrinkCeiling < 0) || (actualCount < 0) || (actualCount > shrinkCeiling) || (unjustifiedCount > 0) || (defectCount > 0);

/** Returns true when a variadic positional CLI argument (atLeast) appears before a trailing required positional argument, which breaks Effect CLI parsing. */
export const hasVariadicBeforeRequiredArg = (variadicIndex: number, totalPositionalArgs: number): boolean =>
  (variadicIndex >= 0) && ((variadicIndex + 1) < totalPositionalArgs);

/** Returns false when a hook forwards extra CLI flags into a &&-chained compound package.json script (where flags attach only to the final subcommand). */
export const isCompoundScriptSafeForForwardedFlags = (hasChainedAnd: boolean, forwardsFlags: boolean): boolean =>
  !((hasChainedAnd && forwardsFlags));
