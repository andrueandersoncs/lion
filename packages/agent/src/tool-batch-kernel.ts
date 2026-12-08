// Generated from specs/agent/tool-batch-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure safety kernel classifying strictly read-only concurrency-safe @lionlang/agent tools and read-only shell-exec inspection commands, and bounding parallel read-wave prefetch concurrency without altering deterministic journal commit order.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] canPrefetchReadOnlyBatch fails closed whenever pendingCount < 2, any tool is non-read-only, or any mutation is present (proved: true, proof/valid?: true)
 * - [prove] clampToolBatchConcurrency always stays inside [1, 8] (proved: true, proof/valid?: true)
 * - [prove] isReadOnlyParallelTool strictly rejects all mutating, shell, commit, and subagent tools (proved: true, proof/valid?: true)
 * - [prove] isReadOnlyParallelTool accepts core read-only workspace, search, and check tools (proved: true, proof/valid?: true)
 * - [prove] isReadOnlyShellCommand rejects pipes, redirects, chaining, subshells, and mutating commands (proved: true, proof/valid?: true)
 * - [prove] isReadOnlyShellCommand accepts strictly read-only git inspection and file stat/search commands (proved: true, proof/valid?: true)
 * - [prove] isReadOnlyParallelAct permits shell-exec only for verified read-only commands and always rejects mutating tools (proved: true, proof/valid?: true)
 */

/** Returns true iff toolName is a strictly read-only, non-mutating @lionlang/agent tool safe to prefetch concurrently within one reconciliation wave. */
export const isReadOnlyParallelTool = (toolName: string): boolean =>
  (toolName === "read-file") || (toolName === "read-directory") || (toolName === "grep-files") || (toolName === "glob-files") || (toolName === "log-search") || (toolName === "log-read") || (toolName === "memory-query") || (toolName === "lion-check") || (toolName === "lion-view") || (toolName === "lion-refs") || (toolName === "lion-find") || (toolName === "lion-holes") || (toolName === "lion-doc") || (toolName === "board-eval");

/** Fail-closed pure classifier returning true iff a single shell command has zero shell metacharacters, pipelines, redirects, command chaining, or mutating flags and begins with a strictly read-only inspection prefix. */
export const isReadOnlyShellCommand = (command: string): boolean => {
  const trimmed = (command).trim();
  const hasUnsafeMeta = (trimmed === "") || (trimmed).includes("|") || (trimmed).includes(">") || (trimmed).includes("<") || (trimmed).includes(";") || (trimmed).includes("&") || (trimmed).includes("`") || (trimmed).includes("$(") || (trimmed).includes("\n") || (trimmed).includes("\r") || (trimmed).includes("\\") || (trimmed).includes(" -i") || (trimmed).includes("--in-place") || (trimmed).includes("-delete") || (trimmed).includes("-exec") || (trimmed).includes("--output");
  const hasReadOnlyPrefix = (trimmed === "git status") || (trimmed).startsWith("git status ") || (trimmed === "git diff") || (trimmed).startsWith("git diff ") || (trimmed === "git log") || (trimmed).startsWith("git log ") || (trimmed === "git show") || (trimmed).startsWith("git show ") || (trimmed === "git rev-parse") || (trimmed).startsWith("git rev-parse ") || (trimmed === "git ls-files") || (trimmed).startsWith("git ls-files ") || (trimmed === "git branch --show-current") || (trimmed === "pwd") || (trimmed === "ls") || (trimmed).startsWith("ls ") || (trimmed).startsWith("wc ") || (trimmed).startsWith("head ") || (trimmed).startsWith("tail ") || (trimmed).startsWith("cat ") || (trimmed).startsWith("rg ") || (trimmed).startsWith("grep ") || (trimmed).startsWith("stat ") || (trimmed).startsWith("file ");
  return !(hasUnsafeMeta) && hasReadOnlyPrefix;
};

/** Returns true iff a proposed tool act is either a strictly read-only built-in tool or a shell-exec act whose command passes isReadOnlyShellCommand. */
export const isReadOnlyParallelAct = (toolName: string, shellCommand: string): boolean =>
  isReadOnlyParallelTool(toolName) || ((toolName === "shell-exec") && isReadOnlyShellCommand(shellCommand));

/** Clamps parallel read-only tool batch concurrency into [1, 8] and never exceeds pendingCount when pendingCount >= 1. */
export const clampToolBatchConcurrency = (pendingCount: number, maxConcurrency: number): number => {
  const boundedMax = Math.min(8, Math.max(1, maxConcurrency));
  const boundedPending = Math.max(1, pendingCount);
  return Math.min(boundedMax, boundedPending);
};

/** Returns true iff a reconciliation wave has at least 2 pending acts, every pending act is a read-only parallel tool, and zero mutating or non-tool acts are present. */
export const canPrefetchReadOnlyBatch = (pendingCount: number, allToolsReadOnly: boolean, anyMutationPresent: boolean): boolean =>
  (pendingCount >= 2) && allToolsReadOnly && !(anyMutationPresent);
