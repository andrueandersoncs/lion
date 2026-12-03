/**
 * Fast (<5ms) freshness guard for built workspace `dist/` directories,
 * delegating recursive file scanning and package discovery to the single
 * canonical engine in `packages/metrics/src/dist-freshness.ts`.
 */
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  discoverDistBuiltPackageNames,
  findStaleDistBuiltPackageNames,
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

export interface TreeFreshnessInfo {
  readonly count: number;
  readonly maxMtimeMs: number;
  readonly newestFile?: string | undefined;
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

/**
 * Dynamically discovers every workspace package under `packages/` whose
 * `package.json` declares a `scripts.build` producing a `dist/` output
 * (thin delegation to `packages/metrics/src/dist-freshness.ts`).
 */
export const discoverDistBuiltPackages = (
  repoRoot: string
): readonly string[] => discoverDistBuiltPackageNames(repoRoot);

/**
 * Returns sorted names of `dist/`-producing workspace packages whose `dist/` is
 * missing/empty or older than non-test `src/` or `package.json`
 * (thin delegation to `packages/metrics/src/dist-freshness.ts`).
 */
export const findStaleBuiltPackages = (repoRoot: string): readonly string[] =>
  findStaleDistBuiltPackageNames(repoRoot);

/**
 * Counts files and returns newest mtime/path under `dir` using the canonical
 * `scanDistTree` walker in `packages/metrics/src/dist-freshness.ts`.
 */
export const treeFreshness = (
  dir: string,
  skipTests: boolean,
  repoRoot?: string
): TreeFreshnessInfo => {
  const scanned = scanDistTree(
    dir,
    repoRoot === undefined ? { skipTests } : { repoRoot, skipTests }
  );
  return scanned.newestFile === undefined
    ? { count: scanned.count, maxMtimeMs: scanned.maxMtimeMs ?? 0 }
    : {
        count: scanned.count,
        maxMtimeMs: scanned.maxMtimeMs ?? 0,
        newestFile: scanned.newestFile,
      };
};

const packageManifestMtime = (repoRoot: string, pkgName: string): number => {
  const short = pkgName.startsWith("@lionlang/")
    ? pkgName.slice("@lionlang/".length)
    : pkgName;
  const pkgPath = join(repoRoot, "packages", short, "package.json");
  return existsSync(pkgPath) ? statSync(pkgPath).mtimeMs : 0;
};

const resolveTargets = (
  repoRoot: string,
  explicitTargets: readonly DistTarget[] | undefined
): readonly DistTarget[] => {
  if (explicitTargets !== undefined) {
    return explicitTargets;
  }
  const discovered = discoverDistBuiltPackages(repoRoot);
  if (discovered.length === 0) {
    return DEFAULT_DIST_TARGETS;
  }
  return discovered.map((pkg) => ({
    distDir: `packages/${pkg}/dist`,
    name: `@lionlang/${pkg}`,
    srcDir: `packages/${pkg}/src`,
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
    const src = treeFreshness(join(repoRoot, target.srcDir), true, repoRoot);
    const dist = treeFreshness(join(repoRoot, target.distDir), false);
    const pkgMtime = packageManifestMtime(repoRoot, target.name);
    const latestSrc =
      src.count > 0 ? Math.max(src.maxMtimeMs, pkgMtime) : undefined;
    return {
      distMtimeMs: dist.count > 0 ? dist.maxMtimeMs : undefined,
      name: target.name,
      newestSrcFile: src.newestFile,
      srcMtimeMs: latestSrc,
    };
  });
  return evaluateDistFreshness(samples);
};
