// Generated from specs/site-runtime/example-speed-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified pure example speed budget and staggered retry timing kernel for @lionlang/site-runtime.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] effectiveExampleMs agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] effectiveExampleMs never exceeds wallMs and preserves hung wallMs above HARD_WALL_EXAMPLE_MS (proved: true, proof/valid?: true)
 * - [prove] slowExampleRetryDelayMs is always at least 150ms and strictly increasing for non-negative attempts (proved: true, proof/valid?: true)
 */

/** Hard wall-clock ceiling so genuinely hung examples fail even if idle on CPU. */
export const HARD_WALL_EXAMPLE_MS: number = 15_000;

/** Uses process CPU time when wall-clock time is within HARD_WALL_EXAMPLE_MS and cpuMs > 0. */
export const effectiveExampleMs = (wallMs: number, cpuMs: number): number => {
  if (wallMs > HARD_WALL_EXAMPLE_MS) {
    return wallMs;
  }
  if (cpuMs > 0) {
    return Math.min(wallMs, cpuMs);
  }
  return wallMs;
};

/** Staggered retry delay in milliseconds between slow-example retries. */
export const slowExampleRetryDelayMs = (attempt: number): number =>
  Math.max(1, (attempt + 1)) * 150;
