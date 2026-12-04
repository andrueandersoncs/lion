// Generated from specs/metrics/extract-bootstrap-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified decision kernel governing Stage-1 compiler self-refresh during extract --bootstrap and 3-stage fixed-point pass criteria.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] read-only --check mode never refreshes on-disk lion-compiler.ts (proved: true, proof/valid?: true)
 * - [prove] write mode refreshes lion-compiler.ts iff on-disk content differs from verified Stage-0 output (proved: true, proof/valid?: true)
 * - [prove] bootstrapPassed requires selfFixedPoint, allSpecsMatchStage0, and positive specCount (proved: true, proof/valid?: true)
 * - [prove] isBootstrapTargetPath includes @lionlang/core and @lionlang/metrics targets and excludes outer packages (proved: true, proof/valid?: true)
 * - [prove] canAttemptStage0Recovery is false whenever checkOnly or alreadyRecovered holds (proved: true, proof/valid?: true)
 */

/** Returns true iff on-disk lion-compiler.ts differs from verified Stage-0 output and --check (read-only mode) was not requested. */
export const needsBootstrapCompilerRefresh = (onDiskMatchesVerifiedStage0: boolean, checkOnly: boolean): boolean =>
  !(onDiskMatchesVerifiedStage0) && !(checkOnly);

/** Returns true iff Stage 1 === Stage 2, every spec matches Stage 0, and at least one spec was verified. */
export const bootstrapPassed = (selfFixedPoint: boolean, allSpecsMatchStage0: boolean, specCount: number): boolean =>
  selfFixedPoint && allSpecsMatchStage0 && (specCount > 0);

/** Returns true iff a spec target lives under @lionlang/core or @lionlang/metrics and is therefore imported during Stage-1 extraction. */
export const isBootstrapTargetPath = (targetPath: string): boolean =>
  (targetPath).startsWith("packages/core/") || (targetPath).startsWith("packages/metrics/");

/** Returns true iff extract.ts may write Stage-0 bootstrap recovery outputs on an ESM import error (never under read-only --check and at most once per invocation). */
export const canAttemptStage0Recovery = (checkOnly: boolean, alreadyRecovered: boolean): boolean =>
  !(checkOnly) && !(alreadyRecovered);
