// Generated from specs/agent/tool-batch-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure safety kernel classifying strictly read-only concurrency-safe @lionlang/agent tools and bounding parallel read-wave prefetch concurrency without altering deterministic journal commit order.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] canPrefetchReadOnlyBatch fails closed whenever pendingCount < 2, any tool is non-read-only, or any mutation is present (proved: true, proof/valid?: true)
 * - [prove] clampToolBatchConcurrency always stays inside [1, 8] (proved: true, proof/valid?: true)
 * - [prove] isReadOnlyParallelTool strictly rejects all mutating, shell, commit, and subagent tools (proved: true, proof/valid?: true)
 * - [prove] isReadOnlyParallelTool accepts core read-only workspace, search, and check tools (proved: true, proof/valid?: true)
 */

/** Returns true iff toolName is a strictly read-only, non-mutating @lionlang/agent tool safe to prefetch concurrently within one reconciliation wave. */
export const isReadOnlyParallelTool = (toolName: string): boolean =>
  (toolName === "read-file") || (toolName === "read-directory") || (toolName === "grep-files") || (toolName === "glob-files") || (toolName === "log-search") || (toolName === "log-read") || (toolName === "memory-query") || (toolName === "lion-check") || (toolName === "board-eval");

/** Clamps parallel read-only tool batch concurrency into [1, 8] and never exceeds pendingCount when pendingCount >= 1. */
export const clampToolBatchConcurrency = (pendingCount: number, maxConcurrency: number): number => {
  const boundedMax = Math.min(8, Math.max(1, maxConcurrency));
  const boundedPending = Math.max(1, pendingCount);
  return Math.min(boundedMax, boundedPending);
};

/** Returns true iff a reconciliation wave has at least 2 pending acts, every pending act is a read-only parallel tool, and zero mutating or non-tool acts are present. */
export const canPrefetchReadOnlyBatch = (pendingCount: number, allToolsReadOnly: boolean, anyMutationPresent: boolean): boolean =>
  (pendingCount >= 2) && allToolsReadOnly && !(anyMutationPresent);
