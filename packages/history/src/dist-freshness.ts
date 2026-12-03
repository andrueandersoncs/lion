/**
 * Unified, fast (<5ms) freshness engine for all `dist/`-producing workspace
 * packages. Dynamically discovers every package under `packages/*` whose
 * `package.json` `scripts.build` produces `dist/` (`tsdown`, `--outdir dist`,
 * or `dist/`) and evaluates non-test `src/` vs `dist/` freshness through one
 * canonical pure kernel (`evaluateDistFreshness`).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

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

const DIST_BUILD_RE = /(?:^|\s)tsdown(?:\s|$)|--outdir\s+dist\b|\bdist\//;
const SKIPPED_DIRS = new Set([".cache", ".claude", ".git", "node_modules"]);

const isSkippedTestEntry = (name: string): boolean =>
  name === "tests" || name.endsWith(".test.ts") || name.endsWith(".test.tsx");

/**
 * Dynamically discovers every workspace package under `packages/` whose
 * `package.json` declares a `scripts.build` producing a `dist/` output
 * (e.g. `tsdown` or `--outdir dist`), returning sorted package folder names.
 */
export const discoverDistBuiltPackages = (
  repoRoot: string
): readonly string[] => {
  const packagesDir = join(repoRoot, "packages");
  if (!existsSync(packagesDir)) {
    return [];
  }
  const found: string[] = [];
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const pkgPath = join(packagesDir, entry.name, "package.json");
    if (!existsSync(pkgPath)) {
      continue;
    }
    try {
      const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as {
        readonly scripts?: Readonly<Record<string, unknown>>;
      };
      const buildScript = parsed.scripts?.build;
      if (
        typeof buildScript === "string" &&
        DIST_BUILD_RE.test(buildScript.trim())
      ) {
        found.push(entry.name);
      }
    } catch {
      // Malformed package.json is caught separately by policy/typecheck.
    }
  }
  return found.sort();
};

const isIgnoredEntry = (name: string, skipTests: boolean): boolean =>
  SKIPPED_DIRS.has(name) || (skipTests && isSkippedTestEntry(name));

/** Walks `dir` returning file count, newest mtime, and newest repo-relative path. */
export const treeFreshness = (
  dir: string,
  skipTests: boolean,
  repoRoot?: string
): TreeFreshnessInfo => {
  if (!existsSync(dir)) {
    return { count: 0, maxMtimeMs: 0 };
  }
  const state: { count: number; maxMtimeMs: number; newestFile?: string } = {
    count: 0,
    maxMtimeMs: 0,
  };
  const recordFile = (full: string): void => {
    state.count += 1;
    const mtime = statSync(full).mtimeMs;
    if (mtime > state.maxMtimeMs) {
      state.maxMtimeMs = mtime;
      if (repoRoot !== undefined) {
        state.newestFile = relative(repoRoot, full).replaceAll("\\", "/");
      }
    }
  };
  const visit = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (isIgnoredEntry(entry.name, skipTests)) {
        continue;
      }
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile()) {
        recordFile(full);
      }
    }
  };
  visit(dir);
  return state.newestFile === undefined
    ? { count: state.count, maxMtimeMs: state.maxMtimeMs }
    : {
        count: state.count,
        maxMtimeMs: state.maxMtimeMs,
        newestFile: state.newestFile,
      };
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

const targetsForRepo = (repoRoot: string): readonly DistTarget[] =>
  discoverDistBuiltPackages(repoRoot).map((pkg) => ({
    distDir: `packages/${pkg}/dist`,
    name: pkg,
    srcDir: `packages/${pkg}/src`,
  }));

const packageManifestMtime = (repoRoot: string, pkgName: string): number => {
  const pkgJsonPath = join(repoRoot, "packages", pkgName, "package.json");
  return existsSync(pkgJsonPath) ? statSync(pkgJsonPath).mtimeMs : 0;
};

/**
 * Returns sorted names of `dist/`-producing workspace packages whose `dist/` is
 * missing/empty or older than any non-test file under `src/` or `package.json`.
 */
export const findStaleBuiltPackages = (repoRoot: string): readonly string[] => {
  const stale: string[] = [];
  for (const target of targetsForRepo(repoRoot)) {
    const src = treeFreshness(join(repoRoot, target.srcDir), true);
    if (src.count === 0) {
      continue;
    }
    const latestInput = Math.max(
      src.maxMtimeMs,
      packageManifestMtime(repoRoot, target.name)
    );
    const dist = treeFreshness(join(repoRoot, target.distDir), false);
    if (dist.count === 0 || latestInput > dist.maxMtimeMs) {
      stale.push(target.name);
    }
  }
  return stale;
};

/** Checks that built `dist/` outputs are at least as fresh as non-test `src/` files. */
export const checkBuiltDistFreshness = (
  repoRoot: string,
  targets?: readonly DistTarget[]
): DistFreshnessResult => {
  if (process.env.LION_ALLOW_STALE_DIST === "1") {
    return { ok: true, stale: [] };
  }
  const activeTargets = targets ?? targetsForRepo(repoRoot);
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
