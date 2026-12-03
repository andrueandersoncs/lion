// Generated from specs/metrics/reach-map-merge-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified decision kernel governing cross-worktree reach-map preservation, pruning, and local-vs-shared merge precedence.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] additive cross-worktree merge (pruneMissing=false) never drops any existing entry (proved: true, proof/valid?: true)
 * - [prove] command entries and locally present tests are always preserved regardless of pruneMissing (proved: true, proof/valid?: true)
 * - [prove] preserveCommit incremental refreshes never prune missing entries and newer local map wins on collision (proved: true, proof/valid?: true)
 */

/** Returns true iff an existing reach-map entry should be retained during a merge: command entries and locally present tests are always kept, and missing non-command entries are kept whenever pruneMissing is false (cross-worktree additive sync). */
export const shouldPreserveReachEntry = (isCommand: boolean, isPresentLocally: boolean, pruneMissing: boolean): boolean =>
  isCommand || isPresentLocally || !(pruneMissing);

/** Returns true iff a reach-map refresh should prune entries absent from the current worktree: incremental preserveCommit refreshes never prune sibling worktrees' entries. */
export const shouldPruneOnRefresh = (preserveCommit: boolean, explicitPrune: boolean): boolean =>
  !(preserveCommit) && explicitPrune;

/** Returns which reach map takes precedence on colliding test keys when union-merging local and shared maps: local wins strictly when newer, otherwise shared wins. */
export const mergeOrderForMaps = (localMtimeMs: number, sharedMtimeMs: number): "local-wins" | "shared-wins" =>
  localMtimeMs > sharedMtimeMs ? "local-wins" : "shared-wins";
