/** Examples slower than this in Bun risk the page's 1.5 s browser timeout. */
export const SLOW_EXAMPLE_MS = 400;

/** Hard wall-clock ceiling so genuinely hung examples fail even if idle on CPU. */
export const HARD_WALL_EXAMPLE_MS = 15_000;

/**
 * Effective execution time for browser-budget checks.
 *
 * Uses process CPU time (`process.cpuUsage()`) when wall-clock time is within
 * `HARD_WALL_EXAMPLE_MS`, so unrelated host CPU contention does not produce
 * spurious failures while genuinely slow or hung examples still fail.
 */
export const effectiveExampleMs = (wallMs: number, cpuMs: number): number => {
  if (wallMs > HARD_WALL_EXAMPLE_MS) {
    return wallMs;
  }
  if (cpuMs > 0) {
    return Math.min(wallMs, cpuMs);
  }
  return wallMs;
};
