import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { SKIP_SPEC_HEADS } from "../spec-grammar-helpers.ts";
import { findBareUndefinedOrNullStrings } from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const OPTIONS = { arbitrary: { runs: 40 } };

const bareNullishArb = Arbitrary.schema(
  Schema.Literals(["undefined", "null"] as const)
);

const exprTypeSlotHeadArb = Arbitrary.schema(
  Schema.Literals(["map/from", "set/from", "instanceof"] as const)
);

describe("findBareUndefinedOrNullStrings trailing type/Constructor slot skipping", () => {
  it.prop(
    "skips trailing non-expression node[2] type/Constructor slots for map/from, set/from, and instanceof while still validating node[1], surrounding expressions, and SKIP_SPEC_HEADS parity",
    {
      bareNullish: bareNullishArb,
      head: exprTypeSlotHeadArb,
      varSlug: safeIdentArb,
      whereSlug: safeIdentArb,
    },
    ({ bareNullish, head, varSlug, whereSlug }) => {
      const otherNullish = bareNullish === "undefined" ? "null" : "undefined";
      const valName = `v_${varSlug}`;
      const where = `probe_${whereSlug}`;
      const expectedDiag = `${where}: bare string "${bareNullish}" compiles as a string literal (use ["${bareNullish}"] or ["quote", "${bareNullish}"])`;
      const expectedOtherDiag = `${where}: bare string "${otherNullish}" compiles as a string literal (use ["${otherNullish}"] or ["quote", "${otherNullish}"])`;

      // These heads must not enter SKIP_SPEC_HEADS because node[1] is an expression and arity is enforced
      expect(SKIP_SPEC_HEADS.has(head)).toBe(false);

      // 1. Clean node[1] (simple and compound) skips trailing node[2] (and malformed node[3+]) nullish type/Constructor slots
      expect(
        findBareUndefinedOrNullStrings([head, valName, bareNullish], where)
      ).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(
          [head, [".", valName, "items"], bareNullish],
          where
        )
      ).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(
          [head, valName, bareNullish, otherNullish],
          where
        )
      ).toEqual([]);

      // 2. Bare nullish in node[1] (direct and nested) is STILL reported while node[2] is ignored
      expect(
        findBareUndefinedOrNullStrings([head, bareNullish, otherNullish], where)
      ).toEqual([expectedDiag]);
      expect(
        findBareUndefinedOrNullStrings(
          [head, ["array/make", valName, bareNullish], otherNullish],
          where
        )
      ).toEqual([expectedDiag]);
      expect(
        findBareUndefinedOrNullStrings(
          [head, ["??", valName, bareNullish], otherNullish],
          where
        )
      ).toEqual([expectedDiag]);

      // 3. Truncated forms do not throw and still validate node[1] when present
      expect(findBareUndefinedOrNullStrings([head], where)).toEqual([]);
      expect(findBareUndefinedOrNullStrings([head, valName], where)).toEqual(
        []
      );
      expect(
        findBareUndefinedOrNullStrings([head, bareNullish], where)
      ).toEqual([expectedDiag]);

      // 4. Nested inside bindings/lambdas/objects/blocks: clean forms produce zero diagnostics while sibling bare nullish strings are still reported
      expect(
        findBareUndefinedOrNullStrings(
          [
            "begin",
            ["define", `${valName}_out`, [head, valName, bareNullish]],
            [
              "lambda",
              [[`${valName}_p`, "unknown", [head, valName, otherNullish]]],
              [
                "return",
                { item: [head, valName, bareNullish], value: [bareNullish] },
              ],
            ],
          ],
          where
        )
      ).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(
          [
            "begin",
            ["define", `${valName}_out`, [head, valName, bareNullish]],
            ["return", otherNullish],
          ],
          where
        )
      ).toEqual([expectedOtherDiag]);
      expect(
        findBareUndefinedOrNullStrings(
          ["array/make", [head, valName, bareNullish], otherNullish],
          where
        )
      ).toEqual([expectedOtherDiag]);
      expect(
        findBareUndefinedOrNullStrings(
          { bad: otherNullish, ok: [head, valName, bareNullish] },
          where
        )
      ).toEqual([expectedOtherDiag]);
    },
    OPTIONS
  );
});
