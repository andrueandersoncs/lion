/**
 * Canonical zero-dependency freshness detector and filtered rebuilder for
 * compiled workspace packages that emit `dist/` artifacts.
 *
 * Shared across git hooks (`packages/metrics/merge-generated.ts`,
 * `.husky/post-checkout`), history caches (`packages/history/src/cache.ts`),
 * history fail-fast guards (`packages/history/src/dist-freshness.ts`), and
 * runtime CLI entrypoints (`packages/history/history.ts`) so there is one
 * recursive mtime walker and one filtered rebuild path across the monorepo.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  isPackageDistContentFresh,
  stampPackageDistHash,
} from "./dist-hash.ts";

export interface DistExportingPackage {
  readonly dir: string;
  readonly entryPaths: readonly string[];
  readonly name: string;
}

export type StaleDistReason = "missing-dist" | "missing-entry" | "src-newer";

export interface StaleBuiltPackage {
  readonly dir: string;
  readonly name: string;
  readonly reason: StaleDistReason;
}

export interface DistTreeScan {
  readonly count: number;
  readonly maxMtimeMs: number | undefined;
  readonly newestFile?: string | undefined;
}

export interface ScanDistTreeOptions {
  readonly filePredicate?: (fileName: string) => boolean;
  readonly repoRoot?: string;
  readonly skipTests?: boolean;
}

const DIST_PREFIX_RE = /^\.\/dist\//;
const DIST_BUILD_RE = /(?:^|\s)tsdown(?:\s|$)|--outdir\s+dist\b|\bdist\//;
const TEST_FILE_RE = /\.test\.[cm]?[jt]sx?$/;
const SKIPPED_DIRS = new Set([".cache", ".claude", ".git", "node_modules"]);

interface DistReferenceScan {
  readonly entryPaths: Set<string>;
  hasDistRef: boolean;
}

const scanDistReferences = (value: unknown, scan: DistReferenceScan): void => {
  if (typeof value === "string") {
    if (DIST_PREFIX_RE.test(value) || value.startsWith("dist/")) {
      scan.hasDistRef = true;
      const normalized = value.startsWith("./") ? value.slice(2) : value;
      if (!normalized.includes("*")) {
        scan.entryPaths.add(normalized);
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      scanDistReferences(item, scan);
    }
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) {
      scanDistReferences(child, scan);
    }
  }
};

const readDistExportingPackage = (
  repoRoot: string,
  pkgDirName: string
): DistExportingPackage | undefined => {
  const relDir = `packages/${pkgDirName}`;
  const fullDir = join(repoRoot, relDir);
  const pkgPath = join(fullDir, "package.json");
  if (!(existsSync(pkgPath) && existsSync(join(fullDir, "src")))) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as {
      readonly bin?: unknown;
      readonly exports?: unknown;
      readonly main?: unknown;
      readonly module?: unknown;
      readonly name?: unknown;
      readonly scripts?: Readonly<Record<string, unknown>>;
    };
    const buildScript = parsed.scripts?.build;
    if (
      typeof parsed.name !== "string" ||
      parsed.name.length === 0 ||
      typeof buildScript !== "string" ||
      buildScript.trim().length === 0
    ) {
      return undefined;
    }
    const scan: DistReferenceScan = {
      entryPaths: new Set<string>(),
      hasDistRef: false,
    };
    scanDistReferences(parsed.exports, scan);
    scanDistReferences(parsed.main, scan);
    scanDistReferences(parsed.module, scan);
    scanDistReferences(parsed.bin, scan);
    if (!scan.hasDistRef) {
      return undefined;
    }
    return {
      dir: relDir,
      entryPaths: [...scan.entryPaths].sort(),
      name: parsed.name,
    };
  } catch {
    return undefined;
  }
};

/**
 * Dynamically discovers every workspace package (`packages/<name>`) whose
 * `package.json` declares a non-empty `scripts.build`, has a `src/` directory,
 * and exports/exposes at least one `dist/` entry (`exports`, `main`, `module`,
 * or `bin`).
 */
export const discoverDistExportingPackages = (
  repoRoot: string
): readonly DistExportingPackage[] => {
  const packagesDir = join(repoRoot, "packages");
  if (!existsSync(packagesDir)) {
    return [];
  }
  const found: DistExportingPackage[] = [];
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const pkg = readDistExportingPackage(repoRoot, entry.name);
    if (pkg !== undefined) {
      found.push(pkg);
    }
  }
  return found.sort((a, b) => (a.dir < b.dir ? -1 : Number(a.dir > b.dir)));
};

/**
 * Dynamically discovers folder names under `packages/` whose `package.json`
 * declares a `scripts.build` producing `dist/` output (e.g. `tsdown` or
 * `--outdir dist`), returning sorted folder names.
 */
export const discoverDistBuiltPackageNames = (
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

const shouldSkipDirectory = (name: string, skipTests: boolean): boolean =>
  SKIPPED_DIRS.has(name) || (skipTests && name === "tests");

const matchesScannedFile = (
  name: string,
  skipTests: boolean,
  filePredicate: ((fileName: string) => boolean) | undefined
): boolean =>
  !(skipTests && TEST_FILE_RE.test(name)) &&
  (filePredicate === undefined || filePredicate(name));

const formatScannedPath = (
  full: string,
  repoRoot: string | undefined
): string =>
  repoRoot === undefined
    ? full
    : relative(repoRoot, full).replaceAll("\\", "/");

/**
 * Canonical recursive file-count and newest-mtime scanner used by all `dist/`
 * freshness checks and cache digests across the repository.
 */
export const scanDistTree = (
  dir: string,
  options: ScanDistTreeOptions = {}
): DistTreeScan => {
  if (!existsSync(dir)) {
    return { count: 0, maxMtimeMs: undefined };
  }
  const skipTests = options.skipTests ?? false;
  const { filePredicate, repoRoot } = options;
  let count = 0;
  let maxMtimeMs: number | undefined;
  let newestFile: string | undefined;

  const recordFile = (full: string): void => {
    count += 1;
    const mtime = statSync(full).mtimeMs;
    if (maxMtimeMs === undefined || mtime > maxMtimeMs) {
      maxMtimeMs = mtime;
      newestFile = formatScannedPath(full, repoRoot);
    }
  };

  const visit = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        if (!shouldSkipDirectory(entry.name, skipTests)) {
          visit(full);
        }
      } else if (
        entry.isFile() &&
        matchesScannedFile(entry.name, skipTests, filePredicate)
      ) {
        recordFile(full);
      }
    }
  };
  visit(dir);
  return newestFile === undefined
    ? { count, maxMtimeMs }
    : { count, maxMtimeMs, newestFile };
};

/** Stamps `dist/.lion-src-hash` across every `dist`-producing workspace package whose `dist/` exists. */
export const stampAllBuiltPackageDistHashes = (
  repoRoot: string
): readonly string[] => {
  const stamped: string[] = [];
  for (const pkg of discoverDistBuiltPackageNames(repoRoot)) {
    const digest = stampPackageDistHash(join(repoRoot, "packages", pkg));
    if (digest !== undefined) {
      stamped.push(pkg);
    }
  }
  return stamped;
};

const staleReasonFor = (
  repoRoot: string,
  pkg: DistExportingPackage
): StaleDistReason | undefined => {
  const pkgRoot = join(repoRoot, pkg.dir);
  const distScan = scanDistTree(join(pkgRoot, "dist"), { skipTests: false });
  if (distScan.maxMtimeMs === undefined) {
    return "missing-dist";
  }
  for (const relEntry of pkg.entryPaths) {
    if (!existsSync(join(pkgRoot, relEntry))) {
      return "missing-entry";
    }
  }
  const contentFresh = isPackageDistContentFresh(pkgRoot);
  if (contentFresh !== undefined) {
    return contentFresh ? undefined : "src-newer";
  }
  const srcScan = scanDistTree(join(pkgRoot, "src"), { skipTests: true });
  const manifestMtime = statSync(join(pkgRoot, "package.json")).mtimeMs;
  if (Math.max(srcScan.maxMtimeMs ?? 0, manifestMtime) > distScan.maxMtimeMs) {
    return "src-newer";
  }
  return undefined;
};

/**
 * Returns every `dist`-exporting workspace package whose compiled `dist/`
 * artifacts are missing, incomplete, or older than its non-test `src/` files or
 * `package.json`.
 */
export const findStaleBuiltPackages = (
  repoRoot: string
): readonly StaleBuiltPackage[] => {
  const stale: StaleBuiltPackage[] = [];
  for (const pkg of discoverDistExportingPackages(repoRoot)) {
    const reason = staleReasonFor(repoRoot, pkg);
    if (reason !== undefined) {
      stale.push({ dir: pkg.dir, name: pkg.name, reason });
    }
  }
  return stale;
};

/**
 * Returns sorted folder names under `packages/` of every `dist`-producing
 * workspace package whose `dist/` is missing/empty or older than non-test
 * `src/` or `package.json`.
 */
export const findStaleDistBuiltPackageNames = (
  repoRoot: string
): readonly string[] => {
  const stale: string[] = [];
  for (const pkg of discoverDistBuiltPackageNames(repoRoot)) {
    const pkgRoot = join(repoRoot, "packages", pkg);
    const srcScan = scanDistTree(join(pkgRoot, "src"), {
      skipTests: true,
    });
    if (srcScan.count === 0) {
      continue;
    }
    const distScan = scanDistTree(join(pkgRoot, "dist"), {
      skipTests: false,
    });
    if (distScan.count === 0) {
      stale.push(pkg);
      continue;
    }
    const contentFresh = isPackageDistContentFresh(pkgRoot);
    if (contentFresh !== undefined) {
      if (!contentFresh) {
        stale.push(pkg);
      }
      continue;
    }
    const pkgJsonPath = join(pkgRoot, "package.json");
    const pkgMtime = existsSync(pkgJsonPath)
      ? statSync(pkgJsonPath).mtimeMs
      : 0;
    const latestInput = Math.max(srcScan.maxMtimeMs ?? 0, pkgMtime);
    if (latestInput > (distScan.maxMtimeMs ?? 0)) {
      stale.push(pkg);
    }
  }
  return stale;
};

/** Builds the `bun` CLI arguments that rebuild only the stale packages via Turbo. */
export const buildFilteredTurboArgs = (
  stale: readonly StaleBuiltPackage[]
): readonly string[] => [
  "run",
  "build",
  ...stale.map((pkg) => `--filter=${pkg.name}`),
];

/** Builds filtered Turbo args from workspace folder names under `packages/`. */
export const buildFilteredTurboDirArgs = (
  dirNames: readonly string[]
): readonly string[] => [
  "run",
  "build",
  ...dirNames.map((dir) => `--filter=./packages/${dir}`),
];

/**
 * Rebuilds only stale `dist`-exporting packages using Turbo's shared worktree
 * cache so gitignored `dist/` artifacts stay fresh without ever writing tracked
 * files (such as `site-runtime` docs outputs).
 */
export const refreshStaleBuiltPackages = (
  repoRoot: string,
  stale: readonly StaleBuiltPackage[] = findStaleBuiltPackages(repoRoot)
): { readonly ok: boolean; readonly rebuilt: readonly StaleBuiltPackage[] } => {
  if (stale.length === 0) {
    return { ok: true, rebuilt: [] };
  }
  const res = spawnSync("bun", [...buildFilteredTurboArgs(stale)], {
    cwd: repoRoot,
    stdio: "inherit",
  });
  if (res.status === 0) {
    stampAllBuiltPackageDistHashes(repoRoot);
  }
  return { ok: res.status === 0, rebuilt: stale };
};
