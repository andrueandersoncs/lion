import { isDataVal, type JsonExpr, valToJson } from "@lionlang/core";
import { Arbitrary, Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  analysisGlobalNames,
  CORE_GLOBAL_NAMES,
  makeEvaluationKernel,
  usesTypeSafeBindings,
} from "../environment";
import { analyzeSource } from "../parse";

const pick = <A>(items: readonly A[]) =>
  Arbitrary.map(
    Arbitrary.schema(
      Schema.Int.check(
        Schema.isBetween({ maximum: items.length - 1, minimum: 0 })
      )
    ),
    (at) => items[at] as A
  );

/**
 * A string a program in the editor may hold: a name bound by the 5-in-1 kernel
 * (primitives, UI, console, TypeSafe), a typo of one, a local param, or a logic var.
 */
const STRINGS = Arbitrary.flatMap(
  Arbitrary.all([
    pick([...analysisGlobalNames(["typesafe/noul"]), "x", "?x", "n/a"]),
    Arbitrary.schema(Schema.Boolean),
  ]),
  ([name, misspell]) => Arbitrary.Constant(misspell ? `${name}q` : name)
);

describe("the graph's reading of a string", () => {
  it("matches what a 5-in-1 kernel run makes of it: a binding, a logic variable, or an unbound error", async () => {
    const result = await Effect.runPromise(
      Arbitrary.checkEffect(
        Arbitrary.all([STRINGS, Arbitrary.schema(Schema.Boolean)]),
        ([text, inFn]) =>
          Effect.sync(() => {
            const program: JsonExpr = inFn ? [["fn", ["x"], text], 7] : text;
            const projection = analyzeSource(JSON.stringify(program), 1);
            const node = projection.nodes.find(
              ({ pointer }) => pointer === (inFn ? "/0/2" : "")
            );
            const kernel = makeEvaluationKernel(
              usesTypeSafeBindings(program),
              []
            );
            const outcome = kernel.eval(program);
            switch (node?.meaning?.kind) {
              case "name": {
                if (outcome.tag !== "ok") {
                  return false;
                }
                const { binding } = node.meaning;
                if (binding.kind === "parameter") {
                  return (
                    isDataVal(outcome.value) && valToJson(outcome.value) === 7
                  );
                }
                const bound = kernel.env.get(text);
                return bound !== undefined && outcome.value.tag === bound.tag;
              }
              case "logic-variable":
                return text.startsWith("?");
              case "unbound":
                return outcome.tag === "err" && node.diagnostic !== undefined;
              default:
                return false;
            }
          }),
        { runs: 200 }
      )
    );
    expect(Arbitrary.formatCheckFailure(result)).toBeUndefined();
  });

  it("names every canonical core primitive everywhere, with no run needed", () => {
    expect(analysisGlobalNames(1)).toEqual(
      expect.arrayContaining([...CORE_GLOBAL_NAMES])
    );
  });
});
