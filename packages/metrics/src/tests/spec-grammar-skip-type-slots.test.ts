import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { SKIP_SPEC_HEADS } from "../spec-grammar-helpers.ts";
import {
  type ArityRange,
  findBareUndefinedOrNullStrings,
  SPECIAL_WALKER_HEADS,
  validateSpecAst,
} from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const OPTIONS = { arbitrary: { runs: 40 } };

const simpleBindHeadArb = Arbitrary.schema(
  Schema.Literals(["define", "let"] as const)
);

const destrBindHeadArb = Arbitrary.schema(
  Schema.Literals(["define-destr", "let-destr"] as const)
);

const patKindArb = Arbitrary.schema(
  Schema.Literals(["object", "tuple"] as const)
);

const bareGlobalArb = Arbitrary.schema(
  Schema.Literals(["Array", "JSON", "Math", "Object", "Promise"] as const)
);

const bareNullishArb = Arbitrary.schema(
  Schema.Literals(["undefined", "null"] as const)
);

const collectionNewHeadArb = Arbitrary.schema(
  Schema.Literals(["map/new", "set/new", "weakmap/new"] as const)
);

const makeBaseSpec = (modSlug: string): LionModuleSpec => ({
  description: "spec-grammar-rules skipped type-slot property test",
  functions: [],
  module: `skip-type-slots-${modSlug}`,
  target: `packages/metrics/src/skip-type-slots-${modSlug}.ts`,
  theorems: [],
  tier: "compiled-module",
});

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
    ({ bindHead, fnSlug, localSlug, modSlug, propSlug, typeMemberSlug }) => {
      const fnName = `fn_${fnSlug}`;
      const paramName = `ns_${localSlug}`;
      const varName = `v_${localSlug}`;
      const dottedType = `${paramName}.${typeMemberSlug}`;
      const dottedBadInit = `${paramName}.${propSlug}`;
      const base = makeBaseSpec(modSlug);

      // 1. Dotted type annotation matching shadowed local passes cleanly in function, method, top-level stmt, and for-init
      const okSpec: LionModuleSpec = {
        ...base,
        classes: [
          {
            export: true,
            methods: [
              {
                body: [
                  "begin",
                  [bindHead, varName, paramName, dottedType],
                  [
                    "for",
                    ["let", `${varName}_i`, 0, dottedType],
                    false,
                    ["set!", `${varName}_i`, 1],
                    ["break"],
                  ],
                  ["return", varName],
                ],
                name: `m_${fnSlug}`,
                params: [[paramName, "unknown"]],
                returns: "unknown",
              },
            ],
            name: `Cls_${fnSlug}`,
          },
        ],
        functions: [
          {
            body: [
              "begin",
              [bindHead, varName, paramName, dottedType],
              ["return", varName],
            ],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        statements: [
          ["define", paramName, 1],
          [bindHead, varName, paramName, dottedType],
        ],
      };
      expect(validateSpecAst(okSpec, new Map())).toEqual([]);

      // 2. Dotted string in the initializer slot (expr[2]) is STILL rejected even when expr[3] is a valid type annotation
      const badInitSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: [
              "begin",
              [bindHead, varName, dottedBadInit, dottedType],
              ["return", varName],
            ],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      const errs = validateSpecAst(badInitSpec, new Map());
      expect(errs).toEqual([
        `function ${fnName}: bare dotted string "${dottedBadInit}" looks like property access on local "${paramName}" (use [".", "${paramName}", "${propSlug}"] or ["quote", "${dottedBadInit}"] for a literal string)`,
      ]);
    },
    OPTIONS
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
    ({
      destrHead,
      fnSlug,
      localSlug,
      modSlug,
      patKind,
      propSlug,
      typeMemberSlug,
    }) => {
      const fnName = `fn_${fnSlug}`;
      const paramName = `ns_${localSlug}`;
      const boundName = `b_${localSlug}`;
      const pat = patKind === "object" ? `{ ${boundName} }` : `[${boundName}]`;
      const dottedType = `${paramName}.${typeMemberSlug}`;
      const dottedBadInit = `${paramName}.${propSlug}`;
      const base = makeBaseSpec(modSlug);

      // 1. Dotted type annotation in expr[4] is skipped cleanly
      const okSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: [
              "begin",
              [destrHead, pat, [boundName], paramName, dottedType],
              ["return", boundName],
            ],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        statements: [
          ["define", paramName, 1],
          [destrHead, pat, [boundName], paramName, dottedType],
        ],
      };
      expect(validateSpecAst(okSpec, new Map())).toEqual([]);

      // 2. Dotted string or invalid operator in expr[3] initializer is STILL caught while expr[4] is ignored
      const badInitSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: [
              "begin",
              [destrHead, pat, [boundName], dottedBadInit, dottedType],
              ["return", boundName],
            ],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      const errs = validateSpecAst(badInitSpec, new Map());
      expect(errs).toEqual([
        `function ${fnName}: bare dotted string "${dottedBadInit}" looks like property access on local "${paramName}" (use [".", "${paramName}", "${propSlug}"] or ["quote", "${dottedBadInit}"] for a literal string)`,
      ]);
    },
    OPTIONS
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
    ({
      argSlug,
      bareGlobal,
      calleeSlug,
      fnSlug,
      localSlug,
      modSlug,
      typeMemberSlug,
    }) => {
      expect(SPECIAL_WALKER_HEADS.has("ts/call-t")).toBe(true);
      expect(SPECIAL_WALKER_HEADS.has("ts/inst")).toBe(true);

      const fnName = `fn_${fnSlug}`;
      const helperName = `helper_${calleeSlug}`;
      const paramName = `ns_${localSlug}`;
      const argProp = `p_${argSlug}`;
      const dottedType = `${paramName}.${typeMemberSlug}`;
      const dottedBadExpr = `${paramName}.${argProp}`;
      const base = makeBaseSpec(modSlug);
      const arities = new Map<string, ArityRange>([[helperName, [1, 2]]]);

      // 1. Valid ts/call-t and ts/inst with dotted local namespace type-arg pass in both function body and constant
      const okSpec: LionModuleSpec = {
        ...base,
        constants: [
          {
            afterFunctions: true,
            export: true,
            name: `INST_${fnSlug}`,
            runtimeOnly: true,
            value: ["ts/inst", helperName, dottedType],
          },
          {
            afterFunctions: true,
            export: true,
            name: `CALLT_${fnSlug}`,
            runtimeOnly: true,
            value: ["ts/call-t", helperName, dottedType, 1],
          },
        ],
        functions: [
          {
            body: ["return", "x"],
            export: true,
            name: helperName,
            params: [
              ["x", "unknown"],
              ["y?", "unknown"],
            ],
            returns: "unknown",
            runtimeOnly: true,
          },
          {
            body: [
              "begin",
              [
                "define",
                "res",
                ["ts/call-t", helperName, dottedType, paramName],
              ],
              ["define", "inst", ["ts/inst", helperName, dottedType]],
              ["return", ["array/make", "res", "inst"]],
            ],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      expect(validateSpecAst(okSpec, arities)).toEqual([]);

      // 2. ts/call-t still validates callee (expr[1]), call args (expr[3..]), arity, and bare globals while skipping expr[2]
      const badCallTSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: ["return", "x"],
            export: true,
            name: helperName,
            params: [
              ["x", "unknown"],
              ["y?", "unknown"],
            ],
            returns: "unknown",
            runtimeOnly: true,
          },
          {
            body: [
              "begin",
              ["define", "a", ["ts/call-t", dottedBadExpr, dottedType, 1]],
              [
                "define",
                "b",
                ["ts/call-t", helperName, dottedType, dottedBadExpr],
              ],
              ["define", "c", ["ts/call-t", helperName, dottedType]],
              ["define", "d", ["ts/call-t", bareGlobal, dottedType, 1]],
              ["return", ["array/make", "a", "b", "c", "d"]],
            ],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      const callTErrs = validateSpecAst(badCallTSpec, arities);
      // Zero errors for dottedType in expr[2]
      expect(callTErrs.some((e) => e.includes(dottedType))).toBe(false);
      // Callee dotted error + arg dotted error (2 occurrences)
      expect(
        callTErrs.filter((e) =>
          e.includes(`bare dotted string "${dottedBadExpr}"`)
        ).length
      ).toBe(2);
      // Arity error for 0-arg ts/call-t to helperName (expects 1..2)
      expect(
        callTErrs.some(
          (e) =>
            e.includes(`call to "${helperName}" passes 0 argument(s)`) &&
            e.includes("1..2")
        )
      ).toBe(true);
      // Bare global error in ts/call-t
      expect(
        callTErrs.some((e) =>
          e.includes(`bare global "${bareGlobal}" in "ts/call-t"`)
        )
      ).toBe(true);

      // 3. ts/inst validates callee (expr[1]) and bare globals, skips expr[2], and does NOT trigger call arity errors
      const badInstSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: ["return", "x"],
            export: true,
            name: helperName,
            params: [
              ["x", "unknown"],
              ["y?", "unknown"],
            ],
            returns: "unknown",
            runtimeOnly: true,
          },
          {
            body: [
              "begin",
              ["define", "a", ["ts/inst", dottedBadExpr, dottedType]],
              ["define", "b", ["ts/inst", bareGlobal, dottedType]],
              ["define", "c", ["ts/inst", helperName, dottedType]],
              ["return", ["array/make", "a", "b", "c"]],
            ],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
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
          e.includes(`bare global "${bareGlobal}" in "ts/inst"`)
        )
      ).toBe(true);

      // 4. Truncated ts/call-t and ts/inst forms do not throw
      const truncatedSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: [
              "begin",
              ["define", "a", ["ts/call-t"]],
              ["define", "b", ["ts/inst"]],
              ["define", "c", ["ts/inst", paramName]],
              ["return", ["array/make", "a", "b", "c"]],
            ],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      expect(validateSpecAst(truncatedSpec, arities)).toEqual([]);
    },
    OPTIONS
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
    ({ bareNullish, fnSlug, localSlug, modSlug, propSlug, typeMemberSlug }) => {
      expect(SPECIAL_WALKER_HEADS.has("let-decl")).toBe(true);
      expect(SKIP_SPEC_HEADS.has("let-decl")).toBe(false);

      const fnName = `fn_${fnSlug}`;
      const paramName = `ns_${localSlug}`;
      const varName = `v_${localSlug}`;
      const dottedType = `${paramName}.${typeMemberSlug}`;
      const dottedBadExpr = `${paramName}.${propSlug}`;
      const base = makeBaseSpec(modSlug);

      // 1. Valid let-decl with dotted local-namespace type and bare nullish type passes across function, method, and top-level statements
      const okSpec: LionModuleSpec = {
        ...base,
        classes: [
          {
            export: true,
            methods: [
              {
                body: [
                  "begin",
                  ["let-decl", varName, dottedType],
                  ["let-decl", `${varName}_n`, bareNullish],
                  ["set!", varName, paramName],
                  ["set!", `${varName}_n`, [bareNullish]],
                  ["return", varName],
                ],
                name: `m_${fnSlug}`,
                params: [[paramName, "unknown"]],
                returns: "unknown",
              },
            ],
            name: `Cls_${fnSlug}`,
          },
        ],
        functions: [
          {
            body: [
              "begin",
              ["let-decl", varName, dottedType],
              ["let-decl", `${varName}_n`, bareNullish],
              ["set!", varName, paramName],
              ["set!", `${varName}_n`, [bareNullish]],
              ["return", varName],
            ],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        statements: [
          ["define", paramName, 1],
          ["let-decl", varName, dottedType],
          ["let-decl", `${varName}_n`, bareNullish],
          ["set!", varName, paramName],
          ["set!", `${varName}_n`, [bareNullish]],
        ],
      };
      expect(validateSpecAst(okSpec, new Map())).toEqual([]);

      // 2. Subsequent real expressions in the same block are still validated while let-decl's type slot is skipped
      const badAfterSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: [
              "begin",
              ["let-decl", varName, dottedType],
              ["set!", varName, dottedBadExpr],
              ["return", varName],
            ],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      const badAfterErrs = validateSpecAst(badAfterSpec, new Map());
      expect(badAfterErrs).toEqual([
        `function ${fnName}: bare dotted string "${dottedBadExpr}" looks like property access on local "${paramName}" (use [".", "${paramName}", "${propSlug}"] or ["quote", "${dottedBadExpr}"] for a literal string)`,
      ]);

      // 3. Statement-only enforcement still rejects let-decl in expression position (return, binding init, constant value)
      const exprPosSpec: LionModuleSpec = {
        ...base,
        constants: [
          {
            export: true,
            name: `C_${fnSlug}`,
            runtimeOnly: true,
            value: ["let-decl", varName, dottedType],
          },
        ],
        functions: [
          {
            body: [
              "begin",
              ["define", "x", ["let-decl", varName, dottedType]],
              ["return", ["let-decl", `${varName}_r`, dottedType]],
            ],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      const exprPosErrs = validateSpecAst(exprPosSpec, new Map());
      expect(
        exprPosErrs.filter((e) =>
          e.includes(
            'statement-only form "let-decl" cannot be used in expression position'
          )
        ).length
      ).toBe(3);

      // 4. Truncated let-decl forms in statement position do not throw
      const truncatedSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: [
              "begin",
              ["let-decl"],
              ["let-decl", varName],
              ["return", paramName],
            ],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      expect(validateSpecAst(truncatedSpec, new Map())).toEqual([]);
    },
    OPTIONS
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
      const otherNullish = bareNullish === "undefined" ? "null" : "undefined";
      const callee = `fn_${calleeSlug}`;
      const varName = `v_${varSlug}`;
      const where = `probe_${whereSlug}`;
      const expectedDiag = `${where}: bare string "${bareNullish}" compiles as a string literal (use ["${bareNullish}"] or ["quote", "${bareNullish}"])`;
      const expectedOtherDiag = `${where}: bare string "${otherNullish}" compiles as a string literal (use ["${otherNullish}"] or ["quote", "${otherNullish}"])`;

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
    OPTIONS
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
      const otherNullish = bareNullish === "undefined" ? "null" : "undefined";
      const varName = `c_${varSlug}`;
      const where = `probe_${whereSlug}`;
      const expectedOtherDiag = `${where}: bare string "${otherNullish}" compiles as a string literal (use ["${otherNullish}"] or ["quote", "${otherNullish}"])`;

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
    OPTIONS
  );
});
