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

const makeBaseSpec = (modSlug: string): LionModuleSpec => ({
  description: "control-flow const reassignment test spec",
  functions: [],
  module: `ctrl-flow-const-${modSlug}`,
  target: `packages/metrics/src/ctrl-flow-const-${modSlug}.ts`,
  theorems: [],
  tier: "compiled-module",
});

describe("walkConstReassignments control-flow coverage (try finally, cond tests, C-style for)", () => {
  it.prop(
    "try finally (expr[4]) catches immutable const reassignments without leaking catch binding scope",
    {
      constSlug: safeIdentArb,
      fnSlug: safeIdentArb,
      initVal: intArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      nextVal: intArb,
    },
    ({ constSlug, fnSlug, initVal, localSlug, modSlug, nextVal }) => {
      const outerConst = `c_${constSlug}`;
      const outerMut = `m_${constSlug}`;
      const localConst = `loc_${localSlug}`;
      const fnName = `fn_${fnSlug}`;

      // 1. Even when catch binds the same name as outerConst, finally does NOT inherit the catch binding
      const catchShadowsButFinallyReassigns = [
        "begin",
        ["define", outerConst, initVal],
        [
          "try",
          ["return", outerConst],
          outerConst,
          ["set!", outerConst, nextVal],
          ["set!", outerConst, nextVal],
        ],
      ];
      const errs = findConstReassignments(
        catchShadowsButFinallyReassigns,
        "test"
      );
      expect(errs.length).toBe(1);
      expect(errs[0]).toContain(
        `cannot reassign immutable const "${outerConst}"`
      );

      // 2. Local define inside finally block cannot be reassigned
      const localDefineInFinally = [
        "try",
        ["return", initVal],
        "err",
        ["return", nextVal],
        [
          "begin",
          ["define", localConst, initVal],
          ["set!", localConst, nextVal],
        ],
      ];
      const localErrs = findConstReassignments(localDefineInFinally, "test");
      expect(localErrs.length).toBe(1);
      expect(localErrs[0]).toContain(
        `cannot reassign immutable const "${localConst}"`
      );

      // 3. Shadowing with let inside finally is allowed, and does not leak after try
      const finallyLetShadowNoLeak = [
        "begin",
        ["define", outerConst, initVal],
        [
          "try",
          ["return", outerConst],
          "err",
          ["return", initVal],
          [
            "begin",
            ["let", outerConst, initVal],
            ["set!", outerConst, nextVal],
          ],
        ],
        ["set!", outerConst, nextVal],
      ];
      const afterTryErrs = findConstReassignments(
        finallyLetShadowNoLeak,
        "test"
      );
      expect(afterTryErrs.length).toBe(1);
      expect(afterTryErrs[0]).toContain(
        `cannot reassign immutable const "${outerConst}"`
      );

      // 4. Valid: mutating a mutable let in finally, or shadowing with let inside finally, or 4-arg try
      const validExpr = [
        "begin",
        ["define", outerConst, initVal],
        ["let", outerMut, initVal],
        [
          "try",
          ["return", outerConst],
          outerConst,
          ["set!", outerConst, nextVal],
          [
            "begin",
            ["set!", outerMut, nextVal],
            ["let", outerConst, initVal],
            ["set!", outerConst, nextVal],
          ],
        ],
        [
          "try",
          ["return", outerConst],
          outerConst,
          ["set!", outerConst, nextVal],
        ],
      ];
      expect(findConstReassignments(validExpr, "test")).toEqual([]);

      // 5. End-to-end validateSpecAst catches module const reassignment in finally
      const badSpec: LionModuleSpec = {
        ...makeBaseSpec(modSlug),
        constants: [
          {
            export: true,
            name: outerConst,
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
        ],
        functions: [
          {
            body: [
              "try",
              ["return", outerConst],
              outerConst,
              ["set!", outerConst, nextVal],
              ["set!", outerConst, nextVal],
            ],
            export: true,
            name: fnName,
            params: [],
            returns: "number",
            runtimeOnly: true,
          },
        ],
      };
      const specErrs = validateSpecAst(badSpec, new Map());
      expect(
        specErrs.some(
          (e) =>
            e.startsWith(`function ${fnName}:`) &&
            e.includes(`cannot reassign immutable const "${outerConst}"`)
        )
      ).toBe(true);
    },
    OPTIONS
  );

  it.prop(
    "try-finally (3-arg) and 5-arg try edge cases (empty catch, try/catch let non-leakage, nested finally) enforce const immutability",
    {
      constSlug: safeIdentArb,
      fnSlug: safeIdentArb,
      initVal: intArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      nextVal: intArb,
    },
    ({ constSlug, fnSlug, initVal, localSlug, modSlug, nextVal }) => {
      const outerConst = `c_${constSlug}`;
      const outerMut = `m_${constSlug}`;
      const localConst = `loc_${localSlug}`;
      const fnName = `fn_${fnSlug}`;

      // 1. let shadowing inside try body or catch body does NOT leak into 5-arg try finally (expr[4])
      const noLeakIntoFinally = [
        "begin",
        ["define", outerConst, initVal],
        [
          "try",
          [
            "begin",
            ["let", outerConst, initVal],
            ["set!", outerConst, nextVal],
          ],
          "err",
          [
            "begin",
            ["let", outerConst, initVal],
            ["set!", outerConst, nextVal],
          ],
          ["set!", outerConst, nextVal],
        ],
      ];
      const noLeakErrs = findConstReassignments(noLeakIntoFinally, "test");
      expect(noLeakErrs.length).toBe(1);
      expect(noLeakErrs[0]).toContain(
        `cannot reassign immutable const "${outerConst}"`
      );

      // 2. Empty catch binding ("") enforces outerConst in both catch and finally, and nested try finally catches outerConst
      const emptyCatchAndNested = [
        "begin",
        ["define", outerConst, initVal],
        [
          "try",
          ["return", outerConst],
          "",
          ["set!", outerConst, nextVal],
          [
            "try",
            ["return", initVal],
            outerConst,
            ["set!", outerConst, nextVal],
            ["set!", outerConst, nextVal],
          ],
        ],
      ];
      const emptyCatchErrs = findConstReassignments(
        emptyCatchAndNested,
        "test"
      );
      expect(emptyCatchErrs.length).toBe(2);
      for (const e of emptyCatchErrs) {
        expect(e).toContain(`cannot reassign immutable const "${outerConst}"`);
      }

      // 3. 3-arg try-finally catches outer const and local define reassignments in finally without leaking try-body let
      const tryFinallyBad = [
        "begin",
        ["define", outerConst, initVal],
        [
          "try-finally",
          [
            "begin",
            ["let", outerConst, initVal],
            ["set!", outerConst, nextVal],
          ],
          [
            "begin",
            ["set!", outerConst, nextVal],
            ["define", localConst, initVal],
            ["set!", localConst, nextVal],
          ],
        ],
      ];
      const tryFinallyErrs = findConstReassignments(tryFinallyBad, "test");
      expect(tryFinallyErrs.length).toBe(2);
      expect(tryFinallyErrs[0]).toContain(
        `cannot reassign immutable const "${outerConst}"`
      );
      expect(tryFinallyErrs[1]).toContain(
        `cannot reassign immutable const "${localConst}"`
      );

      // 4. Valid try-finally mutating outer let and shadowing const with let inside finally
      const tryFinallyOk = [
        "begin",
        ["define", outerConst, initVal],
        ["let", outerMut, initVal],
        [
          "try-finally",
          ["set!", outerMut, nextVal],
          [
            "begin",
            ["set!", outerMut, nextVal],
            ["let", outerConst, initVal],
            ["set!", outerConst, nextVal],
          ],
        ],
      ];
      expect(findConstReassignments(tryFinallyOk, "test")).toEqual([]);

      // 5. End-to-end validateSpecAst catches module const reassignment in 3-arg try-finally
      const badTryFinallySpec: LionModuleSpec = {
        ...makeBaseSpec(modSlug),
        constants: [
          {
            export: true,
            name: outerConst,
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
        ],
        functions: [
          {
            body: [
              "try-finally",
              ["return", outerConst],
              ["set!", outerConst, nextVal],
            ],
            export: true,
            name: fnName,
            params: [],
            returns: "number",
            runtimeOnly: true,
          },
        ],
      };
      const tryFinallySpecErrs = validateSpecAst(badTryFinallySpec, new Map());
      expect(
        tryFinallySpecErrs.some(
          (e) =>
            e.startsWith(`function ${fnName}:`) &&
            e.includes(`cannot reassign immutable const "${outerConst}"`)
        )
      ).toBe(true);
    },
    OPTIONS
  );

  it.prop(
    "cond branch test expressions catch immutable const reassignments without leaking test-local lets",
    {
      constSlug: safeIdentArb,
      fnSlug: safeIdentArb,
      initVal: intArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      nextVal: intArb,
    },
    ({ constSlug, fnSlug, initVal, localSlug, modSlug, nextVal }) => {
      const outerConst = `c_${constSlug}`;
      const outerMut = `m_${constSlug}`;
      const localConst = `loc_${localSlug}`;
      const fnName = `fn_${fnSlug}`;

      // 1. Direct set! in first and second cond test expressions are both caught
      const directCondTests = [
        "begin",
        ["define", outerConst, initVal],
        [
          "cond",
          [["set!", outerConst, nextVal], initVal],
          [["begin", ["set!", outerConst, nextVal], true], nextVal],
          ["else", initVal],
        ],
      ];
      const directErrs = findConstReassignments(directCondTests, "test");
      expect(directErrs.length).toBe(2);
      for (const e of directErrs) {
        expect(e).toContain(`cannot reassign immutable const "${outerConst}"`);
      }

      // 2. Nested cond inside a cond test and local define inside a cond test are caught
      const nestedCondTest = [
        "begin",
        ["define", outerConst, initVal],
        [
          "cond",
          [
            ["cond", [["set!", outerConst, nextVal], true], ["else", false]],
            initVal,
          ],
          [
            [
              "begin",
              ["define", localConst, initVal],
              ["set!", localConst, nextVal],
              true,
            ],
            nextVal,
          ],
          ["else", initVal],
        ],
      ];
      const nestedErrs = findConstReassignments(nestedCondTest, "test");
      expect(nestedErrs.length).toBe(2);
      expect(
        nestedErrs.some((e) =>
          e.includes(`cannot reassign immutable const "${outerConst}"`)
        )
      ).toBe(true);
      expect(
        nestedErrs.some((e) =>
          e.includes(`cannot reassign immutable const "${localConst}"`)
        )
      ).toBe(true);

      // 3. Shadowing outerConst with let in a test does NOT leak into the branch body or later branches
      const noLeakExpr = [
        "begin",
        ["define", outerConst, initVal],
        [
          "cond",
          [
            [
              "begin",
              ["let", outerConst, initVal],
              ["set!", outerConst, nextVal],
              true,
            ],
            ["begin", ["set!", outerConst, nextVal], initVal],
          ],
          ["else", ["begin", ["set!", outerConst, nextVal], nextVal]],
        ],
      ];
      const noLeakErrs = findConstReassignments(noLeakExpr, "test");
      expect(noLeakErrs.length).toBe(2);

      // 4. Valid: mutating mutable let or locally shadowed let inside cond test
      const validCondExpr = [
        "begin",
        ["define", outerConst, initVal],
        ["let", outerMut, initVal],
        [
          "cond",
          [["begin", ["set!", outerMut, nextVal], true], outerConst],
          [
            [
              "begin",
              ["let", outerConst, initVal],
              ["set!", outerConst, nextVal],
              false,
            ],
            nextVal,
          ],
          ["else", outerMut],
        ],
      ];
      expect(findConstReassignments(validCondExpr, "test")).toEqual([]);

      // 5. End-to-end validateSpecAst catches module const reassignment in cond branch test
      const badSpec: LionModuleSpec = {
        ...makeBaseSpec(modSlug),
        constants: [
          {
            export: true,
            name: outerConst,
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
        ],
        functions: [
          {
            body: [
              "cond",
              [
                [
                  "number/greaterThan",
                  ["begin", ["set!", outerConst, nextVal], outerConst],
                  0,
                ],
                initVal,
              ],
              ["else", nextVal],
            ],
            export: true,
            name: fnName,
            params: [],
            returns: "number",
            runtimeOnly: true,
          },
        ],
      };
      const specErrs = validateSpecAst(badSpec, new Map());
      expect(
        specErrs.some(
          (e) =>
            e.startsWith(`function ${fnName}:`) &&
            e.includes(`cannot reassign immutable const "${outerConst}"`)
        )
      ).toBe(true);
    },
    OPTIONS
  );

  it.prop(
    "C-style for-loop let/let-destr init shadows outer immutable consts in cond/update/body without leaking outside or hiding unshadowed consts",
    {
      constSlug: safeIdentArb,
      fnSlug: safeIdentArb,
      initVal: intArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      nextVal: intArb,
    },
    ({ constSlug, fnSlug, initVal, localSlug, modSlug, nextVal }) => {
      const shadowedConst = `i_${constSlug}`;
      const secondShadowed = `j_${constSlug}`;
      const unshadowedConst = `u_${constSlug}`;
      const bodyLocalConst = `b_${localSlug}`;
      const fnName = `fn_${fnSlug}`;

      // 1. for (let i = initVal; ...; i = ...) shadows outer define i in cond, update, and body
      const shadowedLetOk = [
        "begin",
        ["define", shadowedConst, initVal],
        [
          "for",
          ["let", shadowedConst, initVal],
          [
            "begin",
            ["set!", shadowedConst, nextVal],
            ["number/lessThan", shadowedConst, 10],
          ],
          ["set!", shadowedConst, ["number/add", shadowedConst, 1]],
          ["set!", shadowedConst, nextVal],
        ],
      ];
      expect(findConstReassignments(shadowedLetOk, "test")).toEqual([]);

      // 2. for (let [i, j] = ...; ...; ...) shadows both destructured names
      const shadowedLetDestrOk = [
        "begin",
        ["define", shadowedConst, initVal],
        ["define", secondShadowed, nextVal],
        [
          "for",
          [
            "let-destr",
            `[${shadowedConst}, ${secondShadowed}]`,
            [shadowedConst, secondShadowed],
            ["array/make", initVal, nextVal],
          ],
          ["number/lessThan", shadowedConst, secondShadowed],
          ["set!", shadowedConst, ["number/add", shadowedConst, 1]],
          ["set!", secondShadowed, ["number/subtract", secondShadowed, 1]],
        ],
      ];
      expect(findConstReassignments(shadowedLetDestrOk, "test")).toEqual([]);

      // 3. Shadowing does NOT leak after the for loop
      const afterForBad = [
        "begin",
        ["define", shadowedConst, initVal],
        [
          "for",
          ["let", shadowedConst, 0],
          ["number/lessThan", shadowedConst, 3],
          ["set!", shadowedConst, ["number/add", shadowedConst, 1]],
          ["set!", shadowedConst, nextVal],
        ],
        ["set!", shadowedConst, nextVal],
      ];
      const afterErrs = findConstReassignments(afterForBad, "test");
      expect(afterErrs.length).toBe(1);
      expect(afterErrs[0]).toContain(
        `cannot reassign immutable const "${shadowedConst}"`
      );

      // 4. Init RHS is evaluated in the outer scope BEFORE the let binding takes effect
      const initRhsBad = [
        "begin",
        ["define", shadowedConst, initVal],
        ["define", unshadowedConst, initVal],
        [
          "for",
          [
            "let",
            shadowedConst,
            ["begin", ["set!", shadowedConst, nextVal], initVal],
          ],
          ["number/lessThan", shadowedConst, 3],
          ["set!", shadowedConst, ["number/add", shadowedConst, 1]],
          ["return", shadowedConst],
        ],
      ];
      const initErrs = findConstReassignments(initRhsBad, "test");
      expect(initErrs.length).toBe(1);
      expect(initErrs[0]).toContain(
        `cannot reassign immutable const "${shadowedConst}"`
      );

      // 5. Unshadowed outer const mutated in cond, update, or body is still caught,
      //    and sequential define inside direct for body statements is caught
      const unshadowedAndBodyDefineBad = [
        "begin",
        ["define", shadowedConst, initVal],
        ["define", unshadowedConst, initVal],
        [
          "for",
          ["let", shadowedConst, 0],
          [
            "begin",
            ["set!", unshadowedConst, nextVal],
            ["number/lessThan", shadowedConst, 3],
          ],
          ["set!", unshadowedConst, nextVal],
          ["define", bodyLocalConst, shadowedConst],
          ["set!", bodyLocalConst, nextVal],
          ["set!", unshadowedConst, nextVal],
        ],
      ];
      const unshadowedErrs = findConstReassignments(
        unshadowedAndBodyDefineBad,
        "test"
      );
      expect(unshadowedErrs.length).toBe(4);
      expect(
        unshadowedErrs.filter((e) =>
          e.includes(`cannot reassign immutable const "${unshadowedConst}"`)
        ).length
      ).toBe(3);
      expect(
        unshadowedErrs.filter((e) =>
          e.includes(`cannot reassign immutable const "${bodyLocalConst}"`)
        ).length
      ).toBe(1);

      // 6. Non-let expression init mutating an outer const is caught in init and update
      const nonLetInitBad = [
        "begin",
        ["define", shadowedConst, initVal],
        [
          "for",
          ["set!", shadowedConst, 0],
          ["number/lessThan", shadowedConst, 3],
          ["set!", shadowedConst, ["number/add", shadowedConst, 1]],
          ["return", shadowedConst],
        ],
      ];
      const nonLetErrs = findConstReassignments(nonLetInitBad, "test");
      expect(nonLetErrs.length).toBe(2);

      // 7. End-to-end validateSpecAst allows C-style for let-init shadowing a module const
      //    while still rejecting mutation of an unshadowed module const
      const okSpec: LionModuleSpec = {
        ...makeBaseSpec(modSlug),
        constants: [
          {
            export: true,
            name: shadowedConst,
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
        ],
        functions: [
          {
            body: [
              "begin",
              ["let", "acc", 0],
              [
                "for",
                ["let", shadowedConst, 0],
                ["number/lessThan", shadowedConst, 3],
                ["set!", shadowedConst, ["number/add", shadowedConst, 1]],
                ["set!", "acc", ["number/add", "acc", shadowedConst]],
              ],
              ["return", "acc"],
            ],
            export: true,
            name: fnName,
            params: [],
            returns: "number",
            runtimeOnly: true,
          },
        ],
      };
      expect(validateSpecAst(okSpec, new Map())).toEqual([]);

      const badSpec: LionModuleSpec = {
        ...okSpec,
        constants: [
          ...(okSpec.constants ?? []),
          {
            export: true,
            name: unshadowedConst,
            runtimeOnly: true,
            type: "number",
            value: nextVal,
          },
        ],
        functions: [
          {
            body: [
              "begin",
              [
                "for",
                ["let", shadowedConst, 0],
                ["number/lessThan", shadowedConst, 3],
                ["set!", shadowedConst, ["number/add", shadowedConst, 1]],
                ["set!", unshadowedConst, shadowedConst],
              ],
              ["return", unshadowedConst],
            ],
            export: true,
            name: fnName,
            params: [],
            returns: "number",
            runtimeOnly: true,
          },
        ],
      };
      const badSpecErrs = validateSpecAst(badSpec, new Map());
      expect(
        badSpecErrs.some(
          (e) =>
            e.startsWith(`function ${fnName}:`) &&
            e.includes(`cannot reassign immutable const "${unshadowedConst}"`)
        )
      ).toBe(true);
    },
    OPTIONS
  );

  it.prop(
    "while, for-of, for-await, for-range, and effect/gen-self bodies track sequential define/let declarations without leaking scope",
    {
      constSlug: safeIdentArb,
      fnSlug: safeIdentArb,
      initVal: intArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      nextVal: intArb,
    },
    ({ constSlug, fnSlug, initVal, localSlug, modSlug, nextVal }) => {
      const outerConst = `c_${constSlug}`;
      const localConst = `lc_${localSlug}`;
      const destrConst = `dc_${localSlug}`;
      const fnName = `fn_${fnSlug}`;

      const wrapBody = (
        kind:
          | "while"
          | "for-of"
          | "for-await"
          | "for-range"
          | "effect/gen-self",
        stmts: readonly unknown[]
      ): readonly unknown[] => {
        if (kind === "while") {
          return ["while", true, ...stmts];
        }
        if (kind === "for-of" || kind === "for-await") {
          return [kind, "item", ["array/make", initVal], ...stmts];
        }
        if (kind === "for-range") {
          return ["for-range", "idx", 0, 2, ...stmts];
        }
        return ["effect/gen-self", "selfCtx", ...stmts];
      };

      const kinds = [
        "while",
        "for-of",
        "for-await",
        "for-range",
        "effect/gen-self",
      ] as const;

      for (const kind of kinds) {
        // 1. Sequential define and define-destr in direct body catch subsequent set!
        const seqDefineBad = wrapBody(kind, [
          ["define", localConst, initVal],
          ["set!", localConst, nextVal],
          [
            "define-destr",
            `[${destrConst}]`,
            [destrConst],
            ["array/make", initVal],
          ],
          ["set!", destrConst, nextVal],
        ]);
        const seqDefineErrs = findConstReassignments(seqDefineBad, "test");
        expect(seqDefineErrs.length).toBe(2);
        expect(
          seqDefineErrs.some((e) =>
            e.includes(`cannot reassign immutable const "${localConst}"`)
          )
        ).toBe(true);
        expect(
          seqDefineErrs.some((e) =>
            e.includes(`cannot reassign immutable const "${destrConst}"`)
          )
        ).toBe(true);

        // 2. Sequential let / let-decl shadows outerConst for subsequent statements in the body
        const seqLetShadowOk = [
          "begin",
          ["define", outerConst, initVal],
          wrapBody(kind, [
            ["let", outerConst, initVal],
            ["set!", outerConst, nextVal],
          ]),
          wrapBody(kind, [
            ["let-decl", outerConst, "number"],
            ["set!", outerConst, nextVal],
          ]),
        ];
        expect(findConstReassignments(seqLetShadowOk, "test")).toEqual([]);

        // 3. Reassignment before let, inside let RHS, or after the form is still caught (no leakage)
        const noLeakAndOrderBad = [
          "begin",
          ["define", outerConst, initVal],
          wrapBody(kind, [
            ["set!", outerConst, nextVal],
            [
              "let",
              outerConst,
              ["begin", ["set!", outerConst, nextVal], initVal],
            ],
            ["set!", outerConst, nextVal],
          ]),
          ["set!", outerConst, nextVal],
        ];
        const orderErrs = findConstReassignments(noLeakAndOrderBad, "test");
        expect(orderErrs.length).toBe(3);
        for (const e of orderErrs) {
          expect(e).toContain(
            `cannot reassign immutable const "${outerConst}"`
          );
        }
      }

      // 4. Header expressions (while cond, for-of/for-await iterable, for-range bounds, effect/gen-self self)
      //    are walked in outer scope even when body or loop var shadows outerConst
      const headerBad = [
        "begin",
        ["define", outerConst, initVal],
        [
          "while",
          ["begin", ["set!", outerConst, nextVal], false],
          ["let", outerConst, initVal],
          ["set!", outerConst, nextVal],
        ],
        [
          "for-of",
          outerConst,
          ["begin", ["set!", outerConst, nextVal], ["array/make", initVal]],
          ["set!", outerConst, nextVal],
        ],
        [
          "for-range",
          outerConst,
          ["begin", ["set!", outerConst, nextVal], 0],
          ["begin", ["set!", outerConst, nextVal], 2],
          ["set!", outerConst, nextVal],
        ],
        [
          "effect/gen-self",
          ["begin", ["set!", outerConst, nextVal], "selfCtx"],
          ["let", outerConst, initVal],
          ["set!", outerConst, nextVal],
        ],
      ];
      expect(findConstReassignments(headerBad, "test").length).toBe(5);

      // 5. End-to-end validateSpecAst catches sequential define reassignment inside while/for-of/for-range/effect/gen-self
      const badSpec: LionModuleSpec = {
        ...makeBaseSpec(modSlug),
        functions: [
          {
            body: [
              "begin",
              [
                "while",
                false,
                ["define", localConst, initVal],
                ["set!", localConst, nextVal],
              ],
              ["return", initVal],
            ],
            export: true,
            name: fnName,
            params: [],
            returns: "number",
            runtimeOnly: true,
          },
        ],
      };
      const specErrs = validateSpecAst(badSpec, new Map());
      expect(
        specErrs.some(
          (e) =>
            e.startsWith(`function ${fnName}:`) &&
            e.includes(`cannot reassign immutable const "${localConst}"`)
        )
      ).toBe(true);
    },
    OPTIONS
  );

  it.prop(
    "switch case labels (including label[0] and special-head label arrays) and case/default bodies track sequential define/let declarations without leaking across clauses",
    {
      constSlug: safeIdentArb,
      fnSlug: safeIdentArb,
      initVal: intArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      nextVal: intArb,
    },
    ({ constSlug, fnSlug, initVal, localSlug, modSlug, nextVal }) => {
      const outerConst = `c_${constSlug}`;
      const localConst = `lc_${localSlug}`;
      const defaultConst = `dc_${localSlug}`;
      const fnName = `fn_${fnSlug}`;

      // 1. switch case label[0] reassignment is caught, alongside discriminant and later labels
      const labelZeroBad = [
        "begin",
        ["define", outerConst, initVal],
        [
          "switch",
          ["begin", ["set!", outerConst, nextVal], initVal],
          [
            "case",
            [
              ["set!", outerConst, nextVal],
              ["begin", ["set!", outerConst, nextVal], nextVal],
            ],
            ["break"],
          ],
          ["default", ["break"]],
        ],
      ];
      const labelZeroErrs = findConstReassignments(labelZeroBad, "test");
      expect(labelZeroErrs.length).toBe(3);
      for (const e of labelZeroErrs) {
        expect(e).toContain(`cannot reassign immutable const "${outerConst}"`);
      }

      // 2. Case label arrays whose label[0] is a SKIP_SPEC_HEADS or special-form string
      //    still walk every label independently (no skipped labels, no cross-label shadowing, no false set!)
      const specialLabelHeadsExpr = [
        "begin",
        ["define", outerConst, initVal],
        [
          "switch",
          initVal,
          // label[0] is "quote" (in SKIP_SPEC_HEADS), label[1] mutates outerConst -> must be caught
          ["case", ["quote", ["set!", outerConst, nextVal]], ["break"]],
          // label[0] is "begin", label[1] is let, label[2] mutates outerConst -> must NOT be shadowed across labels
          [
            "case",
            ["begin", ["let", outerConst, 0], ["set!", outerConst, nextVal]],
            ["break"],
          ],
          // three bare labels "set!", outerConst, nextVal -> must NOT falsely fire as ["set!", outerConst, nextVal]
          ["case", ["set!", outerConst, nextVal], ["break"]],
        ],
      ];
      const specialLabelErrs = findConstReassignments(
        specialLabelHeadsExpr,
        "test"
      );
      expect(specialLabelErrs.length).toBe(2);
      for (const e of specialLabelErrs) {
        expect(e).toContain(`cannot reassign immutable const "${outerConst}"`);
      }

      // 3. Sequential define/let in case and default bodies do not leak across clauses or after switch
      const switchBodiesBad = [
        "begin",
        ["define", outerConst, initVal],
        [
          "switch",
          initVal,
          [
            "case",
            [initVal],
            ["define", localConst, initVal],
            ["set!", localConst, nextVal],
            ["let", outerConst, initVal],
            ["set!", outerConst, nextVal],
            ["break"],
          ],
          [
            "case",
            [nextVal],
            // outerConst let from previous case does NOT leak here
            ["set!", outerConst, nextVal],
            ["break"],
          ],
          [
            "default",
            ["define", defaultConst, initVal],
            ["set!", defaultConst, nextVal],
            ["let", outerConst, initVal],
            ["set!", outerConst, nextVal],
          ],
        ],
        // outerConst let from default does NOT leak after switch
        ["set!", outerConst, nextVal],
      ];
      const switchBodyErrs = findConstReassignments(switchBodiesBad, "test");
      expect(switchBodyErrs.length).toBe(4);
      expect(
        switchBodyErrs.filter((e) =>
          e.includes(`cannot reassign immutable const "${localConst}"`)
        ).length
      ).toBe(1);
      expect(
        switchBodyErrs.filter((e) =>
          e.includes(`cannot reassign immutable const "${defaultConst}"`)
        ).length
      ).toBe(1);
      expect(
        switchBodyErrs.filter((e) =>
          e.includes(`cannot reassign immutable const "${outerConst}"`)
        ).length
      ).toBe(2);

      // 4. End-to-end validateSpecAst catches module const reassignment in switch case label[0] and default body
      const badSpec: LionModuleSpec = {
        ...makeBaseSpec(modSlug),
        constants: [
          {
            export: true,
            name: outerConst,
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
        ],
        functions: [
          {
            body: [
              "begin",
              [
                "switch",
                initVal,
                ["case", [["set!", outerConst, nextVal]], ["return", initVal]],
                [
                  "default",
                  ["define", defaultConst, initVal],
                  ["set!", defaultConst, nextVal],
                  ["return", defaultConst],
                ],
              ],
              ["return", initVal],
            ],
            export: true,
            name: fnName,
            params: [],
            returns: "number",
            runtimeOnly: true,
          },
        ],
      };
      const specErrs = validateSpecAst(badSpec, new Map());
      expect(
        specErrs.some(
          (e) =>
            e.startsWith(`function ${fnName}:`) &&
            e.includes(`cannot reassign immutable const "${outerConst}"`)
        )
      ).toBe(true);
      expect(
        specErrs.some(
          (e) =>
            e.startsWith(`function ${fnName}:`) &&
            e.includes(`cannot reassign immutable const "${defaultConst}"`)
        )
      ).toBe(true);
    },
    OPTIONS
  );
});
