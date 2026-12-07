// Generated from specs/cli/execution-limits-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for CLI cooperative execution limits (maxSteps, maxMs -> maxDurationMs, maxFacts) validating positive integer budgets and assembling @lionlang/core ExecutionLimits without touching @lionlang/core.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isPositiveLimitValue rejects zero and negative integers while accepting positive integers (proved: true, proof/valid?: true)
 * - [prove] isPositiveLimitValue accepts every strictly positive integer (proved: true, proof/valid?: true)
 */

import type { ExecutionLimits } from "@lionlang/core/evaluation/sandbox";

/** Returns true iff a cooperative limit value (maxSteps, maxMs, or maxFacts) is strictly positive. */
export const isPositiveLimitValue = (value: number): boolean =>
  value > 0;

/** Validates optional CLI execution limit flags and returns an actionable error message if any provided limit is non-positive or non-integer, or undefined when valid. */
export const validateExecutionLimits = (maxSteps: number | undefined, maxMs: number | undefined, maxFacts: number | undefined): string | undefined => {
  if ((maxSteps !== undefined) && (!(Number.isInteger(maxSteps)) || !(isPositiveLimitValue(maxSteps)))) {
    return "--max-steps must be a positive integer.";
  }
  if ((maxMs !== undefined) && (!(Number.isInteger(maxMs)) || !(isPositiveLimitValue(maxMs)))) {
    return "--max-ms must be a positive integer.";
  }
  if ((maxFacts !== undefined) && (!(Number.isInteger(maxFacts)) || !(isPositiveLimitValue(maxFacts)))) {
    return "--max-facts must be a positive integer.";
  }
  return undefined;
};

/** Builds a @lionlang/core ExecutionLimits record mapping CLI --max-ms to cooperative maxDurationMs alongside --max-steps and --max-facts, returning undefined when no limits are configured. */
export const buildExecutionLimits = (maxSteps: number | undefined, maxMs: number | undefined, maxFacts: number | undefined): ExecutionLimits | undefined => {
  if ((maxSteps === undefined) && (maxMs === undefined) && (maxFacts === undefined)) {
    return undefined;
  }
  const out = {  } as Record<string, number>;
  if (maxSteps !== undefined) {
    out.maxSteps = maxSteps;
  }
  if (maxMs !== undefined) {
    out.maxDurationMs = maxMs;
  }
  if (maxFacts !== undefined) {
    out.maxFacts = maxFacts;
  }
  return out as ExecutionLimits;
};
