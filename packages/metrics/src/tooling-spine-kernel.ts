// Generated from specs/metrics/tooling-spine-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified decision kernel governing dist-freshness staleness classification, stat-validated RepoScanContext cache hits, and 3-way semantic merge conflict dispatch.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isDistPackageStale always flags missing dist or entry and honors content hash before mtime (proved: true, proof/valid?: true)
 * - [prove] isCacheHitFresh is reflexive and invalidates on any mtime or size change (proved: true, proof/valid?: true)
 * - [prove] classifyThreeWayMergeConflict resolves single-side edits cleanly and routes divergent edits to hook or fail-closed (proved: true, proof/valid?: true)
 */

/** Returns true iff a compiled package needs rebuilding: missing dist or entry is always stale, contentFreshCode 1 (fresh) overrides mtime, contentFreshCode -1 (stale) overrides mtime, and 0 falls back to srcMtimeMs > distMtimeMs. */
export const isDistPackageStale = (hasDist: boolean, hasMissingEntry: boolean, contentFreshCode: number, srcMtimeMs: number, distMtimeMs: number): boolean =>
  (!(hasDist) || hasMissingEntry) || (!(contentFreshCode === 1) && ((contentFreshCode === -1) || (srcMtimeMs > distMtimeMs)));

/** Returns true iff a cached file or AST entry matches the live stat mtimeMs and byte size. */
export const isCacheHitFresh = (cachedMtimeMs: number, currentMtimeMs: number, cachedSize: number, currentSize: number): boolean =>
  (cachedMtimeMs === currentMtimeMs) && (cachedSize === currentSize);

/** Returns deterministic 3-way merge action code: 0 = keep ours (ours==theirs or theirs==base), 1 = keep theirs (ours==base), 2 = try conflict hook, 3 = fail closed. */
export const classifyThreeWayMergeConflict = (oursEqTheirs: boolean, theirsEqBase: boolean, oursEqBase: boolean, hasConflictHook: boolean): number => {
  if (oursEqTheirs || theirsEqBase) {
    return 0;
  }
  if (oursEqBase) {
    return 1;
  }
  if (hasConflictHook) {
    return 2;
  }
  return 3;
};
