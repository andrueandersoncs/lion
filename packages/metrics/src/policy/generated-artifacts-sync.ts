// Generated from specs/metrics/policy-generated-artifacts-sync.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension verifying that .gitattributes, biome.jsonc, .husky/pre-commit, and generated docs/ outputs stay synchronized with policy/generated-artifacts.json.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { auditGeneratedArtifactsManifest } from "../generated-artifacts-manifest.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

/** Collects generated_artifact_drift Datalog facts auditing policy/generated-artifacts.json against .gitattributes, biome.jsonc, .husky/pre-commit, and docs/. */
export const collectGeneratedArtifactsSyncAtoms = (repoRoot: string): readonly unknown[] => {
  return (auditGeneratedArtifactsManifest(repoRoot)).map(((finding) => ["generated_artifact_drift", ["quote", finding.subject], ["quote", finding.detail]]));
};

export const formatGeneratedArtifactsSyncHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "generated-artifact-manifest-drift" ? `update policy/generated-artifacts.json and run \`bun run regen\` to synchronize ${violation.subject} (${violation.detail})` : undefined;

export const generatedArtifactsSyncExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectGeneratedArtifactsSyncAtoms(repoRoot)), "formatHint": formatGeneratedArtifactsSyncHint, "name": "generated-artifacts-sync" };
