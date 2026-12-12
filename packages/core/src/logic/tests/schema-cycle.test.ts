import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { readsOnlyArguments } from "@/logic/terms";
import { stdlib } from "@/modules";

describe("recursive schema discharge", () => {
  it.effect.prop(
    "an unproductive cycle returns false without re-entering the same predicate",
    { value: Schema.Boolean },
    ({ value }) =>
      Effect.gen(function* () {
        let calls = 0;
        // Count visits before the self-edge. Bound the observation even if cycle detection is removed.
        const once = (v: unknown) =>
          ++calls > 2
            ? Effect.die(new Error("Unexpected schema re-entry"))
            : Effect.succeed(typeof v === "number");
        readsOnlyArguments({ once });
        const exit = yield* run(
          [
            "begin",
            ["schema", "Node", ["schema/anyOf", "once", "Node"]],
            [
              "array/make",
              ["schema/fits?", value, "Node"],
              ["schema/fits?", 42, "Node"],
            ],
          ],
          { ...stdlib, once }
        ).pipe(Effect.exit);
        expect(exit).toMatchObject({ _tag: "Success", value: [false, true] });
        expect(calls).toBe(2);
      }),
    { arbitrary: { runs: 4 } }
  );
});
