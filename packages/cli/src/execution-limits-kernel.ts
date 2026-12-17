/**
 * Pure kernel for CLI cooperative execution limits (`--max-steps`/`--fuel`,
 * `--max-ms`, `--max-facts`) validating positive integer budgets and creating
 * deadline-aware `FuelMeter` instances for `@lionlang/core`.
 */

import type { FuelMeter } from "@lionlang/core";

export interface ExecutionLimits {
  readonly maxDurationMs?: number;
  readonly maxFacts?: number;
  readonly maxSteps?: number;
}

export const DEFAULT_CLI_FUEL_BUDGET = 10_000_000;

/** Returns true iff a cooperative limit value (`maxSteps`, `maxMs`, or `maxFacts`) is strictly positive. */
export const isPositiveLimitValue = (value: number): boolean => value > 0;

/** Validates optional CLI execution limit flags and returns an actionable error message if invalid, or undefined when valid. */
export const validateExecutionLimits = (
  maxSteps: number | undefined,
  maxMs: number | undefined,
  maxFacts: number | undefined
): string | undefined => {
  if (
    maxSteps !== undefined &&
    !(Number.isInteger(maxSteps) && isPositiveLimitValue(maxSteps))
  ) {
    return "--max-steps must be a positive integer.";
  }
  if (
    maxMs !== undefined &&
    !(Number.isInteger(maxMs) && isPositiveLimitValue(maxMs))
  ) {
    return "--max-ms must be a positive integer.";
  }
  if (
    maxFacts !== undefined &&
    !(Number.isInteger(maxFacts) && isPositiveLimitValue(maxFacts))
  ) {
    return "--max-facts must be a positive integer.";
  }
  return undefined;
};

/** Builds an `ExecutionLimits` record mapping CLI `--max-ms` to `maxDurationMs` alongside `--max-steps` and `--max-facts`, returning undefined when no limits are configured. */
export const buildExecutionLimits = (
  maxSteps: number | undefined,
  maxMs: number | undefined,
  maxFacts: number | undefined
): ExecutionLimits | undefined => {
  if (maxSteps === undefined && maxMs === undefined && maxFacts === undefined) {
    return undefined;
  }
  return {
    ...(maxSteps === undefined ? {} : { maxSteps }),
    ...(maxMs === undefined ? {} : { maxDurationMs: maxMs }),
    ...(maxFacts === undefined ? {} : { maxFacts }),
  };
};

export interface BoundedFuelHandle {
  readonly didExceedDuration: () => boolean;
  readonly fuel: FuelMeter;
}

/**
 * Creates a cooperative `FuelMeter` that enforces both step/fuel budgets
 * (`maxSteps`) and wall-clock duration deadlines (`maxDurationMs`) with
 * amortized `performance.now()` checks every 256 kernel ticks.
 */
export const createBoundedFuel = (
  limits?: ExecutionLimits
): BoundedFuelHandle => {
  let rem =
    limits?.maxSteps ??
    (limits?.maxDurationMs === undefined
      ? DEFAULT_CLI_FUEL_BUDGET
      : Number.MAX_SAFE_INTEGER);
  const maxMs = limits?.maxDurationMs;
  const deadline = maxMs === undefined ? undefined : performance.now() + maxMs;
  let ticks = 0;
  let timedOut = false;

  const fuel: FuelMeter = {
    get remaining(): number {
      if (timedOut) {
        return 0;
      }
      if (
        deadline !== undefined &&
        (ticks & 0xff) === 0 &&
        performance.now() >= deadline
      ) {
        timedOut = true;
        return 0;
      }
      return rem;
    },
    set remaining(value: number) {
      ticks += 1;
      rem = value;
    },
  };

  return {
    didExceedDuration: () => timedOut,
    fuel,
  };
};
