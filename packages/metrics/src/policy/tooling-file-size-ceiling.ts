// Generated from specs/metrics/policy-tooling-file-size-ceiling.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension enforcing a universal line-count ceiling across all `.ts`/`.tsx` source and test files under `packages/{metrics,history,cli}/src/` so monolith growth and end-of-file merge conflicts cannot migrate from one hot file to the next. Existing >1,000-line legacy files carry ratcheted grandfather ceilings that automatically trigger `stale-tooling-file-ceiling` for retirement once split back below `DEFAULT_TOOLING_FILE_LINE_CEILING`. It also measures whole-repo process overhead: non-test lines of the tooling packages (`OVERHEAD_TOOLING_ROOTS`) against the language (`OVERHEAD_LANGUAGE_ROOTS`), emitted as `tooling_overhead` and held to a shrink-only ratio ceiling in `policy/invariants/tooling-file-size-ceiling.json` (target 0.5, see HIGH-GENIUS-REVIEW.md #1).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface ToolingFileSizeMeasurement {
  readonly actual: number;
  readonly ceiling: number;
  readonly isLegacy: boolean;
  readonly path: string;
}

export const DEFAULT_TOOLING_FILE_LINE_CEILING = 1000;

export const TOOLING_SCAN_ROOTS = ["packages/cli/src", "packages/history/src", "packages/metrics/src"] as const;

const SKIPPED_FILES: ReadonlySet<string> = new Set(["packages/metrics/src/lion-compiler.ts"]);

export const LEGACY_TOOLING_FILE_CEILINGS: Readonly<Record<string, number>> = { "packages/history/src/tests/worlds.ts": 1170, "packages/metrics/src/extract-ts-core.ts": 2600, "packages/metrics/src/tests/reasoning-skill.test.ts": 2370, "packages/metrics/src/tests/research-skill.test.ts": 2440 };

export const OVERHEAD_TOOLING_ROOTS = ["packages/metrics/src", "packages/history/src"] as const;

export const OVERHEAD_LANGUAGE_ROOTS = ["packages/core/src"] as const;

const countFileLines = (absPath: string): number => {
  const text = readFileSync(absPath, "utf8");
  return text.length === 0 ? 0 : (text.split("\n")).length;
};

const walkToolingTsFiles = (dir: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    return;
  }
  for (const entry of readdirSync(dir, { "withFileTypes": true })) {
    if (((entry.name === "node_modules") || (entry.name === "dist")) || (entry.name === ".cache")) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkToolingTsFiles(full, out);
    } else if ((entry.isFile() && (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx"))) && !(entry.name.endsWith(".d.ts"))) {
      out.push(full);
    }
  }
};

export const collectToolingFileSizeMeasurements = (repoRoot: string, legacyCeilings: Readonly<
    Record<string, number>
  > = LEGACY_TOOLING_FILE_CEILINGS, defaultCeiling: number = DEFAULT_TOOLING_FILE_LINE_CEILING, scanRoots: readonly string[] = TOOLING_SCAN_ROOTS): readonly ToolingFileSizeMeasurement[] => {
  const absPaths = [] as string[];
  for (const relRoot of scanRoots) {
    walkToolingTsFiles(join(repoRoot, relRoot), absPaths);
  }
  const measurements = [] as ToolingFileSizeMeasurement[];
  for (const absPath of absPaths) {
    const rel = (relative(repoRoot, absPath)).replaceAll("\\", "/");
    if (SKIPPED_FILES.has(rel)) {
      continue;
    }
    const legacyCeiling = legacyCeilings[rel];
    const isLegacy = legacyCeiling !== undefined;
    measurements.push({ "actual": countFileLines(absPath), "ceiling": (legacyCeiling ?? defaultCeiling), isLegacy, "path": rel });
  }
  return measurements.sort(((a, b) => a.path.localeCompare(b.path)));
};

export const measureNonTestSourceLines = (repoRoot: string, roots: readonly string[]): number => {
  const absPaths = [] as string[];
  for (const relRoot of roots) {
    walkToolingTsFiles(join(repoRoot, relRoot), absPaths);
  }
  let total = 0;
  for (const absPath of absPaths) {
    const rel = (relative(repoRoot, absPath)).replaceAll("\\", "/");
    if (rel.includes("/tests/") || rel.endsWith(".test.ts") || rel.endsWith(".test.tsx")) {
      continue;
    }
    total += countFileLines(absPath);
  }
  return total;
};

export const toolingFileSizeCeilingExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string) => ((collectToolingFileSizeMeasurements(repoRoot)).map(((m) => ["tooling_file_lines", ["quote", m.path], m.actual, m.ceiling, m.isLegacy]))).concat([["tooling_overhead", measureNonTestSourceLines(repoRoot, OVERHEAD_TOOLING_ROOTS), measureNonTestSourceLines(repoRoot, OVERHEAD_LANGUAGE_ROOTS)]])), "formatHint": ((violation: PolicyViolationHintInput) => {
  if (violation.kind === "tooling-file-size-ceiling") {
    return `split new logic or tests into a focused sibling module instead of growing ${violation.subject} past its line ceiling (${violation.detail})`;
  }
  if (violation.kind === "stale-tooling-file-ceiling") {
    return `remove retired legacy ceiling entry for ${violation.subject} in packages/metrics/src/policy/tooling-file-size-ceiling.ts now that it fits under the ${DEFAULT_TOOLING_FILE_LINE_CEILING}-line default (${violation.detail})`;
  }
  if (violation.kind === "tooling-overhead-budget") {
    return `shrink process tooling (packages/metrics, packages/history) or grow the language before adding more: ${violation.detail} (HIGH-GENIUS-REVIEW.md #1; target ratio 0.5)`;
  }
  if (violation.kind === "stale-tooling-overhead-ceiling") {
    return `ratchet the tooling_overhead_ceiling fact in policy/invariants/tooling-file-size-ceiling.json down: ${violation.detail}`;
  }
  return undefined;
}), "name": "tooling-file-size-ceiling" };
