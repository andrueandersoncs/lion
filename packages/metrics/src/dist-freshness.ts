// Generated from specs/metrics/dist-freshness.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Canonical zero-dependency freshness detector and filtered rebuilder for compiled workspace packages that emit `dist/` artifacts. Shared across git hooks (`packages/metrics/merge-generated.ts`, `.husky/post-checkout`), history caches (`packages/history/src/cache.ts`), history fail-fast guards (`packages/history/src/dist-freshness.ts`), and runtime CLI entrypoints (`packages/history/history.ts`) so there is one recursive mtime walker and one filtered rebuild path across the monorepo.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { isPackageDistContentFresh, stampPackageDistHash } from "./dist-hash.ts";
import { isDistPackageStale } from "./tooling-spine-kernel.ts";

export interface DistExportingPackage {
  readonly dir: string;
  readonly entryPaths: readonly string[];
  readonly name: string;
}

export interface DistInspectionTarget {
  readonly dir: string;
  readonly distDir: string;
  readonly entryPaths?: readonly string[] | undefined;
  readonly name: string;
  readonly srcDir: string;
}

export interface DistPackageInspection {
  readonly dir: string;
  readonly distMtimeMs: number | undefined;
  readonly name: string;
  readonly newestSrcFile?: string | undefined;
  readonly reason: StaleDistReason | undefined;
  readonly srcMtimeMs: number | undefined;
  readonly stale: boolean;
}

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

interface DistReferenceScan {
  readonly entryPaths: Set<string>;
  hasDistRef: boolean;
}

export type StaleDistReason = "missing-dist" | "missing-entry" | "src-newer";

const DIST_PREFIX_RE = /^\.\/dist\//;

const DIST_BUILD_RE = /(?:^|\s)tsdown(?:\s|$)|--outdir\s+dist\b|\bdist\//;

const TEST_FILE_RE = /\.test\.[cm]?[jt]sx?$/;

const SKIPPED_DIRS = new Set([".cache", ".claude", ".git", "node_modules"]);

const scanDistReferences = (value: unknown, scan: DistReferenceScan): void => {
  if ((typeof value) === "string") {
    {
      if (DIST_PREFIX_RE.test(value) || value.startsWith("dist/")) {
        {
          scan.hasDistRef = true;
          const normalized = value.startsWith("./") ? value.slice(2) : value;
          if (!(normalized.includes("*"))) {
            {
              scan.entryPaths.add(normalized);
            }
          }
        }
      }
      return;
    }
  }
  if (Array.isArray(value)) {
    {
      for (const item of value) {
        {
          scanDistReferences(item, scan);
        }
      }
      return;
    }
  }
  if (((typeof value) === "object") && (value !== null)) {
    {
      for (const child of Object.values(value)) {
        {
          scanDistReferences(child, scan);
        }
      }
    }
  }
};

const readDistExportingPackage = (repoRoot: string, pkgDirName: string): DistExportingPackage | undefined => {
  const relDir = `packages/${pkgDirName}`;
  const fullDir = join(repoRoot, relDir);
  const pkgPath = join(fullDir, "package.json");
  if (!((existsSync(pkgPath) && existsSync(join(fullDir, "src"))))) {
    {
      return undefined;
    }
  }
  try {
    {
      const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as {
      readonly bin?: unknown;
      readonly exports?: unknown;
      readonly main?: unknown;
      readonly module?: unknown;
      readonly name?: unknown;
      readonly scripts?: Readonly<Record<string, unknown>>;
    };
      const buildScript = parsed.scripts?.build;
      if (((((typeof parsed.name) !== "string") || (parsed.name.length === 0)) || ((typeof buildScript) !== "string")) || ((buildScript.trim()).length === 0)) {
        {
          return undefined;
        }
      }
      const scan: DistReferenceScan = { "entryPaths": new Set<string>(), "hasDistRef": false };
      scanDistReferences(parsed.exports, scan);
      scanDistReferences(parsed.main, scan);
      scanDistReferences(parsed.module, scan);
      scanDistReferences(parsed.bin, scan);
      if (!(scan.hasDistRef)) {
        {
          return undefined;
        }
      }
      return { "dir": relDir, "entryPaths": ([...(scan.entryPaths)]).sort(), "name": parsed.name };
    }
  } catch (_err) {
    {
      return undefined;
    }
  }
};

export const discoverDistExportingPackages = (repoRoot: string): readonly DistExportingPackage[] => {
  const packagesDir = join(repoRoot, "packages");
  if (!(existsSync(packagesDir))) {
    {
      return [];
    }
  }
  const found: DistExportingPackage[] = [] as DistExportingPackage[];
  for (const entry of readdirSync(packagesDir, { "withFileTypes": true })) {
    {
      if (!(entry.isDirectory())) {
        {
          continue;
        }
      }
      const pkg = readDistExportingPackage(repoRoot, entry.name);
      if (pkg !== undefined) {
        {
          found.push(pkg);
        }
      }
    }
  }
  return found.sort(((a, b) => a.dir < b.dir ? -1 : Number((a.dir > b.dir))));
};

export const discoverDistBuiltPackageNames = (repoRoot: string): readonly string[] => {
  const packagesDir = join(repoRoot, "packages");
  if (!(existsSync(packagesDir))) {
    {
      return [];
    }
  }
  const found: string[] = [] as string[];
  for (const entry of readdirSync(packagesDir, { "withFileTypes": true })) {
    {
      if (!(entry.isDirectory())) {
        {
          continue;
        }
      }
      const pkgPath = join(packagesDir, entry.name, "package.json");
      if (!(existsSync(pkgPath))) {
        {
          continue;
        }
      }
      try {
        {
          const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as {
        readonly scripts?: Readonly<Record<string, unknown>>;
      };
          const buildScript = parsed.scripts?.build;
          if (((typeof buildScript) === "string") && DIST_BUILD_RE.test(buildScript.trim())) {
            {
              found.push(entry.name);
            }
          }
        }
      } catch (_err) {
        {

        }
      }
    }
  }
  return found.sort();
};

const shouldSkipDirectory = (name: string, skipTests: boolean): boolean =>
  SKIPPED_DIRS.has(name) || (skipTests && (name === "tests"));

const matchesScannedFile = (name: string, skipTests: boolean, filePredicate: ((fileName: string) => boolean) | undefined): boolean =>
  !((skipTests && TEST_FILE_RE.test(name))) && ((filePredicate === undefined) || filePredicate(name));

const formatScannedPath = (full: string, repoRoot: string | undefined): string =>
  repoRoot === undefined ? full : (relative(repoRoot, full)).replaceAll("\\", "/");

export const scanDistTree = (dir: string, options: ScanDistTreeOptions = {  }): DistTreeScan => {
  if (!(existsSync(dir))) {
    {
      return { "count": 0, "maxMtimeMs": undefined };
    }
  }
  const skipTests = options.skipTests ?? false;
  const __d0 = options;
  const filePredicate = __d0.filePredicate;
  const repoRoot = __d0.repoRoot;
  let count = 0;
  let maxMtimeMs: number | undefined;
  let newestFile: string | undefined;
  const recordFile = (full: string): void => {
  count += 1;
  const mtime = (statSync(full)).mtimeMs;
  if ((maxMtimeMs === undefined) || (mtime > maxMtimeMs)) {
    {
      maxMtimeMs = mtime;
      newestFile = formatScannedPath(full, repoRoot);
    }
  }
};
  const visit = (current: string): void => {
  for (const entry of readdirSync(current, { "withFileTypes": true })) {
    {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        {
          if (!(shouldSkipDirectory(entry.name, skipTests))) {
            {
              visit(full);
            }
          }
        }
      } else if (entry.isFile() && matchesScannedFile(entry.name, skipTests, filePredicate)) {
        {
          recordFile(full);
        }
      }
    }
  }
};
  visit(dir);
  return newestFile === undefined ? { count, maxMtimeMs } : { count, maxMtimeMs, newestFile };
};

export const stampAllBuiltPackageDistHashes = (repoRoot: string): readonly string[] => {
  const stamped: string[] = [] as string[];
  for (const pkg of discoverDistBuiltPackageNames(repoRoot)) {
    {
      const digest = stampPackageDistHash(join(repoRoot, "packages", pkg));
      if (digest !== undefined) {
        {
          stamped.push(pkg);
        }
      }
    }
  }
  return stamped;
};

/** Single canonical dist-freshness inspector backed by verified kernel isDistPackageStale, unifying mtime, package.json, entry-path, and content-hash freshness checks. */
export const inspectDistFreshness = (repoRoot: string, targets: readonly DistInspectionTarget[]): readonly DistPackageInspection[] => {
  const results = [] as DistPackageInspection[];
  for (const target of targets) {
    {
      const srcScan = scanDistTree(join(repoRoot, target.srcDir), { repoRoot, "skipTests": true });
      const distScan = scanDistTree(join(repoRoot, target.distDir), { "skipTests": false });
      const pkgRoot = join(repoRoot, dirname(target.srcDir));
      const entryPaths = target.entryPaths ?? ([] as readonly string[]);
      const hasSrc = srcScan.count > 0;
      const hasDist = (distScan.count > 0) && (distScan.maxMtimeMs !== undefined);
      let hasMissingEntry: boolean = false;
      for (const relEntry of entryPaths) {
        if (!(existsSync(join(pkgRoot, relEntry)))) {
          hasMissingEntry = true;
          break;
        }
      }
      let srcMtimeMs: number | undefined = hasSrc ? srcScan.maxMtimeMs : undefined;
      let newestSrcFile: string | undefined = srcScan.newestFile;
      if ((srcMtimeMs !== undefined) || (entryPaths.length > 0)) {
        const pkgJsonPath = join(pkgRoot, "package.json");
        if (existsSync(pkgJsonPath)) {
          const pkgMtime = (statSync(pkgJsonPath)).mtimeMs;
          if (pkgMtime > (srcMtimeMs ?? 0)) {
            srcMtimeMs = pkgMtime;
            newestSrcFile = (relative(repoRoot, pkgJsonPath)).replaceAll("\\", "/");
          }
        }
      }
      const contentFresh = isPackageDistContentFresh(pkgRoot);
      const contentFreshCode = contentFresh === true ? 1 : (contentFresh === false ? -1 : 0);
      const shouldCheck = hasSrc || (entryPaths.length > 0);
      const stale = shouldCheck && isDistPackageStale(hasDist, hasMissingEntry, contentFreshCode, (srcMtimeMs ?? 0), (distScan.maxMtimeMs ?? 0));
      const reason = !(stale) ? undefined : (!(hasDist) ? ("missing-dist" as StaleDistReason) : (hasMissingEntry ? ("missing-entry" as StaleDistReason) : ("src-newer" as StaleDistReason)));
      let distMtimeMs: number | undefined = hasDist ? distScan.maxMtimeMs : undefined;
      if ((distMtimeMs !== undefined) && (srcMtimeMs !== undefined)) {
        if (contentFresh === true) {
          distMtimeMs = Math.max(distMtimeMs, srcMtimeMs);
        }
        if (contentFresh === false) {
          distMtimeMs = Math.min(distMtimeMs, (srcMtimeMs - 1));
        }
      }
      results.push({ "dir": target.dir, distMtimeMs, "name": target.name, newestSrcFile, reason, srcMtimeMs, stale });
    }
  }
  return results;
};

export const findStaleBuiltPackages = (repoRoot: string): readonly StaleBuiltPackage[] => {
  const targets = (discoverDistExportingPackages(repoRoot)).map(((pkg) => ({ "dir": pkg.dir, "distDir": `${pkg.dir}/dist`, "entryPaths": pkg.entryPaths, "name": pkg.name, "srcDir": `${pkg.dir}/src` })));
  const stale = [] as StaleBuiltPackage[];
  for (const item of inspectDistFreshness(repoRoot, targets)) {
    if (item.stale && (item.reason !== undefined)) {
      stale.push({ "dir": item.dir, "name": item.name, "reason": item.reason });
    }
  }
  return stale;
};

export const findStaleDistBuiltPackageNames = (repoRoot: string): readonly string[] => {
  const targets = (discoverDistBuiltPackageNames(repoRoot)).map(((pkg) => ({ "dir": pkg, "distDir": `packages/${pkg}/dist`, "name": pkg, "srcDir": `packages/${pkg}/src` })));
  return ((inspectDistFreshness(repoRoot, targets)).filter(((item) => item.stale))).map(((item) => item.dir));
};

export const buildFilteredTurboArgs = (stale: readonly StaleBuiltPackage[]): readonly string[] =>
  ["run", "build", ...(stale.map(((pkg) => `--filter=${pkg.name}`)))];

export const buildFilteredTurboDirArgs = (dirNames: readonly string[]): readonly string[] =>
  ["run", "build", ...(dirNames.map(((dir) => `--filter=./packages/${dir}`)))];

export const refreshStaleBuiltPackages = (repoRoot: string, stale: readonly StaleBuiltPackage[] = findStaleBuiltPackages(repoRoot)): { readonly ok: boolean; readonly rebuilt: readonly StaleBuiltPackage[] } => {
  if (stale.length === 0) {
    {
      return { "ok": true, "rebuilt": [] };
    }
  }
  const res = spawnSync("bun", [...(buildFilteredTurboArgs(stale))], { "cwd": repoRoot, "stdio": "inherit" });
  if (res.status === 0) {
    {
      stampAllBuiltPackageDistHashes(repoRoot);
    }
  }
  return { "ok": (res.status === 0), "rebuilt": stale };
};
