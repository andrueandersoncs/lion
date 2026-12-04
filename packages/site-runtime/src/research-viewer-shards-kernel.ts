// Generated from specs/site-runtime/research-viewer-shards-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified sharding decision and filename-safety kernel keeping docs/research.html single-file below threshold while automatically bounding HTML size via per-run JSON shards at nonstop research scale.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldShardResearchCorpus stays inline up to threshold and activates above threshold or when forced (<= 0) (proved: true, proof/valid?: true)
 * - [prove] shardFilenameForRun produces safe JSON filenames and rejects traversal or separators (proved: true, proof/valid?: true)
 * - [prove] selectInlineRunIds bounds inlined run_doc count to at most 1 when sharded while preserving all IDs when unsharded (proved: true, proof/valid?: true)
 */

/** Returns true iff sharded per-run JSON loading should activate (either shardThreshold <= 0 for explicit sharding, or runCount > shardThreshold). */
export const shouldShardResearchCorpus = (runCount: number, shardThreshold: number): boolean =>
  (shardThreshold <= 0) || (runCount > shardThreshold);

/** Returns the safe per-run JSON shard filename (<runId>.json), or empty string if runId is empty or contains path traversal/separators. */
export const shardFilenameForRun = (runId: string): string => {
  const trimmed = (runId).trim();
  if (((trimmed).length === 0) || (trimmed).includes("..") || (trimmed).includes("/") || (trimmed).includes("\\") || (trimmed).includes(" ")) {
    return "";
  }
  return `${trimmed}${".json"}`;
};

/** Returns all run IDs when inline mode is active, or strictly the default run ID (if present) when sharded mode is active so docs/research.html stays O(1) in run count. */
export const selectInlineRunIds = (allRunIds: readonly string[], defaultRunId: string, sharded: boolean): readonly string[] => {
  if (!(sharded)) {
    return allRunIds;
  }
  if ((allRunIds).length === 0) {
    return [];
  }
  if ((allRunIds).includes(defaultRunId)) {
    return [defaultRunId];
  }
  return (allRunIds).slice(0, 1);
};
