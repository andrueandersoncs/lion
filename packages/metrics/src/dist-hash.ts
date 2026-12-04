// Generated from specs/metrics/dist-hash.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Content-addressed SHA-256 source hashing and dist/.lion-src-hash stamping so Turbo cache hits and git-rebase mtime jumps never cause false Built dist/ is stale failures.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

export const DIST_SRC_HASH_FILE = ".lion-src-hash";

const TEST_FILE_RE = /\.test\.[cm]?[jt]sx?$/;

const SKIPPED_DIRS: ReadonlySet<string> = new Set([".cache", ".claude", ".git", "node_modules", "tests"]);

const collectNonTestSrcFiles = (dir: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    return;
  }
  for (const entry of readdirSync(dir, { "withFileTypes": true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!(SKIPPED_DIRS.has(entry.name))) {
        collectNonTestSrcFiles(full, out);
      }
    } else if (entry.isFile() && !(TEST_FILE_RE.test(entry.name))) {
      out.push(full);
    }
  }
};

/** Computes a deterministic SHA-256 content hash over a package's package.json and all non-test files under src/, independent of filesystem mtimes. */
export const computePackageSrcHash = (pkgRoot: string): string => {
  const hash = createHash("sha256");
  const pkgJsonPath = join(pkgRoot, "package.json");
  if (existsSync(pkgJsonPath)) {
    hash.update("package.json\u0000");
    hash.update(readFileSync(pkgJsonPath));
    hash.update("\n");
  }
  const files: string[] = [];
  collectNonTestSrcFiles(join(pkgRoot, "src"), files);
  files.sort();
  for (const full of files) {
    const rel = (relative(pkgRoot, full)).replaceAll("\\", "/");
    hash.update(rel);
    hash.update("\u0000");
    hash.update(readFileSync(full));
    hash.update("\n");
  }
  return hash.digest("hex");
};

/** Writes dist/.lion-src-hash for a built package when its dist/ directory exists. */
export const stampPackageDistHash = (pkgRoot: string): string | undefined => {
  const distDir = join(pkgRoot, "dist");
  if (!(existsSync(distDir))) {
    return undefined;
  }
  const digest = computePackageSrcHash(pkgRoot);
  writeFileSync(join(distDir, DIST_SRC_HASH_FILE), `${digest}\n`, "utf8");
  return digest;
};

/** Checks dist/.lion-src-hash against computePackageSrcHash(pkgRoot), returning true when content-fresh, false when bytes changed, or undefined when unstamped. */
export const isPackageDistContentFresh = (pkgRoot: string): boolean | undefined => {
  const stampPath = join(pkgRoot, "dist", DIST_SRC_HASH_FILE);
  if (!(existsSync(stampPath))) {
    return undefined;
  }
  try {
    const stored = (readFileSync(stampPath, "utf8")).trim();
    if (stored.length === 0) {
      return undefined;
    }
    return stored === computePackageSrcHash(pkgRoot);
  } catch (err) {
    return undefined;
  }
};
