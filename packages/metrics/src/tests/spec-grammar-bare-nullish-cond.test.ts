import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { findBareUndefinedOrNullStrings } from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const OPTIONS = { arbitrary: { runs: 40 } };

const bareNullishArb = Arbitrary.schema(
  Schema.Literals(["undefined", "null"] as const)
);

const specialHeadIdentArb = Arbitrary.schema(
  Schema.Literals(["quote", "as", "define", "let-decl", "new"] as const)
);

describe("findBareUndefinedOrNullStrings cond clause traversal", () => {
  it.prop(
    "visits cond clause[0] test expressions (when not else) and consequents including nested, multi-expression, special-head, and malformed clauses",
    {
      bareNullish: bareNullishArb,
      specialHead: specialHeadIdentArb,
      varSlug: safeIdentArb,
      whereSlug: safeIdentArb,
    },
    ({ bareNullish, specialHead, varSlug, whereSlug }) => {
      const otherNullish = bareNullish === "undefined" ? "null" : "undefined";
      const valName = `v_${varSlug}`;
      const where = `probe_${whereSlug}`;
      const expectedDiag = `${where}: bare string "${bareNullish}" compiles as a string literal (use ["${bareNullish}"] or ["quote", "${bareNullish}"])`;
      const expectedOtherDiag = `${where}: bare string "${otherNullish}" compiles as a string literal (use ["${otherNullish}"] or ["quote", "${otherNullish}"])`;

      // 1. Clean cond with proper nullish literals and quoted strings produces zero diagnostics
      expect(
        findBareUndefinedOrNullStrings(
          [
            "cond",
            [
              ["value/equals?", valName, [bareNullish]],
              ["quote", otherNullish],
            ],
            [["value/equals?", valName, ["quote", bareNullish]], valName],
            ["else", [otherNullish]],
          ],
          where
        )
      ).toEqual([]);

      // 2. Direct and compound bare nullish in clause[0] test expressions are reported
      expect(
        findBareUndefinedOrNullStrings(
          ["cond", [bareNullish, valName], ["else", valName]],
          where
        )
      ).toEqual([expectedDiag]);
      expect(
        findBareUndefinedOrNullStrings(
          [
            "cond",
            [["value/equals?", valName, bareNullish], valName],
            ["else", valName],
          ],
          where
        )
      ).toEqual([expectedDiag]);
      expect(
        findBareUndefinedOrNullStrings(
          [
            "cond",
            [["and", valName, ["??", valName, bareNullish]], valName],
            ["else", valName],
          ],
          where
        )
      ).toEqual([expectedDiag]);

      // 3. Multi-clause and multi-expression consequents report test and consequent diagnostics in source order while skipping "else"
      expect(
        findBareUndefinedOrNullStrings(
          [
            "cond",
            [bareNullish, valName, otherNullish],
            [["value/equals?", valName, otherNullish], bareNullish],
            ["else", valName, bareNullish],
          ],
          where
        )
      ).toEqual([
        expectedDiag,
        expectedOtherDiag,
        expectedOtherDiag,
        expectedDiag,
        expectedDiag,
      ]);

      // 4. Clause test identifier matching a special/skip spec head does not swallow consequent validation
      expect(
        findBareUndefinedOrNullStrings(
          ["cond", [specialHead, bareNullish], ["else", valName]],
          where
        )
      ).toEqual([expectedDiag]);

      // 5. Nested cond expressions inside clause[0] tests and consequents (including else) are traversed
      expect(
        findBareUndefinedOrNullStrings(
          [
            "cond",
            [
              [
                "cond",
                [["value/equals?", valName, bareNullish], true],
                ["else", false],
              ],
              valName,
            ],
            ["else", ["cond", [valName, otherNullish], ["else", valName]]],
          ],
          where
        )
      ).toEqual([expectedDiag, expectedOtherDiag]);

      // 6. Truncated and non-array malformed cond clauses do not throw and still report bare nullish strings
      expect(findBareUndefinedOrNullStrings(["cond"], where)).toEqual([]);
      expect(findBareUndefinedOrNullStrings(["cond", []], where)).toEqual([]);
      expect(findBareUndefinedOrNullStrings(["cond", ["else"]], where)).toEqual(
        []
      );
      expect(findBareUndefinedOrNullStrings(["cond", null], where)).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(["cond", [bareNullish]], where)
      ).toEqual([expectedDiag]);
      expect(
        findBareUndefinedOrNullStrings(["cond", bareNullish], where)
      ).toEqual([expectedDiag]);
    },
    OPTIONS
  );
});
