/**
 * Property-based tests verifying dotted root identifier prefix extraction
 * (e.g. `Foo` from `Foo.bar` / `Foo.bar.baz`) in `collectFromExpr` of
 * `packages/metrics/src/policy/spec-unused-imports-constants.ts` and exact
 * parity with `spec-unused-symbols.ts`.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  extractDottedRootPrefix,
  findUnusedSpecImportsAndConstants,
} from "../policy/spec-unused-imports-constants.ts";
import { findUnusedSpecSymbols } from "../spec-unused-symbols.ts";
import { identArb } from "./policy-test-helpers.ts";

describe("spec-unused-imports-constants dotted root identifier prefix extraction", () => {
  it.prop(
    "extracts dotted root identifier prefixes in collectFromExpr across expression sites without marking trailing segments or leading-dot/quoted strings live, matching spec-unused-symbols",
    {
      depth: Arbitrary.schema(Schema.Literals([1, 2])),
      dynamicTypes: Schema.Boolean,
      memberA: identArb,
      memberB: identArb,
      rootA: identArb,
      rootB: identArb,
      site: Arbitrary.schema(
        Schema.Literals([
          "fn-body-value",
          "call-head",
          "dot-target",
          "object-value",
          "object-spread-kv",
          "const-init",
          "param-default",
          "statement",
          "class-field-init",
        ])
      ),
    },
    ({ depth, dynamicTypes, memberA, memberB, rootA, rootB, site }) => {
      const liveImp = `LiveImp_${rootA}`;
      const liveConst = `LIVE_CONST_${rootB}`;
      const deadTrailingImp = `deadTrailImp_${memberA}`;
      const deadTrailingConst = `DEAD_TRAIL_CONST_${memberB}`;
      const deadLeadingDotImp = `deadDotImp_${rootA}`;
      const deadQuotedConst = `DEAD_QUOTED_CONST_${rootB}`;

      const suffixImp =
        depth === 1 ? deadTrailingImp : `${deadTrailingImp}.deep_${memberB}`;
      const suffixConst =
        depth === 1
          ? deadTrailingConst
          : `${deadTrailingConst}.deep_${memberA}`;
      const dottedImpRef = `${liveImp}.${suffixImp}`;
      const dottedConstRef = `${liveConst}.${suffixConst}`;
      const leadingDotRef = `.${deadLeadingDotImp}`;

      // Pure helper invariants.
      expect(extractDottedRootPrefix(dottedImpRef)).toBe(liveImp);
      expect(extractDottedRootPrefix(dottedConstRef)).toBe(liveConst);
      expect(extractDottedRootPrefix(liveImp)).toBe("");
      expect(extractDottedRootPrefix(leadingDotRef)).toBe("");
      expect(extractDottedRootPrefix("")).toBe("");

      const makeRefExpr = (dottedRef: string): unknown => {
        if (site === "call-head") {
          return [dottedRef, 1];
        }
        if (site === "dot-target") {
          return [".", dottedRef, "leaf"];
        }
        if (site === "object-value") {
          return { val: dottedRef };
        }
        if (site === "object-spread-kv") {
          return ["object/spread", ["kv", "k", dottedRef]];
        }
        return dottedRef;
      };

      const impExpr = makeRefExpr(dottedImpRef);
      const constExpr = makeRefExpr(dottedConstRef);
      const inertExprs: readonly unknown[] = [
        leadingDotRef,
        ["quote", `${deadQuotedConst}.${memberA}`],
      ];

      const constants: Record<string, unknown>[] = [
        {
          export: false,
          name: liveConst,
          runtimeOnly: true,
          value: { [deadTrailingConst]: 1 },
        },
        {
          export: false,
          name: deadTrailingConst,
          runtimeOnly: true,
          value: 0,
        },
        {
          export: false,
          name: deadQuotedConst,
          runtimeOnly: true,
          value: 0,
        },
      ];
      const functions: Record<string, unknown>[] = [];
      const classes: Record<string, unknown>[] = [];
      const statements: unknown[] = [];

      if (site === "const-init") {
        constants.push({
          export: true,
          name: "EXPORTED_INIT",
          runtimeOnly: true,
          value: ["array/make", impExpr, constExpr, ...inertExprs],
        });
      } else if (site === "param-default") {
        functions.push({
          body: ["return", ["array/make", "p1", "p2", ...inertExprs]],
          export: true,
          name: "entryFn",
          params: [
            ["p1", "unknown", impExpr],
            ["p2", "unknown", constExpr],
          ],
          returns: "unknown",
          runtimeOnly: true,
        });
      } else if (site === "statement") {
        statements.push(["array/make", impExpr, constExpr, ...inertExprs]);
      } else if (site === "class-field-init") {
        classes.push({
          export: true,
          fields: [
            {
              init: ["array/make", impExpr, constExpr, ...inertExprs],
              name: "box",
              type: "unknown",
            },
          ],
          name: "EntryBox",
        });
      } else {
        functions.push({
          body: ["return", ["array/make", impExpr, constExpr, ...inertExprs]],
          export: true,
          name: "entryFn",
          params: [],
          returns: "unknown",
          runtimeOnly: true,
        });
      }

      const spec: Record<string, unknown> = {
        ...(classes.length > 0 ? { classes } : {}),
        constants,
        description:
          "property test spec for dotted root identifier prefix extraction in collectFromExpr",
        dynamicTypes,
        functions,
        imports: [
          {
            from: "./dep.ts",
            names: [liveImp, deadTrailingImp, deadLeadingDotImp],
          },
        ],
        module: "test-dotted-root-prefix-unused-imports-constants",
        ...(statements.length > 0 ? { statements } : {}),
        target:
          "packages/metrics/src/tmp-dotted-root-prefix-unused-imports-constants.ts",
        theorems: [],
        tier: "compiled-module",
      };

      const findings = findUnusedSpecImportsAndConstants(spec);
      const flaggedImports = new Set(
        findings.filter((f) => f.kind === "import").map((f) => f.name)
      );
      const flaggedConsts = new Set(
        findings.filter((f) => f.kind === "private-constant").map((f) => f.name)
      );

      // Root identifiers referenced via dotted string expressions remain live.
      expect(flaggedImports.has(liveImp)).toBe(false);
      expect(flaggedConsts.has(liveConst)).toBe(false);

      // Trailing dotted members, leading-dot strings, and quoted dotted strings do not suppress unused findings.
      expect(flaggedImports.has(deadTrailingImp)).toBe(true);
      expect(flaggedImports.has(deadLeadingDotImp)).toBe(true);
      expect(flaggedConsts.has(deadTrailingConst)).toBe(true);
      expect(flaggedConsts.has(deadQuotedConst)).toBe(true);

      // Exact parity with shared spec-unused-symbols analyzer for imports and private constants.
      const sharedFindings = findUnusedSpecSymbols(spec);
      const sharedImports = new Set(
        sharedFindings
          .filter(
            (f) => f.kind === "unused-import" || f.kind === "unused-type-import"
          )
          .map((f) => f.symbol)
      );
      const sharedConsts = new Set(
        sharedFindings
          .filter((f) => f.kind === "unused-const")
          .map((f) => f.symbol)
      );
      expect(flaggedImports).toEqual(sharedImports);
      expect(flaggedConsts).toEqual(sharedConsts);
    },
    { arbitrary: { runs: 36 } }
  );
});
