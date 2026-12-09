// Generated from specs/history/dist-freshness.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/history/src/dist-freshness.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { discoverDistBuiltPackageNames, findStaleDistBuiltPackageNames, inspectDistFreshness, scanDistTree } from "../../metrics/src/dist-freshness.ts";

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

export const DEFAULT_DIST_TARGETS: readonly DistTarget[] = [{ "distDir": "packages/core/dist", "name": "@lionlang/core", "srcDir": "packages/core/src" }, { "distDir": "packages/cli/dist", "name": "@lionlang/cli", "srcDir": "packages/cli/src" }];

export const findStaleBuiltPackages: (repoRoot: string) => readonly string[] = findStaleDistBuiltPackageNames;

const DIST_SKIPPED_DIRS: ReadonlySet<string> = new Set([".cache", ".claude", ".git", "node_modules"]);

export const discoverDistBuiltPackages = (repoRoot: string): readonly string[] =>
  discoverDistBuiltPackageNames(repoRoot);

export const treeFreshness = (dir: string, skipTests: boolean, repoRoot?: string): TreeFreshnessInfo => {
  const scanned = scanDistTree(dir, (repoRoot === undefined ? { skipTests } : { repoRoot, skipTests }));
  return scanned.newestFile === undefined ? { "count": scanned.count, "maxMtimeMs": (scanned.maxMtimeMs ?? 0) } : { "count": scanned.count, "maxMtimeMs": (scanned.maxMtimeMs ?? 0), "newestFile": scanned.newestFile };
};

/** Computes a deterministic content-addressed SHA-256 digest over every built package's dist/ files (paths and bytes, independent of filesystem mtimes) so sibling git worktrees share history report cache hits. */
export const distFreshnessDigest = (repository: string): string => {
  const pkgs = new Set<string>(["cli", "core", ...(discoverDistBuiltPackages(repository))]);
  const hash = createHash("sha256");
  for (const pkg of ([...(pkgs)]).sort()) {
    const distDir = join(repository, "packages", pkg, "dist");
    if (!(existsSync(distDir))) {
      hash.update(`${pkg}:missing\n`);
      continue;
    }
    const files = [] as string[];
    walkDistFiles(distDir, "", files);
    hash.update(`${pkg}:${files.length}\n`);
    for (const rel of files) {
      hash.update(`${rel}\u0000`);
      hash.update(readFileSync(join(distDir, rel)));
      hash.update("\u0000");
    }
  }
  return hash.digest("hex");
};

const readPackageDisplayName = (repoRoot: string, pkgDir: string): string => {
  const pkgPath = join(repoRoot, "packages", pkgDir, "package.json");
  if (!(existsSync(pkgPath))) {
    return pkgDir;
  }
  try {
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as {
      readonly name?: unknown;
    };
    return ((typeof parsed.name) === "string") && (parsed.name.length > 0) ? parsed.name : pkgDir;
  } catch (_err) {
    return pkgDir;
  }
};

const resolveTargets = (repoRoot: string, explicitTargets: readonly DistTarget[] | undefined): readonly DistTarget[] => {
  if (explicitTargets !== undefined) {
    return explicitTargets;
  }
  const discovered = discoverDistBuiltPackages(repoRoot);
  if (discovered.length === 0) {
    return DEFAULT_DIST_TARGETS;
  }
  return discovered.map(((pkgDir) => ({ "distDir": `packages/${pkgDir}/dist`, "name": readPackageDisplayName(repoRoot, pkgDir), "srcDir": `packages/${pkgDir}/src` })));
};

export const evaluateDistFreshness = (samples: readonly DistSample[]): DistFreshnessResult => {
  const stale = [] as string[];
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
    return { "ok": true, "stale": [] };
  }
  return { "message": ([`Built dist/ is stale for ${stale.join(", ")}.`, "Run: bun run build (or set LION_ALLOW_STALE_DIST=1 to bypass)."]).join("\n"), "ok": false, stale };
};

export const checkBuiltDistFreshness = (repoRoot: string, targets?: readonly DistTarget[]): DistFreshnessResult => {
  if (process.env.LION_ALLOW_STALE_DIST === "1") {
    return { "ok": true, "stale": [] };
  }
  const activeTargets = resolveTargets(repoRoot, targets);
  const inspections = inspectDistFreshness(repoRoot, activeTargets.map(((target) => ({ "dir": dirname(target.srcDir), "distDir": target.distDir, "name": target.name, "srcDir": target.srcDir }))));
  const samples = inspections.map(((item) => ({ "distMtimeMs": item.distMtimeMs, "name": item.name, "newestSrcFile": item.newestSrcFile, "srcMtimeMs": item.srcMtimeMs })));
  return evaluateDistFreshness(samples);
};

const walkDistFiles = (dir: string, relPrefix: string, out: string[]): void => {
  const entries = (readdirSync(dir, { "withFileTypes": true })).sort(((a, b) => a.name < b.name ? -1 : Number((a.name > b.name))));
  for (const entry of entries) {
    if (DIST_SKIPPED_DIRS.has(entry.name)) {
      continue;
    }
    const rel = relPrefix.length === 0 ? entry.name : `${relPrefix}/${entry.name}`;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDistFiles(full, rel, out);
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
};
