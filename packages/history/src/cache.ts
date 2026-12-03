/**
 * Content-addressed caches for `packages/history`:
 *
 * 1. Per-probe observation cache (`probes.json`): hashes each probe's AST plus
 *    every repository path it statically reads (`repo/read`, `repo/json`,
 *    `repo/files`, and `packages/core/src`). Probes that invoke `repo/run` or
 *    compute dynamic paths return `undefined` and always run fresh.
 * 2. Full history report/page cache (`report.json`): hashes git `HEAD`,
 *    `MERGE_HEAD`, tags, staged renames under `history/`, and every dirty or
 *    untracked file in the working tree (excluding the generated history pages
 *    and `.cache/`). On cache hit, `history check` still compares cached pages
 *    against disk so hand-edited outputs are always caught.
 *
 * Set `LION_HISTORY_NO_CACHE=1` to bypass both caches.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { ownEnvironment } from "./git.ts";
import type { Pages } from "./pages.ts";
import type { Probe, Said } from "./probes.ts";
import { globBaseDir, REPO_PATH_OPS } from "./repo.ts";

const RESEARCH = "history/research";

const CACHE_VERSION = 3;
const CACHE_READ_OPS: ReadonlySet<string> = new Set(
  REPO_PATH_OPS.filter((op) => op !== "repo/run")
);
const SKIPPED_DIRS = new Set([".cache", ".claude", ".git", "node_modules"]);
const CORE_SRC = "packages/core/src";
const CORE_DIST = "packages/core/dist";
const CLI_DIST = "packages/cli/dist";
const HISTORY_SRC = "packages/history/src";
const RUNTIME_INPUTS = [CORE_SRC, CORE_DIST, CLI_DIST] as const;
const QUERY_CODE_INPUTS = [CORE_SRC, CORE_DIST, HISTORY_SRC] as const;
const DIST_BUILD_RE = /(?:^|\s)tsdown(?:\s|$)|--outdir\s+dist\b|\bdist\//;
const HAS_GLOB = /[*?]/;
const HISTORY_GENERATED_PAGES = new Set([
  "CHANGELOG.md",
  "DECISIONS.md",
  "docs/changelog.html",
]);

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

const isSkippedTestEntry = (name: string): boolean =>
  name === "tests" || name.endsWith(".test.ts") || name.endsWith(".test.tsx");

const treeFreshness = (
  dir: string,
  skipTests: boolean
): { readonly count: number; readonly maxMtimeMs: number } => {
  if (!existsSync(dir)) {
    return { count: 0, maxMtimeMs: 0 };
  }
  let count = 0;
  let maxMtimeMs = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED_DIRS.has(entry.name)) {
      continue;
    }
    if (skipTests && isSkippedTestEntry(entry.name)) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = treeFreshness(full, skipTests);
      count += nested.count;
      if (nested.maxMtimeMs > maxMtimeMs) {
        maxMtimeMs = nested.maxMtimeMs;
      }
    } else if (entry.isFile()) {
      count += 1;
      const mtime = statSync(full).mtimeMs;
      if (mtime > maxMtimeMs) {
        maxMtimeMs = mtime;
      }
    }
  }
  return { count, maxMtimeMs };
};

/**
 * Returns sorted names of `dist/`-producing workspace packages whose `dist/` is
 * missing/empty or older than any non-test file under `src/`.
 */
export const findStaleBuiltPackages = (
  repository: string
): readonly string[] => {
  const stale: string[] = [];
  for (const pkg of discoverDistBuiltPackages(repository)) {
    const srcDir = join(repository, "packages", pkg, "src");
    const srcInfo = treeFreshness(srcDir, true);
    if (srcInfo.count === 0) {
      continue;
    }
    const pkgJsonPath = join(repository, "packages", pkg, "package.json");
    const pkgMtime = existsSync(pkgJsonPath)
      ? statSync(pkgJsonPath).mtimeMs
      : 0;
    const latestInputMtime = Math.max(srcInfo.maxMtimeMs, pkgMtime);
    const distInfo = treeFreshness(
      join(repository, "packages", pkg, "dist"),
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
    const info = treeFreshness(
      join(repository, "packages", pkg, "dist"),
      false
    );
    hash.update(`${pkg}:${info.count}:${Math.floor(info.maxMtimeMs)}\n`);
  }
  return hash.digest("hex");
};

/** True when caching is explicitly disabled via `LION_HISTORY_NO_CACHE=1`. */
export const isHistoryCacheDisabled = (): boolean =>
  process.env.LION_HISTORY_NO_CACHE === "1";

const literalString = (term: unknown): string | undefined => {
  if (typeof term === "string") {
    return term;
  }
  return Array.isArray(term) &&
    term.length === 2 &&
    term[0] === "quote" &&
    typeof term[1] === "string"
    ? term[1]
    : undefined;
};

const recordReadCall = (
  term: readonly unknown[],
  paths: Set<string>
): boolean => {
  if (term[0] === "repo/run") {
    return false;
  }
  if (typeof term[0] === "string" && CACHE_READ_OPS.has(term[0])) {
    const named = literalString(term[1]);
    if (named === undefined) {
      return false;
    }
    paths.add(named);
  }
  return true;
};

const collectTermPaths = (term: unknown, paths: Set<string>): boolean => {
  if (Array.isArray(term)) {
    if (!recordReadCall(term, paths)) {
      return false;
    }
    return term.every((part) => collectTermPaths(part, paths));
  }
  if (typeof term === "object" && term !== null) {
    return Object.values(term).every((value) => collectTermPaths(value, paths));
  }
  return true;
};

/**
 * Extracts the static repository paths a probe program reads, always including
 * `@lionlang/core` source + compiled `dist`, `@lionlang/cli` `dist`, and every
 * `dist`-producing workspace package discovered under `repository` so
 * post-merge rebuilds invalidate cached probes automatically. Returns
 * `undefined` when the probe calls `repo/run` or computes a dynamic path so
 * callers run it fresh without caching.
 */
export const probeInputPaths = (
  program: unknown,
  repository?: string
): readonly string[] | undefined => {
  const paths = new Set<string>(RUNTIME_INPUTS);
  if (repository !== undefined) {
    for (const pkg of discoverDistBuiltPackages(repository)) {
      paths.add(`packages/${pkg}/dist`);
    }
  }
  return collectTermPaths(program, paths) ? [...paths].sort() : undefined;
};

/**
 * Only non-error observations with a valid `says` claim are cacheable.
 * Failed/error probe outcomes (such as a pre-build `UnboundNameError`) must
 * never be pinned in `probes.json`.
 */
export const shouldCacheProbeObservation = (observation: {
  readonly is: string;
  readonly says: Said | undefined;
}): boolean => observation.is !== "error" && observation.says !== undefined;

const walkFilesSorted = (dir: string): string[] => {
  const out: string[] = [];
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : Number(a.name > b.name)
  );
  for (const entry of entries) {
    if (SKIPPED_DIRS.has(entry.name)) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFilesSorted(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
};

/** Hashes a repository-relative file or directory tree, memoized per path. */
export const hashRepositoryPath = (
  repository: string,
  relPath: string,
  memo: Map<string, string>
): string => {
  const normalized = HAS_GLOB.test(relPath) ? globBaseDir(relPath) : relPath;
  const cached = memo.get(normalized);
  if (cached !== undefined) {
    return cached;
  }
  const full = resolve(repository, normalized);
  const rel = relative(repository, full);
  if (rel.startsWith("..") || isAbsolute(rel) || !existsSync(full)) {
    memo.set(normalized, "missing");
    return "missing";
  }
  const hash = createHash("sha256");
  const stat = statSync(full);
  if (stat.isFile()) {
    hash.update("F\0");
    hash.update(readFileSync(full));
  } else if (stat.isDirectory()) {
    hash.update("D\0");
    for (const file of walkFilesSorted(full)) {
      hash.update(relative(repository, file).split(sep).join("/"));
      hash.update("\0");
      hash.update(readFileSync(file));
      hash.update("\0");
    }
  } else {
    hash.update("O\0");
  }
  const digest = hash.digest("hex");
  memo.set(normalized, digest);
  return digest;
};

/**
 * Computes a content-addressed fingerprint for a probe, or `undefined` when
 * the probe is uncacheable (`repo/run` or dynamic path).
 */
export const probeFingerprint = (
  repository: string,
  probe: Probe,
  memo: Map<string, string>
): string | undefined => {
  const paths = probeInputPaths(probe.program, repository);
  if (paths === undefined) {
    return undefined;
  }
  const hash = createHash("sha256");
  hash.update(`v${CACHE_VERSION}\0`);
  hash.update(JSON.stringify(probe));
  hash.update("\0");
  for (const path of paths) {
    hash.update(path);
    hash.update("=");
    hash.update(hashRepositoryPath(repository, path, memo));
    hash.update("\n");
  }
  return hash.digest("hex");
};

export interface CachedProbeEntry {
  readonly fingerprint: string;
  readonly is: string;
  readonly line: string;
  readonly says: Said | undefined;
}

interface ProbeCacheFile {
  readonly entries: Record<string, CachedProbeEntry>;
  readonly version: number;
}

const cacheDirOf = (repository: string, folder: string = RESEARCH) =>
  join(repository, folder, ".cache");

export const readProbeCache = (
  repository: string,
  folder: string = RESEARCH
): Record<string, CachedProbeEntry> => {
  const file = join(cacheDirOf(repository, folder), "probes.json");
  if (!existsSync(file)) {
    return {};
  }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as ProbeCacheFile;
    return parsed.version === CACHE_VERSION &&
      typeof parsed.entries === "object" &&
      parsed.entries !== null
      ? parsed.entries
      : {};
  } catch {
    return {};
  }
};

export const writeProbeCache = (
  repository: string,
  entries: Record<string, CachedProbeEntry>,
  folder: string = RESEARCH
): void => {
  const dir = cacheDirOf(repository, folder);
  mkdirSync(dir, { recursive: true });
  const payload: ProbeCacheFile = { entries, version: CACHE_VERSION };
  writeFileSync(join(dir, "probes.json"), `${JSON.stringify(payload)}\n`);
};

const runGit = (
  repository: string,
  args: readonly string[]
): string | undefined => {
  try {
    return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
      cwd: repository,
      encoding: "utf8",
      env: ownEnvironment(),
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return undefined;
  }
};

const isIgnoredForHistoryKey = (path: string, folder: string): boolean =>
  HISTORY_GENERATED_PAGES.has(path) ||
  path.startsWith(`${folder}/.cache/`) ||
  path.startsWith(`${folder}/sources/`) ||
  path === `${folder}/model.json` ||
  path === `${folder}/notes/20-runs.json` ||
  (path.startsWith(`${folder}/steps/`) &&
    path.endsWith(".json") &&
    !path.endsWith(".src.json")) ||
  path.startsWith("out/") ||
  path.startsWith("dist/");

const dirtyPathsFromPorcelain = (raw: string): string[] => {
  const paths = new Set<string>();
  const records = raw.split("\0");
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i] ?? "";
    if (rec.length < 4) {
      continue;
    }
    const xy = rec.slice(0, 2);
    const first = rec.slice(3);
    if (first.length > 0) {
      paths.add(first);
    }
    if (xy.includes("R") || xy.includes("C")) {
      const second = records[i + 1];
      if (second !== undefined && second.length > 0) {
        paths.add(second);
      }
      i += 1;
    }
  }
  return [...paths].sort();
};

/**
 * Keeps only staged rename lines (`R...`) from `git diff --cached --name-status`.
 * `readHistory()` inspects staged index state exclusively to preserve original
 * add commits across staged renames (`status.startsWith("R")`), so non-rename
 * `A`/`M`/`D` staging must not invalidate `report.json` after `git add`.
 */
export const filterStagedHistoryRenames = (rawDiff: string): string =>
  rawDiff
    .split("\n")
    .filter((line) => line.startsWith("R"))
    .sort()
    .join("\n");

/**
 * Computes a fast content-addressed fingerprint of all git and working-tree
 * inputs to `history write` / `history check` (excluding the generated history
 * output pages and ephemeral cache files). Returns `undefined` outside git.
 */
export const historyFingerprint = (
  repository: string,
  folder: string = RESEARCH
): string | undefined => {
  const head = runGit(repository, ["rev-parse", "--verify", "-q", "HEAD"]);
  if (head === undefined) {
    return undefined;
  }
  const mergeHead =
    runGit(repository, ["rev-parse", "--verify", "-q", "MERGE_HEAD"]) ?? "";
  const tags =
    runGit(repository, [
      "for-each-ref",
      "--format=%(refname:short)%09%(objectname)%09%(*objectname)",
      "refs/tags",
    ]) ?? "";
  const stagedHistoryRenames = filterStagedHistoryRenames(
    runGit(repository, [
      "diff",
      "--cached",
      "--diff-filter=R",
      "-M100%",
      "--diff-filter=R",
      "--name-status",
      "HEAD",
      "--",
      "history/",
    ]) ?? ""
  );
  const status = runGit(repository, [
    "status",
    "--porcelain=v1",
    "--untracked-files=all",
    "-z",
  ]);
  if (status === undefined) {
    return undefined;
  }
  const hash = createHash("sha256");
  hash.update(`v${CACHE_VERSION}\n`);
  hash.update(`HEAD=${head.trim()}\n`);
  hash.update(`MERGE_HEAD=${mergeHead.trim()}\n`);
  hash.update(`TAGS=${tags}\n`);
  hash.update(`STAGED_HISTORY_RENAMES=${stagedHistoryRenames}\n`);
  hash.update(`DIST=${distFreshnessDigest(repository)}\n`);
  for (const rel of dirtyPathsFromPorcelain(status)) {
    if (isIgnoredForHistoryKey(rel, folder)) {
      continue;
    }
    const full = join(repository, rel);
    hash.update(`FILE=${rel}\0`);
    if (existsSync(full) && statSync(full).isFile()) {
      hash.update(readFileSync(full));
    } else {
      hash.update("<absent>");
    }
    hash.update("\0");
  }
  return hash.digest("hex");
};

export interface CachedHistoryReport {
  readonly checkText: string;
  readonly fingerprint: string;
  readonly ok: boolean;
  readonly pages: Pages;
  readonly version: number;
  readonly writeText: string;
}

export const readReportCache = (
  repository: string,
  folder: string = RESEARCH
): CachedHistoryReport | undefined => {
  const file = join(cacheDirOf(repository, folder), "report.json");
  if (!existsSync(file)) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(
      readFileSync(file, "utf8")
    ) as CachedHistoryReport;
    return parsed.version === CACHE_VERSION &&
      typeof parsed.fingerprint === "string" &&
      typeof parsed.pages === "object" &&
      parsed.pages !== null
      ? parsed
      : undefined;
  } catch {
    return undefined;
  }
};

export const writeReportCache = (
  repository: string,
  entry: Omit<CachedHistoryReport, "version">,
  folder: string = RESEARCH
): void => {
  const dir = cacheDirOf(repository, folder);
  mkdirSync(dir, { recursive: true });
  const payload: CachedHistoryReport = { ...entry, version: CACHE_VERSION };
  writeFileSync(join(dir, "report.json"), `${JSON.stringify(payload)}\n`);
};

/**
 * Checks whether every cached generated history page matches its file on disk,
 * returning the list of out-of-date page names.
 */
export const checkCachedPages = (
  repository: string,
  pages: Pages
): readonly string[] =>
  Object.entries(pages)
    .filter(([name, expected]) => {
      const file = join(repository, name);
      return !existsSync(file) || readFileSync(file, "utf8") !== expected;
    })
    .map(([name]) => name);

export interface CachedQueryEntry {
  readonly fingerprint: string;
  readonly value: unknown;
}

interface QueryCacheFile {
  readonly entries: Record<string, CachedQueryEntry>;
  readonly version: number;
}

/**
 * Computes a content-addressed fingerprint for a pure Lion record query
 * (`ask(sources, expression)`), combining the git/working-tree history
 * fingerprint, `@lionlang/core` + `@lionlang/history` source/build hashes, and
 * the canonical serialized query AST. Returns `undefined` outside git or when
 * caching is disabled.
 */
export const historyQueryFingerprint = (
  repository: string,
  query: unknown,
  folder: string = RESEARCH
): string | undefined => {
  const base = historyFingerprint(repository, folder);
  if (base === undefined) {
    return undefined;
  }
  const memo = new Map<string, string>();
  const hash = createHash("sha256");
  hash.update(`v${CACHE_VERSION}\n`);
  hash.update(`BASE=${base}\n`);
  for (const rel of QUERY_CODE_INPUTS) {
    hash.update(`${rel}=${hashRepositoryPath(repository, rel, memo)}\n`);
  }
  hash.update(`QUERY=${JSON.stringify(query)}\n`);
  return hash.digest("hex");
};

export const readQueryCache = (
  repository: string,
  folder: string = RESEARCH
): Record<string, CachedQueryEntry> => {
  const file = join(cacheDirOf(repository, folder), "queries.json");
  if (!existsSync(file)) {
    return {};
  }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as QueryCacheFile;
    return parsed.version === CACHE_VERSION &&
      typeof parsed.entries === "object" &&
      parsed.entries !== null
      ? parsed.entries
      : {};
  } catch {
    return {};
  }
};

export const writeQueryCache = (
  repository: string,
  entries: Record<string, CachedQueryEntry>,
  folder: string = RESEARCH
): void => {
  const dir = cacheDirOf(repository, folder);
  mkdirSync(dir, { recursive: true });
  const payload: QueryCacheFile = { entries, version: CACHE_VERSION };
  writeFileSync(join(dir, "queries.json"), `${JSON.stringify(payload)}\n`);
};
