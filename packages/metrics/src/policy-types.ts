/**
 * Leaf type definitions for modular PolicyExtension collectors hosted in metrics/(root) so both policy-extensions.ts and metrics/policy/* share them without upward imports.
 */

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
  readonly name: string;
}
