/**
 * Property-based tests for `ts/call` and `ts/opt-call` generic string callee
 * type-argument and callee-prefix handling in `collectExprRefs` within
 * `policy/spec-unused-private-types.ts`
 * (`specs/metrics/policy-spec-unused-private-types.lion.json`), verifying parity
 * with `spec-unused-symbols.ts`.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { findUnusedPrivateSpecTypes } from "../policy/spec-unused-private-types.ts";
import { findUnusedSpecSymbols } from "../spec-unused-symbols.ts";
import { identArb } from "./policy-test-helpers.ts";

describe("modular policy extension: spec-unused-private-types (ts/call & ts/opt-call)", () => {
  it.prop(
    "collects generic string callee type args and callee value prefixes for ts/call and ts/opt-call while preventing value/property masking and maintaining parity with spec-unused-symbols",
    {
      a: identArb,
      b: identArb,
      c: identArb,
      calleeStyle: Arbitrary.schema(
        Schema.Literals([
          "generic-string",
          "dotted-generic-string",
          "plain-string",
          "member-expr",
          "inst-expr",
        ])
      ),
      declKind: Arbitrary.schema(
        Schema.Literals(["private-type", "private-interface"])
      ),
      form: Arbitrary.schema(Schema.Literals(["ts/call", "ts/opt-call"])),
      site: Arbitrary.schema(
        Schema.Literals([
          "function",
          "method",
          "statement",
          "lambda",
          "const-init",
        ])
      ),
    },
    ({ a, b, c, calleeStyle, declKind, form, site }) => {
      const liveHelperFn = `liveHelperFn_${a}`;
      const liveNsConst = `liveNsConst_${b}`;
      const liveArgTypeA = `LiveArgTypeA_${a}`;
      const liveArgTypeB = `LiveArgTypeB_${b}`;
      const liveHelperBodyType = `LiveHelperBodyType_${c}`;
      const liveNsType = `LiveNsType_${a}`;
      const liveCallArgType = `LiveCallArgType_${b}`;
      const deadPropType = `DeadPropType_${c}`;
      const deadUnusedType = `DeadUnusedType_${a}`;
      const collidingMethodType = `invoke_${c}`;

      const usesHelperFn =
        calleeStyle === "generic-string" ||
        calleeStyle === "plain-string" ||
        calleeStyle === "inst-expr";
      const usesNsConst =
        calleeStyle === "dotted-generic-string" ||
        calleeStyle === "member-expr";
      const expectsTypeArgsLive =
        calleeStyle === "generic-string" ||
        calleeStyle === "dotted-generic-string" ||
        calleeStyle === "inst-expr";

      let calleeNode: unknown;
      if (calleeStyle === "generic-string") {
        calleeNode = `${liveHelperFn}<${liveArgTypeA}, ReadonlyArray<${liveArgTypeB}>>`;
      } else if (calleeStyle === "dotted-generic-string") {
        calleeNode = `${liveNsConst}.${collidingMethodType}<${liveArgTypeA}, ${liveArgTypeB}>`;
      } else if (calleeStyle === "plain-string") {
        calleeNode = liveHelperFn;
      } else if (calleeStyle === "member-expr") {
        calleeNode = [".", liveNsConst, deadPropType];
      } else {
        calleeNode = [
          "ts/inst",
          liveHelperFn,
          `${liveArgTypeA}, ${liveArgTypeB}`,
        ];
      }

      const callExpr: unknown[] = [
        form,
        calleeNode,
        ["as", 0, liveCallArgType],
      ];

      const functions: Record<string, unknown>[] = [
        {
          body: ["return", ["as", "x", liveHelperBodyType]],
          export: false,
          name: liveHelperFn,
          params: [["x", "unknown"]],
          returns: liveHelperBodyType,
          runtimeOnly: true,
        },
      ];
      const constants: Record<string, unknown>[] = [
        {
          export: false,
          name: liveNsConst,
          runtimeOnly: true,
          type: liveNsType,
          value: {},
        },
      ];
      const classes: Record<string, unknown>[] = [];
      const statements: unknown[] = [];

      if (site === "function") {
        functions.push({
          body: ["return", callExpr],
          export: true,
          name: "entryFn",
          params: [],
          returns: "unknown",
          runtimeOnly: true,
        });
      } else if (site === "method") {
        classes.push({
          export: true,
          methods: [
            {
              body: ["return", callExpr],
              name: "run",
              params: [],
              returns: "unknown",
            },
          ],
          name: "EntryClass",
        });
      } else if (site === "statement") {
        statements.push(callExpr);
      } else if (site === "lambda") {
        functions.push({
          body: ["return", ["lambda", [], ["return", callExpr]]],
          export: true,
          name: "makeCaller",
          params: [],
          returns: "unknown",
          runtimeOnly: true,
        });
      } else {
        constants.push({
          export: true,
          name: "ENTRY_RESULT",
          runtimeOnly: true,
          type: "unknown",
          value: callExpr,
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

      const nonCollidingTypeNames = [
        liveArgTypeA,
        liveArgTypeB,
        liveHelperBodyType,
        liveNsType,
        liveCallArgType,
        deadPropType,
        deadUnusedType,
      ];
      for (const name of nonCollidingTypeNames) {
        registerDecl(name);
      }

      // Base spec without value/type name collisions for exact parity comparison with spec-unused-symbols.
      const baseSpec: LionModuleSpec = {
        ...(classes.length > 0
          ? {
              classes: classes as unknown as NonNullable<
                LionModuleSpec["classes"]
              >,
            }
          : {}),
        constants: constants as unknown as NonNullable<
          LionModuleSpec["constants"]
        >,
        description:
          "property test spec for ts/call and ts/opt-call generic string callees",
        functions: functions as unknown as LionModuleSpec["functions"],
        interfaces: { ...interfaces },
        module: "test-policy-private-types-call",
        ...(statements.length > 0 ? { statements } : {}),
        target: "packages/metrics/src/tmp-policy-private-types-call.ts",
        theorems: [],
        tier: "compiled-module",
        types: { ...types },
      };

      const baseFindings = findUnusedPrivateSpecTypes(baseSpec);
      const baseFlagged = new Set(baseFindings.map((f) => f.name));

      // Type arguments in generic string and ts/inst callees are live iff present.
      expect(baseFlagged.has(liveArgTypeA)).toBe(!expectsTypeArgsLive);
      expect(baseFlagged.has(liveArgTypeB)).toBe(!expectsTypeArgsLive);

      // Private callee value prefix keeps its transitive private type dependencies live.
      expect(baseFlagged.has(liveHelperBodyType)).toBe(!usesHelperFn);
      expect(baseFlagged.has(liveNsType)).toBe(!usesNsConst);

      // Call argument expression types are always live.
      expect(baseFlagged.has(liveCallArgType)).toBe(false);

      // Property-name slots and unrelated unused types remain flagged.
      expect(baseFlagged.has(deadPropType)).toBe(true);
      expect(baseFlagged.has(deadUnusedType)).toBe(true);

      // Exact parity on non-colliding private types/interfaces with spec-unused-symbols.
      const sharedTypeFlagged = new Set(
        findUnusedSpecSymbols(baseSpec)
          .filter(
            (f) => f.kind === "unused-type" || f.kind === "unused-interface"
          )
          .map((f) => f.symbol)
      );
      expect(baseFlagged).toEqual(sharedTypeFlagged);

      // Value-only collisions on callee name or dotted method name must NOT mask unused private types.
      const collidingInterfaces = { ...interfaces };
      const collidingTypes = { ...types };
      const collidingNames = [liveHelperFn, liveNsConst, collidingMethodType];
      for (const name of collidingNames) {
        if (declKind === "private-interface") {
          collidingInterfaces[`private:${name}`] =
            "{\n  readonly tag: string;\n}";
        } else {
          collidingTypes[`private:${name}`] = "string";
        }
      }
      const collidingSpec: Record<string, unknown> = {
        ...baseSpec,
        interfaces: collidingInterfaces,
        types: collidingTypes,
      };
      const collidingFlagged = new Set(
        findUnusedPrivateSpecTypes(collidingSpec).map((f) => f.name)
      );
      for (const name of collidingNames) {
        expect(collidingFlagged.has(name)).toBe(true);
      }
      expect(collidingFlagged.has(liveArgTypeA)).toBe(!expectsTypeArgsLive);
      expect(collidingFlagged.has(liveArgTypeB)).toBe(!expectsTypeArgsLive);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "expands private value dependencies referenced via typeof inside ts/call and ts/opt-call generic string type arguments",
    {
      a: identArb,
      b: identArb,
      declKind: Arbitrary.schema(
        Schema.Literals(["private-type", "private-interface"])
      ),
      form: Arbitrary.schema(Schema.Literals(["ts/call", "ts/opt-call"])),
    },
    ({ a, b, declKind, form }) => {
      const privConstName = `PRIV_SCHEMA_${a}`;
      const liveConstType = `LiveConstType_${a}`;
      const deadType = `DeadType_${b}`;

      const interfaces: Record<string, string> = {};
      const types: Record<string, string> = {};
      if (declKind === "private-interface") {
        interfaces[`private:${liveConstType}`] = "{\n  readonly id: string;\n}";
        interfaces[`private:${deadType}`] = "{\n  readonly dead: boolean;\n}";
      } else {
        types[`private:${liveConstType}`] = "readonly number[]";
        types[`private:${deadType}`] = "boolean";
      }

      const spec: Record<string, unknown> = {
        constants: [
          {
            export: false,
            name: privConstName,
            runtimeOnly: true,
            type: liveConstType,
            value: [],
          },
        ],
        description: "typeof inside ts/call generic string type args",
        functions: [
          {
            body: ["return", [form, `decode<typeof ${privConstName}>`, "raw"]],
            export: true,
            name: "entryFn",
            params: [["raw", "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        interfaces,
        module: "test-policy-private-types-call-typeof",
        target: "packages/metrics/src/tmp-policy-private-types-call-typeof.ts",
        theorems: [],
        tier: "compiled-module",
        types,
      };

      const flagged = new Set(
        findUnusedPrivateSpecTypes(spec).map((f) => f.name)
      );
      expect(flagged.has(liveConstType)).toBe(false);
      expect(flagged.has(deadType)).toBe(true);
    },
    { arbitrary: { runs: 20 } }
  );
});
