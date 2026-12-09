/**
 * Property-based tests verifying Stage-0 and Stage-1 parity and emitted
 * TypeScript validity for unified Lion spec compiler forms:
 * - unified `set!` (variable, property path, index path)
 * - 3-argument expression-position `if` (with 2-arg `if` still statement-only)
 * - natural `object/spread` entries (plain objects + bare spread expressions)
 * - `try` with `finally` and `try-finally`
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  validateEmittedTypeScript,
  validateSpecExpressions,
} from "../extract-ts.ts";
import {
  emitModuleRaw as compileStage0,
  type LionModuleSpec,
} from "../extract-ts-core.ts";
import { emitModuleRaw as compileStage1 } from "../lion-compiler.ts";

const identArb = Arbitrary.schema(
  Schema.Literals(["alpha", "beta", "gamma", "delta", "count", "result"])
);

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 20 }))
);

const makeSpec = (body: unknown, returns = "unknown"): LionModuleSpec => ({
  description: "property test for unified spec compiler forms",
  functions: [
    {
      body,
      export: true,
      name: "demo",
      params: [
        ["obj", "Record<string, unknown>"],
        ["arr", "number[]"],
        ["flag", "boolean"],
        ["base", "Record<string, unknown>"],
      ],
      returns,
      runtimeOnly: true,
    },
  ],
  module: "test-unified-forms",
  target: "packages/metrics/src/tmp-unified.ts",
  theorems: [],
  tier: "compiled-module",
});

describe("unified Lion spec compiler forms (Stage-0 === Stage-1 parity)", () => {
  it.prop(
    "unified set! handles variable, property-path, and index-path targets identically in Stage 0 and Stage 1",
    {
      idx: smallInt,
      prop: identArb,
      val: smallInt,
    },
    ({ idx, prop, val }) => {
      const spec = makeSpec(
        [
          "begin",
          ["let", "x", 0],
          ["set!", "x", val],
          ["set!", [".", "obj", prop], "x"],
          ["set!", ["index", "arr", idx], "x"],
          ["return", "x"],
        ],
        "number"
      );
      expect(validateSpecExpressions(spec)).toEqual([]);
      const stage0 = compileStage0(spec, "specs/tmp.lion.json", []);
      const stage1 = compileStage1(
        spec as unknown as Record<string, unknown>,
        "specs/tmp.lion.json",
        []
      );
      expect(stage1).toBe(stage0);
      expect(validateEmittedTypeScript(stage0, spec.target)).toEqual([]);
      expect(stage0).toContain(`obj.${prop} = x;`);
      expect(stage0).toContain(`arr[${idx}] = x;`);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "3-argument if compiles cleanly in expression position matching cond, while 2-argument if in expression position is rejected",
    {
      a: smallInt,
      b: smallInt,
    },
    ({ a, b }) => {
      const ifSpec = makeSpec(["return", ["if", "flag", a, b]], "number");
      const condSpec = makeSpec(
        ["return", ["cond", ["flag", a], ["else", b]]],
        "number"
      );
      expect(validateSpecExpressions(ifSpec)).toEqual([]);
      const stage0 = compileStage0(ifSpec, "specs/tmp.lion.json", []);
      const stage1 = compileStage1(
        ifSpec as unknown as Record<string, unknown>,
        "specs/tmp.lion.json",
        []
      );
      const condOut = compileStage0(condSpec, "specs/tmp.lion.json", []);
      expect(stage1).toBe(stage0);
      expect(stage0).toBe(condOut);
      expect(validateEmittedTypeScript(stage0, ifSpec.target)).toEqual([]);

      const badTwoArg = makeSpec(["return", ["if", "flag", a]], "number");
      const errs = validateSpecExpressions(badTwoArg);
      expect(errs.some((e) => e.includes("statement-only"))).toBe(true);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "natural object/spread accepts bare spread expressions and plain objects identically in Stage 0 and Stage 1",
    {
      key: identArb,
      val: smallInt,
    },
    ({ key, val }) => {
      const naturalSpec = makeSpec(
        ["return", ["object/spread", "base", { [key]: val }]],
        "Record<string, unknown>"
      );
      const tupleSpec = makeSpec(
        ["return", ["object/spread", ["...", "base"], ["kv", key, val]]],
        "Record<string, unknown>"
      );
      expect(validateSpecExpressions(naturalSpec)).toEqual([]);
      const stage0 = compileStage0(naturalSpec, "specs/tmp.lion.json", []);
      const stage1 = compileStage1(
        naturalSpec as unknown as Record<string, unknown>,
        "specs/tmp.lion.json",
        []
      );
      const tupleOut = compileStage0(tupleSpec, "specs/tmp.lion.json", []);
      expect(stage1).toBe(stage0);
      expect(stage0).toBe(tupleOut);
      expect(validateEmittedTypeScript(stage0, naturalSpec.target)).toEqual([]);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "try with finally (5-arg) and try-finally (3-arg) compile identically in Stage 0 and Stage 1",
    {
      val: smallInt,
    },
    ({ val }) => {
      const tryCatchFin = makeSpec(
        [
          "begin",
          ["let", "out", 0],
          [
            "try",
            ["set!", "out", val],
            "err",
            ["set!", "out", 0],
            ["set!", [".", "obj", "done"], true],
          ],
          ["return", "out"],
        ],
        "number"
      );
      const tryFinOnly = makeSpec(
        [
          "begin",
          ["let", "out", 0],
          [
            "try-finally",
            ["set!", "out", val],
            ["set!", [".", "obj", "done"], true],
          ],
          ["return", "out"],
        ],
        "number"
      );
      for (const spec of [tryCatchFin, tryFinOnly]) {
        expect(validateSpecExpressions(spec)).toEqual([]);
        const stage0 = compileStage0(spec, "specs/tmp.lion.json", []);
        const stage1 = compileStage1(
          spec as unknown as Record<string, unknown>,
          "specs/tmp.lion.json",
          []
        );
        expect(stage1).toBe(stage0);
        expect(stage0).toContain("finally {");
        expect(validateEmittedTypeScript(stage0, spec.target)).toEqual([]);
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "Stage-6: N-ary ?? left-folds identically across Stage 0 and Stage 1 for 2..4 args and rejects < 2 args in validator",
    {
      fallback: smallInt,
      k1: identArb,
      k2: identArb,
      k3: identArb,
    },
    ({ fallback, k1, k2, k3 }) => {
      const twoArg = makeSpec(
        ["return", ["??", [".", "obj", k1], fallback]],
        "unknown"
      );
      const threeArg = makeSpec(
        ["return", ["??", [".", "obj", k1], [".", "obj", k2], fallback]],
        "unknown"
      );
      const fourArg = makeSpec(
        [
          "return",
          [
            "??",
            [".", "obj", k1],
            [".", "obj", k2],
            [".", "obj", k3],
            fallback,
          ],
        ],
        "unknown"
      );
      for (const spec of [twoArg, threeArg, fourArg]) {
        expect(validateSpecExpressions(spec)).toEqual([]);
        const stage0 = compileStage0(spec, "specs/tmp.lion.json", []);
        const stage1 = compileStage1(
          spec as unknown as Record<string, unknown>,
          "specs/tmp.lion.json",
          []
        );
        expect(stage1).toBe(stage0);
        expect(validateEmittedTypeScript(stage0, spec.target)).toEqual([]);
      }
      const out3 = compileStage0(threeArg, "specs/tmp.lion.json", []);
      expect(out3).toContain(`(obj.${k1} ?? obj.${k2}) ?? ${fallback}`);
      const out4 = compileStage0(fourArg, "specs/tmp.lion.json", []);
      expect(out4).toContain(
        `((obj.${k1} ?? obj.${k2}) ?? obj.${k3}) ?? ${fallback}`
      );

      const oneArg = makeSpec(["return", ["??", [".", "obj", k1]]], "unknown");
      const errs = validateSpecExpressions(oneArg);
      expect(errs.some((e) => e.includes("requires at least 2 operands"))).toBe(
        true
      );
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "unwrapBlockForms collapses redundant nested block/begin wrappers inside control-flow and function bodies identically in Stage 0 and Stage 1",
    {
      depth: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))
      ),
      val: smallInt,
    },
    ({ depth, val }) => {
      let inner: unknown = ["set!", "x", ["number/add", "x", val]];
      for (let i = 0; i < depth; i += 1) {
        inner = [i % 2 === 0 ? "block" : "begin", inner];
      }
      const wrappedSpec = makeSpec(
        [
          "begin",
          ["let", "x", 0],
          ["if", "flag", inner],
          ["while", "false", inner],
          ["for-of", "n", "arr", inner],
          ["try", inner, "_e", inner],
          ["return", "x"],
        ],
        "number"
      );
      const flatSpec = makeSpec(
        [
          "begin",
          ["let", "x", 0],
          ["if", "flag", ["set!", "x", ["number/add", "x", val]]],
          ["while", "false", ["set!", "x", ["number/add", "x", val]]],
          ["for-of", "n", "arr", ["set!", "x", ["number/add", "x", val]]],
          [
            "try",
            ["set!", "x", ["number/add", "x", val]],
            "_e",
            ["set!", "x", ["number/add", "x", val]],
          ],
          ["return", "x"],
        ],
        "number"
      );
      expect(validateSpecExpressions(wrappedSpec)).toEqual([]);
      const stage0 = compileStage0(wrappedSpec, "specs/tmp.lion.json", []);
      const stage1 = compileStage1(
        wrappedSpec as unknown as Record<string, unknown>,
        "specs/tmp.lion.json",
        []
      );
      const flatOut = compileStage0(flatSpec, "specs/tmp.lion.json", []);
      expect(stage1).toBe(stage0);
      expect(stage0).toBe(flatOut);
      expect(stage0).not.toContain("{\n    {\n");
      expect(validateEmittedTypeScript(stage0, wrappedSpec.target)).toEqual([]);
    },
    { arbitrary: { runs: 25 } }
  );
});
