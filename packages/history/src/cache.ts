// Generated from specs/history/cache.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Content-addressed caches for `packages/history`: 1. Per-probe observation cache (`probes.json`): hashes each probe's AST plus every repository path it statically reads (`repo/read`, `repo/json`, `repo/files`, and `packages/core/src`). Probes that invoke `repo/run` or compute dynamic paths return `undefined` and always run fresh. 2. Full history report/page cache (`report.json`): hashes git `HEAD`, `MERGE_HEAD`, tags, staged renames under `history/`, and every dirty or untracked file in the working tree (excluding the generated history pages and `.cache/`). On cache hit, `history check` still compares cached pages against disk so hand-edited outputs are always caught. Set `LION_HISTORY_NO_CACHE=1` to bypass both caches.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { discoverDistBuiltPackages as discoverDistBuiltPackagesImpl, distFreshnessDigest as distFreshnessDigestImpl, findStaleBuiltPackages as findStaleBuiltPackagesImpl } from "./dist-freshness.ts";
import { localDay, ownEnvironment } from "./git.ts";
import type { Pages } from "./pages.ts";
import type { Probe, Said } from "./probes.ts";
import { extractStaticRepoCalls, globBaseDir, REPO_PATH_OPS, resolveLocalTsClosure } from "./repo.ts";

export interface CachedProbeEntry {
  readonly fingerprint: string;
  readonly is: string;
  readonly line: string;
  readonly says: Said | undefined;
}

export interface CachedHistoryReport {
  readonly checkText: string;
  readonly fingerprint: string;
  readonly ok: boolean;
  readonly pages: Pages;
  readonly version: number;
  readonly writeText: string;
}

interface ReportCacheFile {
  readonly entries: Record<string, CachedHistoryReport>;
  readonly latest?: string;
  readonly version: number;
}

export interface CachedQueryEntry {
  readonly fingerprint: string;
  readonly value: unknown;
}

const RESEARCH = "history/research";

const CACHE_VERSION = 6;

export const MAX_REPORT_CACHE_ENTRIES = 16;

const SKIPPED_DIRS = new Set([".cache", ".claude", ".git", "node_modules"]);

const CORE_SRC = "packages/core/src";

const CORE_DIST = "packages/core/dist";

const HISTORY_SRC = "packages/history/src";

const RUNTIME_INPUTS = [CORE_SRC, CORE_DIST] as const;

const QUERY_CODE_INPUTS = [CORE_SRC, CORE_DIST, HISTORY_SRC] as const;

const HAS_GLOB = /[*?]/;

const HISTORY_GENERATED_PAGES = new Set(["CHANGELOG.md", "DECISIONS.md", "docs/changelog.html"]);

export const discoverDistBuiltPackages = discoverDistBuiltPackagesImpl;

export const findStaleBuiltPackages = findStaleBuiltPackagesImpl;

export const distFreshnessDigest = distFreshnessDigestImpl;

const CACHE_READ_OPS: ReadonlySet<string> = new Set(REPO_PATH_OPS.filter(((op) => op !== "repo/run")));

const SHARED_CACHE_SUBDIR = "lion-history-cache";

export const isHistoryCacheDisabled = (): boolean =>
  process.env.LION_HISTORY_NO_CACHE === "1";

export const probeInputPaths = (program: unknown, repository?: string, builtPackages?: readonly string[]): readonly string[] | undefined => {
  const paths = new Set<string>(RUNTIME_INPUTS);
  for (const call of extractStaticRepoCalls(program)) {
    {
      if ((call.op === "repo/run") || (call.arg === undefined)) {
        {
          return undefined;
        }
      }
      if (CACHE_READ_OPS.has(call.op)) {
        {
          paths.add(call.arg);
          if ((repository !== undefined) && ((call.op === "repo/read-closure") || (call.op === "repo/exports"))) {
            {
              for (const dep of resolveLocalTsClosure(repository, call.arg)) {
                {
                  paths.add(dep);
                }
              }
            }
          }
        }
      }
    }
  }
  if (repository !== undefined) {
    {
      const builtPkgs = new Set<string>((builtPackages !== undefined ? builtPackages : discoverDistBuiltPackages(repository)));
      for (const pkg of extractReferencedWorkspacePackages([...(paths)])) {
        {
          if (builtPkgs.has(pkg)) {
            {
              paths.add(`packages/${pkg}/dist`);
            }
          }
        }
      }
    }
  }
  return ([...(paths)]).sort();
};

/** Extracts the sorted workspace package names referenced by a probe's static repository paths so dist/ hashing is scoped strictly to packages the probe reads. */
export const extractReferencedWorkspacePackages = (inputPaths: readonly string[]): readonly string[] => {
  const pkgs = new Set<string>();
  for (const p of inputPaths) {
    {
      const norm = p.replace(/^\.\//, "");
      if (norm.startsWith("packages/")) {
        {
          const seg = (norm.split("/"))[1];
          if (seg && (seg !== "*")) {
            {
              pkgs.add(seg);
            }
          }
        }
      }
      if (norm.startsWith("specs/")) {
        {
          const parts = norm.split("/");
          if (parts.length >= 3) {
            {
              const seg = parts[1];
              if (seg && (seg !== "*")) {
                {
                  pkgs.add(seg);
                }
              }
            }
          }
        }
      }
      if (norm.startsWith("docs/") || norm.startsWith("docs-model/")) {
        {
          pkgs.add("site-runtime");
        }
      }
    }
  }
  return ([...(pkgs)]).sort();
};

export const shouldCacheProbeObservation = (observation: {
  readonly is: string;
  readonly says: Said | undefined;
}): boolean =>
  (observation.is !== "error") && (observation.says !== undefined);

const walkFilesSorted = (dir: string): string[] => {
  const out = [] as string[];
  const entries = (readdirSync(dir, { "withFileTypes": true })).sort(((a, b) => a.name < b.name ? -1 : Number((a.name > b.name))));
  for (const entry of entries) {
    {
      if (SKIPPED_DIRS.has(entry.name)) {
        {
          continue;
        }
      }
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        {
          out.push(...(walkFilesSorted(full)));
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

export const hashRepositoryPath = (repository: string, relPath: string, memo: Map<string, string>): string => {
  const normalized = HAS_GLOB.test(relPath) ? globBaseDir(relPath) : relPath;
  const cached = memo.get(normalized);
  if (cached !== undefined) {
    {
      return cached;
    }
  }
  const full = resolve(repository, normalized);
  const rel = relative(repository, full);
  if ((rel.startsWith("..") || isAbsolute(rel)) || !(existsSync(full))) {
    {
      memo.set(normalized, "missing");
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
      for (const file of walkFilesSorted(full)) {
        {
          hash.update(((relative(repository, file)).split(sep)).join("/"));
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
  memo.set(normalized, digest);
  return digest;
};

export const probeFingerprint = (repository: string, probe: Probe, memo: Map<string, string>): string | undefined => {
  const builtKey = "__lion_built_packages__";
  const cachedBuilt = memo.get(builtKey);
  const builtList = cachedBuilt !== undefined ? (cachedBuilt.length === 0 ? [] : cachedBuilt.split(",")) : (() => {
  const foundBuilt = discoverDistBuiltPackages(repository);
  memo.set(builtKey, foundBuilt.join(","));
  return foundBuilt;
})();
  const paths = probeInputPaths(probe.program, repository, builtList);
  if (paths === undefined) {
    {
      return undefined;
    }
  }
  const hash = createHash("sha256");
  hash.update(`v${CACHE_VERSION}\u0000`);
  hash.update(JSON.stringify(probe));
  hash.update("\u0000");
  for (const path of paths) {
    {
      hash.update(path);
      hash.update("=");
      hash.update(hashRepositoryPath(repository, path, memo));
      hash.update("\n");
    }
  }
  return hash.digest("hex");
};

const cacheDirOf = (repository: string, folder: string = RESEARCH) =>
  join(repository, folder, ".cache");

export const sharedHistoryCacheDir = (repository: string, folder: string = RESEARCH): string | undefined => {
  if (folder !== RESEARCH) {
    {
      return undefined;
    }
  }
  const common = (runGit(repository, ["rev-parse", "--git-common-dir"]))?.trim();
  if (!(common)) {
    {
      return undefined;
    }
  }
  const resolved = resolve(repository, common);
  const canonical = existsSync(resolved) ? realpathSync(resolved) : resolved;
  return join(canonical, SHARED_CACHE_SUBDIR);
};

export const writeHistoryFileAtomic = (file: string, content: string): void => {
  const dir = resolve(file, "..");
  mkdirSync(dir, { "recursive": true });
  const tmp = `${file}.tmp.${process.pid}.${(randomBytes(6)).toString("hex")}`;
  try {
    {
      writeFileSync(tmp, content);
      renameSync(tmp, file);
    }
  } catch (error) {
    {
      try {
        {
          if (existsSync(tmp)) {
            {
              unlinkSync(tmp);
            }
          }
        }
      } catch (_err) {
        {

        }
      }
      throw error;
    }
  }
};

const readVersionedEntryCacheFile = <T>(file: string): Record<string, T> => {
  if (!(existsSync(file))) {
    return {  };
  }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { readonly entries?: Record<string, T>; readonly version?: number };
    return (parsed.version === CACHE_VERSION) && ((typeof parsed.entries) === "object") && (parsed.entries !== null) ? (parsed.entries as Record<string, T>) : {  };
  } catch (_err) {
    return {  };
  }
};

const readVersionedEntryCache = <T>(repository: string, fileName: string, folder: string = RESEARCH): Record<string, T> => {
  const local = readVersionedEntryCacheFile<T>(join(cacheDirOf(repository, folder), fileName));
  const sharedDir = sharedHistoryCacheDir(repository, folder);
  if (sharedDir === undefined) {
    return local;
  }
  const shared = readVersionedEntryCacheFile<T>(join(sharedDir, fileName));
  return { ...(shared), ...(local) };
};

const writeVersionedEntryCache = <T>(repository: string, fileName: string, entries: Record<string, T>, folder: string = RESEARCH): void => {
  const localFile = join(cacheDirOf(repository, folder), fileName);
  const payload = { entries, "version": CACHE_VERSION };
  writeHistoryFileAtomic(localFile, `${JSON.stringify(payload)}\n`);
  const sharedDir = sharedHistoryCacheDir(repository, folder);
  if (sharedDir !== undefined) {
    try {
      const sharedFile = join(sharedDir, fileName);
      const merged = { "entries": { ...(readVersionedEntryCacheFile<T>(sharedFile)), ...(entries) }, "version": CACHE_VERSION };
      writeHistoryFileAtomic(sharedFile, `${JSON.stringify(merged)}\n`);
    } catch (_err) {
      {

      }
    }
  }
};

export const readProbeCache = (repository: string, folder: string = RESEARCH): Record<string, CachedProbeEntry> =>
  readVersionedEntryCache<CachedProbeEntry>(repository, "probes.json", folder);

export const writeProbeCache = (repository: string, entries: Record<string, CachedProbeEntry>, folder: string = RESEARCH): void =>
  writeVersionedEntryCache(repository, "probes.json", entries, folder);

const runGit = (repository: string, args: readonly string[]): string | undefined => {
  try {
    {
      return execFileSync("git", ["-c", "core.quotePath=false", ...(args)], { "cwd": repository, "encoding": "utf8", "env": ownEnvironment(), "maxBuffer": ((64 * 1024) * 1024), "stdio": ["ignore", "pipe", "pipe"] });
    }
  } catch (_err) {
    {
      return undefined;
    }
  }
};

const isIgnoredForHistoryKey = (path: string, folder: string): boolean =>
  ((((((HISTORY_GENERATED_PAGES.has(path) || path.startsWith(`${folder}/.cache/`)) || path.startsWith(`${folder}/sources/`)) || (path === `${folder}/model.json`)) || (path === `${folder}/notes/20-runs.json`)) || (((path.startsWith(`${folder}/steps/`) && path.endsWith(".json")) && !(path.endsWith(".src.json"))) || (path.startsWith(`${folder}/`) && path.includes(".tmp.")))) || path.startsWith("out/")) || path.startsWith("dist/");

const dirtyPathsFromPorcelain = (raw: string): string[] => {
  const paths = new Set<string>();
  const records = raw.split("\u0000");
  for (let i = 0; i < records.length; i += 1) {
    {
      const rec = records[i] ?? "";
      if (rec.length < 4) {
        {
          continue;
        }
      }
      const xy = rec.slice(0, 2);
      const first = rec.slice(3);
      if (first.length > 0) {
        {
          paths.add(first);
        }
      }
      if (xy.includes("R") || xy.includes("C")) {
        {
          const second = records[(i + 1)];
          if ((second !== undefined) && (second.length > 0)) {
            {
              paths.add(second);
            }
          }
          i += 1;
        }
      }
    }
  }
  return ([...(paths)]).sort();
};

export const filterStagedHistoryRenames = (rawDiff: string): string =>
  (((rawDiff.split("\n")).filter(((line) => line.startsWith("R")))).sort()).join("\n");

export const historyFingerprint = (repository: string, folder: string = RESEARCH, now: Date = new Date()): string | undefined => {
  const head = runGit(repository, ["rev-parse", "--verify", "-q", "HEAD"]);
  if (head === undefined) {
    {
      return undefined;
    }
  }
  const mergeHead = runGit(repository, ["rev-parse", "--verify", "-q", "MERGE_HEAD"]) ?? "";
  const tags = runGit(repository, ["for-each-ref", "--format=%(refname:short)%09%(objectname)%09%(*objectname)", "refs/tags"]) ?? "";
  const stagedHistoryRenames = filterStagedHistoryRenames((runGit(repository, ["diff", "--cached", "-M100%", "--diff-filter=R", "--name-status", "HEAD", "--", "history/"]) ?? ""));
  const status = runGit(repository, ["status", "--porcelain=v1", "--untracked-files=all", "-z"]);
  if (status === undefined) {
    {
      return undefined;
    }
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
    {
      if (isIgnoredForHistoryKey(rel, folder)) {
        {
          continue;
        }
      }
      const full = join(repository, rel);
      hash.update(`FILE=${rel}\u0000`);
      if (existsSync(full) && (statSync(full)).isFile()) {
        {
          hash.update(readFileSync(full));
        }
      } else {
        {
          hash.update("<absent>");
        }
      }
      hash.update("\u0000");
    }
  }
  return hash.digest("hex");
};

const readReportCacheFile = (file: string): ReportCacheFile | undefined => {
  if (!(existsSync(file))) {
    {
      return undefined;
    }
  }
  try {
    {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as ReportCacheFile;
      if (((parsed.version === CACHE_VERSION) && ((typeof parsed.entries) === "object")) && (parsed.entries !== null)) {
        {
          return parsed;
        }
      }
      return undefined;
    }
  } catch (_err) {
    {
      return undefined;
    }
  }
};

const isValidCachedHistoryReport = (entry: CachedHistoryReport | undefined): boolean =>
  (((entry !== undefined) && (entry.version === CACHE_VERSION)) && ((typeof entry.fingerprint) === "string")) && (((typeof entry.pages) === "object") && (entry.pages !== null));

const mergeReportCacheEntries = (existing: Record<string, CachedHistoryReport>, next: CachedHistoryReport): Record<string, CachedHistoryReport> => {
  const merged = {  } as Record<string, CachedHistoryReport>;
  const keys = (Object.keys(existing)).filter(((k) => k !== next.fingerprint));
  keys.push(next.fingerprint);
  const start = keys.length > MAX_REPORT_CACHE_ENTRIES ? (keys.length - MAX_REPORT_CACHE_ENTRIES) : 0;
  for (const key of keys.slice(start)) {
    {
      const item = key === next.fingerprint ? next : existing[key];
      if (isValidCachedHistoryReport(item)) {
        {
          merged[key] = item as CachedHistoryReport;
        }
      }
    }
  }
  return merged;
};

export const readReportCache = (repository: string, folder: string = RESEARCH, fingerprint?: string): CachedHistoryReport | undefined => {
  const local = readReportCacheFile(join(cacheDirOf(repository, folder), "report.json"));
  const sharedDir = sharedHistoryCacheDir(repository, folder);
  const shared = sharedDir === undefined ? undefined : readReportCacheFile(join(sharedDir, "report.json"));
  if (fingerprint !== undefined) {
    {
      const localHit = local === undefined ? undefined : local.entries[fingerprint];
      if (isValidCachedHistoryReport(localHit) && (localHit?.fingerprint === fingerprint)) {
        {
          return localHit;
        }
      }
      const sharedHit = shared === undefined ? undefined : shared.entries[fingerprint];
      if (isValidCachedHistoryReport(sharedHit) && (sharedHit?.fingerprint === fingerprint)) {
        {
          return sharedHit;
        }
      }
      return undefined;
    }
  }
  const localLatest = (local !== undefined) && (local.latest !== undefined) ? local.entries[local.latest] : undefined;
  if (isValidCachedHistoryReport(localLatest)) {
    {
      return localLatest;
    }
  }
  const sharedLatest = (shared !== undefined) && (shared.latest !== undefined) ? shared.entries[shared.latest] : undefined;
  return isValidCachedHistoryReport(sharedLatest) ? sharedLatest : undefined;
};

export const writeReportCache = (repository: string, entry: Omit<CachedHistoryReport, "version">, folder: string = RESEARCH): void => {
  const payload = { ...(entry), "version": CACHE_VERSION };
  const localFile = join(cacheDirOf(repository, folder), "report.json");
  const localExisting = (readReportCacheFile(localFile))?.entries ?? {  };
  const localPayload = { "entries": mergeReportCacheEntries(localExisting, payload), "latest": payload.fingerprint, "version": CACHE_VERSION };
  writeHistoryFileAtomic(localFile, `${JSON.stringify(localPayload)}\n`);
  const sharedDir = sharedHistoryCacheDir(repository, folder);
  if (sharedDir !== undefined) {
    {
      try {
        {
          const sharedFile = join(sharedDir, "report.json");
          const sharedExisting = (readReportCacheFile(sharedFile))?.entries ?? {  };
          const sharedPayload = { "entries": mergeReportCacheEntries(sharedExisting, payload), "latest": payload.fingerprint, "version": CACHE_VERSION };
          writeHistoryFileAtomic(sharedFile, `${JSON.stringify(sharedPayload)}\n`);
        }
      } catch (_err) {
        {

        }
      }
    }
  }
};

export const checkCachedPages = (repository: string, pages: Pages): readonly string[] =>
  ((Object.entries(pages)).filter(((__p0) => {
  const name = __p0[0];
  const expected = __p0[1];
  const file = join(repository, name);
  return !(existsSync(file)) || (readFileSync(file, "utf8") !== expected);
}))).map(((__p0) => {
  const name = __p0[0];
  return name;
}));

export const historyQueryFingerprint = (repository: string, query: unknown, folder: string = RESEARCH): string | undefined => {
  const base = historyFingerprint(repository, folder);
  if (base === undefined) {
    {
      return undefined;
    }
  }
  const memo = new Map<string, string>();
  const hash = createHash("sha256");
  hash.update(`v${CACHE_VERSION}\n`);
  hash.update(`BASE=${base}\n`);
  for (const rel of QUERY_CODE_INPUTS) {
    {
      hash.update(`${rel}=${hashRepositoryPath(repository, rel, memo)}\n`);
    }
  }
  hash.update(`QUERY=${JSON.stringify(query)}\n`);
  return hash.digest("hex");
};

export const readQueryCache = (repository: string, folder: string = RESEARCH): Record<string, CachedQueryEntry> =>
  readVersionedEntryCache<CachedQueryEntry>(repository, "queries.json", folder);

export const writeQueryCache = (repository: string, entries: Record<string, CachedQueryEntry>, folder: string = RESEARCH): void =>
  writeVersionedEntryCache(repository, "queries.json", entries, folder);
