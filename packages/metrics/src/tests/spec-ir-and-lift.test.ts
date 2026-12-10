import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { emitSpecJsonSchemaText } from "../../extract.ts";
import {
  type LionModuleSpec,
  SUPPORTED_SPEC_OPERATORS,
} from "../extract-ts-core.ts";
import {
  buildSpecJsonSchema,
  findBareUndefinedOrNullStrings,
  findConstReassignments,
  SPEC_SCHEMA_ALLOWED_KEYS,
  SPECIAL_WALKER_HEADS,
  validateSpecAst,
} from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const identArb = safeIdentArb;

const OPTIONS = { arbitrary: { runs: 40 } };

describe("Wave B: single-source Spec IR pre-emit static checks and --schema", () => {
  it.prop(
    "findConstReassignments and validateSpecAst catch immutable define + set!, respect let shadowing, and flag dotted local literals and bare nullish strings",
    {
      fieldName: identArb,
      fnName: identArb,
      initVal: int(-50, 50),
      localName: identArb,
      nextVal: int(-50, 50),
    },
    ({ fieldName, fnName, initVal, localName, nextVal }) => {
      const badConstBody = [
        "begin",
        ["define", localName, initVal],
        ["set!", localName, nextVal],
        ["return", localName],
      ];
      const constErrs = findConstReassignments(
        badConstBody,
        `function ${fnName}`
      );
      expect(constErrs.length).toBe(1);
      expect(constErrs[0]).toContain(
        `cannot reassign immutable const "${localName}"`
      );
      expect(constErrs[0]).toContain(`["let", "${localName}"`);

      // Shadowing via `let` in an inner block is valid and never flagged
      const shadowedLetBody = [
        "begin",
        ["define", localName, initVal],
        ["block", ["let", localName, initVal], ["set!", localName, nextVal]],
        ["return", localName],
      ];
      expect(
        findConstReassignments(shadowedLetBody, `function ${fnName}`)
      ).toEqual([]);

      // validateSpecAst catches const reassignment, dotted-local literal, bare undefined/null, and bad theorem shapes
      const badSpec = {
        constants: [
          {
            export: true,
            name: "LIMIT",
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
        ],
        description: "synthetic invalid spec",
        functions: [
          {
            body: [
              "begin",
              ["define", localName, initVal],
              ["set!", localName, nextVal],
              ["define", "missingVal", "undefined"],
              ["return", `${localName}.${fieldName}`],
            ],
            export: true,
            name: fnName,
            params: [["opt", "number | undefined", "null"]],
            returns: "number | undefined",
            runtimeOnly: true,
          },
        ],
        module: "test-invalid-ir",
        target: "packages/metrics/src/test-invalid-ir.ts",
        theorems: [
          {
            claim: ["=", 1, 1],
            name: "missing goal theorem",
            vars: ["?x"],
          },
        ],
        tier: "verified-kernel",
      } as unknown as LionModuleSpec;

      const errs = validateSpecAst(badSpec, new Map());
      expect(
        errs.some((e) => e.includes("cannot reassign immutable const"))
      ).toBe(true);
      expect(
        errs.some((e) =>
          e.includes(`bare dotted string "${localName}.${fieldName}"`)
        )
      ).toBe(true);
      expect(errs.some((e) => e.includes('bare string "undefined"'))).toBe(
        true
      );
      expect(errs.some((e) => e.includes('bare string "null"'))).toBe(true);
      expect(errs.some((e) => e.includes('unknown theorem key "vars"'))).toBe(
        true
      );
      expect(errs.some((e) => e.includes('unknown theorem key "claim"'))).toBe(
        true
      );
      expect(
        errs.some((e) =>
          e.includes('prove theorem requires a non-empty array "goal"')
        )
      ).toBe(true);

      // findBareUndefinedOrNullStrings flags unquoted strings and ignores ["quote", ...] and ["undefined"]/["null"]
      expect(
        findBareUndefinedOrNullStrings(
          [
            "array/make",
            "undefined",
            "null",
            ["undefined"],
            ["null"],
            ["quote", "undefined"],
          ],
          "test"
        ).length
      ).toBe(2);
    },
    OPTIONS
  );

  it("buildSpecJsonSchema and --schema emit Draft 2020-12 JSON Schema covering every canonical section and operator", () => {
    const schema = buildSpecJsonSchema();
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.$ref).toBe("#/$defs/module");
    const defs = schema.$defs as Record<string, Record<string, unknown>>;
    for (const section of Object.keys(SPEC_SCHEMA_ALLOWED_KEYS)) {
      expect(defs[section]).toBeDefined();
      expect(defs[section]?.additionalProperties).toBe(false);
    }
    expect(schema["x-supported-operators"]).toEqual(SUPPORTED_SPEC_OPERATORS);
    const parsedCli = JSON.parse(emitSpecJsonSchemaText()) as Record<
      string,
      unknown
    >;
    expect(parsedCli.$schema).toBe(
      "https://json-schema.org/draft/2020-12/schema"
    );
  });

  it.prop(
    "validateSpecAst enforces uniform bare-global rejection across dot and call forms with zero SPECIAL_WALKERS/walkCallForm shadowing",
    {
      globalName: Arbitrary.schema(
        Schema.Literals([
          "Array",
          "Buffer",
          "JSON",
          "Math",
          "Object",
          "Promise",
        ] as const)
      ),
      methodName: identArb,
      modSlug: identArb,
    },
    ({ globalName, methodName, modSlug }) => {
      // Dot/method and type-arg forms live exclusively in SPECIAL_WALKER_HEADS; ts/call lives in walkCallForm.
      for (const specialHead of [
        ".",
        "?.",
        ".call",
        "ts/opt-mcall",
        "ts/call-t",
        "ts/inst",
      ]) {
        expect(SPECIAL_WALKER_HEADS.has(specialHead)).toBe(true);
      }
      expect(SPECIAL_WALKER_HEADS.has("ts/call")).toBe(false);

      const forms: readonly {
        readonly expr: unknown;
        readonly head: string;
      }[] = [
        { expr: [".", globalName, methodName], head: "." },
        { expr: ["?.", globalName, methodName], head: "?." },
        { expr: [".call", globalName, methodName], head: ".call" },
        {
          expr: ["ts/opt-mcall", globalName, methodName],
          head: "ts/opt-mcall",
        },
        { expr: ["ts/call", globalName, 1], head: "ts/call" },
        { expr: ["ts/call-t", globalName, "string", 1], head: "ts/call-t" },
        { expr: ["ts/inst", globalName, "string"], head: "ts/inst" },
      ];
      for (const { expr, head } of forms) {
        const badSpec = {
          description: "bare global parity check",
          functions: [
            {
              body: ["return", expr],
              export: true,
              name: "probe",
              params: [],
              returns: "unknown",
              runtimeOnly: true,
            },
          ],
          module: `parity-${modSlug}`,
          target: `packages/metrics/src/parity-${modSlug}.ts`,
          theorems: [],
          tier: "compiled-module",
        } as unknown as LionModuleSpec;
        const errs = validateSpecAst(badSpec, new Map());
        expect(
          errs.some(
            (e) =>
              e.includes(`bare global "${globalName}" in "${head}"`) &&
              e.includes(`["global", "${globalName}"]`)
          )
        ).toBe(true);
      }

      // Wrapping with ["global", globalName] passes across all forms
      const okSpec = {
        description: "wrapped global parity check",
        functions: [
          {
            body: [
              "begin",
              ["define", "a", [".", ["global", globalName], methodName]],
              ["define", "b", [".call", ["global", globalName], methodName]],
              ["define", "c", ["ts/call", ["global", globalName], "a", "b"]],
              [
                "define",
                "d",
                ["ts/call-t", ["global", globalName], "string", "c"],
              ],
              ["define", "e", ["ts/inst", ["global", globalName], "string"]],
              ["return", ["array/make", "d", "e"]],
            ],
            export: true,
            name: "probeOk",
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: `parity-ok-${modSlug}`,
        target: `packages/metrics/src/parity-ok-${modSlug}.ts`,
        theorems: [],
        tier: "compiled-module",
      } as unknown as LionModuleSpec;
      expect(validateSpecAst(okSpec, new Map())).toEqual([]);
    },
    OPTIONS
  );

  it.prop(
    "validateSpecAst rejects 1-arg string replace/replaceAll .call forms",
    {
      fnName: identArb,
      method: Arbitrary.schema(
        Schema.Literals(["replace", "replaceAll"] as const)
      ),
      modSlug: identArb,
    },
    ({ fnName, method, modSlug }) => {
      const badSpec = {
        description: "missing replacement arg guard",
        functions: [
          {
            body: ["return", [".call", "s", method, ["quote", "a"]]],
            export: true,
            name: fnName,
            params: [["s", "string"]],
            returns: "string",
            runtimeOnly: true,
          },
        ],
        module: `rep-bad-${modSlug}`,
        target: `packages/metrics/src/rep-bad-${modSlug}.ts`,
        theorems: [],
        tier: "compiled-module",
      } as unknown as LionModuleSpec;
      const badErrs = validateSpecAst(badSpec, new Map());
      expect(
        badErrs.some((e) => e.includes(`"${method}" requires 2 arguments`))
      ).toBe(true);

      const goodSpec = {
        ...badSpec,
        functions: [
          {
            body: [
              "return",
              [".call", "s", method, ["quote", "a"], ["quote", "b"]],
            ],
            export: true,
            name: fnName,
            params: [["s", "string"]],
            returns: "string",
            runtimeOnly: true,
          },
        ],
      } as unknown as LionModuleSpec;
      expect(validateSpecAst(goodSpec, new Map())).toEqual([]);
    },
    OPTIONS
  );
});
