// Generated from specs/sf-cond.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion `cond` special form implementing conditional branching and logic-mode disjunction.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] cond branch test double negation is identity (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import { logicError, notTruth } from "@/errors/evaluation";
import { answer, resolveLogic } from "@/evaluation/asking";
import {
  andThen,
  type Compiled,
  Pending,
  toEffect,
} from "@/evaluation/compiled";
import {
  declares,
  type Environment,
  type Scope,
} from "@/evaluation/environment";
import { compile } from "@/evaluation/evaluate";
import { suspend } from "@/evaluation/special-forms/lambda";
import { LogicValue } from "@/logic/terms";
import type { CondFormSchema } from "@/schemas/evaluation";

/** Returns the result of the first case whose condition holds, or null. A condition is true or false, as a filter is, and any other value is an error; "else", unless a scope declares it, always holds. A condition that is a question, such as a relation call, is asked: it holds when it has a match. When a condition is not known yet, the whole form waits. The result runs in the place of the form, so a call there is in tail position. */
export const compileCond = (
  expression: typeof CondFormSchema.Type,
  scope: Scope | undefined
): Compiled => {
  const [_, ...cases] = expression;
  const conditions = cases.map(
    ([condition]): Compiled =>
      condition === "else" && !declares(scope, "else")
        ? () => true
        : compile(condition, scope)
  );
  const results = cases.map(([, result]) => compile(result, scope));
  const truth = (at: number, holds: unknown) =>
    typeof holds === "boolean"
      ? holds
      : new Pending(logicError(notTruth(cases[at]?.[0], holds)));
  const from = (
    first: number,
    environment: Environment,
    depth: number
  ): unknown => {
    for (let at = first; at < conditions.length; at += 1) {
      const holds = (conditions[at] as Compiled)(environment, depth);
      if (holds instanceof Pending || holds instanceof LogicValue) {
        return andThen(holds, depth, (value, now) =>
          decide(value, at, environment, now)
        );
      }
      const decided = truth(at, holds);
      if (decided instanceof Pending) {
        return decided;
      }
      if (decided) {
        return (results[at] as Compiled)(environment, depth);
      }
    }
    return null;
  };
  const decide = (
    holds: unknown,
    at: number,
    environment: Environment,
    depth: number
  ): unknown => {
    if (holds instanceof LogicValue) {
      return resolveLogic(
        holds,
        () => suspend(expression, environment, self, scope),
        (q) =>
          Effect.flatMap(answer(q), (answered) =>
            toEffect(decide(Boolean(answered), at, environment, 0))
          )
      );
    }
    const decided = truth(at, holds);
    if (decided instanceof Pending) {
      return decided;
    }
    return decided
      ? (results[at] as Compiled)(environment, depth)
      : from(at + 1, environment, depth);
  };
  const self: Compiled = (environment, depth) => from(0, environment, depth);
  return self;
};
