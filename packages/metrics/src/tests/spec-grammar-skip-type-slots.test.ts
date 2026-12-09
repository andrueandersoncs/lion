import { describe, expect, it } from "@effect/vitest";
import { SKIP_SPEC_HEADS } from "../spec-grammar-helpers.ts";
import {
  SPECIAL_WALKER_HEADS,
  validateSpecAst,
} from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";
import {
  bareGlobalArb,
  bareNullishArb,
  buildDestrBindSpecs,
  buildExprTypeSlotSpecs,
  buildLetDeclSpecs,
  buildSimpleBindSpecs,
  buildTsCallAndInstSpecs,
  destrBindHeadArb,
  expectedDottedLocalDiag,
  exprTypeSlotArityArb,
  exprTypeSlotHeadArb,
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
