// Generated from specs/metrics/extract-bootstrap-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified decision kernel governing Stage-1 compiler self-refresh during extract --bootstrap, 3-stage fixed-point pass criteria, and content-addressed per-spec verification cache with Salsa-style early-cutoff backdating.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] canAttemptStage0Recovery agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] canSkipVerificationViaEarlyCutoff agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] read-only --check mode never refreshes on-disk lion-compiler.ts (proved: true, proof/valid?: true)
 * - [prove] write mode refreshes lion-compiler.ts iff on-disk content differs from verified Stage-0 output (proved: true, proof/valid?: true)
 * - [prove] bootstrapPassed requires selfFixedPoint, allSpecsMatchStage0, and positive specCount (proved: true, proof/valid?: true)
 * - [prove] isBootstrapTargetPath includes @lionlang/core and @lionlang/metrics targets and excludes outer packages (proved: true, proof/valid?: true)
 * - [prove] canAttemptStage0Recovery is false whenever checkOnly or alreadyRecovered holds (proved: true, proof/valid?: true)
 * - [prove] shouldBypassExtractVerifyCache bypasses iff noCache, isBootstrap, or envNoCache holds (proved: true, proof/valid?: true)
 * - [prove] classifyExtractVerifyCacheLookup never returns hit or early_cutoff_candidate on bypass, invalid entry, or AST/deps/verifier mismatch (proved: true, proof/valid?: true)
 * - [prove] early-cutoff verification skip preserves soundness across all lookup and emission states (proved: true, proof/valid?: true)
 * - [prove] resolveBackdatedChangedRevision preserves positive prior revision on unchanged output and advances otherwise while staying bounded (proved: true, proof/valid?: true)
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

/** Returns true iff the per-spec verification cache must be bypassed unconditionally (--no-cache, --bootstrap, or LION_EXTRACT_NO_CACHE=1). */
export const shouldBypassExtractVerifyCache = (noCache: boolean, isBootstrap: boolean, envNoCache: boolean): boolean =>
  noCache || isBootstrap || envNoCache;

/** Classifies a per-spec verification cache lookup into bypass, exact hit, emitter-only early-cutoff candidate, or miss. Never returns hit or early_cutoff_candidate when bypassed, invalid, or when AST, transitive deps, or verifier/prover digest changed. */
export const classifyExtractVerifyCacheLookup = (bypass: boolean, entryValid: boolean, astSame: boolean, depsSame: boolean, verifierSame: boolean, compilerSame: boolean, isCompilerSelfSpec: boolean): "bypass" | "early_cutoff_candidate" | "hit" | "miss" => {
  if (bypass) {
    return "bypass";
  }
  if (entryValid && astSame && depsSame && verifierSame && compilerSame) {
    return "hit";
  }
  if (entryValid && astSame && depsSame && verifierSame && !(compilerSame) && !(isCompilerSelfSpec)) {
    return "early_cutoff_candidate";
  }
  return "miss";
};

/** Returns true iff Lion theorem verification may be skipped via exact cache hit or Salsa early-cutoff backdating (requires identical emitted output and Stage-0 parity for early-cutoff candidates). */
export const canSkipVerificationViaEarlyCutoff = (lookupKind: string, emittedSame: boolean, stage0ParityOk: boolean): boolean =>
  (lookupKind === "hit") || ((lookupKind === "early_cutoff_candidate") && emittedSame && stage0ParityOk);

/** Computes Salsa-style backdated changedRevision: preserves a positive prior changedRevision iff a valid prior entry exists and emitted output hash is unchanged; otherwise advances to currentRevision. */
export const resolveBackdatedChangedRevision = (prevChangedRevision: number, currentRevision: number, hasPrevEntry: boolean, emittedSame: boolean): number =>
  hasPrevEntry && emittedSame && (prevChangedRevision > 0) ? prevChangedRevision : currentRevision;
