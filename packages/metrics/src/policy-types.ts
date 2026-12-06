// Generated from specs/metrics/policy-types-core.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Leaf type definitions for modular PolicyExtension collectors hosted in metrics/(root) so both policy-extensions.ts and metrics/policy/* share them without upward imports.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

export interface PolicyViolationHintInput {
  readonly detail: string;
  readonly kind: string;
  readonly subject: string;
}

export interface WorkspacePackageLike {
  readonly dir: string;
  readonly isPublic: boolean;
  readonly name: string;
  readonly version: string;
}

export interface PolicyExtensionSpec {
  readonly collectAtoms: (
    repoRoot: string,
    workspacePkgs: readonly WorkspacePackageLike[]
  ) => readonly unknown[];
  readonly formatHint?: (
    violation: PolicyViolationHintInput
  ) => string | undefined;
  readonly name: string;
}
