import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { emitSpecJsonSchemaText } from "../../extract.ts";
import {
  emitModuleRaw,
  type LionModuleSpec,
  SUPPORTED_SPEC_OPERATORS,
} from "../extract-ts-core.ts";
import {
  buildSpecJsonSchema,
  findBareUndefinedOrNullStrings,
  findConstReassignments,
  SPEC_SCHEMA_ALLOWED_KEYS,
  validateSpecAst,
  validateSpecSchema,
} from "../spec-grammar-rules.ts";
import { liftTypeScriptToSpec } from "../spec-lift.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,8}$/))
);

const OPTIONS = { arbitrary: { runs: 40 } };

describe("Wave B: single-source Spec IR pre-emit static checks, --schema, and TS->Spec lifter", () => {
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
    "liftTypeScriptToSpec lifts typed TypeScript modules into schema-valid LionModuleSpec that compiles cleanly via emitModuleRaw",
    {
      base: int(1, 20),
      fnName: identArb,
      modSlug: identArb,
      step: int(1, 10),
    },
    ({ base, fnName, modSlug, step }) => {
      const tsSource = `
export interface Point {
  readonly x: number;
  readonly y: number;
}

export const BASE_OFFSET: number = ${base};

export const ${fnName} = (items: readonly number[], limit: number = ${step}): number => {
  const kept: number[] = [];
  let total = BASE_OFFSET;
  for (const item of items) {
    if (item > limit) {
      total += item;
      kept.push(item);
    } else {
      total += 1;
    }
  }
  const pairs: readonly (readonly [number, number])[] = kept.map((v) => [v, v]);
  const inspect = (x: unknown): boolean => typeof x === "number";
  const labeled = [{ x: total, y: pairs.length }].map(({ x, y }) => \`\${x}:\${y}\`);
  const sums = pairs.map(([a, b]) => a + b);
  return labeled.length + sums.length + (inspect(total) ? total : 0);
};
`;
      const { spec, warnings } = liftTypeScriptToSpec(tsSource, {
        description: "Property lifted module",
        moduleName: `lifted-${modSlug}`,
        targetPath: `packages/metrics/src/lifted-${modSlug}.ts`,
      });
      expect(warnings).toEqual([]);
      expect(validateSpecSchema(spec)).toEqual([]);
      expect(validateSpecAst(spec, new Map())).toEqual([]);

      const emitted = emitModuleRaw(
        spec,
        `specs/metrics/lifted-${modSlug}.lion.json`,
        []
      );
      expect(emitted).toContain("export interface Point");
      expect(emitted).toContain(`export const BASE_OFFSET: number = ${base};`);
      expect(emitted).toContain(`export const ${fnName} =`);
      expect(emitted).toContain("const kept = [] as number[];");
      expect(emitted).toContain("(x: unknown) =>");
      expect(emitted).toContain("const x = __p0.x;");
      expect(emitted).toContain("const y = __p0.y;");
      expect(emitted).toContain("const a = __p0[0];");
      expect(emitted).toContain("const b = __p0[1];");
      expect(emitted).toContain("let total = BASE_OFFSET;");
      expect(emitted).toContain("for (const item of items)");
    },
    OPTIONS
  );
});
