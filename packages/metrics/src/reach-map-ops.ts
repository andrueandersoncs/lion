// Generated from specs/metrics/reach-map-ops.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure reach-map target parsing, union-merging, unmapped detection, auto-trace partitioning, and newest-map selection.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { Reached, ReachMap } from "./affected.ts";

export interface MapFileStat {
  readonly mtimeMs: number;
  readonly path: string;
}

export const LEADING_DOT_SLASH = /^\.\//;

export const isCommandTestEntry = (test: string): boolean =>
  test.includes(": ");

export const sortReachedEntries = (tests: readonly Reached[]): Reached[] =>
  ([...(tests)]).sort(((a, b) => {
  if (a.test > b.test) {
    return 1;
  }
  if (a.test < b.test) {
    return -1;
  }
  return 0;
}));

/** Additively unions two reach maps: overlay wins on colliding test keys while preserving all non-overlapping entries from base. */
export const unionReachMaps = (base: ReachMap, overlay: ReachMap, commit: string = overlay.commit): ReachMap => {
  const byTest = new Map<string, Reached>();
  for (const entry of base.tests) {
    byTest.set(entry.test, entry);
  }
  for (const entry of overlay.tests) {
    byTest.set(entry.test, entry);
  }
  return { commit, "tests": sortReachedEntries([...(byTest.values())]) };
};

/** Returns sorted present test files that do not yet have an entry in rawMap. */
export const findUntracedTests = (rawMap: Pick<ReachMap, "tests">, presentTests: readonly string[]): string[] => {
  const mapped = new Set<string>(rawMap.tests.map(((entry) => entry.test)));
  return (([...(new Set<string>(presentTests))]).filter(((test) => !((isCommandTestEntry(test) || mapped.has(test)))))).sort();
};

/** Splits picked checks for affected --run into normal vs toAutoTrace (untraced present vitest test files). */
export const partitionPickedForAutoTrace = (pickedTests: readonly Reached[], mappedTests: ReadonlySet<string>, presentTests: ReadonlySet<string>, enabled: boolean): { readonly normal: readonly Reached[]; readonly toAutoTrace: readonly Reached[]; } => {
  if (!(enabled)) {
    return { "normal": [...(pickedTests)], "toAutoTrace": [] };
  }
  const normal: Reached[] = [];
  const toAutoTrace: Reached[] = [];
  for (const entry of pickedTests) {
    if (!(isCommandTestEntry(entry.test)) && presentTests.has(entry.test) && !(mappedTests.has(entry.test))) {
      toAutoTrace.push(entry);
    } else {
      normal.push(entry);
    }
  }
  return { normal, toAutoTrace };
};

/** Parses a comma-separated --only list of test paths (or unique path suffixes) against known present test files. */
export const parseOnlyTargets = (raw: string, present: readonly string[]): { readonly matched: readonly string[]; readonly unknown: readonly string[]; } => {
  const presentSet = new Set<string>(present);
  const matched = new Set<string>();
  const unknown: string[] = [];
  for (const part of raw.split(",")) {
    {
      const cleaned = (part.trim()).replace(LEADING_DOT_SLASH, "");
      if (cleaned.length === 0) {
        continue;
      }
      if (presentSet.has(cleaned)) {
        {
          matched.add(cleaned);
          continue;
        }
      }
      const suffixMatches = present.filter(((file) => file.endsWith(`/${cleaned}`)));
      if ((suffixMatches.length === 1) && (suffixMatches[0] !== undefined)) {
        matched.add(suffixMatches[0]);
      } else {
        unknown.push(cleaned);
      }
    }
  }
  return { "matched": ([...(matched)]).sort(), unknown };
};

/** Selects the newest reach map between worktree-local out/reach/map.json and shared lion-reach-map.json. */
export const selectNewestMapPath = (local: MapFileStat | undefined, shared: MapFileStat | undefined): { readonly path: string; readonly syncToShared: boolean } | undefined => {
  if ((local === undefined) && (shared === undefined)) {
    return undefined;
  }
  if ((local !== undefined) && (shared === undefined)) {
    return { "path": local.path, "syncToShared": true };
  }
  if ((local === undefined) && (shared !== undefined)) {
    return { "path": shared.path, "syncToShared": false };
  }
  const localStat = local as MapFileStat;
  const sharedStat = shared as MapFileStat;
  return localStat.mtimeMs > sharedStat.mtimeMs ? { "path": localStat.path, "syncToShared": true } : { "path": sharedStat.path, "syncToShared": false };
};

/** Computes known repository files for a persisted reach map: unions commitFiles with every file explicitly traced in raw.tests. */
export const knownFilesForMap = (raw: Pick<ReachMap, "tests">, commitFiles: readonly string[] | undefined): string[] | undefined => {
  if (commitFiles === undefined) {
    return undefined;
  }
  const known = new Set<string>(commitFiles);
  for (const entry of raw.tests) {
    {
      if (!(isCommandTestEntry(entry.test))) {
        known.add(entry.test);
      }
      for (const file of entry.reaches) {
        known.add(file);
      }
    }
  }
  return ([...(known)]).sort();
};
