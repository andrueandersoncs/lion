/**
 * Zero-dependency freshness detector and filtered rebuilder for compiled
 * workspace packages that export from `dist/`.
 *
 * Shared across git hooks (`packages/metrics/merge-generated.ts`,
 * `.husky/post-checkout`) and runtime CLI entrypoints (`packages/history/history.ts`)
 * so fast-forward pulls, checkouts, rebases, or direct edits to `packages/core/src`
 * never silently evaluate against stale `dist/` artifacts.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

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

const DIST_PREFIX_RE = /^\.\/dist\//;
const TEST_FILE_RE = /\.test\.[cm]?[jt]sx?$/;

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

const newerMtime = (
  current: number | undefined,
  candidate: number | undefined
): number | undefined => {
  if (candidate === undefined) {
    return current;
  }
  return current === undefined || candidate > current ? candidate : current;
};

const maxMtimeInTree = (
  dir: string,
  skipTests: boolean
): number | undefined => {
  if (!existsSync(dir)) {
    return undefined;
  }
  let maxMtime: number | undefined;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (skipTests && entry.name === "tests" && entry.isDirectory()) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      maxMtime = newerMtime(maxMtime, maxMtimeInTree(full, skipTests));
    } else if (
      entry.isFile() &&
      !(skipTests && TEST_FILE_RE.test(entry.name))
    ) {
      maxMtime = newerMtime(maxMtime, statSync(full).mtimeMs);
    }
  }
  return maxMtime;
};

const staleReasonFor = (
  repoRoot: string,
  pkg: DistExportingPackage
): StaleDistReason | undefined => {
  const pkgRoot = join(repoRoot, pkg.dir);
  const distMtime = maxMtimeInTree(join(pkgRoot, "dist"), false);
  if (distMtime === undefined) {
    return "missing-dist";
  }
  for (const relEntry of pkg.entryPaths) {
    if (!existsSync(join(pkgRoot, relEntry))) {
      return "missing-entry";
    }
  }
  const srcMtime = maxMtimeInTree(join(pkgRoot, "src"), true) ?? 0;
  const manifestMtime = statSync(join(pkgRoot, "package.json")).mtimeMs;
  if (Math.max(srcMtime, manifestMtime) > distMtime) {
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

/** Builds the `bun` CLI arguments that rebuild only the stale packages via Turbo. */
export const buildFilteredTurboArgs = (
  stale: readonly StaleBuiltPackage[]
): readonly string[] => [
  "run",
  "build",
  ...stale.map((pkg) => `--filter=${pkg.name}`),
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
  return { ok: res.status === 0, rebuilt: stale };
};
