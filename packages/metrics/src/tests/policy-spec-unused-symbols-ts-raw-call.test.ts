/**
 * Property-based tests for `ts/raw`, `ts/type`, `ts/expr`, `ts/stmt`,
 * `ts/call`, and `ts/opt-call` string text/type-arg handling in
 * `collectExprRefs` within `spec-unused-symbols.ts`
 * (`specs/metrics/spec-unused-symbols.lion.json`), verifying parity with
 * `policy/spec-unused-imports-constants.ts` and `validateSpecExpressions`.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { validateSpecExpressions } from "../extract-ts.ts";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { findUnusedSpecImportsAndConstants } from "../policy/spec-unused-imports-constants.ts";
import { findUnusedSpecSymbols } from "../spec-unused-symbols.ts";
import { identArb } from "./policy-test-helpers.ts";

describe("spec-unused-symbols: ts/raw, ts/type, ts/expr, ts/stmt, ts/call, ts/opt-call", () => {
  it.prop(
    "collects identifier tokens from string args and recurses into expr args for ts/raw, ts/type, ts/expr, and ts/stmt across functions, methods, statements, and private chains in parity with policy-spec-unused-imports-constants",
    {
      a: identArb,
      b: identArb,
      c: identArb,
      dynamicTypes: Schema.Boolean,
      form: Arbitrary.schema(
        Schema.Literals(["ts/raw", "ts/type", "ts/expr", "ts/stmt"])
      ),
      site: Arbitrary.schema(
        Schema.Literals(["function", "method", "statement", "private-chain"])
      ),
    },
    ({ a, b, c, dynamicTypes, form, site }) => {
      const liveValueImp = `liveValImp_${a}`;
      const liveTypeImp = `LiveTypeImp_${b}`;
      const liveConst = `LIVE_CONST_${c}`;
      const livePrivFn = `livePrivFn_${a}`;
      const livePrivClass = `LivePrivClass_${b}`;
      const livePrivIface = `LivePrivIface_${c}`;
      const livePrivType = `LivePrivType_${a}`;
      const liveNestedImp = `liveNestedImp_${b}`;
      const liveNestedConst = `LIVE_NESTED_CONST_${c}`;

      const deadImp = `deadImp_${a}`;
      const deadTypeImp = `DeadTypeImp_${b}`;
      const deadConst = `DEAD_CONST_${c}`;
      const deadPrivFn = `deadPrivFn_${a}`;
      const deadPrivClass = `DeadPrivClass_${b}`;
      const deadPrivType = `DeadPrivType_${c}`;

      const rawText =
        form === "ts/type"
          ? `ReadonlyMap<${liveTypeImp}, ${livePrivIface} | ${livePrivType} | typeof ${liveValueImp} | typeof ${liveConst} | typeof ${livePrivFn} | ${livePrivClass}>`
          : `(${liveValueImp}<${liveTypeImp}, ${livePrivIface}>(${liveConst}, ${livePrivFn}, new ${livePrivClass}() as ${livePrivType}))`;

      const formExpr: unknown[] = [
        form,
        rawText,
        [liveNestedImp, liveNestedConst],
      ];

      const functions: Record<string, unknown>[] = [
        {
          body: ["return", 1],
          export: false,
          name: livePrivFn,
          params: [],
          returns: "number",
          runtimeOnly: true,
        },
        {
          body: ["return", 0],
          export: false,
          name: deadPrivFn,
          params: [],
          returns: "number",
          runtimeOnly: true,
        },
      ];
      const classes: Record<string, unknown>[] = [
        {
          export: false,
          name: livePrivClass,
        },
        {
          export: false,
          name: deadPrivClass,
        },
      ];
      const statements: unknown[] = [];

      if (site === "function") {
        functions.push({
          body: ["return", formExpr],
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
              body: ["return", formExpr],
              name: "run",
              params: [],
              returns: "unknown",
            },
          ],
          name: "EntryClass",
        });
      } else if (site === "statement") {
        statements.push(formExpr);
      } else {
        const bridgeFn = `bridgeFn_${b}`;
        functions.push(
          {
            body: ["return", formExpr],
            export: false,
            name: bridgeFn,
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
          {
            body: ["return", [bridgeFn]],
            export: true,
            name: "entryFn",
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          }
        );
      }

      const spec: LionModuleSpec = {
        classes: classes as unknown as NonNullable<LionModuleSpec["classes"]>,
        constants: [
          {
            export: false,
            name: liveConst,
            runtimeOnly: true,
            value: 1,
          },
          {
            export: false,
            name: liveNestedConst,
            runtimeOnly: true,
            value: 2,
          },
          {
            export: false,
            name: deadConst,
            runtimeOnly: true,
            value: 3,
          },
        ] as unknown as NonNullable<LionModuleSpec["constants"]>,
        description: "property test for ts/raw, ts/type, ts/expr, ts/stmt refs",
        dynamicTypes,
        functions: functions as unknown as LionModuleSpec["functions"],
        imports: [
          {
            from: "./dep.ts",
            names: [liveValueImp, liveNestedImp, deadImp],
            typeNames: [liveTypeImp, deadTypeImp],
          },
        ],
        interfaces: {
          [`private:${livePrivIface}`]: "{ readonly ok: boolean; }",
        },
        module: "test-ts-raw-refs",
        ...(statements.length > 0 ? { statements } : {}),
        target: "packages/metrics/src/tmp-ts-raw-refs.ts",
        theorems: [],
        tier: "compiled-module",
        types: {
          [`private:${deadPrivType}`]: "number",
          [`private:${livePrivType}`]: "string",
        },
      };

      const findings = findUnusedSpecSymbols(spec);
      const flagged = new Set(findings.map((f) => f.symbol));

      // Every symbol referenced via string text or nested expr arg in ts/raw|type|expr|stmt is live.
      for (const liveSym of [
        liveValueImp,
        liveTypeImp,
        liveConst,
        livePrivFn,
        livePrivClass,
        livePrivIface,
        livePrivType,
        liveNestedImp,
        liveNestedConst,
      ]) {
        expect(flagged.has(liveSym)).toBe(false);
      }

      // Truly unreferenced symbols remain flagged.
      for (const deadSym of [
        deadImp,
        deadTypeImp,
        deadConst,
        deadPrivFn,
        deadPrivClass,
        deadPrivType,
      ]) {
        expect(flagged.has(deadSym)).toBe(true);
      }

      // Exact parity for imports and private constants with policy-spec-unused-imports-constants.
      const policyFindings = findUnusedSpecImportsAndConstants(spec);
      const policyImportSyms = new Set(
        policyFindings.filter((f) => f.kind === "import").map((f) => f.name)
      );
      const policyConstSyms = new Set(
        policyFindings
          .filter((f) => f.kind === "private-constant")
          .map((f) => f.name)
      );
      const sharedImportSyms = new Set(
        findings
          .filter(
            (f) => f.kind === "unused-import" || f.kind === "unused-type-import"
          )
          .map((f) => f.symbol)
      );
      const sharedConstSyms = new Set(
        findings.filter((f) => f.kind === "unused-const").map((f) => f.symbol)
      );
      expect(sharedImportSyms).toEqual(policyImportSyms);
      expect(sharedConstSyms).toEqual(policyConstSyms);
    },
    { arbitrary: { runs: 24 } }
  );

  it.prop(
    "collects callee and type-argument tokens for string callees and recurses into non-string expression callees for ts/call and ts/opt-call in parity with policy-spec-unused-imports-constants",
    {
      a: identArb,
      b: identArb,
      c: identArb,
      calleeStyle: Arbitrary.schema(
        Schema.Literals([
          "generic-string",
          "dotted-generic-string",
          "member-expr",
          "inst-expr",
        ])
      ),
      dynamicTypes: Schema.Boolean,
      form: Arbitrary.schema(Schema.Literals(["ts/call", "ts/opt-call"])),
      site: Arbitrary.schema(
        Schema.Literals(["function", "method", "statement", "lambda"])
      ),
    },
    ({ a, b, c, calleeStyle, dynamicTypes, form, site }) => {
      const liveCalleeImp = `liveCallee_${a}`;
      const liveTypeImp = `LiveArgType_${b}`;
      const livePrivType = `LivePrivType_${c}`;
      const liveArgConst = `LIVE_ARG_CONST_${a}`;
      const liveArgFn = `liveArgFn_${b}`;
      const deadPropSym = `deadPropSym_${c}`;
      const deadUnusedImp = `deadUnusedImp_${a}`;
      const deadUnusedType = `DeadUnusedType_${b}`;

      let calleeNode: unknown;
      let expectsTypeArgsLive = true;
      let expectsDeadPropUnused = true;

      if (calleeStyle === "generic-string") {
        calleeNode = `${liveCalleeImp}<${liveTypeImp}, ${livePrivType}>`;
      } else if (calleeStyle === "dotted-generic-string") {
        calleeNode = `${liveCalleeImp}.invoke<${liveTypeImp}, ${livePrivType}>`;
      } else if (calleeStyle === "member-expr") {
        calleeNode = [".", liveCalleeImp, deadPropSym];
        expectsTypeArgsLive = false;
        expectsDeadPropUnused = true;
      } else {
        calleeNode = [
          "ts/inst",
          liveCalleeImp,
          `${liveTypeImp}, ${livePrivType}`,
        ];
      }

      const callExpr: unknown[] = [form, calleeNode, liveArgConst, [liveArgFn]];

      const functions: Record<string, unknown>[] = [
        {
          body: ["return", 1],
          export: false,
          name: liveArgFn,
          params: [],
          returns: "number",
          runtimeOnly: true,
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
      } else {
        functions.push({
          body: ["return", ["lambda", [], ["return", callExpr]]],
          export: true,
          name: "makeCaller",
          params: [],
          returns: "unknown",
          runtimeOnly: true,
        });
      }

      const spec: LionModuleSpec = {
        ...(classes.length > 0
          ? {
              classes: classes as unknown as NonNullable<
                LionModuleSpec["classes"]
              >,
            }
          : {}),
        constants: [
          {
            export: false,
            name: liveArgConst,
            runtimeOnly: true,
            value: 42,
          },
        ] as unknown as NonNullable<LionModuleSpec["constants"]>,
        description: "property test for ts/call and ts/opt-call callee refs",
        dynamicTypes,
        functions: functions as unknown as LionModuleSpec["functions"],
        imports: [
          {
            from: "./dep.ts",
            names: [liveCalleeImp, deadPropSym, deadUnusedImp],
            typeNames: [liveTypeImp, deadUnusedType],
          },
        ],
        module: "test-ts-call-refs",
        ...(statements.length > 0 ? { statements } : {}),
        target: "packages/metrics/src/tmp-ts-call-refs.ts",
        theorems: [],
        tier: "compiled-module",
        types: {
          [`private:${livePrivType}`]: "readonly string[]",
        },
      };

      const findings = findUnusedSpecSymbols(spec);
      const flagged = new Set(findings.map((f) => f.symbol));

      // Callee and call args are always live.
      expect(flagged.has(liveCalleeImp)).toBe(false);
      expect(flagged.has(liveArgConst)).toBe(false);
      expect(flagged.has(liveArgFn)).toBe(false);

      // Type arguments in generic string / ts/inst callees are live iff present.
      expect(flagged.has(liveTypeImp)).toBe(!expectsTypeArgsLive);
      expect(flagged.has(livePrivType)).toBe(!expectsTypeArgsLive);

      // Property-name slot inside member-expr callee and unrelated unused symbols remain flagged.
      expect(flagged.has(deadPropSym)).toBe(expectsDeadPropUnused);
      expect(flagged.has(deadUnusedImp)).toBe(true);
      expect(flagged.has(deadUnusedType)).toBe(true);

      // Extractor check agrees on generic string / expr callees.
      const extractErrors = validateSpecExpressions(spec);
      expect(extractErrors.some((e) => e.includes(`"${liveCalleeImp}"`))).toBe(
        false
      );
      expect(extractErrors.some((e) => e.includes(`"${liveTypeImp}"`))).toBe(
        !expectsTypeArgsLive
      );
      expect(extractErrors.some((e) => e.includes(`"${deadUnusedImp}"`))).toBe(
        true
      );

      // Exact parity for imports and private constants with policy-spec-unused-imports-constants.
      const policyFindings = findUnusedSpecImportsAndConstants(spec);
      const policyImportSyms = new Set(
        policyFindings.filter((f) => f.kind === "import").map((f) => f.name)
      );
      const policyConstSyms = new Set(
        policyFindings
          .filter((f) => f.kind === "private-constant")
          .map((f) => f.name)
      );
      const sharedImportSyms = new Set(
        findings
          .filter(
            (f) => f.kind === "unused-import" || f.kind === "unused-type-import"
          )
          .map((f) => f.symbol)
      );
      const sharedConstSyms = new Set(
        findings.filter((f) => f.kind === "unused-const").map((f) => f.symbol)
      );
      expect(sharedImportSyms).toEqual(policyImportSyms);
      expect(sharedConstSyms).toEqual(policyConstSyms);
    },
    { arbitrary: { runs: 24 } }
  );
});
