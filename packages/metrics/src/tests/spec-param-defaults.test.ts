import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { validateSpecAst } from "../spec-grammar-rules.ts";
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
});
