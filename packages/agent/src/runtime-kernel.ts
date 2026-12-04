// Generated from specs/agent/runtime-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified token-budget estimation, tool output middle-truncation bounds, and shell-execution safety guard for @lionlang/agent.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] estimateTokenCountFromLength is always >= 1 for any non-negative length (proved: true, proof/valid?: true)
 * - [prove] estimateTokenCountFromLength matches exact ceil(n/4) boundary values (proved: true, proof/valid?: true)
 * - [prove] canRunShellTool is always false when enableShell is false (proved: true, proof/valid?: true)
 * - [prove] needsMiddleTruncation never triggers when outputLength <= maxChars (proved: true, proof/valid?: true)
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

/** Returns true iff a sentence entailment score meets or exceeds minGrounding. */
export const groundingMeetsFloor = (score: number, minGrounding: number): boolean =>
  score >= minGrounding;
