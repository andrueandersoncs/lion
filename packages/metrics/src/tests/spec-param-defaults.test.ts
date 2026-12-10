import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import {
  findBareUndefinedOrNullStrings,
  validateSpecAst,
} from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const OPTIONS = { arbitrary: { runs: 40 } };

describe("validateSpecAst parameter default bare-nullish validation", () => {
  it.prop(
    "rejects bare nullish literals in class method, constructor, and lambda parameter defaults in exact parity with function parameter validation",
    {
      bareNullish: Arbitrary.schema(Schema.Literals(["undefined", "null"])),
      className: safeIdentArb,
      isConstructor: Arbitrary.schema(Schema.Boolean),
      lambdaHead: Arbitrary.schema(
        Schema.Literals(["lambda", "ts/fn", "ts/async-lambda", "ts/gen"])
      ),
      methodName: safeIdentArb,
      nonStringType: Arbitrary.schema(
        Schema.Literals(["", "number | undefined", "number | null", "unknown"])
      ),
      paramName: safeIdentArb,
    },
    ({
      bareNullish,
      className,
      isConstructor,
      lambdaHead,
      methodName,
      nonStringType,
      paramName,
    }) => {
      const actualMethod = isConstructor ? "constructor" : methodName;
      const fnSpec = {
        description: "function bare nullish default parity",
        functions: [
          {
            body: ["return", paramName],
            export: true,
            name: methodName,
            params: [[paramName, nonStringType, bareNullish]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "fn-bare-nullish-default",
        target: "packages/metrics/src/fn-bare-nullish-default.ts",
      } as unknown as LionModuleSpec;

      const methodSpec = {
        classes: [
          {
            export: true,
            methods: [
              {
                body: isConstructor ? ["begin"] : ["return", paramName],
                ...(isConstructor ? { kind: "constructor" as const } : {}),
                name: actualMethod,
                params: [[paramName, nonStringType, bareNullish]],
                ...(isConstructor ? {} : { returns: "unknown" }),
              },
            ],
            name: className,
          },
        ],
        description: "class method bare nullish default parity",
        functions: [],
        module: "method-bare-nullish-default",
        target: "packages/metrics/src/method-bare-nullish-default.ts",
      } as unknown as LionModuleSpec;

      const fnErrs = validateSpecAst(fnSpec, new Map());
      const methodErrs = validateSpecAst(methodSpec, new Map());
      expect(fnErrs.length).toBe(1);
      expect(methodErrs.length).toBe(1);
      expect(methodErrs[0]).toBe(
        fnErrs[0]?.replace(
          `function ${methodName}:`,
          `method ${className}.${actualMethod}:`
        )
      );
      expect(methodErrs[0]).toContain(`bare string "${bareNullish}"`);

      // String-typed parameter defaults and explicitly wrapped nullish/quoted defaults stay allowed
      const allowedSpec = {
        classes: [
          {
            export: true,
            methods: [
              {
                body: ["return", paramName],
                name: `${methodName}Str`,
                params: [[paramName, "string", bareNullish]],
                returns: "string",
              },
              {
                body: ["return", paramName],
                name: `${methodName}Val`,
                params: [[paramName, nonStringType, [bareNullish]]],
                returns: "unknown",
              },
              {
                body: ["return", paramName],
                name: `${methodName}Quoted`,
                params: [[paramName, nonStringType, ["quote", bareNullish]]],
                returns: "unknown",
              },
            ],
            name: className,
          },
        ],
        description: "class method valid defaults",
        functions: [],
        module: "method-valid-defaults",
        target: "packages/metrics/src/method-valid-defaults.ts",
      } as unknown as LionModuleSpec;
      expect(validateSpecAst(allowedSpec, new Map())).toEqual([]);

      // Lambda forms share the exact same bare-nullish parameter default check
      const badLambdaSpec = {
        description: "lambda bare nullish default",
        functions: [
          {
            body: [
              "return",
              [
                lambdaHead,
                [[paramName, nonStringType, bareNullish]],
                ["return", paramName],
              ],
            ],
            export: true,
            name: methodName,
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "lambda-bare-nullish-default",
        target: "packages/metrics/src/lambda-bare-nullish-default.ts",
      } as unknown as LionModuleSpec;
      const lambdaErrs = validateSpecAst(badLambdaSpec, new Map());
      expect(lambdaErrs).toEqual(fnErrs);

      const goodLambdaSpec = {
        description: "lambda valid default",
        functions: [
          {
            body: [
              "return",
              [
                lambdaHead,
                [[paramName, nonStringType, [bareNullish]]],
                ["return", paramName],
              ],
            ],
            export: true,
            name: methodName,
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "lambda-valid-default",
        target: "packages/metrics/src/lambda-valid-default.ts",
      } as unknown as LionModuleSpec;
      expect(validateSpecAst(goodLambdaSpec, new Map())).toEqual([]);
    },
    OPTIONS
  );

  it.prop(
    "walks parameter default expressions with walkSpecExpr across functions, class methods, constructors, and lambdas (including string-typed params)",
    {
      className: safeIdentArb,
      isConstructor: Arbitrary.schema(Schema.Boolean),
      lambdaHead: Arbitrary.schema(
        Schema.Literals(["lambda", "ts/fn", "ts/async-lambda", "ts/gen"])
      ),
      methodName: safeIdentArb,
      paramName: safeIdentArb,
      paramType: Arbitrary.schema(
        Schema.Literals(["string", "number", "unknown", ""])
      ),
      trapKind: Arbitrary.schema(
        Schema.Literals([
          "bareGlobalCall",
          "bareGlobalDotCall",
          "invalidOp",
          "stmtInExpr",
          "emptyGeneric",
          "rawArrayLiteral",
          "nestedBareNullish",
        ])
      ),
    },
    ({
      className,
      isConstructor,
      lambdaHead,
      methodName,
      paramName,
      paramType,
      trapKind,
    }) => {
      const trapExprMap = {
        bareGlobalCall: {
          expected: 'bare JS global "Math"',
          expr: ["Math", 1],
        },
        bareGlobalDotCall: {
          expected: 'bare global "Math"',
          expr: [".call", "Math", "max", 1, 2],
        },
        emptyGeneric: {
          expected: 'untyped ["new", "Set", []]',
          expr: ["new", "Set", ["array/make"]],
        },
        invalidOp: {
          expected: 'invalid Lion spec operator "+"',
          expr: ["+", 1, 2],
        },
        nestedBareNullish: {
          expected: 'bare string "undefined"',
          expr: ["??", 1, "undefined"],
        },
        rawArrayLiteral: {
          expected: "raw array literal",
          expr: [1, 2],
        },
        stmtInExpr: {
          expected: '"if"',
          expr: ["if", true, 1],
        },
      } as const;
      const trap = trapExprMap[trapKind];
      const actualMethod = isConstructor ? "constructor" : methodName;

      const fnSpec = {
        description: "function param default expr trap",
        functions: [
          {
            body: ["return", paramName],
            export: true,
            name: methodName,
            params: [[paramName, paramType, trap.expr]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "fn-param-default-trap",
        target: "packages/metrics/src/fn-param-default-trap.ts",
      } as unknown as LionModuleSpec;

      const methodSpec = {
        classes: [
          {
            export: true,
            methods: [
              {
                body: isConstructor ? ["begin"] : ["return", paramName],
                ...(isConstructor ? { kind: "constructor" as const } : {}),
                name: actualMethod,
                params: [[paramName, paramType, trap.expr]],
                ...(isConstructor ? {} : { returns: "unknown" }),
              },
            ],
            name: className,
          },
        ],
        description: "class method param default expr trap",
        functions: [],
        module: "method-param-default-trap",
        target: "packages/metrics/src/method-param-default-trap.ts",
      } as unknown as LionModuleSpec;

      const lambdaSpec = {
        description: "lambda param default expr trap",
        functions: [
          {
            body: [
              "return",
              [
                lambdaHead,
                [[paramName, paramType, trap.expr]],
                ["return", paramName],
              ],
            ],
            export: true,
            name: methodName,
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "lambda-param-default-trap",
        target: "packages/metrics/src/lambda-param-default-trap.ts",
      } as unknown as LionModuleSpec;

      const fnErrs = validateSpecAst(fnSpec, new Map());
      const methodErrs = validateSpecAst(methodSpec, new Map());
      const lambdaErrs = validateSpecAst(lambdaSpec, new Map());

      expect(fnErrs.length).toBeGreaterThanOrEqual(1);
      expect(fnErrs.some((e) => e.includes(trap.expected))).toBe(true);
      expect(methodErrs).toEqual(
        fnErrs.map((e) =>
          e.replace(
            `function ${methodName}:`,
            `method ${className}.${actualMethod}:`
          )
        )
      );
      expect(lambdaErrs).toEqual(fnErrs);

      // Valid canonical default expressions produce zero errors
      const validSpec = {
        description: "valid param default expressions",
        functions: [
          {
            body: ["return", paramName],
            export: true,
            name: methodName,
            params: [
              [
                paramName,
                paramType,
                paramType === "string"
                  ? ["string/concat", ["quote", "a"], ["quote", "b"]]
                  : [".call", ["global", "Math"], "max", 1, 2],
              ],
            ],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "valid-param-default-expr",
        target: "packages/metrics/src/valid-param-default-expr.ts",
      } as unknown as LionModuleSpec;
      expect(validateSpecAst(validSpec, new Map())).toEqual([]);
    },
    OPTIONS
  );

  it.prop(
    "applies left-to-right parameter shadowing, outer lambda scope, dotted-local checks, and call-arity checks inside parameter defaults",
    {
      bareGlobal: Arbitrary.schema(
        Schema.Literals(["Math", "Set", "Map", "JSON", "Object"])
      ),
      firstParam: safeIdentArb,
      fnName: safeIdentArb,
      helperName: safeIdentArb,
      secondParam: safeIdentArb,
    },
    ({ bareGlobal, firstParam, fnName, helperName, secondParam }) => {
      if (
        firstParam === secondParam ||
        firstParam === fnName ||
        secondParam === fnName ||
        helperName === fnName ||
        helperName === firstParam ||
        helperName === secondParam ||
        helperName === "tpl"
      ) {
        return;
      }

      // 1. Earlier param shadows bareGlobal for later param default
      const shadowedLaterSpec = {
        description: "earlier param shadows bare global in later default",
        functions: [
          {
            body: ["return", [firstParam, secondParam]],
            export: true,
            name: fnName,
            params: [
              [bareGlobal, "unknown"],
              [secondParam, "unknown", [bareGlobal, 1]],
            ],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "shadowed-later-default",
        target: "packages/metrics/src/shadowed-later-default.ts",
      } as unknown as LionModuleSpec;
      expect(validateSpecAst(shadowedLaterSpec, new Map())).toEqual([]);

      // 2. Later param does NOT shadow bareGlobal for earlier param default (left-to-right evaluation)
      const tdzEarlierSpec = {
        description: "later param does not shadow earlier default",
        functions: [
          {
            body: ["return", secondParam],
            export: true,
            name: fnName,
            params: [
              [secondParam, "unknown", [bareGlobal, 1]],
              [bareGlobal, "unknown"],
            ],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "tdz-earlier-default",
        target: "packages/metrics/src/tdz-earlier-default.ts",
      } as unknown as LionModuleSpec;
      const tdzErrs = validateSpecAst(tdzEarlierSpec, new Map());
      expect(tdzErrs.length).toBe(1);
      expect(tdzErrs[0]).toContain(`bare JS global "${bareGlobal}"`);

      // 3. Outer lexical binding shadows bareGlobal inside nested lambda param default
      const outerShadowedLambdaSpec = {
        description: "outer scope shadows lambda param default",
        functions: [
          {
            body: [
              "return",
              [
                "lambda",
                [[secondParam, "unknown", [bareGlobal, 1]]],
                ["return", secondParam],
              ],
            ],
            export: true,
            name: fnName,
            params: [[bareGlobal, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "outer-shadowed-lambda-default",
        target: "packages/metrics/src/outer-shadowed-lambda-default.ts",
      } as unknown as LionModuleSpec;
      expect(validateSpecAst(outerShadowedLambdaSpec, new Map())).toEqual([]);

      // 4. Dotted local string in later param default referencing earlier param is caught
      const dottedLaterSpec = {
        description: "dotted earlier param in later default",
        functions: [
          {
            body: ["return", secondParam],
            export: true,
            name: fnName,
            params: [
              [firstParam, "Record<string, string>"],
              [secondParam, "string", `${firstParam}.value`],
            ],
            returns: "string",
            runtimeOnly: true,
          },
        ],
        module: "dotted-later-default",
        target: "packages/metrics/src/dotted-later-default.ts",
      } as unknown as LionModuleSpec;
      const dottedErrs = validateSpecAst(dottedLaterSpec, new Map());
      expect(dottedErrs.length).toBe(1);
      expect(dottedErrs[0]).toContain(
        `bare dotted string "${firstParam}.value"`
      );

      // 5. Call-arity mismatch inside parameter default is caught
      const aritySpec = {
        description: "arity mismatch in param default",
        functions: [
          {
            body: ["return", firstParam],
            export: true,
            name: fnName,
            params: [[firstParam, "number", [helperName, 1]]],
            returns: "number",
            runtimeOnly: true,
          },
        ],
        module: "arity-param-default",
        target: "packages/metrics/src/arity-param-default.ts",
      } as unknown as LionModuleSpec;
      const arityErrs = validateSpecAst(
        aritySpec,
        new Map([[helperName, [2, 2] as const]])
      );
      expect(arityErrs.length).toBe(1);
      expect(arityErrs[0]).toContain(helperName);
    },
    OPTIONS
  );

  it.prop(
    "skips destr parameter tuples in checkParamDefaults across functions, class methods, constructors, and lambdas while preserving left-to-right binding and shadowing",
    {
      bareGlobal: Arbitrary.schema(
        Schema.Literals(["Math", "Set", "Map", "JSON", "Object"])
      ),
      bareNullish: Arbitrary.schema(Schema.Literals(["undefined", "null"])),
      className: safeIdentArb,
      destrTrapKind: Arbitrary.schema(
        Schema.Literals([
          "bareGlobalHead",
          "arityHelperHead",
          "stmtOnlyHead",
          "bareNullishThird",
        ])
      ),
      fnName: safeIdentArb,
      helperName: safeIdentArb,
      isConstructor: Arbitrary.schema(Schema.Boolean),
      lambdaHead: Arbitrary.schema(
        Schema.Literals(["lambda", "ts/fn", "ts/async-lambda", "ts/gen"])
      ),
      localParam: safeIdentArb,
      secondParam: safeIdentArb,
    },
    ({
      bareGlobal,
      bareNullish,
      className,
      destrTrapKind,
      fnName,
      helperName,
      isConstructor,
      lambdaHead,
      localParam,
      secondParam,
    }) => {
      if (
        localParam === secondParam ||
        localParam === fnName ||
        secondParam === fnName ||
        helperName === fnName ||
        helperName === localParam ||
        helperName === secondParam
      ) {
        return;
      }

      const arities = new Map<string, readonly [number, number]>([
        [helperName, [2, 2]],
      ]);

      // Each destr tuple puts a would-be grammar/arity/bare-nullish trap in p[2]
      // so removing `p[0] !== "destr"` from checkParamDefaults fails immediately.
      const destrTupleMap = {
        arityHelperHead: ["destr", `{ ${helperName} }`, [helperName]],
        bareGlobalHead: [
          "destr",
          `{ ${bareGlobal}, ${localParam} }`,
          [bareGlobal, localParam],
        ],
        bareNullishThird: ["destr", `{ ${localParam} }`, bareNullish],
        stmtOnlyHead: [
          "destr",
          `[return, ${localParam}]`,
          ["return", localParam],
        ],
      } as const;
      const destrParam = destrTupleMap[destrTrapKind];
      const actualMethod = isConstructor ? "constructor" : fnName;

      // 1. Function, class method/constructor, and all lambda forms skip destr p[2] without false positives
      const fnSpec = {
        description: "function destr param skipped by checkParamDefaults",
        functions: [
          {
            body: ["return", localParam],
            export: true,
            name: fnName,
            params: [destrParam],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "fn-destr-param",
        target: "packages/metrics/src/fn-destr-param.ts",
      } as unknown as LionModuleSpec;
      expect(validateSpecAst(fnSpec, arities)).toEqual([]);

      const methodSpec = {
        classes: [
          {
            export: true,
            methods: [
              {
                body: isConstructor ? ["begin"] : ["return", localParam],
                ...(isConstructor ? { kind: "constructor" as const } : {}),
                name: actualMethod,
                params: [destrParam],
                ...(isConstructor ? {} : { returns: "unknown" }),
              },
            ],
            name: className,
          },
        ],
        description: "class method destr param skipped by checkParamDefaults",
        functions: [],
        module: "method-destr-param",
        target: "packages/metrics/src/method-destr-param.ts",
      } as unknown as LionModuleSpec;
      expect(validateSpecAst(methodSpec, arities)).toEqual([]);

      const lambdaSpec = {
        description: "lambda destr param skipped by checkParamDefaults",
        functions: [
          {
            body: [
              "return",
              [lambdaHead, [destrParam], ["return", localParam]],
            ],
            export: true,
            name: fnName,
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "lambda-destr-param",
        target: "packages/metrics/src/lambda-destr-param.ts",
      } as unknown as LionModuleSpec;
      expect(validateSpecAst(lambdaSpec, arities)).toEqual([]);

      // 2. Destructured names still bind into paramShadowed left-to-right for later defaults and body
      const destrShadowsLaterSpec = {
        description: "destr param binds names for subsequent default and body",
        functions: [
          {
            body: ["return", [bareGlobal, secondParam]],
            export: true,
            name: fnName,
            params: [
              [
                "destr",
                `{ ${bareGlobal}, ${localParam} }`,
                [bareGlobal, localParam],
              ],
              [secondParam, "unknown", [bareGlobal, 1]],
            ],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "destr-shadows-later",
        target: "packages/metrics/src/destr-shadows-later.ts",
      } as unknown as LionModuleSpec;
      expect(validateSpecAst(destrShadowsLaterSpec, arities)).toEqual([]);

      // 3. Bare dotted string in a later default referencing a destr-bound name IS caught
      const destrDottedLaterSpec = {
        description: "destr param triggers dotted-local check in later default",
        functions: [
          {
            body: ["return", secondParam],
            export: true,
            name: fnName,
            params: [
              ["destr", `{ ${localParam} }`, [localParam]],
              [secondParam, "string", `${localParam}.value`],
            ],
            returns: "string",
            runtimeOnly: true,
          },
        ],
        module: "destr-dotted-later",
        target: "packages/metrics/src/destr-dotted-later.ts",
      } as unknown as LionModuleSpec;
      const dottedErrs = validateSpecAst(destrDottedLaterSpec, arities);
      expect(dottedErrs.length).toBe(1);
      expect(dottedErrs[0]).toContain(
        `bare dotted string "${localParam}.value"`
      );

      // 4. A later destr param does NOT shadow an earlier default (left-to-right scoping)
      const destrTdzEarlierSpec = {
        description: "later destr param does not shadow earlier default",
        functions: [
          {
            body: ["return", secondParam],
            export: true,
            name: fnName,
            params: [
              [secondParam, "unknown", [bareGlobal, 1]],
              ["destr", `{ ${bareGlobal} }`, [bareGlobal]],
            ],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "destr-tdz-earlier",
        target: "packages/metrics/src/destr-tdz-earlier.ts",
      } as unknown as LionModuleSpec;
      const tdzErrs = validateSpecAst(destrTdzEarlierSpec, arities);
      expect(tdzErrs.length).toBe(1);
      expect(tdzErrs[0]).toContain(`bare JS global "${bareGlobal}"`);

      // 5. Normal parameter defaults following a destr param are still validated
      const badAfterDestrSpec = {
        description: "normal default after destr param still checked",
        functions: [
          {
            body: ["return", secondParam],
            export: true,
            name: fnName,
            params: [destrParam, [secondParam, "unknown", bareNullish]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "bad-after-destr",
        target: "packages/metrics/src/bad-after-destr.ts",
      } as unknown as LionModuleSpec;
      const afterErrs = validateSpecAst(badAfterDestrSpec, arities);
      expect(afterErrs.length).toBe(1);
      expect(afterErrs[0]).toContain(`bare string "${bareNullish}"`);
    },
    OPTIONS
  );
});

describe("findBareUndefinedOrNullStrings lambda parameter default validation", () => {
  it.prop(
    "flags bare nullish strings in direct, nested-expression, and nested-lambda parameter defaults across lambda, ts/async-lambda, ts/fn, and ts/gen while ignoring safe forms and non-expression positions",
    {
      bareNullish: Arbitrary.schema(Schema.Literals(["undefined", "null"])),
      innerHead: Arbitrary.schema(
        Schema.Literals(["lambda", "ts/async-lambda", "ts/fn", "ts/gen"])
      ),
      lambdaHead: Arbitrary.schema(
        Schema.Literals(["lambda", "ts/async-lambda", "ts/fn", "ts/gen"])
      ),
      paramA: safeIdentArb,
      paramB: safeIdentArb,
      paramType: Arbitrary.schema(
        Schema.Literals(["", "string", "number | undefined", "unknown"])
      ),
      whereLabel: safeIdentArb,
    },
    ({
      bareNullish,
      innerHead,
      lambdaHead,
      paramA,
      paramB,
      paramType,
      whereLabel,
    }) => {
      const otherNullish = bareNullish === "undefined" ? "null" : "undefined";
      const expectedDiag = `${whereLabel}: bare string "${bareNullish}" compiles as a string literal (use ["${bareNullish}"] or ["quote", "${bareNullish}"])`;
      const expectedOtherDiag = `${whereLabel}: bare string "${otherNullish}" compiles as a string literal (use ["${otherNullish}"] or ["quote", "${otherNullish}"])`;

      // 1. Direct bare nullish string in param default p[2]
      const directErrs = findBareUndefinedOrNullStrings(
        [lambdaHead, [[paramA, paramType, bareNullish]], ["return", paramA]],
        whereLabel
      );
      expect(directErrs).toEqual([expectedDiag]);

      // 2. Nested expression & object inside param default p[2] plus body bare nullish
      const nestedAndBodyErrs = findBareUndefinedOrNullStrings(
        [
          lambdaHead,
          [paramA, [paramB, paramType, ["??", { fallback: bareNullish }, "x"]]],
          ["return", otherNullish],
        ],
        whereLabel
      );
      expect(nestedAndBodyErrs).toEqual([expectedDiag, expectedOtherDiag]);

      // 3. Nested callable inside outer param default p[2]
      const nestedLambdaErrs = findBareUndefinedOrNullStrings(
        [
          lambdaHead,
          [
            [
              paramA,
              "unknown",
              [
                innerHead,
                [[paramB, paramType, bareNullish]],
                ["return", paramB],
              ],
            ],
          ],
          ["return", paramA],
        ],
        whereLabel
      );
      expect(nestedLambdaErrs).toEqual([expectedDiag]);

      // 4. Explicit nullish forms, quoted strings, 2-tuple type annotations, destr params, and return/extraLocals positions are ignored
      const safeErrs = findBareUndefinedOrNullStrings(
        [
          lambdaHead,
          [
            paramA,
            [paramB, bareNullish],
            ["destr", `[${paramA}, ${paramB}]`, [bareNullish, otherNullish]],
            [`${paramA}Val`, paramType, [bareNullish]],
            [`${paramA}Quoted`, paramType, ["quote", bareNullish]],
            [`${paramA}Other`, paramType, [otherNullish]],
            [`${paramA}OtherQuoted`, paramType, ["quote", otherNullish]],
          ],
          ["return", [bareNullish]],
          bareNullish,
          [otherNullish],
          "T",
        ],
        whereLabel
      );
      expect(safeErrs).toEqual([]);

      // 5. Non-array params slot still walks lambda body without throwing
      const malformedParamsErrs = findBareUndefinedOrNullStrings(
        [lambdaHead, "not-an-array", ["return", bareNullish]],
        whereLabel
      );
      expect(malformedParamsErrs).toEqual([expectedDiag]);
    },
    OPTIONS
  );

  it.prop(
    "skips non-expression type-arg slot in ts/call-t and binding metadata/type-annotation slots in define-destr/let-destr while still checking callee, call args, and initializer expressions",
    {
      argIdent: safeIdentArb,
      bareNullish: Arbitrary.schema(Schema.Literals(["undefined", "null"])),
      calleeIdent: safeIdentArb,
      destrHead: Arbitrary.schema(
        Schema.Literals(["define-destr", "let-destr"])
      ),
      localA: safeIdentArb,
      localB: safeIdentArb,
      whereLabel: safeIdentArb,
    },
    ({
      argIdent,
      bareNullish,
      calleeIdent,
      destrHead,
      localA,
      localB,
      whereLabel,
    }) => {
      const otherNullish = bareNullish === "undefined" ? "null" : "undefined";
      const expectedDiag = `${whereLabel}: bare string "${bareNullish}" compiles as a string literal (use ["${bareNullish}"] or ["quote", "${bareNullish}"])`;
      const expectedOtherDiag = `${whereLabel}: bare string "${otherNullish}" compiles as a string literal (use ["${otherNullish}"] or ["quote", "${otherNullish}"])`;

      // 1. ts/call-t skips node[2] type args (zero args, multiple safe args, compound callee)
      expect(
        findBareUndefinedOrNullStrings(
          ["ts/call-t", calleeIdent, bareNullish],
          whereLabel
        )
      ).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(
          [
            "ts/call-t",
            [".", calleeIdent, "run"],
            bareNullish,
            argIdent,
            [bareNullish],
            ["quote", otherNullish],
          ],
          whereLabel
        )
      ).toEqual([]);

      // 2. ts/call-t still validates node[1] callee and node[3..] call arguments (ignoring node[2])
      expect(
        findBareUndefinedOrNullStrings(
          [
            "ts/call-t",
            ["??", calleeIdent, bareNullish],
            otherNullish,
            argIdent,
            { nested: otherNullish },
          ],
          whereLabel
        )
      ).toEqual([expectedDiag, expectedOtherDiag]);

      expect(
        findBareUndefinedOrNullStrings(
          ["ts/call-t", bareNullish, otherNullish, argIdent],
          whereLabel
        )
      ).toEqual([expectedDiag]);

      // 3. define-destr/let-destr skips node[1] pattern, node[2] bound-locals metadata, and optional node[4] type annotation
      expect(
        findBareUndefinedOrNullStrings(
          [
            destrHead,
            bareNullish,
            [bareNullish, otherNullish, localA],
            [bareNullish],
          ],
          whereLabel
        )
      ).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(
          [
            destrHead,
            `[${localA}, ${localB}]`,
            [bareNullish, otherNullish],
            ["array/make", [bareNullish], ["quote", otherNullish]],
            bareNullish,
          ],
          whereLabel
        )
      ).toEqual([]);

      // 4. define-destr/let-destr still validates node[3] initializer expression (direct and nested)
      expect(
        findBareUndefinedOrNullStrings(
          [
            destrHead,
            otherNullish,
            [otherNullish, localA],
            bareNullish,
            otherNullish,
          ],
          whereLabel
        )
      ).toEqual([expectedDiag]);

      expect(
        findBareUndefinedOrNullStrings(
          [
            destrHead,
            `{ ${localA}, ${localB} }`,
            [bareNullish, localB],
            ["ts/call-t", calleeIdent, otherNullish, { fallback: bareNullish }],
            otherNullish,
          ],
          whereLabel
        )
      ).toEqual([expectedDiag]);

      // 5. Truncated define-destr/let-destr without node[3] does not throw or flag metadata slots
      expect(
        findBareUndefinedOrNullStrings(
          [destrHead, bareNullish, [bareNullish, otherNullish]],
          whereLabel
        )
      ).toEqual([]);
    },
    OPTIONS
  );
});
