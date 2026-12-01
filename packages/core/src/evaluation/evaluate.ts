// Generated from specs/eval-evaluate.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Core Lion expression evaluator entrypoint dispatching primitives, records, and S-expression forms.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] evaluation recursion depth is non-negative (proved: true, proof/valid?: true)
 */

import { Effect, pipe } from "effect";
import { compileArray } from "@/evaluation/base-forms/array";
import { compilePrimitive } from "@/evaluation/base-forms/primitive";
import { compileRecord } from "@/evaluation/base-forms/record";
import { type Compiled, toEffect } from "@/evaluation/compiled";
import {
  asWritten,
  makeEnvironment,
  predeclare,
  type Scope,
} from "@/evaluation/environment";
import { declaredIn, definedIn } from "@/evaluation/hoisting";
import {
  type DatabasePermissions,
  type ExecutionLimits,
  ExecutionMeter,
  type ExecutionMetrics,
} from "@/evaluation/sandbox";
import { compileBegin, isBegin } from "@/evaluation/special-forms/begin.ts";
import {
  definitionBindings,
  LogicDatabase,
  relationBindings,
  schemaBindings,
} from "@/logic/database";
import { nameFunctions } from "@/logic/terms";
import { type Watched, watchQuery } from "@/logic/watch";
import { Exact } from "@/numbers/exact";
import type { JsonPrimitiveType } from "@/schemas/json-primitive";
import {
  decodeExpression,
  type LionExpressionType,
  type LionRecordExpressionType,
} from "@/schemas/lion-expression";
import { LionDatabaseService } from "@/services/database";
import { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluateResult } from "@/types/evaluation";

export interface RunOptions {
  /**
   * Relations, schemas, facts, and rules to start from. Defaults to an empty
   * database. The database's relations and schemas are bound by name, unless
   * the environment binds the same name.
   */
  readonly database?: LogicDatabase;
  /** Cooperative execution limits (`maxSteps`, `maxDurationMs`, `maxFacts`). */
  readonly limits?: ExecutionLimits;
  /** Called on exit (success or failure) with execution usage metrics. */
  readonly onMetrics?: (metrics: ExecutionMetrics) => void;
  /** Fine-grained write capabilities for persistent database mutations. */
  readonly permissions?: DatabasePermissions;
}

/** Compiles an expression: JSON that `run` or `eval` has checked, written in `scope`. The scope settles what each string means: a name it declares, or data. What it compiles to holds its parts compiled, so a lambda's body is compiled once and runs compiled every time the lambda is called. Nothing else keeps it: once the code that holds it is gone, so is the compiled code. */
export const compile = (
  expression: LionExpressionType,
  scope: Scope | undefined
): Compiled => {
  if (Array.isArray(expression)) {
    return compileArray(expression, scope);
  }
  return typeof expression === "object" &&
    expression !== null &&
    !(expression instanceof Exact)
    ? compileRecord(expression as LionRecordExpressionType, scope)
    : compilePrimitive(expression as JsonPrimitiveType, scope);
};

/** Compiles each expression in the same scope. */
export const compileAll = (
  expressions: readonly LionExpressionType[],
  scope: Scope | undefined
): Compiled[] => expressions.map((expression) => compile(expression, scope));

/** Evaluates an expression in the scope of the evaluation. */
export const evaluate = (expression: LionExpressionType): EvaluateResult =>
  Effect.flatMap(Effect.service(LionEnvironmentService), (environment) =>
    toEffect(compile(expression, asWritten(environment))(environment, 0))
  );

/** Compiles a program. A `begin` there is the program's own: it runs its forms one at a time, and never waits as a whole. */
const compileProgram = (
  program: LionExpressionType,
  scope: Scope | undefined
) =>
  isBegin(program, scope)
    ? compileBegin(program, scope, true)
    : compile(program, scope);

/** The top scope of a run: the environment's bindings, the database's relations and schemas, and every name the program defines or declares, from the start. */
const topScope = (
  program: LionExpressionType,
  bindings: Record<string, unknown>,
  meter?: ExecutionMeter
) => {
  const top = makeEnvironment(bindings, undefined, true, meter);
  predeclare(top.bindings, [
    ...definedIn(program, top),
    ...declaredIn(program, top),
  ]);
  return top;
};

export const run = (
  expression: unknown,
  environment: Record<string, unknown>,
  options: RunOptions = {}
) =>
  Effect.suspend(() => {
    const database = options.database ?? new LogicDatabase();
    const meter =
      options.limits !== undefined ||
      options.permissions !== undefined ||
      options.onMetrics !== undefined
        ? new ExecutionMeter(options.limits, options.permissions)
        : undefined;
    nameFunctions(environment);
    const evaluated = pipe(
      decodeExpression(expression),
      Effect.flatMap((program) => {
        const top = topScope(
          program,
          {
            ...relationBindings(database),
            ...schemaBindings(database),
            ...definitionBindings(database),
            ...environment,
          },
          meter
        );
        return Effect.suspend(() =>
          toEffect(compileProgram(program, asWritten(top))(top, 0))
        ).pipe(Effect.provideService(LionEnvironmentService, top));
      }),
      Effect.provideService(LionDatabaseService, database)
    );
    const report = options.onMetrics;
    if (report === undefined || meter === undefined) {
      return evaluated;
    }
    return evaluated.pipe(
      Effect.onExit(() => Effect.sync(() => report(meter.snapshot(database))))
    );
  });

/** Evaluates `expression` like `run` and returns both its value and the recorded `ExecutionMetrics` (`steps`, `durationMs`, `totalFacts`). */
export const runWithMetrics = (
  expression: unknown,
  environment: Record<string, unknown>,
  options: Omit<RunOptions, "onMetrics"> = {}
) =>
  Effect.suspend(() => {
    let captured: ExecutionMetrics | undefined;
    return Effect.map(
      run(expression, environment, {
        ...options,
        onMetrics: (metrics) => {
          captured = metrics;
        },
      }),
      (value) => ({ metrics: captured as ExecutionMetrics, value })
    );
  });

/** Watches a query of a database from host code: `query` is Lion code, such as a `find`, run as `run` runs it against the database. Gives the answers now and a function that stops the watching; `onChange` is called after each change a `fact`, `retract`, `rule`, or `invariant` form makes that adds or takes away an answer, with the answers that came and went. */
export const watch = (
  query: unknown,
  environment: Record<string, unknown>,
  database: LogicDatabase,
  onChange: (watched: Watched) => void
) =>
  watchQuery(database, () => run(query, environment, { database }), onChange);
