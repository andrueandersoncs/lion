/**
 * Zero-dependency test timeout scaling helpers used by heavy Vitest suites
 * (interop grid shards and skill eval suites) without pulling in the full
 * `reach.ts` dependency graph.
 */
import { cpus, loadavg } from "node:os";

/**
 * Multiplier read from `LION_TRACE_TIMEOUT_SCALE` when V8 reach tracing is
 * active; defaults to `1` during normal test runs.
 */
export const traceTimeoutScale = (
  env: Readonly<Record<string, string | undefined>> = process.env
): number => {
  const raw = Number(env.LION_TRACE_TIMEOUT_SCALE ?? 1);
  return Number.isFinite(raw) && raw > 1 ? raw : 1;
};

/**
 * Scales an explicit per-test timeout by `traceTimeoutScale(env)` so slow
 * property tests stay strict in normal runs and do not time out under V8
 * reach tracing.
 */
export const scaledTestTimeout = (
  baseTimeoutMs: number,
  env: Readonly<Record<string, string | undefined>> = process.env
): number => {
  const safeBase = Number.isFinite(baseTimeoutMs)
    ? Math.max(0, baseTimeoutMs)
    : 0;
  return Math.round(safeBase * traceTimeoutScale(env));
};

/** Alias for `scaledTestTimeout`. */
export const scaleTestTimeout = scaledTestTimeout;

/**
 * Scales a test timeout upward when host 1-minute CPU load exceeds the logical
 * core count, preventing wall-clock flakes under concurrent worktree runs.
 * Returns `baseMs` unchanged whenever load is at or below `cpuCount`.
 */
export const loadScaledTimeout = (
  baseMs: number,
  loadAvg1m: number = loadavg()[0] ?? 0,
  cpuCount: number = Math.max(1, cpus().length),
  maxScale = 3
): number => {
  const safeBase = Math.max(0, baseMs);
  const safeCpus = Math.max(1, cpuCount);
  const safeMax = Math.max(1, maxScale);
  if (!Number.isFinite(loadAvg1m) || loadAvg1m <= safeCpus) {
    return safeBase;
  }
  const factor = Math.min(safeMax, loadAvg1m / safeCpus);
  return Math.ceil(safeBase * factor);
};
