// Generated from specs/verify-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified kernel for graduated 5-state verification verdicts (failed=0, incomplete=1, assumed=2, fuzzed=3, proven=4) and --require proven policy gating.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] classifyVerdictCode agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] meetsRequireProven agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] selectReleaseCertHashMode routes v2 to sha256, v1 to legacy-v1, and fails closed on all other versions (proved: true, proof/valid?: true)
 * - [prove] a failure always yields verdict code 0 and never satisfies --require proven (proved: true, proof/valid?: true)
 * - [prove] a fuzzed verdict (code 3) or incomplete verdict (code 1) never satisfies --require proven (proved: true, proof/valid?: true)
 * - [prove] bounded eq_upto passing without coinduction proof yields fuzzed (code 3) and never satisfies --require proven (proved: true, proof/valid?: true)
 * - [prove] coinductive refutation always yields failed (code 0) and without coinduction proof or assumption never yields proven (code 4) (proved: true, proof/valid?: true)
 */

/** Maps verification outcome flags to a canonical verdict code: 0=failed, 1=incomplete, 2=assumed, 3=fuzzed, 4=proven. */
export const classifyVerdictCode = (hasFailure: boolean, hasHole: boolean, hasAssumed: boolean, allProved: boolean): number => {
  if (hasFailure === true) {
    return 0;
  }
  if (hasHole === true) {
    return 1;
  }
  if (hasAssumed === true) {
    return 2;
  }
  if (allProved === true) {
    return 4;
  }
  return 3;
};

/** Whether a verdict code satisfies --require proven (only proven=4, or assumed=2 when allowAssumed is true). */
export const meetsRequireProven = (verdictCode: number, allowAssumed: boolean): boolean =>
  (verdictCode === 4) || ((verdictCode === 2) && (allowAssumed === true));

/** Maps a release certificate format version to its hash verification mode: v2 -> sha256, v1 -> legacy-v1 read compatibility, anything else -> unsupported. */
export const selectReleaseCertHashMode = (version: number): string => {
  if (version === 2) {
    return "sha256";
  }
  if (version === 1) {
    return "legacy-v1";
  }
  return "unsupported";
};

/** Maps coinductive verification outcome flags to a canonical verdict code: 0=failed, 1=incomplete, 2=assumed, 3=fuzzed (bounded eq_upto passed without coinduction proof), 4=proven (kernel-verified coinduction proof). */
export const classifyCoinductiveVerdictCode = (refuted: boolean, hasHole: boolean, hasAssumed: boolean, coinductionProved: boolean, eqUptoPassed: boolean): number => {
  if (refuted === true) {
    return 0;
  }
  if (hasHole === true) {
    return 1;
  }
  if (hasAssumed === true) {
    return 2;
  }
  if (coinductionProved === true) {
    return 4;
  }
  if (eqUptoPassed === true) {
    return 3;
  }
  return 1;
};
