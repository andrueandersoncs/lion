import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { analyzeSource, searchProjection } from "../parse";

const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{5,10}$/))
);

describe("REPL searchProjection BM25 + fuzzy ranking", () => {
  it.prop(
    "ranks matching Lion AST nodes via BM25 and recovers 1-edit typos via fuzzy fallback",
    {
      sym: identArb,
    },
    ({ sym }) => {
      const src = JSON.stringify([
        "begin",
        ["define", sym, 42],
        ["number/add", sym, 1],
      ]);
      const proj = analyzeSource(src, 1);
      expect(proj.status).toBe("valid");

      const exact = searchProjection(proj, sym);
      expect(exact.length).toBeGreaterThan(0);

      const typo = `${sym[1]}${sym[0]}${sym.slice(2)}`;
      if (typo !== sym) {
        const fuzzy = searchProjection(proj, typo);
        expect(fuzzy.length).toBeGreaterThan(0);
      }
    },
    { arbitrary: { runs: 40 } }
  );
});
