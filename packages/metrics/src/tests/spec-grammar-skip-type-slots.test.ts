import { describe, expect, it } from "@effect/vitest";
import { SKIP_SPEC_HEADS } from "../spec-grammar-helpers.ts";
import {
  findBareUndefinedOrNullStrings,
  SPECIAL_WALKER_HEADS,
  validateSpecAst,
} from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";
import {
  bareGlobalArb,
  bareNullishArb,
  buildCollectionNewSpecs,
  buildDestrBindSpecs,
  buildExprTypeSlotSpecs,
  buildLetDeclSpecs,
  buildSimpleBindSpecs,
  buildTsCallAndInstSpecs,
  collectionNewHeadArb,
  destrBindHeadArb,
  expectedBareNullishDiag,
  expectedCollectionNewArityDiag,
  expectedDottedLocalDiag,
  expectedExprTypeSlotArityDiag,
  exprTypeSlotArityArb,
  exprTypeSlotHeadArb,
  extraCollectionNewCountArb,
  makeSkipTypeSlotsBaseSpec,
  otherBareNullish,
  patKindArb,
  SKIP_TYPE_SLOTS_OPTIONS,
  simpleBindHeadArb,
} from "./spec-grammar-skip-type-slots-helpers.ts";

describe("walkSpecExpr SPECIAL_WALKERS skip non-expression type annotation and type-arg slots", () => {
  it.prop(
    "skips trailing type annotations in define/let while still validating initializer expressions across functions, methods, top-level statements, and for-loop inits",
    {
      bindHead: simpleBindHeadArb,
      fnSlug: safeIdentArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      propSlug: safeIdentArb,
      typeMemberSlug: safeIdentArb,
    },
    (input) => {
      const { badInitSpec, dottedBadInit, fnName, okSpec, paramName } =
        buildSimpleBindSpecs(input);

      // 1. Dotted type annotation matching shadowed local passes cleanly in function, method, top-level stmt, and for-init
      expect(validateSpecAst(okSpec, new Map())).toEqual([]);

      // 2. Dotted string in the initializer slot (expr[2]) is STILL rejected even when expr[3] is a valid type annotation
      expect(validateSpecAst(badInitSpec, new Map())).toEqual([
        expectedDottedLocalDiag(
          fnName,
          dottedBadInit,
          paramName,
          input.propSlug
        ),
      ]);
    },
    SKIP_TYPE_SLOTS_OPTIONS
  );

  it.prop(
    "skips trailing type annotations in define-destr/let-destr while still validating initializer expressions",
    {
      destrHead: destrBindHeadArb,
      fnSlug: safeIdentArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      patKind: patKindArb,
      propSlug: safeIdentArb,
      typeMemberSlug: safeIdentArb,
    },
    (input) => {
      const { badInitSpec, dottedBadInit, fnName, okSpec, paramName } =
        buildDestrBindSpecs(input);

      // 1. Dotted type annotation in expr[4] is skipped cleanly
      expect(validateSpecAst(okSpec, new Map())).toEqual([]);

      // 2. Dotted string or invalid operator in expr[3] initializer is STILL caught while expr[4] is ignored
      expect(validateSpecAst(badInitSpec, new Map())).toEqual([
        expectedDottedLocalDiag(
          fnName,
          dottedBadInit,
          paramName,
          input.propSlug
        ),
      ]);
    },
    SKIP_TYPE_SLOTS_OPTIONS
  );

  it.prop(
    "skips type-arg slot in ts/call-t and ts/inst inside SPECIAL_WALKERS while still validating callee, call args, bare globals, and call arity",
    {
      argSlug: safeIdentArb,
      bareGlobal: bareGlobalArb,
      calleeSlug: safeIdentArb,
      fnSlug: safeIdentArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      typeMemberSlug: safeIdentArb,
    },
    (input) => {
      expect(SPECIAL_WALKER_HEADS.has("ts/call-t")).toBe(true);
      expect(SPECIAL_WALKER_HEADS.has("ts/inst")).toBe(true);

      const {
        arities,
        badCallTSpec,
        badInstSpec,
        dottedBadExpr,
        dottedType,
        helperName,
        okSpec,
        truncatedSpec,
      } = buildTsCallAndInstSpecs(input);

      // 1. Valid ts/call-t and ts/inst with dotted local namespace type-arg pass in both function body and constant
      expect(validateSpecAst(okSpec, arities)).toEqual([]);

      // 2. ts/call-t still validates callee (expr[1]), call args (expr[3..]), arity, and bare globals while skipping expr[2]
      const callTErrs = validateSpecAst(badCallTSpec, arities);
      expect(callTErrs.some((e) => e.includes(dottedType))).toBe(false);
      expect(
        callTErrs.filter((e) =>
          e.includes(`bare dotted string "${dottedBadExpr}"`)
        ).length
      ).toBe(2);
      expect(
        callTErrs.some(
          (e) =>
            e.includes(`call to "${helperName}" passes 0 argument(s)`) &&
            e.includes("1..2")
        )
      ).toBe(true);
      expect(
        callTErrs.some((e) =>
          e.includes(`bare global "${input.bareGlobal}" in "ts/call-t"`)
        )
      ).toBe(true);

      // 3. ts/inst validates callee (expr[1]) and bare globals, skips expr[2], and does NOT trigger call arity errors
      const instErrs = validateSpecAst(badInstSpec, arities);
      expect(instErrs.some((e) => e.includes(dottedType))).toBe(false);
      expect(instErrs.some((e) => e.includes("passes"))).toBe(false);
      expect(
        instErrs.filter((e) =>
          e.includes(`bare dotted string "${dottedBadExpr}"`)
        ).length
      ).toBe(1);
      expect(
        instErrs.some((e) =>
          e.includes(`bare global "${input.bareGlobal}" in "ts/inst"`)
        )
      ).toBe(true);

      // 4. Truncated ts/call-t and ts/inst forms do not throw
      expect(validateSpecAst(truncatedSpec, arities)).toEqual([]);
    },
    SKIP_TYPE_SLOTS_OPTIONS
  );

  it.prop(
    "skips non-expression binding and type slots for let-decl in SPECIAL_WALKERS while preserving statement-only enforcement",
    {
      bareNullish: bareNullishArb,
      fnSlug: safeIdentArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      propSlug: safeIdentArb,
      typeMemberSlug: safeIdentArb,
    },
    (input) => {
      expect(SPECIAL_WALKER_HEADS.has("let-decl")).toBe(true);
      expect(SKIP_SPEC_HEADS.has("let-decl")).toBe(false);

      const {
        badAfterSpec,
        dottedBadExpr,
        exprPosSpec,
        fnName,
        okSpec,
        paramName,
        truncatedSpec,
      } = buildLetDeclSpecs(input);

      // 1. Valid let-decl with dotted local-namespace type and bare nullish type passes across function, method, and top-level statements
      expect(validateSpecAst(okSpec, new Map())).toEqual([]);

      // 2. Subsequent real expressions in the same block are still validated while let-decl's type slot is skipped
      expect(validateSpecAst(badAfterSpec, new Map())).toEqual([
        expectedDottedLocalDiag(
          fnName,
          dottedBadExpr,
          paramName,
          input.propSlug
        ),
      ]);

      // 3. Statement-only enforcement still rejects let-decl in expression position (return, binding init, constant value)
      const exprPosErrs = validateSpecAst(exprPosSpec, new Map());
      expect(
        exprPosErrs.filter((e) =>
          e.includes(
            'statement-only form "let-decl" cannot be used in expression position'
          )
        ).length
      ).toBe(3);

      // 4. Truncated let-decl forms in statement position do not throw
      expect(validateSpecAst(truncatedSpec, new Map())).toEqual([]);
    },
    SKIP_TYPE_SLOTS_OPTIONS
  );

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

  it.prop(
    "skip-type-slots helper invariants: otherBareNullish is an involution, base specs stay well-formed, and badArityAndValueSpec is emitted iff arity is invalid with argCount >= 1",
    {
      argCount: exprTypeSlotArityArb,
      bareNullish: bareNullishArb,
      fnSlug: safeIdentArb,
      head: exprTypeSlotHeadArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      propSlug: safeIdentArb,
      typeMemberSlug: safeIdentArb,
    },
    (input) => {
      expect(otherBareNullish(input.bareNullish)).not.toBe(input.bareNullish);
      expect(otherBareNullish(otherBareNullish(input.bareNullish))).toBe(
        input.bareNullish
      );

      const base = makeSkipTypeSlotsBaseSpec(input.modSlug);
      expect(base.module).toBe(`skip-type-slots-${input.modSlug}`);
      expect(base.target).toBe(
        `packages/metrics/src/skip-type-slots-${input.modSlug}.ts`
      );

      const built = buildExprTypeSlotSpecs(input);
      expect(built.badArityAndValueSpec !== undefined).toBe(
        !built.arityValid && input.argCount >= 1
      );
    },
    SKIP_TYPE_SLOTS_OPTIONS
  );
});
