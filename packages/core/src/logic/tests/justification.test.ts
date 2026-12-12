import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { makeEnvironment } from "@/evaluation/environment";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import { justify } from "@/logic/model";
import { stdlib } from "@/modules";
import { LionEnvironmentService } from "@/services/evaluation";

describe("justification after coalescing rows", () => {
  it.effect.prop(
    "the least binding explains the final row regardless of input order",
    {
      a: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
      ),
    },
    ({ a }) =>
      Effect.gen(function* () {
        const database = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "source", ["key", "value"]],
            ["relation", "answer", ["key"]],
            ["rule", ["answer", "?k"], ["source", "?k", "?v"]],
            ["fact", ["source", 1, a + 2], ["source", 1, a]],
            ["query", ["answer", "?k"]],
          ],
          stdlib,
          { database }
        );
        const model = database.model;
        const rules = model?.strata.get("answer")?.rules;
        const relation = rules?.[0]?.head.relation;
        if (!(model && rules && relation)) {
          throw new Error("No derived answer");
        }
        yield* justify(model, rules, new Map([["answer", relation]]), {
          equal: new Map(),
          invented: new Set(),
        }).pipe(
          Effect.provideService(LionEnvironmentService, makeEnvironment(stdlib))
        );
        const match = model.told.get("answer")?.values().next().value;
        expect(match?.vars.get("v")).toBe(a);
      }),
    { arbitrary: { runs: 8 } }
  );
});
