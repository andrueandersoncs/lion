import { it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { sequence } from "./order.mjs";

const limit = Number(process.env.LION_HISTORIES ?? 100);
if (!Number.isSafeInteger(limit) || limit < 1) {
  throw new RangeError("Invalid history count");
}
it.effect.prop(
  "single changes and hot histories preserve preview, restoration and commit order",
  {
    actions: Arbitrary.array(
      Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8 }))
      ),
      { minLength: 8, maxLength: 16 }
    ),
  },
  ({ actions }) => Effect.promise(() => sequence(3, actions)),
  { arbitrary: { runs: limit } }
);
