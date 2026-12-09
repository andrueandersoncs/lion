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
  description: "switch const reassignment test spec",
  functions: [],
  module: `ctrl-flow-switch-const-${modSlug}`,
  target: `packages/metrics/src/ctrl-flow-switch-const-${modSlug}.ts`,
  theorems: [],
  tier: "compiled-module",
});

describe("walkConstReassignments switch case label & body coverage", () => {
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
