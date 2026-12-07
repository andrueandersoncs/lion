// Generated from specs/metrics/affected-test-cache.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Shared cross-worktree per-test-file content-addressed closure pass cache for `bun run affected --run`. Hashes each eligible test's exact dependency closure (configs, test file, sorted reaches, parent directory entry listings, built package dists, explicit scopes, and scoped/unmapped extra inputs) so unchanged passing tests reuse verified results across `git commit`, `merge-main`, and sibling worktrees.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Reached } from "./affected.ts";
import { evictionSliceStart, isTestEligibleForClosureCache, shouldReuseCachedTestPass } from "./affected-test-cache-kernel.ts";
import { resolveGitCommonDir, writeFileAtomic } from "./git-env.ts";

export interface ClosurePassCacheFile {
  readonly entries: readonly string[];
  readonly version: number;
}

export interface TestClosureCachePartition {
  readonly cached: readonly Reached[];
  readonly digestsByTest: ReadonlyMap<string, string>;
  readonly uncached: readonly Reached[];
}

export const CLOSURE_CACHE_VERSION = 1;

export const MAX_CLOSURE_CACHE_ENTRIES = 6000;

const SHARED_CLOSURE_CACHE_FILE = "lion-test-pass-cache.json";

const LOCAL_CLOSURE_CACHE_REL = "out/reach/test-pass-cache.json";

const SKIPPED_HASH_DIRS: ReadonlySet<string> = new Set([".cache", ".claude", ".git", "node_modules", "out"]);

const ROOT_TEST_CONFIG_FILES = ["package.json", "bun.lock", "tsconfig.json", "vitest.config.ts"] as const;

/** Formats the canonical cache key pairing a repo-relative test path with its closure SHA-256 digest. */
export const closurePassCacheKey = (test: string, digest: string): string =>
  `${test}::${digest}`;

/** Returns the worktree-local per-test closure cache file path. */
export const localTestPassCachePath = (repoRoot: string): string =>
  join(repoRoot, LOCAL_CLOSURE_CACHE_REL);

/** Resolves the shared cross-worktree per-test closure pass cache file under `<git-common-dir>`, or undefined outside git. */
export const resolveSharedTestPassCachePath = (repoRoot: string): string | undefined => {
  const commonDir = resolveGitCommonDir(repoRoot);
  if (commonDir === undefined) {
    {
      return undefined;
    }
  }
  return join(commonDir, SHARED_CLOSURE_CACHE_FILE);
};

const walkHashFilesSorted = (dir: string): string[] => {
  const out = [] as string[];
  const entries = (readdirSync(dir, { "withFileTypes": true })).sort(((a, b) => {
  if (a.name < b.name) {
    return -1;
  }
  if (a.name > b.name) {
    return 1;
  }
  return 0;
}));
  for (const entry of entries) {
    {
      if (SKIPPED_HASH_DIRS.has(entry.name)) {
        {
          continue;
        }
      }
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        {
          out.push(...(walkHashFilesSorted(full)));
        }
      } else if (entry.isFile()) {
        {
          out.push(full);
        }
      }
    }
  }
  return out;
};

/** Computes a memoized SHA-256 content hash for a repo-relative file or directory path, or "missing" when absent or outside repoRoot. */
export const hashPathMemo = (repoRoot: string, relPath: string, memo: Map<string, string>): string => {
  const memoKey = `path:${relPath}`;
  const cached = memo.get(memoKey);
  if (cached !== undefined) {
    {
      return cached;
    }
  }
  const full = resolve(repoRoot, relPath);
  const rel = relative(repoRoot, full);
  if ((rel.startsWith("..") || isAbsolute(rel)) || !(existsSync(full))) {
    {
      memo.set(memoKey, "missing");
      return "missing";
    }
  }
  const hash = createHash("sha256");
  const stat = statSync(full);
  if (stat.isFile()) {
    {
      hash.update("F\u0000");
      hash.update(readFileSync(full));
    }
  } else if (stat.isDirectory()) {
    {
      hash.update("D\u0000");
      for (const file of walkHashFilesSorted(full)) {
        {
          hash.update(((relative(repoRoot, file)).split(sep)).join("/"));
          hash.update("\u0000");
          hash.update(readFileSync(file));
          hash.update("\u0000");
        }
      }
    }
  } else {
    {
      hash.update("O\u0000");
    }
  }
  const digest = hash.digest("hex");
  memo.set(memoKey, digest);
  return digest;
};

const hashDirListingMemo = (repoRoot: string, relDir: string, memo: Map<string, string>): string => {
  const memoKey = `dir:${relDir}`;
  const cached = memo.get(memoKey);
  if (cached !== undefined) {
    {
      return cached;
    }
  }
  const full = resolve(repoRoot, relDir);
  const rel = relative(repoRoot, full);
  if ((rel.startsWith("..") || isAbsolute(rel)) || !(existsSync(full))) {
    {
      memo.set(memoKey, "missing");
      return "missing";
    }
  }
  try {
    {
      const names = ((readdirSync(full)).filter(((name) => !(SKIPPED_HASH_DIRS.has(name))))).sort();
      const hash = createHash("sha256");
      hash.update("L\u0000");
      hash.update(names.join("\u0000"));
      const digest = hash.digest("hex");
      memo.set(memoKey, digest);
      return digest;
    }
  } catch (_err) {
    {
      memo.set(memoKey, "missing");
      return "missing";
    }
  }
};

/** Computes the content-addressed SHA-256 closure digest for a single traced test file, covering root/package configs, the test file, all reached files, parent directory entry listings, built package dists, explicit scopes, and any extra new/unmapped inputs. */
export const computeTestClosureDigest = (repoRoot: string, reached: Reached, memo: Map<string, string>, extraInputs: readonly string[] = []): string => {
  const hash = createHash("sha256");
  hash.update(`v${CLOSURE_CACHE_VERSION}\n`);
  hash.update(`TEST=${reached.test}\u0000${hashPathMemo(repoRoot, reached.test, memo)}\n`);
  for (const cfg of ROOT_TEST_CONFIG_FILES) {
    {
      hash.update(`ROOT=${cfg}\u0000${hashPathMemo(repoRoot, cfg, memo)}\n`);
    }
  }
  const pkgConfigs = [`${reached.package}/package.json`, `${reached.package}/vitest.config.ts`];
  for (const pkgCfg of pkgConfigs) {
    {
      hash.update(`PKGCFG=${pkgCfg}\u0000${hashPathMemo(repoRoot, pkgCfg, memo)}\n`);
    }
  }
  const sortedReaches = ([...(new Set(reached.reaches))]).sort();
  const reachDirs = new Set<string>();
  for (const rel of sortedReaches) {
    {
      hash.update(`REACH=${rel}\u0000${hashPathMemo(repoRoot, rel, memo)}\n`);
      const parent = dirname(rel);
      if ((parent !== ".") && (parent !== "")) {
        {
          reachDirs.add(parent);
        }
      }
    }
  }
  for (const dir of ([...(reachDirs)]).sort()) {
    {
      hash.update(`DIR=${dir}\u0000${hashDirListingMemo(repoRoot, dir, memo)}\n`);
    }
  }
  for (const pkg of ([...(new Set(reached.packages))]).sort()) {
    {
      const distRel = `${pkg}/dist`;
      hash.update(`PKG=${distRel}\u0000${hashPathMemo(repoRoot, distRel, memo)}\n`);
    }
  }
  for (const sc of ([...(new Set((reached.scopes ?? [])))]).sort()) {
    {
      hash.update(`SCOPE=${sc}\u0000${hashPathMemo(repoRoot, sc, memo)}\n`);
    }
  }
  for (const extra of ([...(new Set(extraInputs))]).sort()) {
    {
      hash.update(`EXTRA=${extra}\u0000${hashPathMemo(repoRoot, extra, memo)}\n`);
    }
  }
  return hash.digest("hex");
};

/** Deduplicates closure pass entries preserving most-recent occurrence and bounds them to maxEntries using evictionSliceStart. */
export const pruneClosurePassEntries = (entries: readonly string[], maxEntries: number = MAX_CLOSURE_CACHE_ENTRIES): string[] => {
  const ordered = new Set<string>();
  for (const key of entries) {
    {
      ordered.delete(key);
      ordered.add(key);
    }
  }
  const deduped = [...(ordered)];
  const start = evictionSliceStart(deduped.length, maxEntries);
  return deduped.slice(start);
};

const readClosurePassCacheFile = (file: string): string[] => {
  if (!(existsSync(file))) {
    {
      return [];
    }
  }
  try {
    {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as ClosurePassCacheFile;
      if ((parsed.version === CLOSURE_CACHE_VERSION) && Array.isArray(parsed.entries)) {
        {
          return parsed.entries.filter(((item) => (typeof item) === "string"));
        }
      }
      return [];
    }
  } catch (_err) {
    {
      return [];
    }
  }
};

/** Reads and union-merges the shared cross-worktree and worktree-local per-test closure pass caches. */
export const readClosurePassCache = (repoRoot: string): ReadonlySet<string> => {
  const merged = new Set<string>();
  const sharedPath = resolveSharedTestPassCachePath(repoRoot);
  if (sharedPath !== undefined) {
    {
      for (const key of readClosurePassCacheFile(sharedPath)) {
        {
          merged.add(key);
        }
      }
    }
  }
  for (const key of readClosurePassCacheFile(localTestPassCachePath(repoRoot))) {
    {
      merged.add(key);
    }
  }
  return merged;
};

/** Atomically merges and persists passing closure keys into both the local and shared cross-worktree pass caches. */
export const recordClosurePassEntries = (repoRoot: string, newKeys: readonly string[]): void => {
  if (newKeys.length === 0) {
    {
      return;
    }
  }
  const localPath = localTestPassCachePath(repoRoot);
  const localEntries = pruneClosurePassEntries([...(readClosurePassCacheFile(localPath)), ...(newKeys)]);
  try {
    {
      writeFileAtomic(localPath, `${JSON.stringify({ "entries": localEntries, "version": CLOSURE_CACHE_VERSION })}\n`);
    }
  } catch (_err) {
    {

    }
  }
  const sharedPath = resolveSharedTestPassCachePath(repoRoot);
  if (sharedPath !== undefined) {
    {
      try {
        {
          const sharedEntries = pruneClosurePassEntries([...(readClosurePassCacheFile(sharedPath)), ...(newKeys)]);
          writeFileAtomic(sharedPath, `${JSON.stringify({ "entries": sharedEntries, "version": CLOSURE_CACHE_VERSION })}\n`);
        }
      } catch (_err) {
        {

        }
      }
    }
  }
};

/** Maps unmapped changed files and scoped new files to the tests they affect so newly created or unmapped files are always hashed into test closure digests. */
export const collectExtraClosureInputs = (tests: readonly Reached[], unmappedFiles: readonly string[], scopedNewFiles: readonly (readonly [string, readonly string[]])[]): ReadonlyMap<string, readonly string[]> => {
  const out = new Map<string, readonly string[]>();
  if ((unmappedFiles.length === 0) && (scopedNewFiles.length === 0)) {
    {
      return out;
    }
  }
  for (const t of tests) {
    {
      const extra = new Set<string>();
      const pkgPrefix = `${t.package}/`;
      for (const u of unmappedFiles) {
        {
          if (u.startsWith(pkgPrefix) || !(u.includes("/"))) {
            {
              extra.add(u);
            }
          }
        }
      }
      if (scopedNewFiles.length > 0) {
        {
          const reachSet = new Set(t.reaches);
          for (const pair of scopedNewFiles) {
            {
              const newFile = pair[0];
              const consumers = pair[1];
              if (consumers.some(((c) => (c === t.test) || reachSet.has(c)))) {
                {
                  extra.add(newFile);
                }
              }
            }
          }
        }
      }
      if (extra.size > 0) {
        {
          out.set(t.test, ([...(extra)]).sort());
        }
      }
    }
  }
  return out;
};

/** Partitions picked tests into already-verified closure cache hits and uncached tests requiring execution, returning per-test digests for recording passes. */
export const partitionPackageTestsByClosureCache = (repoRoot: string, tests: readonly Reached[], cachedKeys: ReadonlySet<string>, memo: Map<string, string>, noCache: boolean, extraInputsByTest?: ReadonlyMap<string, readonly string[]>): TestClosureCachePartition => {
  const cached = [] as Reached[];
  const uncached = [] as Reached[];
  const digestsByTest = new Map<string, string>();
  const disabled = noCache || (process.env.LION_AFFECTED_NO_CACHE === "1");
  for (const t of tests) {
    {
      const isShellCmd = t.test.includes(": ");
      const scopeCount = t.scopes?.length ?? 0;
      const eligible = isTestEligibleForClosureCache(isShellCmd, t.repository, scopeCount, t.reaches.length, disabled);
      if (!(eligible)) {
        {
          uncached.push(t);
          continue;
        }
      }
      const extra = extraInputsByTest === undefined ? [] : (extraInputsByTest.get(t.test) ?? []);
      const digest = computeTestClosureDigest(repoRoot, t, memo, extra);
      digestsByTest.set(t.test, digest);
      const hasPass = cachedKeys.has(closurePassCacheKey(t.test, digest));
      if (shouldReuseCachedTestPass(eligible, digest.length, hasPass)) {
        {
          cached.push(t);
        }
      } else {
        {
          uncached.push(t);
        }
      }
    }
  }
  return { cached, digestsByTest, uncached };
};
