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
 * Scales a wall-clock timeout or latency budget upward when host 1-minute CPU
 * load exceeds the logical core count, preventing flakes under concurrent
 * multi-worktree contention while staying exact (`baseMs`) on an idle host.
 */
export const loadScaledBudgetMs = (
  baseMs: number,
  loadAvg1m: number = loadavg()[0] ?? 0,
  cpuCount: number = Math.max(1, cpus().length),
  maxScale: number = MAX_LOAD_SCALE
): number => {
  const safeBase = Number.isFinite(baseMs) ? Math.max(0, baseMs) : 0;
  const safeCpus = Math.max(1, cpuCount);
  const safeMax = Math.max(1, maxScale);
  const loadRatio = Number.isFinite(loadAvg1m)
    ? Math.max(0, loadAvg1m) / safeCpus
    : 0;
  const timeoutScale = loadRatio > 1 ? Math.min(safeMax, loadRatio) : 1;
  return Math.ceil(safeBase * timeoutScale);
};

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
  const safeTraceScale =
    Number.isFinite(traceScale) && traceScale > 1 ? traceScale : 1;
  const loadRatio = Number.isFinite(loadAvg1m)
    ? Math.max(0, loadAvg1m) / safeCpus
    : 0;
  const maxWorkers =
    loadRatio > 1.5
      ? Math.max(2, Math.floor(safeCpus / Math.min(loadRatio, 4)))
      : undefined;
  const scaledBase = loadScaledBudgetMs(
    baseTimeoutMs,
    loadAvg1m,
    safeCpus,
    maxTimeoutScale
  );
  return {
    fsModuleCache: true,
    fsModuleCachePath: "node_modules/.vitest-cache",
    ...(maxWorkers === undefined ? {} : { maxWorkers }),
    testTimeout: Math.ceil(scaledBase * safeTraceScale),
  };
};

/**
 * Computes a host-load- and V8-trace-scaled Vitest timeout (ms) for tests or
 * hooks whose base budget differs from `BASE_VITEST_TIMEOUT_MS` (120s).
 */
export const scaledTestTimeoutMs = (
  baseMs: number,
  loadAvg1m: number = loadavg()[0] ?? 0,
  cpuCount: number = Math.max(1, cpus().length),
  env: Readonly<Record<string, string | undefined>> = process.env
): number => {
  const envScale = Number(env.LION_TRACE_TIMEOUT_SCALE ?? 1);
  return computeSharedVitestConfig(
    loadAvg1m,
    cpuCount,
    baseMs,
    MAX_LOAD_SCALE,
    Number.isFinite(envScale) && envScale > 1 ? envScale : 1
  ).testTimeout;
};

/** Alias of `scaledTestTimeoutMs` for callers importing `scaledVitestTimeout`. */
export const scaledVitestTimeout = scaledTestTimeoutMs;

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
