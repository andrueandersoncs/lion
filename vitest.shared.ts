import { cpus, loadavg } from "node:os";

export const BASE_VITEST_TIMEOUT_MS = 120_000;
export const MAX_LOAD_SCALE = 4;

export interface SharedVitestConfigInput {
  readonly baseTimeoutMs?: number;
  readonly cpuCount?: number;
  readonly load1m?: number;
  readonly traceScale?: number;
}

export interface SharedVitestConfig {
  readonly fsModuleCache: true;
  readonly maxWorkers?: number;
  readonly testTimeout: number;
}

/**
 * Pure computation of shared Vitest options so concurrent worktrees throttle
 * workers gracefully while scaling `testTimeout` proportionally with host CPU
 * contention and `LION_TRACE_TIMEOUT_SCALE`.
 */
export const computeSharedVitestConfig = (
  input: SharedVitestConfigInput = {}
): SharedVitestConfig => {
  const cpuCount = Math.max(1, Math.floor(input.cpuCount ?? cpus().length));
  const load1m = Math.max(0, input.load1m ?? loadavg()[0] ?? 0);
  const rawTraceScale = input.traceScale ?? 1;
  const traceScale =
    Number.isFinite(rawTraceScale) && rawTraceScale > 1 ? rawTraceScale : 1;
  const baseTimeoutMs = Math.max(
    1,
    Math.floor(input.baseTimeoutMs ?? BASE_VITEST_TIMEOUT_MS)
  );
  const loadRatio = load1m / cpuCount;
  const maxWorkers =
    loadRatio > 1.5
      ? Math.max(2, Math.floor(cpuCount / Math.min(loadRatio, MAX_LOAD_SCALE)))
      : undefined;
  const timeoutScale =
    Math.max(1, Math.min(loadRatio, MAX_LOAD_SCALE)) * traceScale;
  const testTimeout = Math.round(baseTimeoutMs * timeoutScale);
  return {
    fsModuleCache: true,
    ...(maxWorkers === undefined ? {} : { maxWorkers }),
    testTimeout,
  };
};

/**
 * Shared Vitest test options for all Lion workspaces:
 * - Persists transformed modules on disk across runs (`fsModuleCache: true`).
 * - Scales down `maxWorkers` when host CPU load exceeds 1.5x core count so
 *   concurrent worktrees do not thrash into wall-clock test timeouts.
 * - Scales `testTimeout` monotonically with host load ratio and
 *   `LION_TRACE_TIMEOUT_SCALE`.
 */
export const sharedVitestTestConfig = (): SharedVitestConfig => {
  const envScale = Number(process.env.LION_TRACE_TIMEOUT_SCALE ?? 1);
  return computeSharedVitestConfig({
    traceScale: Number.isFinite(envScale) && envScale > 1 ? envScale : 1,
  });
};
