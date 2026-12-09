// Generated from specs/metrics/policy-generated-artifacts-sync.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension verifying that .gitattributes, biome.jsonc, and generated docs/ outputs stay synchronized with policy/generated-artifacts.json.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { auditGeneratedArtifactsManifest } from "../generated-artifacts-manifest.ts";
import type { PolicyExtensionSpec } from "./types.ts";

/** Collects generated_artifact_drift Datalog facts auditing policy/generated-artifacts.json against .gitattributes, biome.jsonc, and docs/. */
export const collectGeneratedArtifactsSyncAtoms = (repoRoot: string): readonly unknown[] => {
  return (auditGeneratedArtifactsManifest(repoRoot)).map(((finding) => ["generated_artifact_drift", ["quote", finding.subject], ["quote", finding.detail]]));
};

export const generatedArtifactsSyncExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectGeneratedArtifactsSyncAtoms(repoRoot)), "name": "generated-artifacts-sync" };
