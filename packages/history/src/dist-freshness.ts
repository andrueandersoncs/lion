/**
 * Single canonical freshness detector and mtime walker for compiled workspace
 * `dist/` directories across `packages/history`.
 *
 * Used by both `packages/history/src/cache.ts` (cache fingerprinting & auto-build
 * staleness checks) and `packages/history/history.ts` (fail-fast `dist/` guard)
 * so every `dist/`-producing workspace package and its `package.json` manifest
 * are checked by one dynamic implementation.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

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

export interface TreeFreshness {
  readonly count: number;
  readonly file?: string | undefined;
  readonly maxMtimeMs: number;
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

const SKIPPED_DIRS = new Set([".cache", ".claude", ".git", "node_modules"]);
const DIST_BUILD_RE = /(?:^|\s)tsdown(?:\s|$)|--outdir\s+dist\b|\bdist\//;

const isSkippedSourceEntry = (name: string): boolean =>
  name === "tests" ||
  name.endsWith(".test.ts") ||
  name.endsWith(".test.tsx") ||
  name.endsWith(".d.ts");

const readPackageManifest = (
  pkgPath: string
):
  | {
      readonly name?: unknown;
      readonly scripts?: Readonly<Record<string, unknown>>;
    }
  | undefined => {
  if (!existsSync(pkgPath)) {
    return undefined;
  }
  try {
    return JSON.parse(readFileSync(pkgPath, "utf8")) as {
      readonly name?: unknown;
      readonly scripts?: Readonly<Record<string, unknown>>;
    };
  } catch {
    return undefined;
  }
};

/**
 * Dynamically discovers every workspace package under `packages/` whose
 * `package.json` declares a `scripts.build` producing a `dist/` output
 * (e.g. `tsdown` or `--outdir dist`), returning sorted package folder names.
 */
export const discoverDistBuiltPackages = (
  repository: string
): readonly string[] => {
  const packagesDir = join(repository, "packages");
  if (!existsSync(packagesDir)) {
    return [];
  }
  const found: string[] = [];
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const parsed = readPackageManifest(
      join(packagesDir, entry.name, "package.json")
    );
    const buildScript = parsed?.scripts?.build;
    if (
      typeof buildScript === "string" &&
      DIST_BUILD_RE.test(buildScript.trim())
    ) {
      found.push(entry.name);
    }
  }
  return found.sort();
};

const scanTreeFreshness = (
  dir: string,
  repoRoot: string,
  skipTests: boolean
): TreeFreshness => {
  if (!existsSync(dir)) {
    return { count: 0, maxMtimeMs: 0 };
  }
  let count = 0;
  let maxMtimeMs = 0;
  let newestFile: string | undefined;
  const visit = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (SKIPPED_DIRS.has(entry.name)) {
        continue;
      }
      if (skipTests && isSkippedSourceEntry(entry.name)) {
        continue;
      }
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile()) {
        count += 1;
        const mtimeMs = statSync(full).mtimeMs;
        if (mtimeMs > maxMtimeMs) {
          maxMtimeMs = mtimeMs;
          newestFile = relative(repoRoot, full).replaceAll("\\", "/");
        }
      }
    }
  };
  visit(dir);
  return newestFile === undefined
    ? { count, maxMtimeMs }
    : { count, file: newestFile, maxMtimeMs };
};

/**
 * Returns sorted folder names of `dist/`-producing workspace packages whose
 * `dist/` is missing/empty or older than any non-test file under `src/` or
 * `package.json`.
 */
export const findStaleBuiltPackages = (
  repository: string
): readonly string[] => {
  const stale: string[] = [];
  for (const pkg of discoverDistBuiltPackages(repository)) {
    const srcInfo = scanTreeFreshness(
      join(repository, "packages", pkg, "src"),
      repository,
      true
    );
    if (srcInfo.count === 0) {
      continue;
    }
    const pkgJsonPath = join(repository, "packages", pkg, "package.json");
    const pkgMtime = existsSync(pkgJsonPath)
      ? statSync(pkgJsonPath).mtimeMs
      : 0;
    const latestInputMtime = Math.max(srcInfo.maxMtimeMs, pkgMtime);
    const distInfo = scanTreeFreshness(
      join(repository, "packages", pkg, "dist"),
      repository,
      false
    );
    if (distInfo.count === 0 || latestInputMtime > distInfo.maxMtimeMs) {
      stale.push(pkg);
    }
  }
  return stale;
};

/**
 * Fast SHA-256 digest of file counts and latest mtimes across all compiled
 * workspace `dist/` directories so `historyFingerprint` invalidates across
 * rebuilds and branch switches.
 */
export const distFreshnessDigest = (repository: string): string => {
  const pkgs = new Set<string>([
    "cli",
    "core",
    ...discoverDistBuiltPackages(repository),
  ]);
  const hash = createHash("sha256");
  for (const pkg of [...pkgs].sort()) {
    const info = scanTreeFreshness(
      join(repository, "packages", pkg, "dist"),
      repository,
      false
    );
    hash.update(`${pkg}:${info.count}:${Math.floor(info.maxMtimeMs)}\n`);
  }
  return hash.digest("hex");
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

const discoverDistTargets = (repoRoot: string): readonly DistTarget[] => {
  const discovered = discoverDistBuiltPackages(repoRoot);
  if (discovered.length === 0) {
    return DEFAULT_DIST_TARGETS;
  }
  return discovered.map((pkgDir) => {
    const parsed = readPackageManifest(
      join(repoRoot, "packages", pkgDir, "package.json")
    );
    const name =
      typeof parsed?.name === "string" && parsed.name.length > 0
        ? parsed.name
        : pkgDir;
    return {
      distDir: `packages/${pkgDir}/dist`,
      name,
      srcDir: `packages/${pkgDir}/src`,
    };
  });
};

/**
 * Checks that built `dist/` outputs are at least as fresh as non-test `src/`
 * files and `package.json`. When `targets` is omitted, dynamically discovers
 * every `dist/`-producing workspace package under `packages/`.
 */
export const checkBuiltDistFreshness = (
  repoRoot: string,
  targets?: readonly DistTarget[]
): DistFreshnessResult => {
  if (process.env.LION_ALLOW_STALE_DIST === "1") {
    return { ok: true, stale: [] };
  }
  const activeTargets = targets ?? discoverDistTargets(repoRoot);
  const samples: DistSample[] = activeTargets.map((target) => {
    const src = scanTreeFreshness(
      join(repoRoot, target.srcDir),
      repoRoot,
      true
    );
    const dist = scanTreeFreshness(
      join(repoRoot, target.distDir),
      repoRoot,
      false
    );
    let srcMtimeMs = src.count > 0 ? src.maxMtimeMs : undefined;
    let newestSrcFile = src.file;
    if (srcMtimeMs !== undefined) {
      const pkgJsonPath = join(
        repoRoot,
        dirname(target.srcDir),
        "package.json"
      );
      if (existsSync(pkgJsonPath)) {
        const pkgMtime = statSync(pkgJsonPath).mtimeMs;
        if (pkgMtime > srcMtimeMs) {
          srcMtimeMs = pkgMtime;
          newestSrcFile = relative(repoRoot, pkgJsonPath).replaceAll("\\", "/");
        }
      }
    }
    return {
      distMtimeMs: dist.count > 0 ? dist.maxMtimeMs : undefined,
      name: target.name,
      newestSrcFile,
      srcMtimeMs,
    };
  });
  return evaluateDistFreshness(samples);
};
