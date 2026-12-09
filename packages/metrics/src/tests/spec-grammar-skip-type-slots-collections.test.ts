import { describe, expect, it } from "@effect/vitest";
import { SKIP_SPEC_HEADS } from "../spec-grammar-helpers.ts";
import {
  findBareUndefinedOrNullStrings,
  SPECIAL_WALKER_HEADS,
  validateSpecAst,
} from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";
import {
  bareNullishArb,
  buildCollectionNewSpecs,
  buildExprTypeSlotSpecs,
  collectionNewHeadArb,
  expectedBareNullishDiag,
  expectedCollectionNewArityDiag,
  expectedDottedLocalDiag,
  expectedExprTypeSlotArityDiag,
  exprTypeSlotArityArb,
  exprTypeSlotHeadArb,
  extraCollectionNewCountArb,
  otherBareNullish,
  SKIP_TYPE_SLOTS_OPTIONS,
} from "./spec-grammar-skip-type-slots-helpers.ts";

describe("walkSpecExpr & findBareUndefinedOrNullStrings skip non-expression type slots for let-decl, ts/inst, collections, and instanceof", () => {
  it.prop(
    "skips non-expression type slots for let-decl and ts/inst in findBareUndefinedOrNullStrings while still validating ts/inst callees and surrounding expressions",
    {
      bareNullish: bareNullishArb,
      calleeSlug: safeIdentArb,
      varSlug: safeIdentArb,
      whereSlug: safeIdentArb,
    },
    ({ bareNullish, calleeSlug, varSlug, whereSlug }) => {
      const otherNullish = otherBareNullish(bareNullish);
      const callee = `fn_${calleeSlug}`;
      const varName = `v_${varSlug}`;
      const where = `probe_${whereSlug}`;
      const expectedDiag = expectedBareNullishDiag(where, bareNullish);
      const expectedOtherDiag = expectedBareNullishDiag(where, otherNullish);

      // 1. let-decl skips both name and type slots (including bare nullish types and truncated forms)
      expect(
        findBareUndefinedOrNullStrings(
          ["let-decl", varName, bareNullish],
          where
        )
      ).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(
          ["let-decl", bareNullish, otherNullish],
          where
        )
      ).toEqual([]);
      expect(findBareUndefinedOrNullStrings(["let-decl"], where)).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(["let-decl", bareNullish], where)
      ).toEqual([]);
      // Subsequent statements in a begin block are still checked
      expect(
        findBareUndefinedOrNullStrings(
          [
            "begin",
            ["let-decl", varName, bareNullish],
            ["set!", varName, otherNullish],
          ],
          where
        )
      ).toEqual([expectedOtherDiag]);

      // 2. ts/inst skips node[2] type-arg slot across simple and compound callees
      expect(
        findBareUndefinedOrNullStrings(["ts/inst", callee, bareNullish], where)
      ).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(
          ["ts/inst", [".", callee, "run"], bareNullish],
          where
        )
      ).toEqual([]);

      // 3. ts/inst still validates node[1] callee expression (direct and nested) while ignoring node[2]
      expect(
        findBareUndefinedOrNullStrings(
          ["ts/inst", bareNullish, otherNullish],
          where
        )
      ).toEqual([expectedDiag]);
      expect(
        findBareUndefinedOrNullStrings(
          ["ts/inst", ["??", callee, bareNullish], otherNullish],
          where
        )
      ).toEqual([expectedDiag]);

      // 4. Truncated ts/inst forms do not throw and still validate node[1] when present
      expect(findBareUndefinedOrNullStrings(["ts/inst"], where)).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(["ts/inst", callee], where)
      ).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(["ts/inst", bareNullish], where)
      ).toEqual([expectedDiag]);
    },
    SKIP_TYPE_SLOTS_OPTIONS
  );

  it.prop(
    "skips non-expression node[1] type-arg slots for map/new, set/new, and weakmap/new in findBareUndefinedOrNullStrings while preserving surrounding expression checks and SKIP_SPEC_HEADS parity",
    {
      bareNullish: bareNullishArb,
      collHead: collectionNewHeadArb,
      varSlug: safeIdentArb,
      whereSlug: safeIdentArb,
    },
    ({ bareNullish, collHead, varSlug, whereSlug }) => {
      const otherNullish = otherBareNullish(bareNullish);
      const varName = `c_${varSlug}`;
      const where = `probe_${whereSlug}`;
      const expectedOtherDiag = expectedBareNullishDiag(where, otherNullish);

      // Collection constructors must not enter SKIP_SPEC_HEADS (walkCallForm enforces map/new & weakmap/new arity)
      expect(SKIP_SPEC_HEADS.has(collHead)).toBe(false);

      // 1. Direct zero-arg, typed nullish, and malformed extra-slot forms are skipped cleanly
      expect(findBareUndefinedOrNullStrings([collHead], where)).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings([collHead, bareNullish], where)
      ).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(
          [collHead, bareNullish, otherNullish],
          where
        )
      ).toEqual([]);

      // 2. Clean compound expressions containing collection constructors with nullish type args produce zero diagnostics
      expect(
        findBareUndefinedOrNullStrings(
          [
            "begin",
            ["let-decl", `${varName}_decl`, bareNullish],
            ["define", varName, [collHead, bareNullish]],
            ["define", `${varName}_inst`, ["ts/inst", varName, bareNullish]],
            [
              "return",
              { items: [collHead, otherNullish], value: [bareNullish] },
            ],
          ],
          where
        )
      ).toEqual([]);

      // 3. Sibling and surrounding bare nullish expressions are still reported
      expect(
        findBareUndefinedOrNullStrings(
          [
            "begin",
            ["define", varName, [collHead, bareNullish]],
            ["return", otherNullish],
          ],
          where
        )
      ).toEqual([expectedOtherDiag]);
      expect(
        findBareUndefinedOrNullStrings(
          [
            "begin",
            ["define", varName, [collHead, bareNullish]],
            ["set!", varName, otherNullish],
          ],
          where
        )
      ).toEqual([expectedOtherDiag]);
      expect(
        findBareUndefinedOrNullStrings(
          ["array/make", [collHead, bareNullish], otherNullish],
          where
        )
      ).toEqual([expectedOtherDiag]);
      expect(
        findBareUndefinedOrNullStrings(
          { bad: otherNullish, ok: [collHead, bareNullish] },
          where
        )
      ).toEqual([expectedOtherDiag]);
    },
    SKIP_TYPE_SLOTS_OPTIONS
  );

  it.prop(
    "skips non-expression type-arg slots for map/new, set/new, and weakmap/new in walkSpecExpr while enforcing at-most-1-arg arity",
    {
      collectionHead: collectionNewHeadArb,
      extraArgCount: extraCollectionNewCountArb,
      fnSlug: safeIdentArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      typeMemberSlug: safeIdentArb,
    },
    (input) => {
      expect(SPECIAL_WALKER_HEADS.has(input.collectionHead)).toBe(true);

      const { badAritySpec, fnName, okSpec } = buildCollectionNewSpecs(input);

      // 1. 0-arg and 1-arg forms with a shadowed-local dotted type-arg string pass cleanly
      expect(validateSpecAst(okSpec, new Map())).toEqual([]);

      // 2. 2+ args are rejected with the exact arity diagnostic (and no spurious dotted-string error)
      expect(validateSpecAst(badAritySpec, new Map())).toEqual([
        expectedCollectionNewArityDiag(
          fnName,
          input.collectionHead,
          input.extraArgCount
        ),
      ]);
    },
    SKIP_TYPE_SLOTS_OPTIONS
  );

  it.prop(
    "skips non-expression type-arg/Constructor slots for map/from, set/from, and instanceof in walkSpecExpr while validating expr[1] and enforcing arity",
    {
      argCount: exprTypeSlotArityArb,
      fnSlug: safeIdentArb,
      head: exprTypeSlotHeadArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      propSlug: safeIdentArb,
      typeMemberSlug: safeIdentArb,
    },
    (input) => {
      expect(SPECIAL_WALKER_HEADS.has(input.head)).toBe(true);

      const {
        aritySpec,
        arityValid,
        badArityAndValueSpec,
        badValueSpec,
        dottedBadExpr,
        fnName,
        okSpec,
        paramName,
      } = buildExprTypeSlotSpecs(input);
      const expectedDottedDiag = expectedDottedLocalDiag(
        fnName,
        dottedBadExpr,
        paramName,
        input.propSlug
      );

      // 1. Valid arity with shadowed-local dotted type-arg / Constructor slot passes cleanly
      expect(validateSpecAst(okSpec, new Map())).toEqual([]);

      // 2. Dotted string in expr[1] is STILL rejected even when expr[2] is a dotted type/Constructor
      expect(validateSpecAst(badValueSpec, new Map())).toEqual([
        expectedDottedDiag,
      ]);

      // 3. Arity checks hold across all argCounts 0..4 and never leak dotted errors from non-expression slots
      const arityErrs = validateSpecAst(aritySpec, new Map());
      if (arityValid) {
        expect(arityErrs).toEqual([]);
      } else {
        expect(arityErrs).toEqual([
          expectedExprTypeSlotArityDiag(fnName, input.head, input.argCount),
        ]);
      }

      // 4. When arity is invalid and argCount >= 1, expr[1] is still validated alongside the arity error
      if (badArityAndValueSpec !== undefined) {
        const combinedErrs = validateSpecAst(badArityAndValueSpec, new Map());
        expect(combinedErrs).toHaveLength(2);
        expect(combinedErrs[1]).toBe(expectedDottedDiag);
      }
    },
    SKIP_TYPE_SLOTS_OPTIONS
  );
});
