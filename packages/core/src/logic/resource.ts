/**
 * Cooperative Datalog cancellation, wall-clock timeout, step metering, and structural intermediate slot accounting.
 */

import { Effect } from "effect";
import { ResourceLimitError, steers } from "@/errors/evaluation";
import {
  checkedSlotBudget,
  DEFAULT_MAX_SLOTS,
  effectiveSlotLimit,
  shouldPollBudget,
  tupleSlotCost,
  WORK_TICK_STRIDE,
} from "@/logic/resource-kernel";
import { sandboxLimitMsg } from "@/logic/solver";

export interface QueryResourceBudget {
  /** Hard ceiling that `maxSlots` cannot exceed (defaults to `DEFAULT_MAX_SLOTS`). */
  readonly hardMaxSlots?: number;
  /** Maximum wall-clock milliseconds for the query or stratum settle. */
  readonly maxDurationMs?: number;
  /** Maximum live intermediate structural slots (`arity * rows`). */
  readonly maxSlots?: number;
  /** Maximum cooperative work ticks. */
  readonly maxSteps?: number;
  /** Optional `AbortSignal` for external cooperative cancellation. */
  readonly signal?: AbortSignal;
  /** Polling stride for wall-clock checks (defaults to `WORK_TICK_STRIDE = 512`). */
  readonly stride?: number;
}

export interface ResourceUsageSnapshot {
  readonly elapsedMs: number;
  readonly peakSlots: number;
  readonly ticks: number;
  readonly usedSlots: number;
}

/** Lightweight cooperative cancellation and structural slot tracker threaded through Datalog evaluation. */
export class ResourceAccount {
  readonly maxSlots: number | undefined;

  readonly maxSteps: number | undefined;

  readonly maxDurationMs: number | undefined;

  readonly signal: AbortSignal | undefined;

  private readonly stride: number;

  private readonly startedAt: number;

  private _ticks = 0;

  private _usedSlots = 0;

  private _peakSlots = 0;

  constructor(budget: QueryResourceBudget = {}) {
    const hardCap = budget.hardMaxSlots ?? DEFAULT_MAX_SLOTS;
    this.maxSlots =
      budget.maxSlots === undefined
        ? undefined
        : effectiveSlotLimit(budget.maxSlots, hardCap);
    this.maxSteps = budget.maxSteps;
    this.maxDurationMs = budget.maxDurationMs;
    this.signal = budget.signal;
    this.stride = budget.stride ?? WORK_TICK_STRIDE;
    this.startedAt = performance.now();
  }

  /** Advances cooperative work ticks and returns an uncatchable `ResourceLimitError` on cancellation, step cap, or deadline breach. */
  tick(units = 1, forceClock = false): ResourceLimitError | undefined {
    this._ticks += units;
    if (this.signal?.aborted) {
      return steers(
        new ResourceLimitError({
          actual: this._ticks,
          limit: "cancelled",
          limitValue: 0,
          message: sandboxLimitMsg("cancelled", this._ticks, "ticks"),
        })
      );
    }
    if (this.maxSteps !== undefined && this._ticks > this.maxSteps) {
      return steers(
        new ResourceLimitError({
          actual: this._ticks,
          limit: "steps",
          limitValue: this.maxSteps,
          message: sandboxLimitMsg("steps", this.maxSteps, "steps"),
        })
      );
    }
    if (
      this.maxDurationMs !== undefined &&
      (forceClock || shouldPollBudget(this._ticks, this.stride))
    ) {
      const elapsed = performance.now() - this.startedAt;
      if (elapsed > this.maxDurationMs) {
        return steers(
          new ResourceLimitError({
            actual: Math.ceil(elapsed),
            limit: "duration",
            limitValue: this.maxDurationMs,
            message: sandboxLimitMsg("duration", this.maxDurationMs, "ms"),
          })
        );
      }
    }
    return undefined;
  }

  /** Charges `arity * rowCount` structural slots and fails closed if `maxSlots` is exceeded. */
  chargeSlots(arity: number, rowCount: number): ResourceLimitError | undefined {
    const cost = tupleSlotCost(arity, rowCount);
    if (cost === 0) {
      return undefined;
    }
    if (
      this.maxSlots !== undefined &&
      !checkedSlotBudget(this._usedSlots, cost, this.maxSlots)
    ) {
      return steers(
        new ResourceLimitError({
          actual: this._usedSlots + cost,
          limit: "slots",
          limitValue: this.maxSlots,
          message: sandboxLimitMsg("slots", this.maxSlots, "slots"),
        })
      );
    }
    this._usedSlots += cost;
    if (this._usedSlots > this._peakSlots) {
      this._peakSlots = this._usedSlots;
    }
    return undefined;
  }

  /** Releases previously charged structural slots when an intermediate batch is freed. */
  releaseSlots(arity: number, rowCount: number): void {
    const cost = tupleSlotCost(arity, rowCount);
    this._usedSlots = Math.max(0, this._usedSlots - cost);
  }

  snapshot(): ResourceUsageSnapshot {
    return {
      elapsedMs: Math.max(0, performance.now() - this.startedAt),
      peakSlots: this._peakSlots,
      ticks: this._ticks,
      usedSlots: this._usedSlots,
    };
  }
}

/** Creates a `ResourceAccount` if any limit or `AbortSignal` is configured, else `undefined` for zero-overhead unbounded execution. */
export const createResourceBudget = (
  budget?: QueryResourceBudget
): ResourceAccount | undefined => {
  if (
    budget === undefined ||
    (budget.maxSlots === undefined &&
      budget.maxSteps === undefined &&
      budget.maxDurationMs === undefined &&
      budget.signal === undefined)
  ) {
    return undefined;
  }
  return new ResourceAccount(budget);
};

/** Effect-level cooperative check helper for Datalog operators. */
export const checkBudgetEffect = (
  budget: ResourceAccount | undefined,
  units = 1,
  forceClock = false
): Effect.Effect<void, ResourceLimitError> => {
  if (budget === undefined) {
    return Effect.void;
  }
  const err = budget.tick(units, forceClock);
  return err === undefined ? Effect.void : Effect.fail(err);
};

/** Effect-level structural slot charge helper for intermediate join/fixpoint batches. */
export const chargeBudgetSlots = (
  budget: ResourceAccount | undefined,
  arity: number,
  rowCount: number
): Effect.Effect<void, ResourceLimitError> => {
  if (budget === undefined) {
    return Effect.void;
  }
  const err = budget.chargeSlots(arity, rowCount);
  return err === undefined ? Effect.void : Effect.fail(err);
};
