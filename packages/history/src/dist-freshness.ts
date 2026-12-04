// Generated from specs/history/dist-freshness.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/history/src/dist-freshness.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { discoverDistBuiltPackageNames, findStaleDistBuiltPackageNames, scanDistTree } from "../../metrics/src/dist-freshness.ts";
import { isPackageDistContentFresh } from "../../metrics/src/dist-hash.ts";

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

export const discoverDistBuiltPackages = (repoRoot: string): readonly string[] =>
  discoverDistBuiltPackageNames(repoRoot);

export const findStaleBuiltPackages = (repoRoot: string): readonly string[] =>
  findStaleDistBuiltPackageNames(repoRoot);

export const treeFreshness = (dir: string, skipTests: boolean, repoRoot?: string): TreeFreshnessInfo => {
  const scanned = scanDistTree(dir, (repoRoot === undefined ? { skipTests } : { repoRoot, skipTests }));
  return scanned.newestFile === undefined ? { "count": scanned.count, "maxMtimeMs": (scanned.maxMtimeMs ?? 0) } : { "count": scanned.count, "maxMtimeMs": (scanned.maxMtimeMs ?? 0), "newestFile": scanned.newestFile };
};

export const distFreshnessDigest = (repository: string): string => {
  const pkgs = new Set<string>(["cli", "core", ...(discoverDistBuiltPackages(repository))]);
  const hash = createHash("sha256");
  for (const pkg of ([...(pkgs)]).sort()) {
    {
      const info = treeFreshness(join(repository, "packages", pkg, "dist"), false);
      hash.update(`${pkg}:${info.count}:${Math.floor(info.maxMtimeMs)}\n`);
    }
  }
  return hash.digest("hex");
};

const readPackageDisplayName = (repoRoot: string, pkgDir: string): string => {
  const pkgPath = join(repoRoot, "packages", pkgDir, "package.json");
  if (!(existsSync(pkgPath))) {
    {
      return pkgDir;
    }
  }
  try {
    {
      const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as {
      readonly name?: unknown;
    };
      return ((typeof parsed.name) === "string") && (parsed.name.length > 0) ? parsed.name : pkgDir;
    }
  } catch (_err) {
    {
      return pkgDir;
    }
  }
};

const resolveTargets = (repoRoot: string, explicitTargets: readonly DistTarget[] | undefined): readonly DistTarget[] => {
  if (explicitTargets !== undefined) {
    {
      return explicitTargets;
    }
  }
  const discovered = discoverDistBuiltPackages(repoRoot);
  if (discovered.length === 0) {
    {
      return DEFAULT_DIST_TARGETS;
    }
  }
  return discovered.map(((pkgDir) => ({ "distDir": `packages/${pkgDir}/dist`, "name": readPackageDisplayName(repoRoot, pkgDir), "srcDir": `packages/${pkgDir}/src` })));
};

export const evaluateDistFreshness = (samples: readonly DistSample[]): DistFreshnessResult => {
  const stale = [] as string[];
  for (const sample of samples) {
    {
      if (sample.srcMtimeMs === undefined) {
        {
          continue;
        }
      }
      if (sample.distMtimeMs === undefined) {
        {
          stale.push(`${sample.name} (dist/ missing)`);
        }
      } else if (sample.srcMtimeMs > sample.distMtimeMs) {
        {
          const detail = sample.newestSrcFile ?? "src/";
          stale.push(`${sample.name} (${detail} is newer than dist/)`);
        }
      }
    }
  }
  if (stale.length === 0) {
    {
      return { "ok": true, "stale": [] };
    }
  }
  return { "message": ([`Built dist/ is stale for ${stale.join(", ")}.`, "Run: bun run build (or set LION_ALLOW_STALE_DIST=1 to bypass)."]).join("\n"), "ok": false, stale };
};

export const checkBuiltDistFreshness = (repoRoot: string, targets?: readonly DistTarget[]): DistFreshnessResult => {
  if (process.env.LION_ALLOW_STALE_DIST === "1") {
    {
      return { "ok": true, "stale": [] };
    }
  }
  const activeTargets = resolveTargets(repoRoot, targets);
  const samples = activeTargets.map(((target) => {
  const src = treeFreshness(join(repoRoot, target.srcDir), true, repoRoot);
  const dist = treeFreshness(join(repoRoot, target.distDir), false);
  let srcMtimeMs = src.count > 0 ? src.maxMtimeMs : undefined;
  let newestSrcFile = src.newestFile;
  if (srcMtimeMs !== undefined) {
    {
      const pkgJsonPath = join(repoRoot, dirname(target.srcDir), "package.json");
      if (existsSync(pkgJsonPath)) {
        {
          const pkgMtime = (statSync(pkgJsonPath)).mtimeMs;
          if (pkgMtime > srcMtimeMs) {
            {
              srcMtimeMs = pkgMtime;
              newestSrcFile = (relative(repoRoot, pkgJsonPath)).replaceAll("\\", "/");
            }
          }
        }
      }
    }
  }
  const pkgRoot = join(repoRoot, dirname(target.srcDir));
  const contentFresh = isPackageDistContentFresh(pkgRoot);
  let distMtimeMs = dist.count > 0 ? dist.maxMtimeMs : undefined;
  if ((distMtimeMs !== undefined) && (srcMtimeMs !== undefined)) {
    if (contentFresh === true) {
      distMtimeMs = Math.max(distMtimeMs, srcMtimeMs);
    }
    if (contentFresh === false) {
      distMtimeMs = Math.min(distMtimeMs, (srcMtimeMs - 1));
    }
  }
  return { distMtimeMs, "name": target.name, newestSrcFile, srcMtimeMs };
}));
  return evaluateDistFreshness(samples);
};
