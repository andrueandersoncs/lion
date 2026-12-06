import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { validateSpecAst } from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const OPTIONS = { arbitrary: { runs: 40 } };

const nullishLiteralArb = Arbitrary.schema(
  Schema.Literals(["undefined", "null"] as const)
);

const nonStringTypeArb = Arbitrary.schema(
  Schema.Literals([
    "__omitted__",
    "unknown",
    "number | undefined",
    "number | null",
    "string | undefined",
    "string | null",
    "Readonly<Record<string, unknown>> | null",
  ] as const)
);

const makeBaseSpec = (modSlug: string): LionModuleSpec => ({
  description: "bare nullish literal test spec",
  functions: [],
  module: `bare-nullish-${modSlug}`,
  target: `packages/metrics/src/bare-nullish-${modSlug}.ts`,
  theorems: [],
  tier: "compiled-module",
});

describe("validateSpecAst bare nullish checks in constants and class field initializers", () => {
  it.prop(
    "rejects bare undefined/null in non-string constants and accepts string-typed or explicit forms",
    {
      constSlug: safeIdentArb,
      modSlug: safeIdentArb,
      nullish: nullishLiteralArb,
      typeChoice: nonStringTypeArb,
    },
    ({ constSlug, modSlug, nullish, typeChoice }) => {
      const constName = `CONST_${constSlug}`;
      const base = makeBaseSpec(modSlug);
      const typeField =
        typeChoice === "__omitted__" ? {} : { type: typeChoice };

      const badSpec: LionModuleSpec = {
        ...base,
        constants: [
          {
            export: true,
            name: constName,
            runtimeOnly: true,
            ...typeField,
            value: nullish,
          },
        ],
      };

      const badErrs = validateSpecAst(badSpec, new Map());
      expect(
        badErrs.some(
          (e) =>
            e.startsWith(`constant ${constName}:`) &&
            e.includes(`bare string "${nullish}"`) &&
            e.includes(`["${nullish}"]`) &&
            e.includes(`["quote", "${nullish}"]`)
        )
      ).toBe(true);

      const okFormsSpec: LionModuleSpec = {
        ...base,
        constants: [
          {
            export: true,
            name: `${constName}_VAL`,
            runtimeOnly: true,
            ...typeField,
            value: [nullish],
          },
          {
            export: true,
            name: `${constName}_QUOTED`,
            runtimeOnly: true,
            ...typeField,
            value: ["quote", nullish],
          },
          {
            export: true,
            name: `${constName}_STR`,
            runtimeOnly: true,
            type: "string",
            value: nullish,
          },
          {
            export: true,
            mutable: true,
            name: `${constName}_UNINIT`,
            runtimeOnly: true,
            ...typeField,
          },
        ],
      };

      expect(validateSpecAst(okFormsSpec, new Map())).toEqual([]);
    },
    OPTIONS
  );

  it.prop(
    "rejects bare undefined/null in non-string and optional class field initializers and accepts explicit or required string fields",
    {
      clsSlug: safeIdentArb,
      fieldSlug: safeIdentArb,
      modSlug: safeIdentArb,
      nullish: nullishLiteralArb,
      typeChoice: nonStringTypeArb,
    },
    ({ clsSlug, fieldSlug, modSlug, nullish, typeChoice }) => {
      const clsName = `Cls_${clsSlug}`;
      const fieldName = `fld_${fieldSlug}`;
      const optFieldName = `opt_${fieldSlug}`;
      const base = makeBaseSpec(modSlug);
      const typeField =
        typeChoice === "__omitted__" ? {} : { type: typeChoice };

      const badSpec: LionModuleSpec = {
        ...base,
        classes: [
          {
            export: true,
            fields: [
              {
                init: nullish,
                name: fieldName,
                ...typeField,
              },
              {
                init: nullish,
                name: optFieldName,
                optional: true,
                type: "string",
              },
            ],
            name: clsName,
          },
        ],
      };

      const badErrs = validateSpecAst(badSpec, new Map());
      expect(
        badErrs.some(
          (e) =>
            e.startsWith(`field ${clsName}.${fieldName}:`) &&
            e.includes(`bare string "${nullish}"`) &&
            e.includes(`["${nullish}"]`)
        )
      ).toBe(true);
      expect(
        badErrs.some(
          (e) =>
            e.startsWith(`field ${clsName}.${optFieldName}:`) &&
            e.includes(`bare string "${nullish}"`)
        )
      ).toBe(true);

      const okSpec: LionModuleSpec = {
        ...base,
        classes: [
          {
            export: true,
            fields: [
              {
                init: [nullish],
                name: `${fieldName}_val`,
                ...typeField,
              },
              {
                init: ["quote", nullish],
                name: `${fieldName}_quoted`,
                ...typeField,
              },
              {
                init: nullish,
                name: `${fieldName}_str`,
                type: "string",
              },
              {
                name: `${fieldName}_uninit`,
                ...typeField,
              },
            ],
            name: clsName,
          },
        ],
      };

      expect(validateSpecAst(okSpec, new Map())).toEqual([]);
    },
    OPTIONS
  );
});
