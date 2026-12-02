import { cpus, loadavg } from "node:os";

/**
 * Shared Vitest test options for all Lion workspaces:
 * - Persists transformed modules on disk across runs (`fsModuleCache: true`).
 * - Scales down `maxWorkers` when host CPU load exceeds 1.5x core count so
 *   concurrent worktrees do not thrash into wall-clock test timeouts.
 */
export const sharedVitestTestConfig = () => {
  const cpuCount = Math.max(1, cpus().length);
  const loadRatio = (loadavg()[0] ?? 0) / cpuCount;
  const maxWorkers =
    loadRatio > 1.5
      ? Math.max(2, Math.floor(cpuCount / Math.min(loadRatio, 4)))
      : undefined;
  return {
    fsModuleCache: true,
    ...(maxWorkers === undefined ? {} : { maxWorkers }),
    testTimeout: 120_000,
  };
};
