/**
 * Modular policy extension enforcing a universal line-count ceiling across all
 * `.ts`/`.tsx` source and test files under `packages/{metrics,history,cli}/src/`
 * so monolith growth and end-of-file merge conflicts cannot migrate from one
 * hot file to the next.
 *
 * Existing >1,000-line legacy files carry ratcheted grandfather ceilings that
 * automatically trigger `stale-tooling-file-ceiling` for retirement once split
 * back below `DEFAULT_TOOLING_FILE_LINE_CEILING`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

/** Universal default line ceiling for all tooling source and test files. */
export const DEFAULT_TOOLING_FILE_LINE_CEILING = 1000;

export const TOOLING_SCAN_ROOTS = [
  "packages/cli/src",
  "packages/history/src",
  "packages/metrics/src",
] as const;

const SKIPPED_FILES: ReadonlySet<string> = new Set([
  // Extracted from specs/ via `bun run extract --bootstrap`.
  "packages/metrics/src/lion-compiler.ts",
]);

/**
 * Ratcheted grandfather ceilings for existing >1,000-line legacy tooling files.
 * Never add new entries here — split new modules instead. Once an entry drops
 * to <= `DEFAULT_TOOLING_FILE_LINE_CEILING`, `stale-tooling-file-ceiling`
 * requires retiring it from this map.
 */
export const LEGACY_TOOLING_FILE_CEILINGS: Readonly<Record<string, number>> = {
  "packages/cli/src/ast-tools.ts": 1300,
  "packages/cli/src/index.ts": 2450,
  "packages/cli/src/mcp.ts": 2550,
  "packages/cli/src/server.ts": 1350,
  "packages/cli/src/storage.ts": 1440,
  "packages/history/src/plan.ts": 2060,
  "packages/history/src/tests/worlds.ts": 1170,
  "packages/metrics/src/affected-cli.ts": 1550,
  "packages/metrics/src/affected.ts": 1060,
  "packages/metrics/src/efficacy.ts": 1960,
  "packages/metrics/src/extract-ts-core.ts": 2780,
  "packages/metrics/src/grid-cases.ts": 1600,
  "packages/metrics/src/merge-driver.ts": 1420,
  "packages/metrics/src/mutations.ts": 5900,
  "packages/metrics/src/policy.ts": 2750,
  "packages/metrics/src/reach.ts": 1320,
  "packages/metrics/src/tests/affected.test.ts": 2750,
  "packages/metrics/src/tests/reasoning-skill.test.ts": 2370,
  "packages/metrics/src/tests/research-skill.test.ts": 2440,
};

export interface ToolingFileSizeMeasurement {
  readonly actual: number;
  readonly ceiling: number;
  readonly isLegacy: boolean;
  readonly path: string;
}

const countFileLines = (absPath: string): number => {
  const text = readFileSync(absPath, "utf8");
  return text.length === 0 ? 0 : text.split("\n").length;
};

const walkToolingTsFiles = (dir: string, out: string[]): void => {
  if (!existsSync(dir)) {
    return;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === ".cache"
    ) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkToolingTsFiles(full, out);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
      !entry.name.endsWith(".d.ts")
    ) {
      out.push(full);
    }
  }
};

/**
 * Measures line counts for every `.ts`/`.tsx` file under `scanRoots` against
 * `defaultCeiling` or `legacyCeilings`.
 */
export const collectToolingFileSizeMeasurements = (
  repoRoot: string,
  legacyCeilings: Readonly<
    Record<string, number>
  > = LEGACY_TOOLING_FILE_CEILINGS,
  defaultCeiling: number = DEFAULT_TOOLING_FILE_LINE_CEILING,
  scanRoots: readonly string[] = TOOLING_SCAN_ROOTS
): readonly ToolingFileSizeMeasurement[] => {
  const absPaths: string[] = [];
  for (const relRoot of scanRoots) {
    walkToolingTsFiles(join(repoRoot, relRoot), absPaths);
  }
  const measurements: ToolingFileSizeMeasurement[] = [];
  for (const absPath of absPaths) {
    const rel = relative(repoRoot, absPath).replaceAll("\\", "/");
    if (SKIPPED_FILES.has(rel)) {
      continue;
    }
    const legacyCeiling = legacyCeilings[rel];
    const isLegacy = legacyCeiling !== undefined;
    measurements.push({
      actual: countFileLines(absPath),
      ceiling: legacyCeiling ?? defaultCeiling,
      isLegacy,
      path: rel,
    });
  }
  return measurements.sort((a, b) => a.path.localeCompare(b.path));
};

export const toolingFileSizeCeilingExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot: string): readonly unknown[] =>
    collectToolingFileSizeMeasurements(repoRoot).map((m) => [
      "tooling_file_lines",
      ["quote", m.path],
      m.actual,
      m.ceiling,
      m.isLegacy,
    ]),
  formatHint: (violation: PolicyViolationHintInput): string | undefined => {
    if (violation.kind === "tooling-file-size-ceiling") {
      return `split new logic or tests into a focused sibling module instead of growing ${violation.subject} past its line ceiling (${violation.detail})`;
    }
    if (violation.kind === "stale-tooling-file-ceiling") {
      return `remove retired legacy ceiling entry for ${violation.subject} in packages/metrics/src/policy/tooling-file-size-ceiling.ts now that it fits under the ${DEFAULT_TOOLING_FILE_LINE_CEILING}-line default (${violation.detail})`;
    }
    return undefined;
  },
  name: "tooling-file-size-ceiling",
};
