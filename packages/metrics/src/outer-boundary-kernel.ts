// Generated from specs/metrics/outer-boundary-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified source-file host-boundary role classifier and coverage percentage kernel for @lionlang/metrics policy.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] Stage-0 seed precedence dominates all other signals (proved: true, proof/valid?: true)
 * - [prove] spec-generated files never count toward the host-boundary budget (proved: true, proof/valid?: true)
 * - [prove] all four host roles (host-io, ts-ast-tooling, ui-jsx, generated-external) count toward host boundary (proved: true, proof/valid?: true)
 * - [prove] a non-seed, non-generated, non-TSX file without TypeScript or host-IO signals is pure-extractable (proved: true, proof/valid?: true)
 */

/** Deterministically classifies a non-test TypeScript/TSX file into its canonical HostBoundaryRole from structural signals. */
export const classifyHostRoleFromSignals = (isStage0Seed: boolean, isGeneratedSpec: boolean, isExternalGen: boolean, isTsx: boolean, importsTypescript: boolean, hasHostIoSignal: boolean): "generated-external" | "generated-from-lion-spec" | "host-io" | "pure-extractable" | "stage0-seed" | "ts-ast-tooling" | "ui-jsx" => {
  if (isStage0Seed) {
    return "stage0-seed";
  }
  if (isGeneratedSpec) {
    return "generated-from-lion-spec";
  }
  if (isExternalGen) {
    return "generated-external";
  }
  if (isTsx) {
    return "ui-jsx";
  }
  if (importsTypescript) {
    return "ts-ast-tooling";
  }
  if (hasHostIoSignal) {
    return "host-io";
  }
  return "pure-extractable";
};

/** Returns true iff a classified role counts toward a package's handwritten host-boundary budget. */
export const isHostBoundaryRole = (role: string): boolean =>
  (role === "host-io") || (role === "ts-ast-tooling") || (role === "ui-jsx") || (role === "generated-external");
