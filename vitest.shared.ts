import { cpus, loadavg } from "node:os";

export const BASE_VITEST_TIMEOUT_MS = 120_000;
export const MAX_LOAD_SCALE = 3;

export interface SharedVitestConfig {
  readonly fsModuleCache: true;
  readonly fsModuleCachePath: "node_modules/.vitest-cache";
  readonly maxWorkers?: number;
  readonly testTimeout: number;
}

/**
 * Computes shared Vitest test options from host CPU load and logical core count:
 * - Persists transformed modules per package root (`fsModuleCachePath: "node_modules/.vitest-cache"`)
 *   so parallel `affected --run` Vitest processes never collide on a single shared root cache.
 * - Scales down `maxWorkers` when `loadAvg1m / cpuCount > 1.5` so concurrent
 *   worktrees do not thrash into CPU contention.
 * - Scales `testTimeout` upward monotonically (up to `maxTimeoutScale`x) when
 *   `loadAvg1m > cpuCount`, multiplied by `traceScale` (`LION_TRACE_TIMEOUT_SCALE`).
 */
export const computeSharedVitestConfig = (
  loadAvg1m: number,
  cpuCount: number,
  baseTimeoutMs = 120_000,
  maxTimeoutScale = 3,
  traceScale = 1
): SharedVitestConfig => {
  const safeCpus = Math.max(1, cpuCount);
  const safeBase = Math.max(0, baseTimeoutMs);
  const safeMaxScale = Math.max(1, maxTimeoutScale);
  const safeTraceScale =
    Number.isFinite(traceScale) && traceScale > 1 ? traceScale : 1;
  const loadRatio = Number.isFinite(loadAvg1m)
    ? Math.max(0, loadAvg1m) / safeCpus
    : 0;
  const maxWorkers =
    loadRatio > 1.5
      ? Math.max(2, Math.floor(safeCpus / Math.min(loadRatio, 4)))
      : undefined;
  const timeoutScale =
    (loadRatio > 1 ? Math.min(safeMaxScale, loadRatio) : 1) * safeTraceScale;
  return {
    fsModuleCache: true,
    fsModuleCachePath: "node_modules/.vitest-cache",
    ...(maxWorkers === undefined ? {} : { maxWorkers }),
    testTimeout: Math.ceil(safeBase * timeoutScale),
  };
};

/**
 * Computes a load- and trace-scaled Vitest per-test timeout (ms) using the same
 * formula as `sharedVitestTestConfig()`. Use only for tests that genuinely need
 * more than `BASE_VITEST_TIMEOUT_MS` (120s); otherwise omit `timeout` so the
 * shared config governs automatically.
 */
export const scaledVitestTimeout = (baseTimeoutMs: number): number => {
  const envScale = Number(process.env.LION_TRACE_TIMEOUT_SCALE ?? 1);
  return computeSharedVitestConfig(
    loadavg()[0] ?? 0,
    cpus().length,
    baseTimeoutMs,
    MAX_LOAD_SCALE,
    Number.isFinite(envScale) && envScale > 1 ? envScale : 1
  ).testTimeout;
};

/**
 * Shared Vitest test options for all Lion workspaces.
 */
export const sharedVitestTestConfig = (): SharedVitestConfig => {
  const envScale = Number(process.env.LION_TRACE_TIMEOUT_SCALE ?? 1);
  return computeSharedVitestConfig(
    loadavg()[0] ?? 0,
    cpus().length,
    BASE_VITEST_TIMEOUT_MS,
    MAX_LOAD_SCALE,
    Number.isFinite(envScale) && envScale > 1 ? envScale : 1
  );
};
