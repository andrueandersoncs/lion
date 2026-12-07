// Generated from specs/metrics/affected-test-cache-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure eligibility, reuse, skip, bounded-eviction, and scoped package data-file classification predicates for per-test content-addressed closure caching in `affected`.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] noCache, shell commands, and zero-reach entries are never eligible for closure caching (proved: true, proof/valid?: true)
 * - [prove] unscoped repository-wide tests are never eligible for closure caching (proved: true, proof/valid?: true)
 * - [prove] shouldReuseCachedTestPass requires eligibility, positive digest length, and a cached pass (proved: true, proof/valid?: true)
 * - [prove] uncachedTestCount is always non-negative and conserves totalCount when cachedCount <= totalCount (proved: true, proof/valid?: true)
 * - [prove] shouldSkipVitestSpawn holds iff totalFiles > 0 and cachedFiles >= totalFiles (proved: true, proof/valid?: true)
 * - [prove] evictionSliceStart bounds surviving entries to maxEntries whenever maxEntries > 0 and entryCount >= 0 (proved: true, proof/valid?: true)
 * - [prove] isScopedPackageDataFile accepts only non-config JSON or Lion data files inside workspace packages (proved: true, proof/valid?: true)
 */

/** Returns true iff a test entry is eligible for per-test closure caching: caching is enabled, it is not a shell command, it has at least one traced reach entry, and any repository-wide test declares explicit scopes. */
export const isTestEligibleForClosureCache = (isShellCmd: boolean, isRepositoryWide: boolean, scopeCount: number, reachesCount: number, isNoCache: boolean): boolean =>
  !(isNoCache) && !(isShellCmd) && (reachesCount > 0) && (!(isRepositoryWide) || (scopeCount > 0));

/** Returns true iff an eligible test has a non-empty closure digest matching a recorded passing entry in the shared closure cache. */
export const shouldReuseCachedTestPass = (eligible: boolean, digestLen: number, hasCachedPass: boolean): boolean =>
  eligible && (digestLen > 0) && hasCachedPass;

/** Returns the non-negative count of remaining uncached tests given totalCount and cachedCount. */
export const uncachedTestCount = (totalCount: number, cachedCount: number): number =>
  totalCount > cachedCount ? (totalCount - cachedCount) : 0;

/** Returns true iff at least one test file was planned and zero uncached test files remain, allowing Vitest process startup to be skipped entirely. */
export const shouldSkipVitestSpawn = (totalFiles: number, cachedFiles: number): boolean =>
  (totalFiles > 0) && (uncachedTestCount(totalFiles, cachedFiles) === 0);

/** Returns the non-negative slice start index that bounds a recency-ordered cache array to at most maxEntries entries when maxEntries > 0. */
export const evictionSliceStart = (entryCount: number, maxEntries: number): number =>
  (maxEntries > 0) && (entryCount > maxEntries) ? (entryCount - maxEntries) : 0;

/** Returns true iff a newly added file lives under a mapped workspace package, is a .json or .lion.json data file, and is not a package/compiler config JSON file. */
export const isScopedPackageDataFile = (isUnderPackage: boolean, isJsonOrLion: boolean, isConfigJson: boolean): boolean =>
  isUnderPackage && isJsonOrLion && !(isConfigJson);
