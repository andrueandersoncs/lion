/**
 * Leaf catalog of generated output paths shared between `regen.ts`,
 * `merge-driver.ts`, and `policy.ts` without creating a runtime import cycle.
 * Loaded directly from `policy/generated-artifacts.json`.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** Declarative manifest of generated files and `.gitattributes` merge strategies. */
export const GENERATED_ARTIFACTS_MANIFEST_FILE =
  "policy/generated-artifacts.json";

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

const DEFAULT_REPO_ROOT = resolve(import.meta.dirname, "../../..");

/** Loads the declarative generated-artifacts manifest from `policy/generated-artifacts.json`. */
export const readGeneratedArtifactsManifest = (
  root: string = DEFAULT_REPO_ROOT
): GeneratedArtifactsManifest =>
  JSON.parse(
    readFileSync(join(root, GENERATED_ARTIFACTS_MANIFEST_FILE), "utf8")
  ) as GeneratedArtifactsManifest;

const DEFAULT_MANIFEST = readGeneratedArtifactsManifest(DEFAULT_REPO_ROOT);

/** History-generated pages rewritten by `bun run history write`. */
export const HISTORY_OUTPUT_FILES: readonly string[] =
  DEFAULT_MANIFEST.historyOutputs;

/** Generated doc, build, and project-record files rebuilt deterministically by `bun run regen`. */
export const STATIC_GENERATED_FILES: ReadonlySet<string> = new Set(
  DEFAULT_MANIFEST.staticFiles
);

/** Directory prefixes whose files are fully generated from `docs-model/` or artifacts. */
export const GENERATED_PREFIXES: readonly string[] = DEFAULT_MANIFEST.prefixes;
