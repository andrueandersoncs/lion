import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Schema } from "effect";
import { call } from "@/evaluation/special-forms/function";
import { LionPromptService, shift } from "@/modules/lib/continuations";

describe("delimited continuation targets", () => {
  it.effect.prop(
    "first resume delivers to a fresh prompt and the second fails synchronously",
    { v: Schema.Boolean },
    ({ v }) =>
      Effect.gen(function* () {
        const initial = yield* Deferred.make<
          | { exit: Exit.Exit<unknown, unknown> }
          | { handler: unknown; k: unknown }
        >();
        const prompt = { target: initial };
        const paused = yield* shift(null).pipe(
          Effect.provideService(LionPromptService, prompt),
          Effect.forkChild
        );
        const event = yield* Deferred.await(initial);
        if (!("k" in event)) {
          throw new Error("Missing continuation");
        }
        const resumed = yield* Effect.forkChild(call(event.k, v));
        expect(yield* Fiber.join(paused)).toBe(v);
        expect(prompt.target).not.toBe(initial);
        yield* Deferred.succeed(prompt.target, { exit: Exit.succeed(v) });
        expect(yield* Fiber.join(resumed)).toBe(v);
        const second = Effect.runSyncExit(call(event.k, v).pipe(Effect.result));
        expect(second).toMatchObject({
          _tag: "Success",
          value: {
            _tag: "Failure",
            failure: {
              message: expect.stringContaining("resumed a second time"),
            },
          },
        });
      }),
    { arbitrary: { runs: 4 } }
  );
});
