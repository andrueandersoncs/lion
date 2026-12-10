/**
 * Lion `match` special form implementing structural pattern matching in plain and logic modes.
 */

import { Effect } from "effect";
import { LogicError, logicError, notAFunction } from "@/errors/evaluation";
import { answer, resolveLogic } from "@/evaluation/asking";
import {
  andThen,
  type Compiled,
  compile,
  Pending,
  toEffect,
} from "@/evaluation/compiled";
import type { Environment, Scope } from "@/evaluation/environment";
import { applyIn } from "@/evaluation/special-forms/function";
import { suspend } from "@/evaluation/special-forms/lambda";
import { fits } from "@/logic/fit";
import { LogicValue, show } from "@/logic/terms";
import { isMatchCase, type MatchFormSchema } from "@/schemas/evaluation";
import type { LionExpressionType } from "@/schemas/lion-expression";
import { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluateResult } from "@/types/evaluation";

/** A case's function, which a value that is not one cannot be, as a call says. */
const functionOf = (fn: unknown) =>
  typeof fn === "function" ? Effect.succeed(fn) : logicError(notAFunction(fn));

/** Applies the function of the first pattern whose schema the value fits, or the fallback; without one, as Racket's `match`, a value no case fits fails. Anything is a schema: a predicate, a relation, a record or list of schemas, or a plain value. A value that is a question is asked. When the value, or what a schema says about it, is not known yet, the form waits. */
export const compileMatch = (
  expression: typeof MatchFormSchema.Type,
  scope: Scope | undefined
): Compiled => {
  const [_, subject, ...rest] = expression;
  const value = compile(subject, scope);
  const last = rest.at(-1);
  const hasFallback = !isMatchCase(last);
  const patterns = (
    (hasFallback ? rest.slice(0, -1) : rest) as (readonly [
      LionExpressionType,
      LionExpressionType,
    ])[]
  ).map(
    ([schema, fn]) => [compile(schema, scope), compile(fn, scope)] as const
  );
  const fallback = hasFallback
    ? compile(last as LionExpressionType, scope)
    : undefined;
  const applied = (fn: Compiled, made: unknown, environment: Environment) =>
    Effect.gen(function* () {
      const decoded = yield* functionOf(yield* toEffect(fn(environment, 0)));
      return yield* toEffect(
        applyIn(decoded, [made], undefined, environment, 0)
      );
    });
  const against = (made: unknown, environment: Environment): EvaluateResult =>
    Effect.gen(function* () {
      for (const [schema, fn] of patterns) {
        const shape = yield* toEffect(schema(environment, 0));
        const decoded = yield* functionOf(yield* toEffect(fn(environment, 0)));
        const fit = yield* fits(shape, made).pipe(
          Effect.provideService(LionEnvironmentService, environment)
        );
        if (fit) {
          return yield* toEffect(
            applyIn(decoded, [made], undefined, environment, 0)
          );
        }
      }
      if (fallback === undefined) {
        return yield* new LogicError({
          message: `No case of the match fits ${show(made)}, and it has no fallback: ${show(expression)}.`,
        });
      }
      return yield* applied(fallback, made, environment);
    });
  const matched = (made: unknown, environment: Environment): unknown =>
    made instanceof LogicValue
      ? resolveLogic(
          made,
          () => suspend(expression, environment, self, scope),
          (q) => Effect.flatMap(answer(q), (a) => against(a, environment))
        )
      : new Pending(against(made, environment));
  const self: Compiled = (environment, depth) => {
    const result = andThen(value(environment, depth), depth, (made) =>
      matched(made, environment)
    );
    return result instanceof Pending
      ? new Pending(
          Effect.catchTag(result.effect, "WaitingError", () =>
            suspend(expression, environment, self, scope)
          )
        )
      : result;
  };
  return self;
};

/** Canonical [match] diagnostic when match cases do not cover the subject contract. */
export const matchExhaustiveMsg = (
  subjectValue: unknown,
  schemaJson: string
): string =>
  `The cases leave out values "${subjectValue}" can have: some value of its contract, ${schemaJson}, fits no case, and the match has no fallback.`;

/** Canonical [match] diagnostic when an earlier match case already subsumes a later case. */
export const matchUnreachableMsg = (earlierIndex: number): string =>
  `This case can never be reached: every value its schema allows fits the schema of case ${earlierIndex + 1}, which comes first.`;
