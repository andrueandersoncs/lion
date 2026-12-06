// Generated from specs/cli/hook-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified multi-host agent hook kernel for @lionlang/cli: event/host budgets (<10ms PreToolUse, <=4000-char Codex, <=2000-token start context), Antigravity PreInvocation spooling and executionNum>0 stop_hook_active derivation, fail-closed SubagentStop exit-2 refusal, once-per-session deduplication, deterministic truncation, and ownership-safe Lion hook command matching.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] advisory events (SessionStart, PreInvocation, PreToolUse, PostToolUse, Stop) never return exit code 2 regardless of failure or stopHookActive (proved: true, proof/valid?: true)
 * - [prove] SubagentStop with enforcing failure and stopHookActive=false always refuses with exit code 2 across every host (proved: true, proof/valid?: true)
 * - [prove] stopHookActive=true always clears SubagentStop refusal (exit code 0 and non-refuse outcome) across all hosts (proved: true, proof/valid?: true)
 * - [prove] Antigravity executionNum > 0 always derives stopHookActive=true even when stopHookActiveFlag is false (proved: true, proof/valid?: true)
 * - [prove] Antigravity PreToolUse and PostToolUse with context always spool rather than emitting inline context (proved: true, proof/valid?: true)
 * - [prove] effectiveContextCharLimit never exceeds 4000 on Codex or 9500 on Claude/Antigravity and respects 2000-token cap (proved: true, proof/valid?: true)
 * - [prove] PreToolUse deadline is <= 10ms and all other events stay strictly below 60s host timeout (proved: true, proof/valid?: true)
 * - [prove] isOwnLionHookCommand matches Lion hook invocations across hosts (including worktree-safe sh launchers) and never matches user formatters or third-party hooks (proved: true, proof/valid?: true)
 */

export type HookHost = "claude" | "codex" | "antigravity";

export type HookEvent = "SessionStart" | "PreInvocation" | "PreToolUse" | "PostToolUse" | "Stop" | "SubagentStop";

export type HookOutcome = "allow" | "advised" | "spooled" | "refuse";

export const HOOK_PRE_TOOL_USE_BUDGET_MS: number = 10;

export const HOOK_DEFAULT_DEADLINE_MS: number = 50_000;

export const HOOK_HOST_TIMEOUT_SECONDS: number = 60;

export const HOOK_CLAUDE_CONTEXT_CHAR_LIMIT: number = 9500;

export const HOOK_CODEX_CONTEXT_CHAR_LIMIT: number = 4000;

export const HOOK_ANTIGRAVITY_CONTEXT_CHAR_LIMIT: number = 9500;

export const HOOK_START_CONTEXT_TOKEN_CAP: number = 2000;

export const HOOK_CHARS_PER_TOKEN: number = 4;

/** Returns true iff a host identifier is one of claude, codex, or antigravity. */
export const isValidHookHost = (host: string): boolean =>
  (host === "claude") || (host === "codex") || (host === "antigravity");

/** Returns true iff an event name is a supported Lion multi-host lifecycle event. */
export const isValidHookEvent = (event: string): boolean =>
  (event === "SessionStart") || (event === "PreInvocation") || (event === "PreToolUse") || (event === "PostToolUse") || (event === "Stop") || (event === "SubagentStop");

const RAW_HOST_CONTEXT_CHAR_LIMIT_TABLE: Readonly<Record<string, number>> = {
  "antigravity": 9500,
  "codex": 4000,
};

/** Returns the host-specific raw character ceiling (Codex 4000 to avoid 2500-token spill, Claude and Antigravity 9500 strictly below Claude's 10000 cap). */
export const rawHostContextCharLimit = (host: HookHost): number =>
  RAW_HOST_CONTEXT_CHAR_LIMIT_TABLE[host] ?? 9500;

/** Returns the effective context character limit bounded simultaneously by the host ceiling and maxTokens * 4 (clamped to >= 0). */
export const effectiveContextCharLimit = (host: HookHost, maxTokens: number): number => {
  const rawCap = rawHostContextCharLimit(host);
  const tokenChars = maxTokens <= 0 ? 0 : (maxTokens * 4);
  if (tokenChars < rawCap) {
    return tokenChars;
  }
  return rawCap;
};

/** Returns the default execution deadline in milliseconds: 10ms for PreToolUse fast snapshot advice and 50000ms (inside 60s host timeout) for all other events. */
export const defaultEventDeadlineMs = (event: HookEvent): number =>
  event === "PreToolUse" ? 10 : 50_000;

/** Derives effective stop_hook_active: true when explicitly set OR on Antigravity when executionNum > 0 (since agy keeps continuationActive false across forced continuations). */
export const deriveStopHookActive = (host: HookHost, stopHookActiveFlag: boolean, executionNum: number): boolean =>
  stopHookActiveFlag || ((host === "antigravity") && (executionNum > 0));

/** Returns true iff tool-time context must be spooled to .pending for PreInvocation flush (Antigravity PreToolUse and PostToolUse). */
export const shouldSpoolAntigravityContext = (host: HookHost, event: HookEvent): boolean =>
  (host === "antigravity") && ((event === "PreToolUse") || (event === "PostToolUse"));

/** Computes process exit code: fail-closed exit 2 strictly on SubagentStop when an enforcing contributor fails/throws and stopHookActive is false; exit 0 otherwise. */
export const classifyHookExitCode = (event: HookEvent, enforcesFailure: boolean, stopHookActive: boolean): number =>
  (event === "SubagentStop") && enforcesFailure && !(stopHookActive) ? 2 : 0;

/** Classifies the canonical multi-host hook outcome (refuse, spooled, advised, or allow). */
export const classifyHookOutcome = (host: HookHost, event: HookEvent, enforcesFailure: boolean, stopHookActive: boolean, hasContext: boolean): HookOutcome => {
  if ((event === "SubagentStop") && enforcesFailure && !(stopHookActive)) {
    return "refuse";
  }
  if (shouldSpoolAntigravityContext(host, event) && hasContext) {
    return "spooled";
  }
  if (hasContext) {
    return "advised";
  }
  return "allow";
};

/** Returns true iff a non-empty deduplication key has already been emitted during the current session. */
export const shouldDedupeKey = (dedupeKey: string, seenKeys: readonly string[]): boolean =>
  !(((dedupeKey).trim()).length === 0) && (((seenKeys).filter(((k) => k === dedupeKey))).length > 0);

/** Truncates context text deterministically to at most maxChars characters, appending a newline + [truncated] marker when space permits. */
export const truncateContextToLimit = (text: string, maxChars: number): string => {
  const len = (text).length;
  if (maxChars <= 0) {
    return "";
  }
  if (len <= maxChars) {
    return text;
  }
  if (maxChars <= 12) {
    return (text).slice(0, maxChars);
  }
  return `${(text).slice(0, (maxChars - 12))}${"\n[truncated]"}`;
};

/** Ownership-safe hook command predicate: returns true iff a shell command invokes Lion's own CLI binary/script with `hook` (or `hook-antigravity`) and a valid Lion lifecycle event, never matching user formatters or third-party hooks. */
export const isOwnLionHookCommand = (command: string): boolean => {
  const trimmed = (command).trim();
  const padded = `${" "}${trimmed}${" "}`;
  const isLionBin = (trimmed).startsWith("lion ") || (trimmed).includes("packages/cli/dist/bin.mjs") || (trimmed).includes("@lionlang/cli") || (trimmed).includes("bun run --cwd packages/cli") || (trimmed).includes("/bin/lion ");
  const hasHookSub = (padded).includes(" hook ") || (padded).includes(" hook-antigravity ");
  const hasEvent = (padded).includes(" SessionStart ") || (padded).includes(" PreInvocation ") || (padded).includes(" PreToolUse ") || (padded).includes(" PostToolUse ") || (padded).includes(" Stop ") || (padded).includes(" SubagentStop ");
  return isLionBin && hasHookSub && hasEvent;
};
