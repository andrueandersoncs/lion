// Generated from specs/site-runtime/example-speed.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Browser example speed budget and retry timing helpers.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { loadScaledBudgetMs } from "../../../vitest.shared.ts";
import { effectiveExampleMs, HARD_WALL_EXAMPLE_MS, slowExampleRetryDelayMs } from "./example-speed-kernel.ts";

export { effectiveExampleMs, HARD_WALL_EXAMPLE_MS, slowExampleRetryDelayMs } from "./example-speed-kernel.ts";

export const SLOW_EXAMPLE_MS = 400;

export const MAX_EXAMPLE_LOAD_SCALE = 2;

export const MAX_SLOW_EXAMPLE_RETRIES = 3;

export const slowExampleBudgetMs = (loadAvg1m?: number, cpuCount?: number): number =>
  loadScaledBudgetMs(SLOW_EXAMPLE_MS, loadAvg1m, cpuCount, MAX_EXAMPLE_LOAD_SCALE);

export const formatSlowExampleDetail = (input: {
  readonly attempts: number;
  readonly cpuMs: number;
  readonly effectiveMs: number;
  readonly wallMs: number;
}): string =>
  `${Math.round(input.effectiveMs)} ms (wall ${Math.round(input.wallMs)} ms, cpu ${Math.round(input.cpuMs)} ms across ${input.attempts} attempt(s))`;
