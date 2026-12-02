/**
 * Leaf type definitions for modular `PolicyExtension` collectors and hints
 * (zero imports so `policy.ts -> policy/extensions.ts -> policy/<topic>.ts -> policy/types.ts`
 * stays strictly acyclic).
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
