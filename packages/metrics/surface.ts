/**
 * Measures Lion's CLI flag, environment-variable knob, and configuration-file surface area.
 * Goal: minimize configuration sprawl by baking in correct defaults.
 *
 *   bun run packages/metrics/surface.ts          human-readable summary
 *   bun run packages/metrics/surface.ts --json   machine-readable JSON (used by scoreboard)
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  computeSurfaceTotal,
  isStandardRuntimeEnv,
  isSurfaceWithinCeiling,
} from "./src/cli-surface-kernel.ts";
import { runMetricsCli, table } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";

export interface CliSurfaceEntry {
  readonly file: string;
  readonly flags: readonly string[];
}

export interface SurfaceMeasurement {
  readonly cliEntries: readonly CliSurfaceEntry[];
  readonly cliFlagCount: number;
  readonly configFileCount: number;
  readonly configFiles: readonly string[];
  readonly envKnobCount: number;
  readonly envKnobs: readonly string[];
  readonly total: number;
  readonly withinDefaultCeiling: boolean;
}

const DEFAULT_SURFACE_CEILING = 250;

const collectTsFiles = (dir: string, out: string[] = []): string[] => {
  if (!existsSync(dir)) {
    return out;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === "tests" ||
      entry.name.startsWith(".")
    ) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTsFiles(full, out);
    } else if (
      entry.isFile() &&
      entry.name.endsWith(".ts") &&
      !entry.name.endsWith(".test.ts") &&
      !entry.name.endsWith(".d.ts")
    ) {
      out.push(full);
    }
  }
  return out;
};

const extractFlagsFromSource = (source: string): readonly string[] => {
  const found = new Set<string>();
  let hasKnownFlags = false;
  const knownFlagsRe = /knownFlags\s*:\s*\[([^\]]*)\]/gs;
  for (const m of source.matchAll(knownFlagsRe)) {
    hasKnownFlags = true;
    const body = m[1] ?? "";
    for (const s of body.matchAll(/["']([a-z][a-z0-9-]*)["']/gi)) {
      if (s[1] !== undefined) {
        found.add(`--${s[1]}`);
      }
    }
  }
  if (hasKnownFlags) {
    return [...found].sort();
  }
  // For CLIs without runMetricsCli knownFlags, match direct CLI flag checks (avoiding git/bun subprocess args).
  const cliFlagPatterns = [
    /(?:===|!==|case)\s*["'](--[a-z][a-z0-9-]*)["']/gi,
    /\.includes\(\s*["'](--[a-z][a-z0-9-]*)["']\s*\)/gi,
    /\.startsWith\(\s*["'](--[a-z][a-z0-9-]*)=?["']\s*\)/gi,
  ];
  for (const re of cliFlagPatterns) {
    for (const m of source.matchAll(re)) {
      if (m[1] !== undefined) {
        found.add(m[1]);
      }
    }
  }
  return [...found].sort();
};

const extractEnvKnobsFromSource = (source: string): readonly string[] => {
  const found = new Set<string>();
  for (const m of source.matchAll(/process\.env\.([A-Z][A-Z0-9_]{1,})/g)) {
    const name = m[1];
    if (name !== undefined && !isStandardRuntimeEnv(name)) {
      found.add(name);
    }
  }
  for (const m of source.matchAll(
    /process\.env\[["']([A-Z][A-Z0-9_]{1,})["']\]/g
  )) {
    const name = m[1];
    if (name !== undefined && !isStandardRuntimeEnv(name)) {
      found.add(name);
    }
  }
  return [...found].sort();
};

const collectConfigFiles = (repoRoot: string): readonly string[] => {
  const found: string[] = [];
  const rootCandidates = [
    "biome.jsonc",
    "turbo.json",
    "tsconfig.json",
    "vitest.config.ts",
    "factory/factory.yaml",
  ];
  for (const rel of rootCandidates) {
    if (existsSync(join(repoRoot, rel))) {
      found.push(rel);
    }
  }
  const yamlDirs = [
    "factory/runners",
    "factory/webhooks",
    "factory/benchmarks",
  ];
  const walkYaml = (dir: string): void => {
    if (!existsSync(dir)) {
      return;
    }
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walkYaml(full);
      } else if (
        entry.isFile() &&
        (entry.name.endsWith(".yaml") || entry.name.endsWith(".yml"))
      ) {
        found.push(relative(repoRoot, full));
      }
    }
  };
  for (const d of yamlDirs) {
    walkYaml(join(repoRoot, d));
  }
  return found.sort();
};

/** Measures CLI flags, non-standard env var knobs, and config files across the repository. */
export const measureCliAndConfigSurface = (
  repoRoot: string = REPOSITORY,
  ceiling: number = DEFAULT_SURFACE_CEILING
): SurfaceMeasurement => {
  const cliTargetFiles: string[] = [];
  const metricsRoot = join(repoRoot, "packages", "metrics");
  if (existsSync(metricsRoot)) {
    for (const entry of readdirSync(metricsRoot, { withFileTypes: true })) {
      if (
        entry.isFile() &&
        entry.name.endsWith(".ts") &&
        !entry.name.endsWith(".test.ts")
      ) {
        cliTargetFiles.push(join(metricsRoot, entry.name));
      }
    }
  }
  for (const rel of [
    "packages/cli/src",
    "packages/factory/src/cli.ts",
    "packages/server/src",
    "packages/arch/src",
  ]) {
    const abs = join(repoRoot, rel);
    if (!existsSync(abs)) {
      continue;
    }
    if (abs.endsWith(".ts")) {
      cliTargetFiles.push(abs);
    } else {
      cliTargetFiles.push(...collectTsFiles(abs));
    }
  }

  const cliEntries: CliSurfaceEntry[] = [];
  let cliFlagCount = 0;
  for (const file of [...new Set(cliTargetFiles)].sort()) {
    const flags = extractFlagsFromSource(readFileSync(file, "utf8"));
    if (flags.length > 0) {
      cliEntries.push({ file: relative(repoRoot, file), flags });
      cliFlagCount += flags.length;
    }
  }

  const allProdTs = collectTsFiles(join(repoRoot, "packages"));
  const envSet = new Set<string>();
  for (const file of allProdTs) {
    for (const k of extractEnvKnobsFromSource(readFileSync(file, "utf8"))) {
      envSet.add(k);
    }
  }
  const envKnobs = [...envSet].sort();
  const configFiles = collectConfigFiles(repoRoot);
  const total = computeSurfaceTotal(
    cliFlagCount,
    envKnobs.length,
    configFiles.length
  );

  return {
    cliEntries,
    cliFlagCount,
    configFileCount: configFiles.length,
    configFiles,
    envKnobCount: envKnobs.length,
    envKnobs,
    total,
    withinDefaultCeiling: isSurfaceWithinCeiling(total, ceiling),
  };
};

if (import.meta.main) {
  const cliArgs = runMetricsCli(
    { knownFlags: ["json"], name: "surface" },
    process.argv.slice(2)
  );
  const result = measureCliAndConfigSurface(REPOSITORY);
  if (cliArgs.flag("json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(
      table([
        ["surface", "count"],
        ["CLI flags (per-entrypoint distinct)", String(result.cliFlagCount)],
        ["Env var knobs (non-OS)", String(result.envKnobCount)],
        ["Config files", String(result.configFileCount)],
        ["Total surface (lower is better)", String(result.total)],
      ])
    );
    const topCli = [...result.cliEntries]
      .sort((a, b) => b.flags.length - a.flags.length)
      .slice(0, 8);
    if (topCli.length > 0) {
      console.log("\nLargest CLI flag surfaces:");
      console.log(
        table([
          ["file", "flags", "sample"],
          ...topCli.map((e) => [
            e.file,
            String(e.flags.length),
            e.flags.slice(0, 5).join(", "),
          ]),
        ])
      );
    }
  }
}
