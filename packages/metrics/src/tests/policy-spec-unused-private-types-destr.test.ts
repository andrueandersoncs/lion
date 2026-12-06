/**
 * Property-based tests for `destr` parameter tuple handling in
 * `collectParamListRefs` within `policy/spec-unused-private-types.ts`
 * (`specs/metrics/policy-spec-unused-private-types.lion.json`).
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { findUnusedPrivateSpecTypes } from "../policy/spec-unused-private-types.ts";
import { identArb } from "./policy-test-helpers.ts";

describe("modular policy extension: spec-unused-private-types (destr params)", () => {
  it.prop(
    "skips destr parameter tuples in collectParamListRefs across functions, class methods, and lambdas while preserving regular param type and default refs",
    {
      a: identArb,
      b: identArb,
      declKind: Arbitrary.schema(
        Schema.Literals(["private-type", "private-interface"])
      ),
      destrStyle: Arbitrary.schema(
        Schema.Literals(["array", "object", "two-elem"])
      ),
      site: Arbitrary.schema(
        Schema.Literals([
          "function",
          "method",
          "lambda",
          "ts/async-lambda",
          "ts/fn",
          "ts/gen",
        ])
      ),
    },
    ({ a, b, declKind, destrStyle, site }) => {
      const deadDirectType = `DeadDirect_${a}`;
      const deadIndirectType = `DeadIndirect_${b}`;
      const deadHelper = `deadHelper_${a}`;
      const deadConst = `DEAD_CONST_${b}`;
      const liveParamType = `LiveParam_${a}`;
      const liveDefaultType = `LiveDefault_${b}`;
      const liveDefaultHelper = `liveDefaultHelper_${a}`;

      let destrParam: readonly unknown[];
      if (destrStyle === "two-elem") {
        destrParam = ["destr", `{ ${deadDirectType}, ${deadHelper} }`];
      } else if (destrStyle === "array") {
        destrParam = [
          "destr",
          `[${deadDirectType}, ${deadHelper}]`,
          [deadHelper, deadConst],
        ];
      } else {
        destrParam = [
          "destr",
          `{ ${deadDirectType}, ${deadHelper} }`,
          [deadHelper, deadConst],
        ];
      }

      const regularParam = ["regularArg", liveParamType, [liveDefaultHelper]];
      const paramList = [destrParam, regularParam];

      const functions: Record<string, unknown>[] = [
        {
          body: ["as", "x", deadIndirectType],
          export: false,
          name: deadHelper,
          params: [["x", "unknown"]],
          returns: deadIndirectType,
          runtimeOnly: true,
        },
        {
          body: ["as", 0, liveDefaultType],
          export: false,
          name: liveDefaultHelper,
          params: [],
          returns: liveDefaultType,
          runtimeOnly: true,
        },
      ];
      const classes: Record<string, unknown>[] = [];

      if (site === "function") {
        functions.push({
          body: ["return", "regularArg"],
          export: true,
          name: "entryFn",
          params: paramList,
          returns: "unknown",
          runtimeOnly: true,
        });
      } else if (site === "method") {
        classes.push({
          export: true,
          methods: [
            {
              body: ["return", "regularArg"],
              name: "run",
              params: paramList,
              returns: "unknown",
            },
          ],
          name: "EntryClass",
        });
      } else {
        functions.push({
          body: ["return", [site, paramList, ["return", "regularArg"]]],
          export: true,
          name: "makeCallable",
          params: [],
          returns: "unknown",
          runtimeOnly: true,
        });
      }

      const interfaces: Record<string, string> = {};
      const types: Record<string, string> = {};
      const registerDecl = (name: string): void => {
        if (declKind === "private-interface") {
          interfaces[`private:${name}`] = "{\n  readonly ok: boolean;\n}";
        } else {
          types[`private:${name}`] = "readonly string[]";
        }
      };
      registerDecl(deadDirectType);
      registerDecl(deadIndirectType);
      registerDecl(liveParamType);
      registerDecl(liveDefaultType);

      const spec: Record<string, unknown> = {
        ...(classes.length > 0 ? { classes } : {}),
        constants: [
          {
            export: false,
            name: deadConst,
            runtimeOnly: true,
            type: deadIndirectType,
            value: ["as", {}, deadIndirectType],
          },
        ],
        description:
          "property test spec for destr param tuples in unused private types analysis",
        functions,
        interfaces,
        module: "test-destr-param-unused-private-types",
        target: "packages/metrics/src/tmp-destr-param-unused-private-types.ts",
        theorems: [],
        tier: "compiled-module",
        types,
      };

      const findings = findUnusedPrivateSpecTypes(spec);
      const flagged = new Set(findings.map((f) => f.name));

      // Private types referenced only via destr pattern (entry[1]) or via private helpers named in destr bindings (entry[2]) must still be flagged.
      expect(flagged.has(deadDirectType)).toBe(true);
      expect(flagged.has(deadIndirectType)).toBe(true);

      // Regular non-destr parameter type annotation (entry[1]) and default expression (entry[2]) remain live.
      expect(flagged.has(liveParamType)).toBe(false);
      expect(flagged.has(liveDefaultType)).toBe(false);
    },
    { arbitrary: { runs: 24 } }
  );
});
