// Generated from specs/agent/runtime-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified token-budget estimation, tool output middle-truncation bounds, shell-execution safety, BudgetPool/depth/tool-step limits, context-window warning, and hook precedence guards for @lionlang/agent.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] estimateTokenCountFromLength is always >= 1 for any non-negative length (proved: true, proof/valid?: true)
 * - [prove] estimateTokenCountFromLength matches exact ceil(n/4) boundary values (proved: true, proof/valid?: true)
 * - [prove] canRunShellTool is always false when enableShell is false (proved: true, proof/valid?: true)
 * - [prove] needsMiddleTruncation never triggers when outputLength <= maxChars (proved: true, proof/valid?: true)
 * - [prove] isBudgetPoolExceeded always triggers when active call cap is reached (proved: true, proof/valid?: true)
 * - [prove] isBudgetPoolExceeded is always false when both caps are disabled (< 0) (proved: true, proof/valid?: true)
 * - [prove] canSpawnSubagentDepth is fail-closed whenever currentDepth >= maxDepth or maxDepth <= 0 (proved: true, proof/valid?: true)
 * - [prove] isToolStepLimitExceeded never triggers when completedToolSteps < maxToolSteps (proved: true, proof/valid?: true)
 * - [prove] shouldEmitContextWindowWarning never triggers when contextWindow <= 0 or activeTokens <= 0 (proved: true, proof/valid?: true)
 * - [prove] hookEffectPrecedenceRank strictly orders abort > raise > return > continue (proved: true, proof/valid?: true)
 * - [prove] groundingMeetsFloor rejects every score strictly below minGrounding and accepts scores at or above (proved: true, proof/valid?: true)
 */

/** Deterministic conservative token estimator from character length (ceil(len / 4), minimum 1). */
export const estimateTokenCountFromLength = (charLength: number): number =>
  charLength <= 4 ? 1 : Math.floor(((charLength + 3) / 4));

/** Returns true iff tool output length exceeds maxToolOutputChars for a positive cap. */
export const needsMiddleTruncation = (outputLength: number, maxChars: number): boolean =>
  (maxChars > 0) && (outputLength > maxChars);

/** Returns true iff shell-exec is permitted: requires explicit enableShell opt-in and non-empty command. */
export const canRunShellTool = (enableShell: boolean, commandLength: number): boolean =>
  enableShell && (commandLength > 0);

/** Returns true iff estimated context tokens exceed the compaction threshold. */
export const shouldTriggerCompaction = (contextTokens: number, thresholdTokens: number): boolean =>
  (thresholdTokens > 0) && (contextTokens >= thresholdTokens);

/** Returns true iff either an active cost cap (maxCostMicros >= 0) or active call cap (maxCalls >= 0) has been reached or exceeded. Pass -1 for an uncapped dimension. */
export const isBudgetPoolExceeded = (usedCostMicros: number, maxCostMicros: number, usedCalls: number, maxCalls: number): boolean =>
  ((maxCostMicros >= 0) && (usedCostMicros >= maxCostMicros)) || ((maxCalls >= 0) && (usedCalls >= maxCalls));

/** Fail-closed recursion depth guard: allows spawning a child only when maxDepth > 0 and 0 <= currentDepth < maxDepth. */
export const canSpawnSubagentDepth = (currentDepth: number, maxDepth: number): boolean =>
  (maxDepth > 0) && (currentDepth >= 0) && (currentDepth < maxDepth);

/** Returns true iff completed tool steps in the current turn reached or exceeded a positive maxToolSteps cap. */
export const isToolStepLimitExceeded = (completedToolSteps: number, maxToolSteps: number): boolean =>
  (maxToolSteps > 0) && (completedToolSteps >= maxToolSteps);

/** Returns true iff activeTokens reached warnPct percent (1..100) of a positive contextWindow. */
export const shouldEmitContextWindowWarning = (activeTokens: number, contextWindow: number, warnPct: number): boolean =>
  !(contextWindow <= 0) && (!(activeTokens <= 0) && (!(warnPct <= 0) && (!(warnPct > 100) && ((activeTokens * 100) >= (contextWindow * warnPct)))));

const HOOK_EFFECT_PRECEDENCE_RANK_TABLE: Readonly<Record<string, number>> = {
  "abort": 4,
  "raise": 3,
  "return": 2,
};

/** Total precedence order for order-independent HookEffect composition: abort (4) > raise (3) > return (2) > continue (1). */
export const hookEffectPrecedenceRank = (kind: string): number =>
  HOOK_EFFECT_PRECEDENCE_RANK_TABLE[kind] ?? 1;

/** Returns true iff a sentence entailment score meets or exceeds minGrounding. */
export const groundingMeetsFloor = (score: number, minGrounding: number): boolean =>
  score >= minGrounding;
