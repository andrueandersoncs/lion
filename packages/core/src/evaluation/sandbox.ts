/**
 * Capability-gated sandboxed Lion evaluator enforcing read-only permissions and resource budgets.
 */

import { Effect } from "effect";
import {
  PermissionError,
  ResourceLimitError,
  steers,
} from "@/errors/evaluation";
import {
  isLimitExceeded,
  isPermissionAllowed,
} from "@/evaluation/sandbox-kernel";
import type { LogicDatabase } from "@/logic/database";
import { createResourceBudget, type ResourceAccount } from "@/logic/resource";
import { sandboxLimitMsg, sandboxPermissionMsg } from "@/logic/solver";

export interface ExecutionLimits {
  /** Maximum wall-clock duration in milliseconds, checked cooperatively. */
  readonly maxDurationMs?: number;
  /** Maximum total base facts allowed in the database after a mutation. */
  readonly maxFacts?: number;
  /** Maximum intermediate Datalog structural tuple slots allowed during query/rule evaluation. */
  readonly maxSlots?: number;
  /** Maximum evaluation steps (calls and logic forms). */
  readonly maxSteps?: number;
  /** Optional cooperative `AbortSignal` checked during evaluation and Datalog execution. */
  readonly signal?: AbortSignal;
}

export interface DatabasePermissions {
  /** Allow `relation` declarations (defaults to `!readOnly`). */
  readonly declareRelations?: boolean;
  /** Allow `schema` declarations (defaults to `!readOnly`). */
  readonly declareSchemas?: boolean;
  /** Allow adding or retracting `invariant` forms (defaults to `!readOnly`). */
  readonly mutateInvariants?: boolean;
  /** Allow adding or retracting `rule` forms (defaults to `!readOnly`). */
  readonly mutateRules?: boolean;
  /** Allow persisted `define` forms (defaults to `!readOnly`). */
  readonly persistDefinitions?: boolean;
  /**
   * Disallow all persistent mutations. Queries, `find`, `why`, `proof/*`,
   * `snapshot`, and ephemeral `assuming` counterfactuals remain allowed.
   */
  readonly readOnly?: boolean;
  /**
   * Relations that `fact` and `retract` may modify. When omitted, all
   * relations are writable unless `readOnly` is true.
   */
  readonly writableRelations?: ReadonlySet<string> | readonly string[];
}

export interface ExecutionMetrics {
  readonly durationMs: number;
  readonly steps: number;
  readonly totalFacts: number;
}

export type PermissionAction =
  | "declare-relation"
  | "declare-schema"
  | "persist-define"
  | "mutate-rule"
  | "mutate-invariant"
  | "write-fact";

/** How often `tick` checks wall-clock duration to keep overhead minimal. */
const DURATION_CHECK_STRIDE = 64;

/** Counts all base facts currently stored in `database`. */
export const countBaseFacts = (database: LogicDatabase): number => {
  let total = 0;
  for (const tuples of database.facts.values()) {
    total += tuples.size;
  }
  return total;
};

const toRelationSet = (
  relations: ReadonlySet<string> | readonly string[] | undefined
): ReadonlySet<string> | undefined => {
  if (relations === undefined) {
    return undefined;
  }
  return relations instanceof Set ? relations : new Set(relations);
};

/** Mutable per-run resource meter and permission guard, attached to `Environment`. */
export class ExecutionMeter {
  readonly limits: ExecutionLimits | undefined;

  readonly permissions: DatabasePermissions | undefined;

  private readonly startedAt: number;

  private readonly writable: ReadonlySet<string> | undefined;

  private steps = 0;

  private readonly budget: ResourceAccount | undefined;

  constructor(limits?: ExecutionLimits, permissions?: DatabasePermissions) {
    this.limits = limits;
    this.permissions = permissions;
    this.writable = toRelationSet(permissions?.writableRelations);
    this.startedAt = performance.now();
    this.budget = createResourceBudget(limits);
  }

  /** Returns the cooperative Datalog `ResourceAccount` bound to this meter's limits, if any. */
  resourceBudget(): ResourceAccount | undefined {
    return this.budget;
  }

  /** Advances the step counter and checks `signal`, `maxSteps`, and (periodically) `maxDurationMs`. Returns an uncatchable `ResourceLimitError` on breach. */
  tick(count = 1, checkClock = false): ResourceLimitError | undefined {
    this.steps += count;
    if (this.limits?.signal?.aborted) {
      return steers(
        new ResourceLimitError({
          actual: this.steps,
          limit: "cancelled",
          limitValue: 0,
          message: sandboxLimitMsg("cancelled", this.steps, "ticks"),
        })
      );
    }
    const maxSteps = this.limits?.maxSteps;
    if (maxSteps !== undefined && isLimitExceeded(this.steps, maxSteps)) {
      return steers(
        new ResourceLimitError({
          actual: this.steps,
          limit: "steps",
          limitValue: maxSteps,
          message: sandboxLimitMsg("steps", maxSteps, "steps"),
        })
      );
    }
    const maxDurationMs = this.limits?.maxDurationMs;
    if (
      maxDurationMs !== undefined &&
      (checkClock || this.steps % DURATION_CHECK_STRIDE === 0)
    ) {
      const elapsed = performance.now() - this.startedAt;
      if (isLimitExceeded(elapsed, maxDurationMs)) {
        return steers(
          new ResourceLimitError({
            actual: Math.ceil(elapsed),
            limit: "duration",
            limitValue: maxDurationMs,
            message: sandboxLimitMsg("duration", maxDurationMs, "ms"),
          })
        );
      }
    }
    return undefined;
  }

  /** Checks whether `database` is within `limits.maxFacts`. */
  checkFactLimit(database: LogicDatabase): ResourceLimitError | undefined {
    const maxFacts = this.limits?.maxFacts;
    if (maxFacts === undefined) {
      return undefined;
    }
    const total = countBaseFacts(database);
    if (isLimitExceeded(total, maxFacts)) {
      return steers(
        new ResourceLimitError({
          actual: total,
          limit: "facts",
          limitValue: maxFacts,
          message: sandboxLimitMsg("facts", maxFacts, `has ${total}`),
        })
      );
    }
    return undefined;
  }

  /** Checks whether `action` (on `target`, if applicable) is permitted. */
  checkPermission(
    action: PermissionAction,
    target?: string
  ): PermissionError | undefined {
    const permissions = this.permissions;
    if (permissions === undefined) {
      return undefined;
    }
    const allowed = isPermissionAllowed(
      action,
      permissions as Readonly<Record<string, unknown>>,
      this.writable !== undefined,
      target !== undefined && this.writable?.has(target) === true
    );
    if (allowed) {
      return undefined;
    }
    const detail = target === undefined ? action : `${action} on "${target}"`;
    return steers(
      new PermissionError({
        action,
        message: sandboxPermissionMsg(detail),
        ...(target === undefined ? {} : { target }),
      })
    );
  }

  /** Effect helper that fails with an uncatchable `PermissionError` if denied. */
  requirePermission(
    action: PermissionAction,
    target?: string
  ): Effect.Effect<void, PermissionError> {
    const error = this.checkPermission(action, target);
    return error === undefined ? Effect.void : Effect.fail(error);
  }

  /** Snapshot of the metrics collected so far. */
  snapshot(database: LogicDatabase): ExecutionMetrics {
    return {
      durationMs: Math.max(0, performance.now() - this.startedAt),
      steps: this.steps,
      totalFacts: countBaseFacts(database),
    };
  }
}
