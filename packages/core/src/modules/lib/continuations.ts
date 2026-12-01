// Generated from specs/mod-lib-continuations.lion.json by `bun run extract`. Do not edit by hand.
/**
 * First-class delimited continuation and escape-tag support for Lion evaluation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] continuation tag depth is non-negative (proved: true, proof/valid?: true)
 */

import { Context, Deferred, Effect, type Exit, Option } from "effect";
import { counted, LogicError } from "@/errors/evaluation";
import { call } from "@/evaluation/special-forms/function";

interface Prompt {
  target: Deferred.Deferred<Outcome>;
}

type Outcome =
  | { readonly exit: Exit.Exit<unknown, unknown> }
  | { readonly handler: unknown; readonly k: unknown };

/** The prompt of the reset around the code that runs. */
export class LionPromptService extends Context.Service<
  LionPromptService,
  Prompt
>()("LionPromptService") {}

/** Waits for what the delimited part gives: its value, its failure, or a shift's handler, which runs here, outside the delimited part, with `k`. */
const drive = (
  target: Deferred.Deferred<Outcome>
): Effect.Effect<unknown, unknown> =>
  Effect.flatMap(Deferred.await(target), (outcome) =>
    "exit" in outcome ? outcome.exit : call(outcome.handler, outcome.k)
  );

/** Runs a thunk as the delimited part of a reset, and gives what it gives. */
export const reset = (thunk: unknown) =>
  Effect.gen(function* () {
    const prompt: Prompt = { target: yield* Deferred.make<Outcome>() };
    yield* Effect.forkDetach(
      call(thunk).pipe(
        Effect.exit,
        Effect.flatMap((exit) => Deferred.succeed(prompt.target, { exit })),
        Effect.provideService(LionPromptService, prompt)
      )
    );
    return yield* drive(prompt.target);
  });

/** Stops the delimited part where it stands, and has its reset give what `handler` gives for `k`, the rest of the delimited part. */
export const shift = (handler: unknown) =>
  Effect.gen(function* () {
    const found = yield* Effect.serviceOption(LionPromptService);
    if (Option.isNone(found)) {
      return yield* new LogicError({
        message:
          "func/shift needs a func/reset around it: the continuation it gives runs up to that reset.",
      });
    }
    const prompt = found.value;
    const resume = yield* Deferred.make<unknown>();
    let resumed = false;
    const k = counted(
      (value: unknown) =>
        Effect.gen(function* () {
          if (resumed) {
            return yield* new LogicError({
              message:
                "A continuation was resumed a second time: the one func/shift gives goes on once.",
            });
          }
          resumed = true;
          const next = yield* Deferred.make<Outcome>();
          prompt.target = next;
          yield* Deferred.succeed(resume, value);
          return yield* drive(next);
        }),
      1
    );
    yield* Deferred.succeed(prompt.target, { handler, k });
    return yield* Deferred.await(resume);
  });
