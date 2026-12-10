/**
 * Compiled expression cache and fast-path evaluator wrapper.
 */

import { Effect, Exit } from "effect";
import {
  asWritten,
  type Environment,
  type Scope,
} from "@/evaluation/environment";
import type { LionExpressionType } from "@/schemas/lion-expression";
import { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluateResult } from "@/types/evaluation";

interface Made {
  readonly before: Made | undefined;
  readonly values: readonly unknown[];
}

export type Compiled = (environment: Environment, depth: number) => unknown;

export type CompileFn = (
  expression: LionExpressionType,
  scope: Scope | undefined
) => Compiled;

export type ApplyInFn = (
  fn: unknown,
  args: readonly unknown[],
  callee: unknown,
  environment: Environment | undefined,
  depth: number | undefined
) => unknown;

let registeredCompile: CompileFn | undefined;

let registeredApplyIn: ApplyInFn | undefined;

/** The rest of an evaluation, as an Effect that makes its value. */
export class Pending {
  readonly effect: EvaluateResult;

  constructor(effect: EvaluateResult) {
    this.effect = effect;
  }
}

/** What compiled code gave, as an Effect. */
export const toEffect = (result: unknown): EvaluateResult =>
  result instanceof Pending ? result.effect : Effect.succeed(result);

/** Goes on with what compiled code gave: now, at the same depth, or once the Effect has made it, at the bottom of a fresh stack. */
export const andThen = (
  result: unknown,
  depth: number,
  next: (value: unknown, depth: number) => unknown
): unknown =>
  result instanceof Pending
    ? new Pending(
        Effect.flatMap(result.effect, (value) => toEffect(next(value, 0)))
      )
    : next(result, depth);

/** What a called function returned, for compiled code: a value, or an Effect. A finished Effect gives its value or its error right away. Any other runs in the scope of the call, as it would if the caller were an Effect too. */
export const returned = (
  result: unknown,
  environment: Environment | undefined
): unknown => {
  if (!Effect.isEffect(result)) {
    return result;
  }
  const effect = result as EvaluateResult;
  if (Exit.isExit(effect)) {
    return Exit.isSuccess(effect) ? effect.value : new Pending(effect);
  }
  return new Pending(
    environment === undefined
      ? effect
      : Effect.provideService(effect, LionEnvironmentService, environment)
  );
};

const joined = (made: Made) => {
  const parts: (readonly unknown[])[] = [];
  for (let at: Made | undefined = made; at !== undefined; at = at.before) {
    parts.push(at.values);
  }
  return parts.reverse().flat();
};

/** Runs compiled nodes in order and gives their values, as a list. Each runs once the one before it has a value, so an error stops the rest. Each time a node needs Effect, the values made before it are kept as they are, so a long list of such nodes takes time in proportion to its length. */
export const runAll = (
  nodes: readonly Compiled[],
  environment: Environment,
  depth: number,
  from = 0,
  before?: Made
): unknown[] | Pending => {
  const values: unknown[] = [];
  for (let at = from; at < nodes.length; at += 1) {
    const value = (nodes[at] as Compiled)(environment, depth);
    if (value instanceof Pending) {
      const done: Made = { values, before };
      return new Pending(
        Effect.flatMap(value.effect, (made) =>
          toEffect(
            runAll(nodes, environment, 0, at + 1, {
              values: [made],
              before: done,
            })
          )
        )
      );
    }
    values.push(value);
  }
  return before === undefined ? values : joined({ values, before });
};

/** Registers the root Lion expression compiler (breaks static circular imports with special-forms and base-forms). */
export const registerCompiler = (fn: CompileFn): void => {
  registeredCompile = fn;
};

/** Compiles a checked Lion expression in `scope` via the registered root compiler. */
export const compile = (
  expression: LionExpressionType,
  scope: Scope | undefined
): Compiled => (registeredCompile as CompileFn)(expression, scope);

/** Compiles each expression in the same scope. */
export const compileAll = (
  expressions: readonly LionExpressionType[],
  scope: Scope | undefined
): Compiled[] => expressions.map((expression) => compile(expression, scope));

/** Registers `applyIn` from special-forms/function (breaks static circular import with special-forms/lambda). */
export const registerApplyIn = (fn: ApplyInFn): void => {
  registeredApplyIn = fn;
};

/** Dispatches a function call through the registered `applyIn` evaluator. */
export const dispatchApplyIn = (
  fn: unknown,
  args: readonly unknown[],
  callee: unknown,
  environment: Environment | undefined,
  depth: number | undefined
): unknown =>
  (registeredApplyIn as ApplyInFn)(fn, args, callee, environment, depth);

/** Evaluates an expression in the scope of the evaluation. */
export const evaluate = (expression: LionExpressionType): EvaluateResult =>
  Effect.flatMap(Effect.service(LionEnvironmentService), (environment) =>
    toEffect(compile(expression, asWritten(environment))(environment, 0))
  );

/** How many calls deep compiled code goes on the JavaScript stack before a call starts again at the bottom of it. */
export const DEEPEST = 100;
