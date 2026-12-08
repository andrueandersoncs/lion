// Generated from specs/agent/agy-session-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure state-transition and incremental delta-usage kernel governing persistent bidirectional Agy stream-json sessions, --resume crash recovery, context-compaction resets, and --json-schema flag gating.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] computeAgyUsageDelta is always non-negative for all integer counters (proved: true, proof/valid?: true)
 * - [prove] computeAgyUsageDelta returns zero whenever curr <= prev (proved: true, proof/valid?: true)
 * - [prove] selectAgySessionAction always resets on compaction or system-prompt change (proved: true, proof/valid?: true)
 * - [prove] selectAgySessionAction never selects continue when child process is not alive (proved: true, proof/valid?: true)
 * - [prove] shouldIncludeAgyJsonSchema returns false whenever disabled or empty (proved: true, proof/valid?: true)
 * - [prove] selectAgyFormatRepairMode never selects continue unless persistent and child process is alive (proved: true, proof/valid?: true)
 * - [prove] selectAgyFormatRepairMode always selects full when one-shot or when no live or resumable session exists (proved: true, proof/valid?: true)
 * - [prove] normalizeAgyTurnTimeoutMs maps all non-positive values to 0 (unlimited) (proved: true, proof/valid?: true)
 * - [prove] normalizeAgyTurnTimeoutMs floors positive explicit timeouts at 10000ms and is idempotent (proved: true, proof/valid?: true)
 */

/** Computes non-negative incremental per-turn token usage from cumulative Agy stream-json conversation counters so BudgetPool never double-counts across turns. */
export const computeAgyUsageDelta = (curr: number, prev: number): number =>
  curr > prev ? (curr - prev) : 0;

/** Selects whether the persistent Agy adapter should continue on the live stdin pipe, resume via --resume <conversation_id>, or reset to a fresh conversation. */
export const selectAgySessionAction = (isAlive: boolean, hasConvId: boolean, msgCount: number, sentMsgCount: number, sysMatches: boolean): string => {
  if (!(sysMatches) || (sentMsgCount <= 0) || (msgCount < sentMsgCount)) {
    return "reset";
  }
  if (isAlive) {
    return "continue";
  }
  if (hasConvId) {
    return "resume";
  }
  return "reset";
};

/** Returns true iff structured JSON schema enforcement is enabled and the provided JSON schema string is non-empty. */
export const shouldIncludeAgyJsonSchema = (enabled: boolean, schemaLen: number): boolean =>
  enabled && (schemaLen > 0);

/** Selects how createAgyModelAdapter delivers a JSON format-correction retry so stateless or freshly spawned sessions never receive a context-less repair prompt. */
export const selectAgyFormatRepairMode = (persistent: boolean, isAlive: boolean, hasConvId: boolean): string => {
  if (persistent && isAlive) {
    return "continue";
  }
  if (persistent && hasConvId) {
    return "resume";
  }
  return "full";
};

/** Normalizes an Agy model turn timeout in milliseconds: <= 0 disables timeouts (returns 0 = unlimited), while positive explicit timeouts are floored at 10000ms. */
export const normalizeAgyTurnTimeoutMs = (rawTimeoutMs: number): number => {
  if (rawTimeoutMs <= 0) {
    return 0;
  }
  if (rawTimeoutMs < 10_000) {
    return 10_000;
  }
  return rawTimeoutMs;
};
