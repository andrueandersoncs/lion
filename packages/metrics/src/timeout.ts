// Generated from specs/metrics/timeout.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Load-aware and trace-scaled test timeout helpers for @lionlang/metrics.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { cpus, loadavg } from "node:os";

export const traceTimeoutScale = (env: Readonly<Record<string, string | undefined>> = process.env): number => {
  const raw = Number((env.LION_TRACE_TIMEOUT_SCALE ?? 1));
  return Number.isFinite(raw) && (raw > 1) ? raw : 1;
};

export const scaledTestTimeout = (baseTimeoutMs: number, env: Readonly<Record<string, string | undefined>> = process.env): number => {
  const safeBase = Number.isFinite(baseTimeoutMs) ? Math.max(0, baseTimeoutMs) : 0;
  return Math.round((safeBase * traceTimeoutScale(env)));
};

export const loadScaledTimeout = (baseMs: number, loadAvg1m: number = (loadavg())[0] ?? 0, cpuCount: number = Math.max(1, (cpus()).length), maxScale = 3): number => {
  const safeBase = Math.max(0, baseMs);
  const safeCpus = Math.max(1, cpuCount);
  const safeMax = Math.max(1, maxScale);
  if (!(Number.isFinite(loadAvg1m)) || (loadAvg1m <= safeCpus)) {
    {
      return safeBase;
    }
  }
  const factor = Math.min(safeMax, (loadAvg1m / safeCpus));
  return Math.ceil((safeBase * factor));
};

export const scaleTestTimeout = scaledTestTimeout;
