/**
 * Fast (<5ms) freshness guard for built workspace `dist/` directories,
 * delegating recursive file scanning and dynamic package discovery to the
 * single canonical engine in `packages/metrics/src/dist-freshness.ts`.
 */
import { join } from "node:path";
import {
  discoverDistExportingPackages,
  scanDistTree,
} from "../../metrics/src/dist-freshness.ts";

export interface DistTarget {
  readonly distDir: string;
  readonly name: string;
  readonly srcDir: string;
}

export interface DistSample {
  readonly distMtimeMs: number | undefined;
  readonly name: string;
  readonly newestSrcFile?: string | undefined;
  readonly srcMtimeMs: number | undefined;
}

export interface DistFreshnessResult {
  readonly message?: string | undefined;
  readonly ok: boolean;
  readonly stale: readonly string[];
}

export const DEFAULT_DIST_TARGETS: readonly DistTarget[] = [
  {
    distDir: "packages/core/dist",
    name: "@lionlang/core",
    srcDir: "packages/core/src",
  },
  {
    distDir: "packages/cli/dist",
    name: "@lionlang/cli",
    srcDir: "packages/cli/src",
  },
];

const isNonTestSourceFile = (name: string): boolean =>
  (name.endsWith(".ts") || name.endsWith(".tsx")) &&
  !name.endsWith(".test.ts") &&
  !name.endsWith(".test.tsx") &&
  !name.endsWith(".d.ts");

const isBuiltOutputFile = (name: string): boolean =>
  name.endsWith(".mjs") || name.endsWith(".js");

const resolveTargets = (
  repoRoot: string,
  explicitTargets: readonly DistTarget[] | undefined
): readonly DistTarget[] => {
  if (explicitTargets !== undefined) {
    return explicitTargets;
  }
  const discovered = discoverDistExportingPackages(repoRoot);
  if (discovered.length === 0) {
    return DEFAULT_DIST_TARGETS;
  }
  return discovered.map((pkg) => ({
    distDir: `${pkg.dir}/dist`,
    name: pkg.name,
    srcDir: `${pkg.dir}/src`,
  }));
};

/**
 * Pure freshness check over collected `(srcMtimeMs, distMtimeMs)` samples.
 * Targets whose `srcDir` does not exist (`srcMtimeMs === undefined`) are ignored.
 */
export const evaluateDistFreshness = (
  samples: readonly DistSample[]
): DistFreshnessResult => {
  const stale: string[] = [];
  for (const sample of samples) {
    if (sample.srcMtimeMs === undefined) {
      continue;
    }
    if (sample.distMtimeMs === undefined) {
      stale.push(`${sample.name} (dist/ missing)`);
    } else if (sample.srcMtimeMs > sample.distMtimeMs) {
      const detail = sample.newestSrcFile ?? "src/";
      stale.push(`${sample.name} (${detail} is newer than dist/)`);
    }
  }
  if (stale.length === 0) {
    return { ok: true, stale: [] };
  }
  return {
    message: [
      `Built dist/ is stale for ${stale.join(", ")}.`,
      "Run: bun run build (or set LION_ALLOW_STALE_DIST=1 to bypass).",
    ].join("\n"),
    ok: false,
    stale,
  };
};

/** Checks that built `dist/` outputs are at least as fresh as non-test `src/` files. */
export const checkBuiltDistFreshness = (
  repoRoot: string,
  targets?: readonly DistTarget[]
): DistFreshnessResult => {
  if (process.env.LION_ALLOW_STALE_DIST === "1") {
    return { ok: true, stale: [] };
  }
  const activeTargets = resolveTargets(repoRoot, targets);
  const samples: DistSample[] = activeTargets.map((target) => {
    const src = scanDistTree(join(repoRoot, target.srcDir), {
      filePredicate: isNonTestSourceFile,
      repoRoot,
      skipTests: true,
    });
    const dist = scanDistTree(join(repoRoot, target.distDir), {
      filePredicate: isBuiltOutputFile,
      repoRoot,
      skipTests: false,
    });
    return {
      distMtimeMs: dist.maxMtimeMs,
      name: target.name,
      newestSrcFile: src.newestFile,
      srcMtimeMs: src.maxMtimeMs,
    };
  });
  return evaluateDistFreshness(samples);
};
