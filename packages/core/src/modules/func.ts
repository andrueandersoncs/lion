// Generated from specs/mod-func.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion standard library `function/*` composition, application, and higher-order utilities.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] function predicate negation is an involution (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import {
  atLeast,
  counted,
  countOf,
  failureRecord,
  isCatchable,
  raised,
  takes,
  wrongArgument,
} from "@/errors/evaluation";
import { apply, call } from "@/evaluation/special-forms/function";
import { builtBy, type LionFunction, logicFunction } from "@/logic/terms";
import { reset, shift } from "@/modules/lib/continuations";

/** Calls a function with `obj` as `this`, and with the arguments given and then the items of the last, a list, as Scheme's `apply` and JavaScript's `Function.prototype.apply` spread it: `["func/apply", f, null, 1, ["array/make", 2, 3]]` is `[f, 1, 2, 3]`. A Lion function returns an Effect, which runs, so the result is what calling the function directly returns. */
const applying: LionFunction = takes(
  atLeast(3),
  (fn: unknown, obj: unknown, ...args: unknown[]) => {
    const last = args.at(-1);
    if (!Array.isArray(last)) {
      return Effect.fail(
        wrongArgument(applying, args.length + 1, "a list", last)
      );
    }
    return Effect.suspend(() => {
      const result = (fn as (...given: unknown[]) => unknown).apply(obj, [
        ...args.slice(0, -1),
        ...last,
      ]);
      return Effect.isEffect(result)
        ? (result as Effect.Effect<unknown, unknown>)
        : Effect.succeed(result);
    });
  }
);

const partial: LionFunction = logicFunction(
  takes(atLeast(1), (fn: unknown, ...args: unknown[]) => {
    const made = builtBy(
      logicFunction((...more: unknown[]) => apply(fn, [...args, ...more])),
      partial,
      [fn, ...args]
    );
    const count = countOf(fn);
    return Effect.succeed(
      count === undefined
        ? made
        : counted(made, [
            Math.max(0, count[0] - args.length),
            Math.max(0, count[1] - args.length),
          ])
    );
  })
);

export const module = {
  symbol: Symbol("func"),
  bind: takes(
    atLeast(2),
    (fn: (...args: unknown[]) => unknown, obj: unknown, ...args: unknown[]) =>
      Effect.succeed(fn.bind(obj, ...args))
  ),
  apply: applying,
  callback: takes(1, (fn: unknown) =>
    Effect.map(Effect.context<never>(), (context) => (...given: unknown[]) => {
      const most = countOf(fn)?.[1] ?? given.length;
      const args = given.slice(0, most);
      const called = typeof fn === "function" ? fn(...args) : fn;
      return Effect.isEffect(called)
        ? Effect.runPromise(
            Effect.provideContext(called as Effect.Effect<unknown>, context)
          ).catch((error) => {
            console.error(error);
            throw error;
          })
        : called;
    })
  ),
  partial,
  catch: takes(2, (thunk: unknown, handler: unknown) =>
    Effect.catchIf(call(thunk), isCatchable, (error) =>
      call(handler, failureRecord(error))
    )
  ),
  reset: takes(1, reset),
  shift: takes(1, shift),
  raise: takes(1, (value: unknown) => Effect.fail(raised(value))),
};
