import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { LogicDatabase } from "@/logic/database";
import { attempt } from "./programs";

it.effect.prop(
  "reject value creation on recursive columns before any facts exist",
  { invent: Schema.Boolean },
  ({ invent }) =>
    Effect.gen(function* () {
      const made = invent
        ? ["exists", ["?y"], ["next", "?x", "?y"]]
        : ["next", "?x", ["number/add", "?x", 1]];
      const check = (feedback: string) =>
        attempt(
          [
            "begin",
            ["relation", "source", ["x"]],
            ["relation", "next", ["x", "y"]],
            ["rule", made, ["source", "?x"]],
            ["rule", ["source", feedback], ["next", "?x", "?y"]],
          ],
          new LogicDatabase()
        );
      expect((yield* check("?x")).ok).toBe(true);
      const unsafe = yield* check("?y");
      expect(unsafe.ok).toBe(false);
      expect(unsafe.ok ? "" : unsafe.message).toContain(
        "introduces a new value"
      );
    }),
  { arbitrary: { runs: 6 } }
);
