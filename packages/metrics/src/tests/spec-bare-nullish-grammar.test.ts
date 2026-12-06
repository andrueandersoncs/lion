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

const destrHeadArb = Arbitrary.schema(
  Schema.Literals(["define-destr", "let-destr"] as const)
);

const bindingHeadArb = Arbitrary.schema(
  Schema.Literals(["define", "let", "set!"] as const)
);

const destrPatternArb = Arbitrary.schema(
  Schema.Literals(["object", "tuple"] as const)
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

describe("validateSpecAst bare nullish checks in define-destr and let-destr initializers", () => {
  it.prop(
    "rejects direct bare undefined/null in define-destr and let-destr expr[3] with exact diagnostic parity to define/let/set!",
    {
      bindHead: bindingHeadArb,
      destrHead: destrHeadArb,
      fnSlug: safeIdentArb,
      hasTypeAnn: Arbitrary.schema(Schema.Boolean),
      modSlug: safeIdentArb,
      nullish: nullishLiteralArb,
      patKind: destrPatternArb,
      varSlug: safeIdentArb,
    },
    ({
      bindHead,
      destrHead,
      fnSlug,
      hasTypeAnn,
      modSlug,
      nullish,
      patKind,
      varSlug,
    }) => {
      const fnName = `fn_${fnSlug}`;
      const localName = `v_${varSlug}`;
      const paramName = `p_${varSlug}`;
      const pat = patKind === "object" ? `{ ${localName} }` : `[${localName}]`;
      const typeAnn =
        patKind === "object"
          ? `{ readonly ${localName}: unknown }`
          : "readonly [unknown]";
      const base = makeBaseSpec(modSlug);

      const makeDestrForm = (init: unknown): readonly unknown[] =>
        hasTypeAnn
          ? [destrHead, pat, [localName], init, typeAnn]
          : [destrHead, pat, [localName], init];

      const destrSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: ["begin", makeDestrForm(nullish), ["return", localName]],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };

      const bindStmt: readonly unknown[] =
        bindHead === "set!"
          ? [
              "begin",
              ["let", localName, paramName],
              ["set!", localName, nullish],
            ]
          : [bindHead, localName, nullish];

      const paritySpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: ["begin", bindStmt, ["return", localName]],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };

      const destrErrs = validateSpecAst(destrSpec, new Map());
      const parityErrs = validateSpecAst(paritySpec, new Map());
      const expectedDiag = `function ${fnName}: bare string "${nullish}" compiles as a string literal rather than JS ${nullish} (use ["${nullish}"] for the value or ["quote", "${nullish}"] for the string)`;

      expect(destrErrs).toContain(expectedDiag);
      expect(parityErrs).toContain(expectedDiag);
      expect(destrErrs).toEqual(parityErrs);

      // Accepted forms: explicit [nullish], ["quote", nullish], and normal local expression
      for (const safeInit of [[nullish], ["quote", nullish], paramName]) {
        const okSpec: LionModuleSpec = {
          ...base,
          functions: [
            {
              body: ["begin", makeDestrForm(safeInit), ["return", localName]],
              export: true,
              name: fnName,
              params: [[paramName, "unknown"]],
              returns: "unknown",
              runtimeOnly: true,
            },
          ],
        };
        expect(validateSpecAst(okSpec, new Map())).toEqual([]);
      }
    },
    OPTIONS
  );

  it.prop(
    "checks direct and nested bare nullish in define-destr/let-destr across methods, top-level statements, and for-loop init while tolerating short forms",
    {
      clsSlug: safeIdentArb,
      destrHead: destrHeadArb,
      methodSlug: safeIdentArb,
      modSlug: safeIdentArb,
      nullish: nullishLiteralArb,
      varSlug: safeIdentArb,
    },
    ({ clsSlug, destrHead, methodSlug, modSlug, nullish, varSlug }) => {
      const clsName = `Cls_${clsSlug}`;
      const methodName = `m_${methodSlug}`;
      const localA = `a_${varSlug}`;
      const localB = `b_${varSlug}`;
      const paramName = `src_${varSlug}`;
      const base = makeBaseSpec(modSlug);

      const multiContextSpec: LionModuleSpec = {
        ...base,
        classes: [
          {
            export: true,
            methods: [
              {
                body: [
                  "begin",
                  [destrHead, `{ ${localA} }`, [localA], nullish],
                  [
                    destrHead,
                    `[${localB}]`,
                    [localB],
                    ["??", paramName, nullish],
                  ],
                  [
                    "for",
                    ["let-destr", `[${localA}_i]`, [`${localA}_i`], nullish],
                    false,
                    ["set!", `${localA}_i`, 0],
                    ["break"],
                  ],
                  ["return", localA],
                ],
                name: methodName,
                params: [[paramName, "unknown"]],
                returns: "unknown",
              },
            ],
            name: clsName,
          },
        ],
        statements: [
          [destrHead, `{ ${localA}_top }`, [`${localA}_top`], nullish],
        ],
      };

      const errs = validateSpecAst(multiContextSpec, new Map());
      const methodPrefix = `method ${clsName}.${methodName}: bare string "${nullish}"`;
      const methodBareErrs = errs.filter((e) => e.startsWith(methodPrefix));
      // 3 bare nullish hits in method: direct destr init, nested ?? fallback inside destr init, and for-loop let-destr init
      expect(methodBareErrs.length).toBe(3);
      expect(
        errs.some((e) =>
          e.startsWith(`statements[0]: bare string "${nullish}"`)
        )
      ).toBe(true);

      // Short malformed form (length 3, missing expr[3]) must not crash or emit bare nullish diagnostic
      const shortFormSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: [
              "begin",
              [destrHead, `{ ${localA} }`, [localA]],
              ["return", localA],
            ],
            export: true,
            name: `fn_${methodSlug}`,
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      const shortErrs = validateSpecAst(shortFormSpec, new Map());
      expect(shortErrs.some((e) => e.includes("bare string"))).toBe(false);
    },
    OPTIONS
  );
});
