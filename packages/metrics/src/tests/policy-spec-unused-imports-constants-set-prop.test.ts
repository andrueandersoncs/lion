/**
 * Property-based tests for `set-prop!` property-name slot skipping in
 * `collectFromExpr` within `policy/spec-unused-imports-constants.ts`
 * (`specs/metrics/policy-spec-unused-imports-constants.lion.json`).
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { findUnusedSpecImportsAndConstants } from "../policy/spec-unused-imports-constants.ts";
import { findUnusedSpecSymbols } from "../spec-unused-symbols.ts";
import { identArb } from "./policy-test-helpers.ts";

describe("modular policy extension: spec-unused-imports-constants (set-prop!)", () => {
  it.prop(
    "skips property-name slot (node[2]) for set-prop! in collectFromExpr while preserving receiver (node[1]) and value (node[3]) refs in parity with findUnusedSpecSymbols",
    {
      a: identArb,
      b: identArb,
      c: identArb,
      dynamicTypes: Schema.Boolean,
      importKind: Arbitrary.schema(
        Schema.Literals(["default", "value", "aliased", "type"])
      ),
      nestedTarget: Schema.Boolean,
      site: Arbitrary.schema(
        Schema.Literals(["function", "method", "statement", "lambda"])
      ),
    },
    ({ a, b, c, dynamicTypes, importKind, nestedTarget, site }) => {
      const deadPropImport = `deadPropImp_${a}`;
      const deadPropConst = `DEAD_PROP_CONST_${b}`;
      const liveTargetImport = `liveTargetImp_${c}`;
      const liveValueConst = `LIVE_VAL_CONST_${a}`;
      const liveValueImport = `liveValImp_${b}`;

      const targetExpr = nestedTarget
        ? [".", liveTargetImport, "sub"]
        : liveTargetImport;
      const setPropImportStmt = [
        "set-prop!",
        targetExpr,
        deadPropImport,
        liveValueConst,
      ];
      const setPropConstStmt = [
        "set-prop!",
        targetExpr,
        deadPropConst,
        ["array/make", liveValueImport],
      ];
      const bodyBlock = ["begin", setPropImportStmt, setPropConstStmt];

      const functions: Record<string, unknown>[] = [];
      const classes: Record<string, unknown>[] = [];
      const statements: unknown[] = [];

      if (site === "function") {
        functions.push({
          body: bodyBlock,
          export: true,
          name: "entryFn",
          params: [],
          returns: "void",
          runtimeOnly: true,
        });
      } else if (site === "method") {
        classes.push({
          export: true,
          methods: [
            {
              body: bodyBlock,
              name: "run",
              params: [],
              returns: "void",
            },
          ],
          name: "EntryClass",
        });
      } else if (site === "statement") {
        statements.push(setPropImportStmt, setPropConstStmt);
      } else {
        functions.push({
          body: ["return", ["lambda", [], bodyBlock]],
          export: true,
          name: "makeUpdater",
          params: [],
          returns: "unknown",
          runtimeOnly: true,
        });
      }

      const deadImportEntryByKind: Record<
        typeof importKind,
        Record<string, unknown>
      > = {
        aliased: {
          from: "./dead-dep.ts",
          names: [`orig_${a} as ${deadPropImport}`],
        },
        default: { defaultName: deadPropImport, from: "./dead-dep.ts" },
        type: { from: "./dead-dep.ts", typeNames: [deadPropImport] },
        value: { from: "./dead-dep.ts", names: [deadPropImport] },
      };

      const spec: Record<string, unknown> = {
        ...(classes.length > 0 ? { classes } : {}),
        constants: [
          {
            export: false,
            name: deadPropConst,
            runtimeOnly: true,
            value: 0,
          },
          {
            export: false,
            name: liveValueConst,
            runtimeOnly: true,
            value: 1,
          },
        ],
        description:
          "property test spec for set-prop! property-name slot skipping in unused imports/constants analysis",
        dynamicTypes,
        ...(functions.length > 0 ? { functions } : {}),
        imports: [
          deadImportEntryByKind[importKind],
          {
            from: "./live-dep.ts",
            names: [liveTargetImport, liveValueImport],
          },
        ],
        module: "test-set-prop-unused-imports-constants",
        ...(statements.length > 0 ? { statements } : {}),
        target: "packages/metrics/src/tmp-set-prop-unused-imports-constants.ts",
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

      // Symbols appearing only in set-prop! property-name slot (node[2]) must be flagged as unused.
      expect(flaggedImports.has(deadPropImport)).toBe(true);
      expect(flaggedConsts.has(deadPropConst)).toBe(true);

      // Receiver (node[1]) and assigned value (node[3]) references remain live.
      expect(flaggedImports.has(liveTargetImport)).toBe(false);
      expect(flaggedImports.has(liveValueImport)).toBe(false);
      expect(flaggedConsts.has(liveValueConst)).toBe(false);

      // Parity with shared spec-unused-symbols analyzer.
      const sharedFindings = findUnusedSpecSymbols(spec);
      const sharedImportSyms = new Set(
        sharedFindings
          .filter(
            (f) => f.kind === "unused-import" || f.kind === "unused-type-import"
          )
          .map((f) => f.symbol)
      );
      const sharedConstSyms = new Set(
        sharedFindings
          .filter((f) => f.kind === "unused-const")
          .map((f) => f.symbol)
      );
      expect(flaggedImports).toEqual(sharedImportSyms);
      expect(flaggedConsts).toEqual(sharedConstSyms);
    },
    { arbitrary: { runs: 24 } }
  );
});
