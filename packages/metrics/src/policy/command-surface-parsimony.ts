// Generated from specs/metrics/policy-command-surface-parsimony.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular Lion policy extension enforcing Command Surface Parsimony: zero unjustified root/workspace package.json scripts, zero unjustified @lionlang/cli top-level subcommands, shrink-only ceilings, and zero CLI/hook/flag/doc/manifest defects.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { auditCommandSurface } from "../command-surface.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

/** Evaluates auditCommandSurface(repoRoot) and emits command_surface_problem Lion facts for any unjustified script/command or live surface defect. */
export const collectCommandSurfaceParsimonyAtoms = (repoRoot: string): readonly unknown[] => {
  const report = auditCommandSurface(repoRoot);
  const atoms = [] as unknown[];
  for (const scriptName of report.unjustifiedRootScripts) {
    atoms.push(["command_surface_problem", ["quote", `package.json#${scriptName}`], ["quote", "unjustified-root-script"], ["quote", `Root package.json script "${scriptName}" is not justified in policy/command-surface-manifest.json; invoke internal packages/metrics/*.ts directly from Mission Control/CI instead`]]);
  }
  for (const wsScript of report.unjustifiedWorkspaceScripts) {
    atoms.push(["command_surface_problem", ["quote", `packages/${wsScript}`], ["quote", "unjustified-workspace-script"], ["quote", `Workspace package.json script "${wsScript}" is not justified in policy/command-surface-manifest.json (zero 1:1 mirrors or dead lint scripts allowed)`]]);
  }
  for (const cliCmd of report.unjustifiedCliCommands) {
    atoms.push(["command_surface_problem", ["quote", `lion:${cliCmd}`], ["quote", "unjustified-cli-command"], ["quote", `Top-level @lionlang/cli command "${cliCmd}" is not justified in policy/command-surface-manifest.json; group under an existing command namespace or justify explicitly`]]);
  }
  for (const d of report.defects) {
    atoms.push(["command_surface_problem", ["quote", d.subject], ["quote", d.kind], ["quote", d.detail]]);
  }
  return atoms;
};

export const COMMAND_SURFACE_PARSIMONY_EXTENSION: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectCommandSurfaceParsimonyAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "command-surface-parsimony" ? `Eliminate unjustified command surface or defect in ${violation.subject} (${violation.detail}); keep internal Mission Control engines as TypeScript modules rather than root package.json scripts.` : undefined), "name": "command-surface-parsimony" };
