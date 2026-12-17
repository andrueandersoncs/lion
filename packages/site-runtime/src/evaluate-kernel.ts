/**
 * Pure output truncation, inline pretty-print width decision, and log-line budget kernel for @lionlang/site-runtime.
 *
 * Verified invariants:
 * - canAppendLogLine agrees with its boundary and decision cases and stops once currentCount reaches maxLogLines
 * - shouldRenderInline agrees with its boundary and decision cases and is monotonic with respect to compactLength
 * - overflowCharCount is always non-negative and positive iff shouldTruncateOutput holds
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
