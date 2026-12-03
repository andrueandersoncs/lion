// Generated from specs/metrics/extract-bootstrap-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified decision kernel governing Stage-1 compiler self-refresh during extract --bootstrap and 3-stage fixed-point pass criteria.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] read-only --check mode never refreshes on-disk lion-compiler.ts (proved: true, proof/valid?: true)
 * - [prove] write mode refreshes lion-compiler.ts iff on-disk content differs from verified Stage-0 output (proved: true, proof/valid?: true)
 * - [prove] bootstrapPassed requires selfFixedPoint, allSpecsMatchStage0, and positive specCount (proved: true, proof/valid?: true)
 */

/** Returns true iff on-disk lion-compiler.ts differs from verified Stage-0 output and --check (read-only mode) was not requested. */
export const needsBootstrapCompilerRefresh = (onDiskMatchesVerifiedStage0: boolean, checkOnly: boolean): boolean =>
  !(onDiskMatchesVerifiedStage0) && !(checkOnly);

/** Returns true iff Stage 1 === Stage 2, every spec matches Stage 0, and at least one spec was verified. */
export const bootstrapPassed = (selfFixedPoint: boolean, allSpecsMatchStage0: boolean, specCount: number): boolean =>
  selfFixedPoint && allSpecsMatchStage0 && (specCount > 0);
