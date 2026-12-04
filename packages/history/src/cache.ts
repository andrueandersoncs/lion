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
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  discoverDistBuiltPackages as discoverDistBuiltPackagesImpl,
  distFreshnessDigest as distFreshnessDigestImpl,
  findStaleBuiltPackages as findStaleBuiltPackagesImpl,
} from "./dist-freshness.ts";
import { localDay, ownEnvironment } from "./git.ts";
import type { Pages } from "./pages.ts";
import type { Probe, Said } from "./probes.ts";
import {
  extractStaticRepoCalls,
  globBaseDir,
  REPO_PATH_OPS,
  resolveLocalTsClosure,
} from "./repo.ts";

const RESEARCH = "history/research";

const CACHE_VERSION = 4;
const SKIPPED_DIRS = new Set([".cache", ".claude", ".git", "node_modules"]);
const CORE_SRC = "packages/core/src";
const CORE_DIST = "packages/core/dist";
const CLI_DIST = "packages/cli/dist";
const HISTORY_SRC = "packages/history/src";
const RUNTIME_INPUTS = [CORE_SRC, CORE_DIST, CLI_DIST] as const;
const QUERY_CODE_INPUTS = [CORE_SRC, CORE_DIST, HISTORY_SRC] as const;
const HAS_GLOB = /[*?]/;
const HISTORY_GENERATED_PAGES = new Set([
  "CHANGELOG.md",
  "DECISIONS.md",
  "docs/changelog.html",
]);

/**
 * Dynamically discovers every workspace package under `packages/` whose
 * `package.json` declares a `scripts.build` producing a `dist/` output.
 */
export const discoverDistBuiltPackages = discoverDistBuiltPackagesImpl;

/**
 * Returns sorted names of `dist/`-producing workspace packages whose `dist/` is
 * missing/empty or older than any non-test file under `src/` or `package.json`.
 */
export const findStaleBuiltPackages = findStaleBuiltPackagesImpl;

/**
 * Fast SHA-256 digest of file counts and latest mtimes across all compiled
 * workspace `dist/` directories so `historyFingerprint` invalidates across
 * rebuilds and branch switches.
 */
export const distFreshnessDigest = distFreshnessDigestImpl;

/** True when caching is explicitly disabled via `LION_HISTORY_NO_CACHE=1`. */
export const isHistoryCacheDisabled = (): boolean =>
  process.env.LION_HISTORY_NO_CACHE === "1";

const CACHE_READ_OPS: ReadonlySet<string> = new Set(
  REPO_PATH_OPS.filter((op) => op !== "repo/run")
);

/**
 * Extracts the static repository paths a probe program reads, always including
 * `@lionlang/core` source + compiled `dist`, `@lionlang/cli` `dist`, and every
 * `dist`-producing workspace package discovered under `repository` so
 * post-merge rebuilds invalidate cached probes automatically. Returns
 * `undefined` when the probe calls `repo/run` or passes a dynamic / lexically
 * bound variable path so callers run it fresh without caching.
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
  for (const call of extractStaticRepoCalls(program)) {
    if (call.op === "repo/run" || call.arg === undefined) {
      return undefined;
    }
    if (CACHE_READ_OPS.has(call.op)) {
      paths.add(call.arg);
      if (
        repository !== undefined &&
        (call.op === "repo/read-closure" || call.op === "repo/exports")
      ) {
        for (const dep of resolveLocalTsClosure(repository, call.arg)) {
          paths.add(dep);
        }
      }
    }
  }
  return [...paths].sort();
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

const SHARED_CACHE_SUBDIR = "lion-history-cache";

const cacheDirOf = (repository: string, folder: string = RESEARCH) =>
  join(repository, folder, ".cache");

/**
 * Resolves the shared cross-worktree history cache directory under git's common
 * dir (`<git-common-dir>/lion-history-cache`), strictly when using the default
 * `history/research` folder inside a git repository so isolated test folders
 * never touch shared repository caches.
 */
export const sharedHistoryCacheDir = (
  repository: string,
  folder: string = RESEARCH
): string | undefined => {
  if (folder !== RESEARCH) {
    return undefined;
  }
  const common = runGit(repository, ["rev-parse", "--git-common-dir"])?.trim();
  if (!common) {
    return undefined;
  }
  const resolved = resolve(repository, common);
  const canonical = existsSync(resolved) ? realpathSync(resolved) : resolved;
  return join(canonical, SHARED_CACHE_SUBDIR);
};

const writeFileAtomic = (file: string, content: string): void => {
  const dir = resolve(file, "..");
  mkdirSync(dir, { recursive: true });
  const tmp = `${file}.tmp.${process.pid}.${randomBytes(6).toString("hex")}`;
  try {
    writeFileSync(tmp, content);
    renameSync(tmp, file);
  } catch (error) {
    try {
      if (existsSync(tmp)) {
        unlinkSync(tmp);
      }
    } catch {
      // ignore cleanup error
    }
    throw error;
  }
};

const readProbeCacheFile = (file: string): Record<string, CachedProbeEntry> => {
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

export const readProbeCache = (
  repository: string,
  folder: string = RESEARCH
): Record<string, CachedProbeEntry> => {
  const local = readProbeCacheFile(
    join(cacheDirOf(repository, folder), "probes.json")
  );
  const sharedDir = sharedHistoryCacheDir(repository, folder);
  if (sharedDir === undefined) {
    return local;
  }
  const shared = readProbeCacheFile(join(sharedDir, "probes.json"));
  return { ...shared, ...local };
};

export const writeProbeCache = (
  repository: string,
  entries: Record<string, CachedProbeEntry>,
  folder: string = RESEARCH
): void => {
  const localFile = join(cacheDirOf(repository, folder), "probes.json");
  const payload: ProbeCacheFile = { entries, version: CACHE_VERSION };
  writeFileAtomic(localFile, `${JSON.stringify(payload)}\n`);
  const sharedDir = sharedHistoryCacheDir(repository, folder);
  if (sharedDir !== undefined) {
    try {
      const sharedFile = join(sharedDir, "probes.json");
      const merged: ProbeCacheFile = {
        entries: { ...readProbeCacheFile(sharedFile), ...entries },
        version: CACHE_VERSION,
      };
      writeFileAtomic(sharedFile, `${JSON.stringify(merged)}\n`);
    } catch {
      // Best-effort shared cache sync; local cache already persisted.
    }
  }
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
  folder: string = RESEARCH,
  now: Date = new Date()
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
  hash.update(`WORKING_TREE_DAY=${localDay(now)}\n`);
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

const readReportCacheFile = (file: string): CachedHistoryReport | undefined => {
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

export const readReportCache = (
  repository: string,
  folder: string = RESEARCH
): CachedHistoryReport | undefined => {
  const local = readReportCacheFile(
    join(cacheDirOf(repository, folder), "report.json")
  );
  if (local !== undefined) {
    return local;
  }
  const sharedDir = sharedHistoryCacheDir(repository, folder);
  return sharedDir === undefined
    ? undefined
    : readReportCacheFile(join(sharedDir, "report.json"));
};

export const writeReportCache = (
  repository: string,
  entry: Omit<CachedHistoryReport, "version">,
  folder: string = RESEARCH
): void => {
  const payload: CachedHistoryReport = { ...entry, version: CACHE_VERSION };
  const serialized = `${JSON.stringify(payload)}\n`;
  writeFileAtomic(
    join(cacheDirOf(repository, folder), "report.json"),
    serialized
  );
  const sharedDir = sharedHistoryCacheDir(repository, folder);
  if (sharedDir !== undefined) {
    try {
      writeFileAtomic(join(sharedDir, "report.json"), serialized);
    } catch {
      // Best-effort shared cache sync.
    }
  }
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

const readQueryCacheFile = (file: string): Record<string, CachedQueryEntry> => {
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

export const readQueryCache = (
  repository: string,
  folder: string = RESEARCH
): Record<string, CachedQueryEntry> => {
  const local = readQueryCacheFile(
    join(cacheDirOf(repository, folder), "queries.json")
  );
  const sharedDir = sharedHistoryCacheDir(repository, folder);
  if (sharedDir === undefined) {
    return local;
  }
  return {
    ...readQueryCacheFile(join(sharedDir, "queries.json")),
    ...local,
  };
};

export const writeQueryCache = (
  repository: string,
  entries: Record<string, CachedQueryEntry>,
  folder: string = RESEARCH
): void => {
  const payload: QueryCacheFile = { entries, version: CACHE_VERSION };
  writeFileAtomic(
    join(cacheDirOf(repository, folder), "queries.json"),
    `${JSON.stringify(payload)}\n`
  );
  const sharedDir = sharedHistoryCacheDir(repository, folder);
  if (sharedDir !== undefined) {
    try {
      const sharedFile = join(sharedDir, "queries.json");
      const merged: QueryCacheFile = {
        entries: { ...readQueryCacheFile(sharedFile), ...entries },
        version: CACHE_VERSION,
      };
      writeFileAtomic(sharedFile, `${JSON.stringify(merged)}\n`);
    } catch {
      // Best-effort shared cache sync.
    }
  }
};
