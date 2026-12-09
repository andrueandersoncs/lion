import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  findBareUndefinedOrNullStrings as findBareNullishDirect,
  SKIP_SPEC_HEADS,
} from "../spec-grammar-helpers.ts";
import { findBareUndefinedOrNullStrings } from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const OPTIONS = { arbitrary: { runs: 40 } };

const bareNullishArb = Arbitrary.schema(
  Schema.Literals(["undefined", "null"] as const)
);

const collectionFromHeadArb = Arbitrary.schema(
  Schema.Literals(["map/from", "set/from"] as const)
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

  it.prop(
    "handles nested map/from and set/from compositions, multi-diagnostic node[1], explicit safe nullish values, union type-args, container forms, and direct helper export parity",
    {
      bareNullish: bareNullishArb,
      innerHead: collectionFromHeadArb,
      outerHead: collectionFromHeadArb,
      varSlug: safeIdentArb,
      whereSlug: safeIdentArb,
    },
    ({ bareNullish, innerHead, outerHead, varSlug, whereSlug }) => {
      const otherNullish = bareNullish === "undefined" ? "null" : "undefined";
      const valName = `v_${varSlug}`;
      const where = `probe_${whereSlug}`;
      const expectedDiag = `${where}: bare string "${bareNullish}" compiles as a string literal (use ["${bareNullish}"] or ["quote", "${bareNullish}"])`;
      const expectedOtherDiag = `${where}: bare string "${otherNullish}" compiles as a string literal (use ["${otherNullish}"] or ["quote", "${otherNullish}"])`;
      const unionTypeArg =
        outerHead === "map/from"
          ? `string, number | ${bareNullish}`
          : `string | ${bareNullish}`;

      // Direct export from spec-grammar-helpers matches re-export from spec-grammar-rules
      expect(findBareNullishDirect).toBe(findBareUndefinedOrNullStrings);

      // 1. Nested map/from and set/from skip both outer and inner node[2] type-arg slots while validating inner node[1]
      expect(
        findBareNullishDirect(
          [outerHead, [innerHead, valName, otherNullish], bareNullish],
          where
        )
      ).toEqual([]);
      expect(
        findBareNullishDirect(
          [outerHead, [innerHead, bareNullish, otherNullish], unionTypeArg],
          where
        )
      ).toEqual([expectedDiag]);

      // 2. Explicit safe nullish values and quoted nullish strings inside node[1] are accepted alongside bare/union node[2] type args
      expect(
        findBareNullishDirect(
          [
            outerHead,
            ["array/make", [bareNullish], ["quote", otherNullish]],
            bareNullish,
          ],
          where
        )
      ).toEqual([]);
      expect(
        findBareNullishDirect(
          [
            outerHead,
            ["array/make", ["array/make", valName, [otherNullish]]],
            unionTypeArg,
          ],
          where
        )
      ).toEqual([]);

      // 3. Multiple bare nullish strings inside node[1] are all reported in order while node[2] is skipped
      expect(
        findBareNullishDirect(
          [outerHead, ["array/make", bareNullish, otherNullish], bareNullish],
          where
        )
      ).toEqual([expectedDiag, expectedOtherDiag]);

      // 4. Clean and invalid forms inside cond, set-prop!, define-destr, new, ts/call-t, and for-of containers
      expect(
        findBareNullishDirect(
          [
            "begin",
            [
              "cond",
              [
                [outerHead, valName, bareNullish],
                [innerHead, valName, otherNullish],
              ],
              ["else", [outerHead, valName, unionTypeArg]],
            ],
            [
              "set-prop!",
              valName,
              bareNullish,
              [outerHead, valName, bareNullish],
            ],
            [
              "define-destr",
              `{ ${valName}_a }`,
              [`${valName}_a`],
              [outerHead, valName, bareNullish],
              otherNullish,
            ],
            ["new", bareNullish, [outerHead, valName, bareNullish]],
            [
              "ts/call-t",
              valName,
              bareNullish,
              [outerHead, valName, otherNullish],
            ],
            [
              "for-of",
              `${valName}_item`,
              [outerHead, valName, bareNullish],
              ["return", [innerHead, `${valName}_item`, otherNullish]],
            ],
          ],
          where
        )
      ).toEqual([]);
      expect(
        findBareNullishDirect(
          [
            "set-prop!",
            valName,
            otherNullish,
            [outerHead, bareNullish, otherNullish],
          ],
          where
        )
      ).toEqual([expectedDiag]);
    },
    OPTIONS
  );
});
