// Generated from specs/cli/agent-coord-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified cross-agent coordination kernel for @lionlang/cli: sliding TTL clamping, session/lock liveness, path-prefix and spec/target counterpart conflict detection, fail-closed PreToolUse lock decisions, and delta briefing suppression.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampCoordTtlMs always returns a value inside [60000, 3600000] (proved: true, proof/valid?: true)
 * - [prove] offline or expired sessions are never live (proved: true, proof/valid?: true)
 * - [prove] read-only tools and conflict-free edits are always allowed regardless of enforceMode (proved: true, proof/valid?: true)
 * - [prove] write tools with an active peer conflict are denied in deny mode, asked in ask mode, and allowed in advisory mode (proved: true, proof/valid?: true)
 * - [prove] same agent never conflicts with its own lock regardless of path or mode (proved: true, proof/valid?: true)
 * - [prove] read-read locks and expired peer locks never conflict while distinct write locks on spec and generated target always conflict (proved: true, proof/valid?: true)
 * - [prove] empty briefings never emit and unchanged hashes never re-emit unless forceEmit is true (proved: true, proof/valid?: true)
 * - [prove] counterpartSpecOrTargetPath round-trips canonical spec and target paths and ignores test files (proved: true, proof/valid?: true)
 * - [prove] PreToolUse events never attribute pre-tool wait gaps to a tool name (proved: true, proof/valid?: true)
 * - [prove] PostToolUse events attribute to tool head while empty paths fall back deterministically (proved: true, proof/valid?: true)
 */

export type CoordAgentHost = "antigravity" | "claude" | "codex" | "worker" | "lion-agent";

export type CoordSessionStatus = "active" | "idle" | "blocked" | "offline";

export type CoordLockMode = "read" | "write";

export type CoordEnforceMode = "deny" | "ask" | "advisory";

export type CoordPreToolDecision = "allow" | "ask" | "deny";

export const COORD_DEFAULT_SESSION_TTL_MS: number = 600_000;

export const COORD_DEFAULT_LOCK_TTL_MS: number = 600_000;

export const COORD_MIN_TTL_MS: number = 60_000;

export const COORD_MAX_TTL_MS: number = 3_600_000;

export const COORD_INTENT_MAX_CHARS: number = 140;

export const COORD_PRETOOL_TIMEOUT_MS: number = 6;

/** Clamps a session or lock TTL in milliseconds into [60000, 3600000] (1m..60m). */
export const clampCoordTtlMs = (ttlMs: number): number => {
  if (ttlMs < 60_000) {
    return 60_000;
  }
  if (ttlMs > 3_600_000) {
    return 3_600_000;
  }
  return ttlMs;
};

/** Returns true iff a peer session is not offline and its sliding expiry exceeds nowMs. */
export const isCoordSessionLive = (status: CoordSessionStatus, expiresAtMs: number, nowMs: number): boolean =>
  (status !== "offline") && (expiresAtMs > nowMs);

/** Returns true iff a lock's sliding expiry strictly exceeds nowMs. */
export const isCoordLockActive = (expiresAtMs: number, nowMs: number): boolean =>
  expiresAtMs > nowMs;

/** Parses LION_COORD_LOCK_MODE into deny, ask, or advisory (defaulting fail-closed to deny). */
export const parseCoordEnforceMode = (raw: string): CoordEnforceMode => {
  const norm = ((raw).trim()).toLowerCase();
  if (norm === "ask") {
    return "ask";
  }
  if (norm === "advisory") {
    return "advisory";
  }
  return "deny";
};

/** Returns true iff a host tool name performs file mutation (Antigravity edit_file/write_file/replace_file_content or Claude/Codex Write/Edit/MultiEdit/NotebookEdit). */
export const isCoordWriteToolName = (toolName: string): boolean => {
  const norm = ((toolName).trim()).toLowerCase();
  return (norm === "write_file") || (norm === "edit_file") || (norm === "replace_file_content") || (norm === "multi_replace_file_content") || (norm === "write") || (norm === "edit") || (norm === "multiedit") || (norm === "multi-edit") || (norm === "notebookedit");
};

/** Returns true iff a host tool name is a read-only file inspection tool. */
export const isCoordReadToolName = (toolName: string): boolean => {
  const norm = ((toolName).trim()).toLowerCase();
  return (norm === "read") || (norm === "read_file") || (norm === "view_file") || (norm === "readfile");
};

/** Decides PreToolUse admission: blocks/asks strictly when a write tool hits an active peer write-lock conflict; never blocks read-only tools or conflict-free edits. */
export const decideCoordPreToolUse = (isWriteTool: boolean, hasActivePeerConflict: boolean, enforceMode: CoordEnforceMode): CoordPreToolDecision => {
  if (!(isWriteTool) || !(hasActivePeerConflict)) {
    return "allow";
  }
  if (enforceMode === "deny") {
    return "deny";
  }
  if (enforceMode === "ask") {
    return "ask";
  }
  return "allow";
};

/** Suppresses duplicate peer briefings when the digest hash matches lastBriefHash unless forceEmit is true (SessionStart), and never emits empty briefings. */
export const shouldEmitCoordBriefing = (hasContent: boolean, briefHash: string, lastBriefHash: string, forceEmit: boolean): boolean =>
  hasContent && (forceEmit || (briefHash !== lastBriefHash));

/** Returns true iff two non-empty repo-relative paths are equal or one is a directory prefix of the other. */
export const coordPathsOverlap = (pathA: string, pathB: string): boolean =>
  !(((pathA).length === 0) || ((pathB).length === 0)) && ((pathA === pathB) || (((pathA).endsWith("/") && (pathB).startsWith(pathA)) || (((pathB).endsWith("/") && (pathA).startsWith(pathB)) || ((pathB).startsWith(`${pathA}${"/"}`) || (pathA).startsWith(`${pathB}${"/"}`)))));

/** Maps canonical Lion spec paths (`specs/<pkg>/<rest>.lion.json`) to generated TS paths (`packages/<pkg>/src/<rest>.ts`) and vice versa so spec/target edits collide across peers. */
export const counterpartSpecOrTargetPath = (relPath: string): string => {
  if ((relPath).startsWith("specs/") && (relPath).endsWith(".lion.json")) {
    const inner = (relPath).slice(6, ((relPath).length - 10));
    const slashIdx = (inner).indexOf("/");
    if (slashIdx <= 0) {
      return "";
    }
    return `${"packages/"}${(inner).slice(0, slashIdx)}${"/src/"}${(inner).slice((slashIdx + 1), (inner).length)}${".ts"}`;
  }
  if ((relPath).startsWith("packages/") && (relPath).endsWith(".ts") && !((relPath).endsWith(".test.ts"))) {
    const afterPkgs = (relPath).slice(9, ((relPath).length - 3));
    const srcIdx = (afterPkgs).indexOf("/src/");
    if (srcIdx <= 0) {
      return "";
    }
    return `${"specs/"}${(afterPkgs).slice(0, srcIdx)}${"/"}${(afterPkgs).slice((srcIdx + 5), (afterPkgs).length)}${".lion.json"}`;
  }
  return "";
};

/** Returns true iff two distinct agents hold overlapping locks (including spec/target counterparts) where lock B is still active and at least one lock is write. */
export const coordLocksConflict = (agentA: string, pathA: string, modeA: CoordLockMode, agentB: string, pathB: string, modeB: CoordLockMode, lockBExpiresMs: number, nowMs: number): boolean => {
  const pairA = counterpartSpecOrTargetPath(pathA);
  return (agentA !== agentB) && isCoordLockActive(lockBExpiresMs, nowMs) && ((modeA === "write") || (modeB === "write")) && (coordPathsOverlap(pathA, pathB) || (((pairA).length > 0) && coordPathsOverlap(pairA, pathB)));
};

/** Normalizes a raw user prompt or task title into a compact single-line coordination summary capped at COORD_INTENT_MAX_CHARS. */
export const summarizeIntentText = (raw: string): string => {
  const flat = ((((raw).replaceAll("\r", " ")).replaceAll("\n", " ")).replaceAll("\t", " ")).trim();
  if ((flat).length <= 140) {
    return flat;
  }
  return `${(flat).slice(0, 139)}${"…"}`;
};

/** Classifies an interactive session lion_agent_events row into its elapsed-interval phase: PreToolUse gaps occurred before tool execution (model/turn latency -> turn), while PostToolUse and other tool-bearing rows attribute to the tool head. */
export const classifyInteractiveEventPhase = (eventKind: string, pathOrTool: string): string => {
  const eKind = (eventKind).trim();
  if (eKind === "PreToolUse") {
    return "turn";
  }
  const pTool = (pathOrTool).trim();
  const colonIdx = (pTool).indexOf(":");
  const toolHead = colonIdx >= 0 ? (pTool).slice(0, colonIdx) : pTool;
  if ((toolHead).length > 0) {
    return toolHead;
  }
  if ((eKind).length > 0) {
    return eKind;
  }
  return "turn";
};
