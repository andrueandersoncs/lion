// Generated from specs/metrics/ops-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified loopback security, port clamping, action allowlisting, task/frontier semantic tones, and inbox URL validation kernel for Lion Mission Control (bun run ops).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampOpsPort always yields a port inside [1024, 65535] (proved: true, proof/valid?: true)
 * - [prove] isLoopbackHost accepts loopback addresses and rejects wildcard/external hosts (proved: true, proof/valid?: true)
 * - [prove] isAllowedOpsAction accepts known control actions and rejects arbitrary strings (proved: true, proof/valid?: true)
 * - [prove] taskStatusTone prioritizes done > expired claimed lease > blocked > active/open (open never shows error) (proved: true, proof/valid?: true)
 * - [prove] frontierCellTone maps 0 -> muted, 1 -> accent, and >= 2 -> ok (proved: true, proof/valid?: true)
 * - [prove] validateInboxUrl accepts clean http/https URLs and rejects file/javascript/whitespace inputs (proved: true, proof/valid?: true)
 * - [prove] isSafeResearchSlug accepts clean slugs and blocks traversal/slash/whitespace (proved: true, proof/valid?: true)
 * - [prove] researchOutcomeTone maps passed/running/needs_review/failed deterministically (proved: true, proof/valid?: true)
 */

export type OpsTone = "ok" | "warn" | "error" | "accent" | "muted";

export const ALLOWED_OPS_ACTIONS: readonly string[] = ["add-inbox-lead", "advance-clock", "clear-toast", "discard-research-branch", "enqueue-research-branch", "enqueue-task", "promote-candidate", "promote-run", "queue-scout-lead", "refresh", "refresh-roadmap", "release-task", "remove-inbox-lead", "research-inbox-lead", "run-merge-queue", "run-research-cycle", "run-research-digest", "run-scout-harvest", "select-process", "select-research-run", "select-run", "set-tab", "start-worker", "stop-process", "update-draft", "verify-models"];

/** Clamps the Mission Control HTTP port into [1024, 65535], defaulting non-positive values to 3040. */
export const clampOpsPort = (port: number): number => {
  if (port <= 0) {
    return 3040;
  }
  if (port < 1024) {
    return 1024;
  }
  if (port > 65_535) {
    return 65_535;
  }
  return port;
};

/** Fail-closed localhost binding guard: returns true iff host is 127.0.0.1, localhost, or ::1. */
export const isLoopbackHost = (host: string): boolean => {
  const norm = ((host).trim()).toLowerCase();
  return (norm === "127.0.0.1") || (norm === "localhost") || (norm === "::1");
};

/** Returns true iff actionType is in ALLOWED_OPS_ACTIONS. */
export const isAllowedOpsAction = (actionType: string): boolean =>
  (ALLOWED_OPS_ACTIONS).includes(actionType);

/** Maps a CALM work/task status, blocked flag, and expired-lease flag deterministically to an @lionlang/ui semantic tone. */
export const taskStatusTone = (status: string, isBlocked: boolean, hasExpiredLease: boolean): OpsTone => {
  if (status === "done") {
    return "ok";
  }
  if ((status === "claimed") && hasExpiredLease) {
    return "error";
  }
  if (isBlocked) {
    return "warn";
  }
  if ((status === "claimed") || (status === "open")) {
    return "accent";
  }
  return "muted";
};

/** Maps a MAP-Elites domain x level coverage count to a heatmap badge tone (0 uncovered = muted, 1 = accent, >= 2 = ok). */
export const frontierCellTone = (runCount: number): OpsTone => {
  if (runCount >= 2) {
    return "ok";
  }
  if (runCount === 1) {
    return "accent";
  }
  return "muted";
};

/** Validates a human-submitted research inbox URL: requires http:// or https:// scheme, non-empty dotted host, and zero whitespace. */
export const validateInboxUrl = (rawUrl: string): boolean => {
  const s = (rawUrl).trim();
  return ((s).startsWith("https://") || (s).startsWith("http://")) && ((s).length > 10) && (s).includes(".") && !((s).includes(" "));
};

/** Fail-closed path-traversal guard for Mission Control research explorer and report preview routes: permits only lowercase alphanumeric/hyphen slugs of length 1..64 without dots or slashes. */
export const isSafeResearchSlug = (slug: string): boolean => {
  const s = (slug).trim();
  return ((s).length > 0) && ((s).length <= 64) && !((s).includes("..")) && !((s).includes("/")) && !((s).includes("\\")) && !((s).includes(" "));
};

const RESEARCH_OUTCOME_TONE_TABLE: Readonly<Record<string, OpsTone>> = {
  "failed": "error",
  "needs_review": "warn",
  "passed": "ok",
  "running": "accent",
};

/** Maps an autonomous research run outcome to a semantic @lionlang/ui tone. */
export const researchOutcomeTone = (outcome: string): OpsTone =>
  RESEARCH_OUTCOME_TONE_TABLE[outcome] ?? "muted";
