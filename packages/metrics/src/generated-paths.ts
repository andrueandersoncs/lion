// Generated from specs/metrics/generated-paths.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Manifest-backed generated artifact path registries for docs, history, and site bundles derived directly from policy/generated-artifacts.json.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export interface GitattributesArtifactEntry {
  readonly driver: string;
  readonly kind: string;
  readonly pattern: string;
}

export interface GeneratedArtifactsManifest {
  readonly artifactFiles?: readonly string[];
  readonly artifactPrefixes?: readonly string[];
  readonly docsFiles?: readonly string[];
  readonly docsPrefixes?: readonly string[];
  readonly gitattributes: readonly GitattributesArtifactEntry[];
  readonly historyOutputs: readonly string[];
  readonly prefixes: readonly string[];
  readonly siteBundleFiles?: readonly string[];
  readonly staticFiles: readonly string[];
}

export const GENERATED_ARTIFACTS_MANIFEST_FILE = "policy/generated-artifacts.json";

const DEFAULT_REPO_ROOT = resolve(import.meta.dirname, "../../..");

export const readGeneratedArtifactsManifest = (root: string = DEFAULT_REPO_ROOT): GeneratedArtifactsManifest =>
  JSON.parse(readFileSync(join(root, GENERATED_ARTIFACTS_MANIFEST_FILE), "utf8")) as GeneratedArtifactsManifest;

const DEFAULT_MANIFEST = readGeneratedArtifactsManifest(DEFAULT_REPO_ROOT);

export const HISTORY_OUTPUT_FILES: readonly string[] = DEFAULT_MANIFEST.historyOutputs;

export const DOCS_OUTPUT_FILES: readonly string[] = DEFAULT_MANIFEST.docsFiles ?? [];

export const DOCS_OUTPUT_PREFIXES: readonly string[] = DEFAULT_MANIFEST.docsPrefixes ?? [];

export const ARTIFACT_OUTPUT_FILES: readonly string[] = DEFAULT_MANIFEST.artifactFiles ?? [];

export const ARTIFACT_OUTPUT_PREFIXES: readonly string[] = DEFAULT_MANIFEST.artifactPrefixes ?? [];

export const SITE_BUNDLE_OUTPUT_FILES: readonly string[] = DEFAULT_MANIFEST.siteBundleFiles ?? [];

export const STATIC_GENERATED_FILES: ReadonlySet<string> = new Set(DEFAULT_MANIFEST.staticFiles);

export const GENERATED_PREFIXES: readonly string[] = DEFAULT_MANIFEST.prefixes;
