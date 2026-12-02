/**
 * Leaf catalog of generated output paths shared between `regen.ts` and
 * `merge-driver.ts` without creating a runtime import cycle.
 */

/** History-generated pages rewritten by `bun run history write`. */
export const HISTORY_OUTPUT_FILES = [
  "CHANGELOG.md",
  "DECISIONS.md",
  "docs/changelog.html",
] as const;

/** Generated doc, build, and project-record files rebuilt deterministically by `bun run regen`. */
export const STATIC_GENERATED_FILES: ReadonlySet<string> = new Set([
  "AGENTS.md",
  "CHANGELOG.md",
  "CLAUDE.md",
  "DECISIONS.md",
  "README.md",
  "docs/changelog.html",
  "docs/docs.html",
  "docs/index.html",
  "docs/lion-artifact-runtime.js",
  "docs/lion-worker.js",
  "docs/llms-full.txt",
  "docs/llms.txt",
  "docs/playground.html",
  "packages/core/README.md",
]);

/** Directory prefixes whose files are fully generated from `docs-model/` or artifacts. */
export const GENERATED_PREFIXES: readonly string[] = [
  "docs/artifacts/",
  "guidelines/",
];
