import { loadScaledBudgetMs } from "../../../vitest.shared.ts";

/** Examples slower than this in Bun on an idle host risk the page's 1.5 s browser timeout. */
export const SLOW_EXAMPLE_MS = 400;

/** Maximum load-scaling factor for `SLOW_EXAMPLE_MS` under saturated multi-worktree contention. */
export const MAX_EXAMPLE_LOAD_SCALE = 2;

/** Hard wall-clock ceiling so genuinely hung examples fail even if idle on CPU. */
export const HARD_WALL_EXAMPLE_MS = 15_000;

/** Number of staggered retries allowed when a doc example exceeds `SLOW_EXAMPLE_MS` (and stays under `HARD_WALL_EXAMPLE_MS`). */
export const MAX_SLOW_EXAMPLE_RETRIES = 3;

/**
 * Host-load-adjusted browser example speed budget: stays strict at
 * `SLOW_EXAMPLE_MS` (400 ms) when `loadAvg1m <= cpuCount`, and scales up to
 * `MAX_EXAMPLE_LOAD_SCALE`x (800 ms) when concurrent worktrees saturate the
 * host (mitigating thermal/cache/JIT-thread CPU-time inflation).
 */
export const slowExampleBudgetMs = (
  loadAvg1m?: number,
  cpuCount?: number
): number =>
  loadScaledBudgetMs(
    SLOW_EXAMPLE_MS,
    loadAvg1m,
    cpuCount,
    MAX_EXAMPLE_LOAD_SCALE
  );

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

/**
 * Staggered retry delay in milliseconds between slow-example retries so
 * retries step past transient parallel-build CPU/cache spikes and let the JS
 * engine tier up JIT compilation before judging an example too slow.
 */
export const slowExampleRetryDelayMs = (attempt: number): number =>
  Math.max(1, attempt + 1) * 150;

/** Formats transparent wall/CPU/attempt diagnostics for slow-example errors. */
export const formatSlowExampleDetail = (input: {
  readonly attempts: number;
  readonly cpuMs: number;
  readonly effectiveMs: number;
  readonly wallMs: number;
}): string =>
  `${Math.round(input.effectiveMs)} ms (wall ${Math.round(input.wallMs)} ms, cpu ${Math.round(input.cpuMs)} ms across ${input.attempts} attempt(s))`;
