import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import {
  findConstReassignments,
  validateSpecAst,
} from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const OPTIONS = { arbitrary: { runs: 40 } };

const intArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 100, minimum: -100 }))
);

const callableHeadArb = Arbitrary.schema(
  Schema.Literals(["lambda", "ts/async-lambda", "ts/fn", "ts/gen"] as const)
);

const makeBaseSpec = (modSlug: string): LionModuleSpec => ({
  description: "param default const reassignment test spec",
  functions: [],
  module: `param-default-const-${modSlug}`,
  target: `packages/metrics/src/param-default-const-${modSlug}.ts`,
  theorems: [],
  tier: "compiled-module",
});

describe("param default const reassignment static analysis", () => {
  it.prop(
    "validateSpecAst catches set! against immutable module consts and local defines inside function and class method param defaults while allowing mutable consts and earlier-param shadowing",
    {
      clsSlug: safeIdentArb,
      constSlug: safeIdentArb,
      fnSlug: safeIdentArb,
      initVal: intArb,
      localSlug: safeIdentArb,
      methodSlug: safeIdentArb,
      modSlug: safeIdentArb,
      nextVal: intArb,
      paramSlug: safeIdentArb,
    },
    ({
      clsSlug,
      constSlug,
      fnSlug,
      initVal,
      localSlug,
      methodSlug,
      modSlug,
      nextVal,
      paramSlug,
    }) => {
      const constName = `IMMUT_${constSlug}`;
      const mutName = `MUT_${constSlug}`;
      const localName = `local_${localSlug}`;
      const p1 = `p1_${paramSlug}`;
      const p2 = `p2_${paramSlug}`;
      const fnName = `fn_${fnSlug}`;
      const clsName = `Cls_${clsSlug}`;
      const methodName = `m_${methodSlug}`;
      const base = makeBaseSpec(modSlug);

      const badSpec: LionModuleSpec = {
        ...base,
        classes: [
          {
            export: true,
            methods: [
              {
                body: ["return", p1],
                name: methodName,
                params: [
                  [
                    p1,
                    "number",
                    [
                      "call",
                      [
                        "lambda",
                        [],
                        [
                          "begin",
                          ["set!", constName, nextVal],
                          ["return", initVal],
                        ],
                      ],
                    ],
                  ],
                ],
                returns: "number",
              },
            ],
            name: clsName,
          },
        ],
        constants: [
          {
            export: true,
            name: constName,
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
        functions: [
          {
            body: ["return", p1],
            export: true,
            name: fnName,
            params: [
              [p1, "number", ["begin", ["set!", constName, nextVal], initVal]],
              [
                p2,
                "number",
                [
                  "call",
                  [
                    "lambda",
                    [],
                    [
                      "begin",
                      ["define", localName, initVal],
                      ["set!", localName, nextVal],
                      ["return", localName],
                    ],
                  ],
                ],
              ],
            ],
            returns: "number",
            runtimeOnly: true,
          },
        ],
      };

      const badErrs = validateSpecAst(badSpec, new Map());
      expect(
        badErrs.some(
          (e) =>
            e.startsWith(`function ${fnName}:`) &&
            e.includes(`cannot reassign immutable const "${constName}"`)
        )
      ).toBe(true);
      expect(
        badErrs.some(
          (e) =>
            e.startsWith(`function ${fnName}:`) &&
            e.includes(`cannot reassign immutable const "${localName}"`)
        )
      ).toBe(true);
      expect(
        badErrs.some(
          (e) =>
            e.startsWith(`method ${clsName}.${methodName}:`) &&
            e.includes(`cannot reassign immutable const "${constName}"`)
        )
      ).toBe(true);

      // Valid cases: mutating a mutable module const, mutating an earlier parameter
      // that shadows an immutable const, or shadowing with let inside the default.
      const okSpec: LionModuleSpec = {
        ...base,
        classes: [
          {
            export: true,
            methods: [
              {
                body: ["return", ["number/add", constName, p2]],
                name: methodName,
                params: [
                  [constName, "number", initVal],
                  [
                    p2,
                    "number",
                    [
                      "call",
                      [
                        "lambda",
                        [],
                        [
                          "begin",
                          ["set!", constName, nextVal],
                          ["return", constName],
                        ],
                      ],
                    ],
                  ],
                ],
                returns: "number",
              },
            ],
            name: clsName,
          },
        ],
        constants: [
          {
            export: true,
            name: constName,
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
        functions: [
          {
            body: ["return", ["number/add", p1, p2]],
            export: true,
            name: fnName,
            params: [
              [
                p1,
                "number",
                [
                  "call",
                  [
                    "lambda",
                    [],
                    ["begin", ["set!", mutName, nextVal], ["return", mutName]],
                  ],
                ],
              ],
              [
                p2,
                "number",
                [
                  "call",
                  [
                    "lambda",
                    [],
                    [
                      "begin",
                      ["let", constName, initVal],
                      ["set!", constName, nextVal],
                      ["return", constName],
                    ],
                  ],
                ],
              ],
            ],
            returns: "number",
            runtimeOnly: true,
          },
        ],
      };

      expect(validateSpecAst(okSpec, new Map())).toEqual([]);
    },
    OPTIONS
  );

  it.prop(
    "findConstReassignments walks parameter defaults for all lambda/fn/gen forms and direct params argument with left-to-right shadowing",
    {
      constSlug: safeIdentArb,
      head: callableHeadArb,
      initVal: intArb,
      nextVal: intArb,
      paramSlug: safeIdentArb,
    },
    ({ constSlug, head, initVal, nextVal, paramSlug }) => {
      const outerConst = `c_${constSlug}`;
      const outerMut = `m_${constSlug}`;
      const p1 = `p1_${paramSlug}`;
      const p2 = `p2_${paramSlug}`;

      // 1. Mutating an outer define inside a lambda/async-lambda/ts/fn/ts/gen param default is caught
      const directBadExpr = [
        "begin",
        ["define", outerConst, initVal],
        [
          head,
          [[p1, "number", ["begin", ["set!", outerConst, nextVal], initVal]]],
          ["return", p1],
        ],
      ];
      const directErrs = findConstReassignments(directBadExpr, "test");
      expect(directErrs.length).toBe(1);
      expect(directErrs[0]).toContain(
        `cannot reassign immutable const "${outerConst}"`
      );

      // 2. Nested callable inside a param default mutating outer const is caught
      const nestedBadExpr = [
        "begin",
        ["define", outerConst, initVal],
        [
          head,
          [
            [
              p1,
              "unknown",
              [
                head,
                [[p2, "number", ["set!", outerConst, nextVal]]],
                ["return", p2],
              ],
            ],
          ],
          ["return", p1],
        ],
      ];
      expect(findConstReassignments(nestedBadExpr, "test").length).toBe(1);

      // 3. Left-to-right scoping: mutating outerConst in its own default or before a later param of the same name is caught
      const selfDefaultBad = [
        "begin",
        ["define", outerConst, initVal],
        [
          head,
          [[outerConst, "number", ["set!", outerConst, nextVal]]],
          ["return", outerConst],
        ],
      ];
      expect(findConstReassignments(selfDefaultBad, "test").length).toBe(1);

      const beforeShadowBad = [
        "begin",
        ["define", outerConst, initVal],
        [
          head,
          [
            [p1, "number", ["set!", outerConst, nextVal]],
            [outerConst, "number", initVal],
          ],
          ["return", p1],
        ],
      ];
      expect(findConstReassignments(beforeShadowBad, "test").length).toBe(1);

      // 4. After an earlier param shadows outerConst, a later param default may mutate it
      const afterShadowOk = [
        "begin",
        ["define", outerConst, initVal],
        [
          head,
          [
            [outerConst, "number", initVal],
            [p2, "number", ["begin", ["set!", outerConst, nextVal], initVal]],
          ],
          ["return", p2],
        ],
      ];
      expect(findConstReassignments(afterShadowOk, "test")).toEqual([]);

      // 5. Mutating a mutable let binding inside a param default is allowed
      const mutableLetOk = [
        "begin",
        ["let", outerMut, initVal],
        [
          head,
          [[p1, "number", ["begin", ["set!", outerMut, nextVal], initVal]]],
          ["return", p1],
        ],
      ];
      expect(findConstReassignments(mutableLetOk, "test")).toEqual([]);

      // 6. Direct 4-arg findConstReassignments(body, where, consts, params) catches param-default mutation
      //    and does not misinterpret ["destr", kind, names] as a default expression
      const directParamsErrs = findConstReassignments(
        ["return", p1],
        "fn",
        new Set([outerConst]),
        [[p1, "number", ["set!", outerConst, nextVal]]]
      );
      expect(directParamsErrs.length).toBe(1);
      expect(directParamsErrs[0]).toContain(
        `cannot reassign immutable const "${outerConst}"`
      );

      const destrParamOk = findConstReassignments(
        ["return", p1],
        "fn",
        new Set([outerConst]),
        [["destr", "obj", [outerConst, p1]]]
      );
      expect(destrParamOk).toEqual([]);
    },
    OPTIONS
  );

  it.prop(
    "findConstReassignments catches const reassignments in cond tests, bare IIFE callables, self-recursive define defaults, try-finally, and loop/switch statement scopes",
    {
      constSlug: safeIdentArb,
      head: callableHeadArb,
      initVal: intArb,
      localSlug: safeIdentArb,
      nextVal: intArb,
      paramSlug: safeIdentArb,
    },
    ({ constSlug, head, initVal, localSlug, nextVal, paramSlug }) => {
      const outerConst = `c_${constSlug}`;
      const localConst = `lc_${localSlug}`;
      const selfFn = `self_${localSlug}`;
      const p1 = `p1_${paramSlug}`;
      const p2 = `p2_${paramSlug}`;

      // 1. cond test expression inside param default (expr[0] is an array, not a string)
      const condTestErrs = findConstReassignments(
        ["return", p1],
        "fn",
        new Set([outerConst]),
        [
          [
            p1,
            "number",
            [
              "cond",
              [["begin", ["set!", outerConst, nextVal], true], initVal],
              ["else", initVal],
            ],
          ],
        ]
      );
      expect(condTestErrs.length).toBe(1);
      expect(condTestErrs[0]).toContain(
        `cannot reassign immutable const "${outerConst}"`
      );

      // 2. Bare IIFE callable (expr[0] is ["lambda", ...]) inside param default
      const iifeErrs = findConstReassignments(
        ["return", p1],
        "fn",
        new Set([outerConst]),
        [
          [
            p1,
            "number",
            [[head, [[p2, "number", ["set!", outerConst, nextVal]]], p2]],
          ],
        ]
      );
      expect(iifeErrs.length).toBe(1);
      expect(iifeErrs[0]).toContain(
        `cannot reassign immutable const "${outerConst}"`
      );

      // 3. Self-recursive define whose lambda param default reassigns its own const binding
      const selfDefineErrs = findConstReassignments(
        [
          "define",
          selfFn,
          [head, [[p1, "number", ["set!", selfFn, nextVal]]], ["return", p1]],
        ],
        "fn"
      );
      expect(selfDefineErrs.length).toBe(1);
      expect(selfDefineErrs[0]).toContain(
        `cannot reassign immutable const "${selfFn}"`
      );

      // 4. try 5-arg finally block inside param default
      const tryFinallyErrs = findConstReassignments(
        ["return", p1],
        "fn",
        new Set([outerConst]),
        [
          [
            p1,
            "number",
            [
              "begin",
              ["try", initVal, "err", initVal, ["set!", outerConst, nextVal]],
              initVal,
            ],
          ],
        ]
      );
      expect(tryFinallyErrs.length).toBe(1);
      expect(tryFinallyErrs[0]).toContain(
        `cannot reassign immutable const "${outerConst}"`
      );

      // 5. Loop/switch sequential define+set! caught, while for-let shadowing outer const is allowed
      const switchDefaultErrs = findConstReassignments(
        [
          "switch",
          p1,
          [
            "case",
            [initVal],
            ["define", localConst, initVal],
            ["set!", localConst, nextVal],
          ],
        ],
        "fn"
      );
      expect(switchDefaultErrs.length).toBe(1);
      expect(switchDefaultErrs[0]).toContain(
        `cannot reassign immutable const "${localConst}"`
      );

      const whileErrs = findConstReassignments(
        [
          "while",
          false,
          ["define", localConst, initVal],
          ["set!", localConst, nextVal],
        ],
        "fn"
      );
      expect(whileErrs.length).toBe(1);

      const forShadowOk = findConstReassignments(
        [
          "for",
          ["let", outerConst, 0],
          ["number/lessThan", outerConst, 2],
          ["set!", outerConst, ["number/add", outerConst, 1]],
          ["return", outerConst],
        ],
        "fn",
        new Set([outerConst])
      );
      expect(forShadowOk).toEqual([]);
    },
    OPTIONS
  );

  it.prop(
    "validateSpecAst catches lambda param default const reassignments across constants, class fields, constructors, and top-level statements while skipping destr params cleanly",
    {
      clsSlug: safeIdentArb,
      constSlug: safeIdentArb,
      fieldSlug: safeIdentArb,
      fnSlug: safeIdentArb,
      head: callableHeadArb,
      initVal: intArb,
      modSlug: safeIdentArb,
      nextVal: intArb,
      paramSlug: safeIdentArb,
    },
    ({
      clsSlug,
      constSlug,
      fieldSlug,
      fnSlug,
      head,
      initVal,
      modSlug,
      nextVal,
      paramSlug,
    }) => {
      const constName = `IMMUT_${constSlug}`;
      const helperConst = `HELPER_${constSlug}`;
      const clsName = `Cls_${clsSlug}`;
      const fieldName = `f_${fieldSlug}`;
      const fnName = `fn_${fnSlug}`;
      const p1 = `p1_${paramSlug}`;
      const p2 = `p2_${paramSlug}`;
      const base = makeBaseSpec(modSlug);

      const badSpec: LionModuleSpec = {
        ...base,
        classes: [
          {
            export: true,
            fields: [
              {
                init: [
                  head,
                  [
                    [
                      p1,
                      "number",
                      ["begin", ["set!", constName, nextVal], initVal],
                    ],
                  ],
                  ["return", p1],
                ],
                name: fieldName,
              },
            ],
            methods: [
              {
                body: ["return", p1],
                kind: "constructor",
                name: "constructor",
                params: [
                  [
                    p1,
                    "number",
                    [
                      "cond",
                      [["begin", ["set!", constName, nextVal], true], initVal],
                      ["else", initVal],
                    ],
                  ],
                ],
              },
            ],
            name: clsName,
          },
        ],
        constants: [
          {
            export: true,
            name: constName,
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
          {
            export: true,
            name: helperConst,
            runtimeOnly: true,
            value: [
              head,
              [
                [
                  p1,
                  "number",
                  ["begin", ["set!", constName, nextVal], initVal],
                ],
              ],
              ["return", p1],
            ],
          },
        ],
        statements: [
          [
            "define",
            fnName,
            [
              head,
              [[p2, "number", ["begin", ["set!", fnName, nextVal], initVal]]],
              ["return", p2],
            ],
          ],
        ],
      };

      const errs = validateSpecAst(badSpec, new Map());
      expect(
        errs.some(
          (e) =>
            e.startsWith(`constant ${helperConst}:`) &&
            e.includes(`cannot reassign immutable const "${constName}"`)
        )
      ).toBe(true);
      expect(
        errs.some(
          (e) =>
            e.startsWith(`field ${clsName}.${fieldName}:`) &&
            e.includes(`cannot reassign immutable const "${constName}"`)
        )
      ).toBe(true);
      expect(
        errs.some(
          (e) =>
            e.startsWith(`method ${clsName}.constructor:`) &&
            e.includes(`cannot reassign immutable const "${constName}"`)
        )
      ).toBe(true);
      expect(
        errs.some(
          (e) =>
            e.startsWith("statements[0]:") &&
            e.includes(`cannot reassign immutable const "${fnName}"`)
        )
      ).toBe(true);

      // checkParamDefaults ignores ["destr", kind, names] without treating names array as a default expression
      const destrSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: ["return", p1],
            export: true,
            name: fnName,
            params: [
              ["destr", "obj", [p1, p2]] as unknown as readonly [
                string,
                string,
              ],
            ],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      expect(validateSpecAst(destrSpec, new Map())).toEqual([]);
    },
    OPTIONS
  );
});
