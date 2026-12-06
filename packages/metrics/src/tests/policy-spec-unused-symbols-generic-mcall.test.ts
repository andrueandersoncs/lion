/**
 * Property-based tests verifying that `collectExprRefs` in
 * `specs/metrics/spec-unused-symbols.lion.json` extracts generic type
 * arguments from `node[2]` when it contains `<` for `.call` and
 * `ts/opt-mcall`, without masking unused symbols matching the method name.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { validateSpecExpressions } from "../extract-ts.ts";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { findUnusedSpecSymbols } from "../spec-unused-symbols.ts";
import { identArb } from "./policy-test-helpers.ts";

describe("spec-unused-symbols: generic method call type arguments", () => {
  it.prop(
    "extracts generic type arguments from node[2] containing '<' for .call and ts/opt-mcall without masking unused symbols matching the method name",
    {
      a: identArb,
      b: identArb,
      callForm: Arbitrary.schema(Schema.Literals([".call", "ts/opt-mcall"])),
      genericShape: Arbitrary.schema(
        Schema.Literals(["none", "single", "nested", "multi-with-private"])
      ),
    },
    ({ a, b, callForm, genericShape }) => {
      const methodName = `runMethod_${a}`;
      const recvFn = `getRecv_${a}`;
      const argConst = `ARG_VAL_${b}`;
      const impType = `ImpType_${a}`;
      const privType = `PrivType_${b}`;
      const privTransitive = `PrivDep_${a}`;
      const deadType = `DeadType_${b}`;

      let methodSpec: string;
      let expectsImpLive: boolean;
      let expectsPrivLive: boolean;
      if (genericShape === "none") {
        methodSpec = methodName;
        expectsImpLive = false;
        expectsPrivLive = false;
      } else if (genericShape === "single") {
        methodSpec = `${methodName}<${impType}>`;
        expectsImpLive = true;
        expectsPrivLive = false;
      } else if (genericShape === "nested") {
        methodSpec = `${methodName}<ReadonlyArray<${impType}>>`;
        expectsImpLive = true;
        expectsPrivLive = false;
      } else {
        methodSpec = `${methodName}<${impType}, ReadonlyMap<string, ${privType}>>`;
        expectsImpLive = true;
        expectsPrivLive = true;
      }

      const spec: LionModuleSpec = {
        constants: [
          {
            export: false,
            name: argConst,
            runtimeOnly: true,
            value: 1,
          },
        ],
        description:
          "property test spec for generic type arguments in .call and ts/opt-mcall",
        functions: [
          {
            body: ["return", {}],
            export: false,
            name: recvFn,
            params: [],
            returns: "Record<string, unknown>",
            runtimeOnly: true,
          },
          {
            body: ["return", [callForm, [recvFn], methodSpec, argConst]],
            export: true,
            name: "invokeGenericMethod",
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        imports: [
          {
            from: "./dep.ts",
            names: [methodName],
            typeNames: [impType, deadType],
          },
        ],
        module: "test-generic-mcall-type-args",
        target: "packages/metrics/src/tmp-generic-mcall-type-args.ts",
        theorems: [],
        tier: "compiled-module",
        types: {
          [`private:${privTransitive}`]: "readonly string[]",
          [`private:${privType}`]: `{ readonly items: ${privTransitive}; }`,
        },
      };

      const findings = findUnusedSpecSymbols(spec);
      const flagged = new Set(findings.map((f) => f.symbol));

      // Receiver and call argument remain live in all forms.
      expect(flagged.has(recvFn)).toBe(false);
      expect(flagged.has(argConst)).toBe(false);

      // Unreferenced type import is always flagged.
      expect(flagged.has(deadType)).toBe(true);

      // Method name before '<' must never mask an unused local import of the same name.
      expect(flagged.has(methodName)).toBe(true);

      // Generic type arguments after '<' mark referenced imports and private types (plus transitive deps) live.
      expect(flagged.has(impType)).toBe(!expectsImpLive);
      expect(flagged.has(privType)).toBe(!expectsPrivLive);
      expect(flagged.has(privTransitive)).toBe(!expectsPrivLive);

      // Extractor validation agrees with findUnusedSpecSymbols.
      const extractErrors = validateSpecExpressions(spec);
      expect(extractErrors.some((e) => e.includes(`"${methodName}"`))).toBe(
        true
      );
      expect(extractErrors.some((e) => e.includes(`"${deadType}"`))).toBe(true);
      expect(extractErrors.some((e) => e.includes(`"${impType}"`))).toBe(
        !expectsImpLive
      );
      expect(extractErrors.some((e) => e.includes(`"${privType}"`))).toBe(
        !expectsPrivLive
      );
      expect(extractErrors.some((e) => e.includes(`"${privTransitive}"`))).toBe(
        !expectsPrivLive
      );
    },
    { arbitrary: { runs: 24 } }
  );
});
