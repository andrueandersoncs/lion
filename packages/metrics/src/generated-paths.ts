/**
 * Leaf catalog of generated output paths partitioned by generator owner and
 * shared across `regen.ts`, `merge-driver.ts`, and `policy.ts` without
 * creating a runtime import cycle.
 */

/** History-generated pages rewritten by `bun run history write`. */
export const HISTORY_OUTPUT_FILES = [
  "CHANGELOG.md",
  "DECISIONS.md",
  "docs/changelog.html",
] as const;

/** Documentation pages rewritten by `bun run docs` (`packages/site-runtime/build-docs.ts`). */
export const DOCS_OUTPUT_FILES = [
  "AGENTS.md",
  "CLAUDE.md",
  "README.md",
  "docs/docs.html",
  "docs/index.html",
  "docs/llms-full.txt",
  "docs/llms.txt",
  "packages/core/README.md",
] as const;

/** Directory prefixes rewritten by `bun run docs` (`packages/site-runtime/build-docs.ts`). */
export const DOCS_OUTPUT_PREFIXES: readonly string[] = ["guidelines/"];

/** Standalone interactive artifact pages rewritten by `build-artifacts.ts`. */
export const ARTIFACT_OUTPUT_FILES = ["docs/playground.html"] as const;

/** Directory prefixes rewritten by `build-artifacts.ts`. */
export const ARTIFACT_OUTPUT_PREFIXES: readonly string[] = ["docs/artifacts/"];

/** Browser runtime bundles copied into `docs/` by `@lionlang/cli` / `build-docs.ts`. */
export const SITE_BUNDLE_OUTPUT_FILES = [
  "docs/lion-artifact-runtime.js",
  "docs/lion-worker.js",
] as const;

/** Generated doc, build, and project-record files rebuilt deterministically by `bun run regen`. */
export const STATIC_GENERATED_FILES: ReadonlySet<string> = new Set([
  ...HISTORY_OUTPUT_FILES,
  ...DOCS_OUTPUT_FILES,
  ...ARTIFACT_OUTPUT_FILES,
  ...SITE_BUNDLE_OUTPUT_FILES,
]);

/** Directory prefixes whose files are fully generated from `docs-model/` or artifacts. */
export const GENERATED_PREFIXES: readonly string[] = [
  ...ARTIFACT_OUTPUT_PREFIXES,
  ...DOCS_OUTPUT_PREFIXES,
];
