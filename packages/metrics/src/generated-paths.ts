// Generated from specs/metrics/generated-paths.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Manifest-backed generated artifact path registries for docs, history, and site bundles.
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
  readonly gitattributes: readonly GitattributesArtifactEntry[];
  readonly historyOutputs: readonly string[];
  readonly prefixes: readonly string[];
  readonly staticFiles: readonly string[];
}

export const GENERATED_ARTIFACTS_MANIFEST_FILE = "policy/generated-artifacts.json";

const DEFAULT_REPO_ROOT = resolve(import.meta.dirname, "../../..");

export const DOCS_OUTPUT_FILES = ["AGENTS.md", "CLAUDE.md", "README.md", "docs/docs.html", "docs/index.html", "docs/llms-full.txt", "docs/llms.txt", "packages/core/README.md"] as const;

export const DOCS_OUTPUT_PREFIXES: readonly string[] = ["guidelines/"];

export const ARTIFACT_OUTPUT_FILES = ["docs/playground.html", "docs/research.html", "docs/view.html"] as const;

export const ARTIFACT_OUTPUT_PREFIXES: readonly string[] = ["docs/artifacts/"];

export const SITE_BUNDLE_OUTPUT_FILES = ["docs/lion-artifact-runtime.js", "docs/lion-worker.js"] as const;

export const readGeneratedArtifactsManifest = (root: string = DEFAULT_REPO_ROOT): GeneratedArtifactsManifest =>
  JSON.parse(readFileSync(join(root, GENERATED_ARTIFACTS_MANIFEST_FILE), "utf8")) as GeneratedArtifactsManifest;

const DEFAULT_MANIFEST = readGeneratedArtifactsManifest(DEFAULT_REPO_ROOT);

export const HISTORY_OUTPUT_FILES: readonly string[] = DEFAULT_MANIFEST.historyOutputs;

export const STATIC_GENERATED_FILES: ReadonlySet<string> = new Set(DEFAULT_MANIFEST.staticFiles);

export const GENERATED_PREFIXES: readonly string[] = DEFAULT_MANIFEST.prefixes;
