import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { validateSpecAst } from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const OPTIONS = { arbitrary: { runs: 40 } };

const intArb = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const lambdaHeadArb = Arbitrary.schema(
  Schema.Literals(["lambda", "ts/fn", "ts/async-lambda", "ts/gen"] as const)
);

const makeBaseSpec = (modSlug: string): LionModuleSpec => ({
  description: "constant and class field initializer const-reassignment spec",
  functions: [],
  module: `init-const-reassign-${modSlug}`,
  target: `packages/metrics/src/init-const-reassign-${modSlug}.ts`,
  theorems: [],
  tier: "compiled-module",
});

describe("validateSpecAst const-reassignment checks in constant and class field initializers", () => {
  it.prop(
    "rejects immutable const reassignments in constant lambda and IIFE initializers while allowing mutable consts and shadowing",
    {
      constSlug: safeIdentArb,
      initVal: intArb(-50, 50),
      lambdaHead: lambdaHeadArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      nextVal: intArb(-50, 50),
      targetSlug: safeIdentArb,
    },
    ({
      constSlug,
      initVal,
      lambdaHead,
      localSlug,
      modSlug,
      nextVal,
      targetSlug,
    }) => {
      const immName = `IMM_${targetSlug}`;
      const mutName = `MUT_${targetSlug}`;
      const localName = `loc_${localSlug}`;
      const base = makeBaseSpec(modSlug);

      const lambdaConstName = `FN_${constSlug}`;
      const beginIifeConstName = `BEGIN_${constSlug}`;
      const callIifeConstName = `CALL_${constSlug}`;
      const localConstName = `LOC_${constSlug}`;
      const objConstName = `OBJ_${constSlug}`;
      const selfConstName = `SELF_${constSlug}`;

      const badSpec: LionModuleSpec = {
        ...base,
        constants: [
          {
            export: true,
            name: immName,
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
          {
            export: true,
            name: lambdaConstName,
            runtimeOnly: true,
            value: [
              lambdaHead,
              [],
              ["begin", ["set!", immName, nextVal], ["return", immName]],
            ],
          },
          {
            export: true,
            name: beginIifeConstName,
            runtimeOnly: true,
            value: ["begin", ["set!", immName, nextVal], initVal],
          },
          {
            export: true,
            name: callIifeConstName,
            runtimeOnly: true,
            value: [
              "ts/call",
              [
                "lambda",
                [],
                ["begin", ["set!", immName, nextVal], ["return", initVal]],
              ],
            ],
          },
          {
            export: true,
            name: localConstName,
            runtimeOnly: true,
            value: [
              "begin",
              ["define", localName, initVal],
              ["set!", localName, nextVal],
              localName,
            ],
          },
          {
            export: true,
            name: objConstName,
            runtimeOnly: true,
            value: {
              run: [
                lambdaHead,
                [],
                [
                  "begin",
                  ["define", localName, initVal],
                  ["set!", localName, nextVal],
                  ["return", localName],
                ],
              ],
            },
          },
          {
            export: true,
            name: selfConstName,
            runtimeOnly: true,
            value: [
              "lambda",
              [],
              ["begin", ["set!", selfConstName, nextVal], ["return", initVal]],
            ],
          },
        ],
      };

      const badErrs = validateSpecAst(badSpec, new Map());
      for (const [whereConst, target] of [
        [lambdaConstName, immName],
        [beginIifeConstName, immName],
        [callIifeConstName, immName],
        [localConstName, localName],
        [objConstName, localName],
        [selfConstName, selfConstName],
      ] as const) {
        expect(
          badErrs.some(
            (e) =>
              e.startsWith(`constant ${whereConst}:`) &&
              e.includes(`cannot reassign immutable const "${target}"`)
          )
        ).toBe(true);
      }

      const okSpec: LionModuleSpec = {
        ...base,
        constants: [
          {
            export: true,
            name: immName,
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
          {
            export: true,
            mutable: true,
            name: mutName,
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
          {
            export: true,
            mutable: true,
            name: `${mutName}_UNINIT`,
            runtimeOnly: true,
            type: "number | undefined",
          },
          {
            export: true,
            name: `${lambdaConstName}_MUT`,
            runtimeOnly: true,
            value: [
              lambdaHead,
              [],
              ["begin", ["set!", mutName, nextVal], ["return", mutName]],
            ],
          },
          {
            export: true,
            name: `${lambdaConstName}_PARAM_SHADOW`,
            runtimeOnly: true,
            value: [
              lambdaHead,
              [[immName, "number"]],
              ["begin", ["set!", immName, nextVal], ["return", immName]],
            ],
          },
          {
            export: true,
            name: `${beginIifeConstName}_LET_SHADOW`,
            runtimeOnly: true,
            value: [
              "begin",
              ["let", immName, initVal],
              ["set!", immName, nextVal],
              immName,
            ],
          },
          {
            export: true,
            name: `${localConstName}_LET`,
            runtimeOnly: true,
            value: [
              "ts/call",
              [
                "lambda",
                [],
                [
                  "begin",
                  ["let", localName, initVal],
                  ["set!", localName, nextVal],
                  ["return", localName],
                ],
              ],
            ],
          },
        ],
      };

      expect(validateSpecAst(okSpec, new Map())).toEqual([]);
    },
    OPTIONS
  );

  it.prop(
    "rejects immutable const reassignments in class field lambda and IIFE initializers while allowing mutable consts and shadowing",
    {
      clsSlug: safeIdentArb,
      fieldSlug: safeIdentArb,
      initVal: intArb(-50, 50),
      lambdaHead: lambdaHeadArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      nextVal: intArb(-50, 50),
      targetSlug: safeIdentArb,
    },
    ({
      clsSlug,
      fieldSlug,
      initVal,
      lambdaHead,
      localSlug,
      modSlug,
      nextVal,
      targetSlug,
    }) => {
      const clsName = `Cls_${clsSlug}`;
      const immName = `IMM_${targetSlug}`;
      const mutName = `MUT_${targetSlug}`;
      const localName = `loc_${localSlug}`;
      const base = makeBaseSpec(modSlug);

      const lambdaField = `fn_${fieldSlug}`;
      const beginIifeField = `begin_${fieldSlug}`;
      const callIifeField = `call_${fieldSlug}`;
      const localField = `loc_${fieldSlug}`;
      const objField = `obj_${fieldSlug}`;

      const badSpec: LionModuleSpec = {
        ...base,
        classes: [
          {
            export: true,
            fields: [
              {
                init: [
                  lambdaHead,
                  [],
                  ["begin", ["set!", immName, nextVal], ["return", immName]],
                ],
                name: lambdaField,
              },
              {
                init: ["begin", ["set!", immName, nextVal], initVal],
                name: beginIifeField,
                type: "number",
              },
              {
                init: [
                  "ts/call",
                  [
                    "lambda",
                    [],
                    ["begin", ["set!", immName, nextVal], ["return", initVal]],
                  ],
                ],
                name: callIifeField,
                type: "number",
              },
              {
                init: [
                  "begin",
                  ["define", localName, initVal],
                  ["set!", localName, nextVal],
                  localName,
                ],
                name: localField,
                type: "number",
              },
              {
                init: {
                  handler: [
                    lambdaHead,
                    [],
                    [
                      "begin",
                      ["define", localName, initVal],
                      ["set!", localName, nextVal],
                      ["return", localName],
                    ],
                  ],
                },
                name: objField,
              },
            ],
            name: clsName,
          },
        ],
        constants: [
          {
            export: true,
            name: immName,
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
        ],
      };

      const badErrs = validateSpecAst(badSpec, new Map());
      for (const [whereField, target] of [
        [lambdaField, immName],
        [beginIifeField, immName],
        [callIifeField, immName],
        [localField, localName],
        [objField, localName],
      ] as const) {
        expect(
          badErrs.some(
            (e) =>
              e.startsWith(`field ${clsName}.${whereField}:`) &&
              e.includes(`cannot reassign immutable const "${target}"`)
          )
        ).toBe(true);
      }

      const okSpec: LionModuleSpec = {
        ...base,
        classes: [
          {
            export: true,
            fields: [
              {
                init: [
                  lambdaHead,
                  [],
                  ["begin", ["set!", mutName, nextVal], ["return", mutName]],
                ],
                name: `${lambdaField}_mut`,
              },
              {
                init: [
                  lambdaHead,
                  [[immName, "number"]],
                  ["begin", ["set!", immName, nextVal], ["return", immName]],
                ],
                name: `${lambdaField}_shadow`,
              },
              {
                init: [
                  "begin",
                  ["let", immName, initVal],
                  ["set!", immName, nextVal],
                  immName,
                ],
                name: `${beginIifeField}_let_shadow`,
                type: "number",
              },
              {
                init: [
                  "ts/call",
                  [
                    "lambda",
                    [],
                    [
                      "begin",
                      ["let", localName, initVal],
                      ["set!", localName, nextVal],
                      ["return", localName],
                    ],
                  ],
                ],
                name: `${localField}_let`,
                type: "number",
              },
              {
                name: `${fieldSlug}_uninit`,
                type: "number | undefined",
              },
            ],
            name: clsName,
          },
        ],
        constants: [
          {
            export: true,
            name: immName,
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
          {
            export: true,
            mutable: true,
            name: mutName,
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
        ],
      };

      expect(validateSpecAst(okSpec, new Map())).toEqual([]);
    },
    OPTIONS
  );
});
