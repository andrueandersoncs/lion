// Generated from specs/site-runtime/evaluate-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified output truncation, inline pretty-print width decision, and log-line budget kernel for @lionlang/site-runtime.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] canAppendLogLine agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] shouldRenderInline agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] overflowCharCount is always non-negative and positive iff shouldTruncateOutput holds (proved: true, proof/valid?: true)
 * - [prove] shouldRenderInline is monotonic with respect to compactLength (proved: true, proof/valid?: true)
 * - [prove] canAppendLogLine stops once currentCount reaches maxLogLines (proved: true, proof/valid?: true)
 */

/** Returns true iff a formatted JSON fragment fits within maxWidth at the current indentation depth. */
export const shouldRenderInline = (indentLength: number, compactLength: number, maxWidth: number): boolean =>
  (indentLength + compactLength) <= maxWidth;

/** Returns true iff rendered output length strictly exceeds maxLength. */
export const shouldTruncateOutput = (textLength: number, maxLength: number): boolean =>
  textLength > maxLength;

/** Returns how many characters exceed maxLength (clamped at 0 when within budget). */
export const overflowCharCount = (textLength: number, maxLength: number): number =>
  textLength > maxLength ? (textLength - maxLength) : 0;

/** Returns true iff appending another console log line stays within the maxLogLines budget. */
export const canAppendLogLine = (currentCount: number, maxLogLines: number): boolean =>
  currentCount < maxLogLines;
