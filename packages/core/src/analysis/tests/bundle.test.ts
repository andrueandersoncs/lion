import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  BundleError,
  bundleProgram,
  bundleProgramSync,
  hasTopLevelImports,
  type SyncModuleResolver,
} from "@/analysis/bundle";
import { run } from "@/evaluation/evaluate";
import { stdlib } from "@/modules";
import type { LionExpressionType } from "@/schemas/lion-expression";

const nameArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{1,10}$/))
);
const intArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 500, minimum: 1 }))
);

const makeMemoryResolver = (
  modules: Readonly<Record<string, LionExpressionType>>
): SyncModuleResolver => ({
  load: (id) => {
    const mod = modules[id];
    if (mod === undefined) {
      throw new Error(`Module not found: ${id}`);
    }
    return mod;
  },
  resolve: (specifier) => specifier,
});

describe("static module bundler (bundleProgram / bundleProgramSync)", () => {
  it.prop(
    "passes through single-module programs and deduplicates diamond imports deterministically",
    { baseVal: intArb, relName: nameArb },
    ({ baseVal, relName }) => {
      const single = ["number/add", baseVal, 1] as const;
      expect(hasTopLevelImports(single)).toBe(false);
      const singleRes = bundleProgramSync(
        "entry.json",
        makeMemoryResolver({ "entry.json": single })
      );
      expect(singleRes.program).toEqual(single);
      expect(singleRes.modules).toEqual(["entry.json"]);

      // Diamond: entry -> (left, right), both -> shared
      const files: Record<string, LionExpressionType> = {
        "entry.json": [
          "begin",
          ["import", "left.json"],
          ["import", "right.json"],
          ["query", [relName, "?x"]],
        ],
        "left.json": [
          "begin",
          ["import", "shared.json"],
          ["fact", [relName, baseVal]],
        ],
        "right.json": [
          "begin",
          ["import", "shared.json"],
          ["fact", [relName, baseVal + 1]],
        ],
        "shared.json": ["relation", relName, ["val"]],
      };
      expect(hasTopLevelImports(files["entry.json"])).toBe(true);
      const res = bundleProgramSync("entry.json", makeMemoryResolver(files));
      expect(res.modules).toEqual([
        "shared.json",
        "left.json",
        "right.json",
        "entry.json",
      ]);
      // Relation declaration from shared.json appears exactly once before facts
      expect(res.program).toEqual([
        "begin",
        ["relation", relName, ["val"]],
        ["fact", [relName, baseVal]],
        ["fact", [relName, baseVal + 1]],
        ["query", [relName, "?x"]],
      ]);
    },
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "bundles multi-file Datalog rules and evaluates cleanly via async bundleProgram",
    { valA: intArb, valB: intArb },
    ({ valA, valB }) =>
      Effect.gen(function* () {
        const files: Record<string, LionExpressionType> = {
          "main.json": [
            "begin",
            ["import", "schema.json"],
            ["import", "facts.json"],
            ["find", "?n", ["eligible", "?n"]],
          ],
          "schema.json": [
            "begin",
            ["relation", "score", ["name", "pts"]],
            ["relation", "eligible", ["name"]],
            [
              "rule",
              ["eligible", "?n"],
              ["score", "?n", "?p"],
              ["number/greaterThanOrEqualTo", "?p", 100],
            ],
          ],
          "facts.json": [
            "fact",
            ["score", "alice", valA + 100],
            ["score", "bob", valB % 99],
          ],
        };
        const bundled = yield* Effect.promise(() =>
          bundleProgram("main.json", {
            load: (id) => {
              const mod = files[id];
              if (mod === undefined) {
                return Promise.reject(new Error(`missing ${id}`));
              }
              return Promise.resolve(mod);
            },
            resolve: (spec) => spec,
          })
        );
        const out = yield* run(bundled.program, stdlib);
        expect(out).toEqual(["alice"]);
      }),
    { arbitrary: { runs: 10 } }
  );

  it("detects circular, missing, malformed, and nested imports while ignoring quoted imports", () => {
    // 1. Cycle detection
    let caught: unknown;
    try {
      bundleProgramSync(
        "a.json",
        makeMemoryResolver({
          "a.json": ["begin", ["import", "b.json"]],
          "b.json": ["begin", ["import", "a.json"]],
        })
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(BundleError);
    expect((caught as BundleError).code).toBe("cycle");
    expect((caught as BundleError).chain).toEqual([
      "a.json",
      "b.json",
      "a.json",
    ]);

    // 2. Missing module
    expect(() =>
      bundleProgramSync(
        "a.json",
        makeMemoryResolver({ "a.json": ["import", "nope.json"] })
      )
    ).toThrow(BundleError);
    try {
      bundleProgramSync(
        "a.json",
        makeMemoryResolver({ "a.json": ["import", "nope.json"] })
      );
    } catch (err) {
      expect((err as BundleError).code).toBe("missing");
    }

    // 3. Malformed import
    try {
      bundleProgramSync(
        "a.json",
        makeMemoryResolver({ "a.json": ["begin", ["import", 123]] })
      );
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(BundleError);
      expect((err as BundleError).code).toBe("malformed");
    }

    // 4. Nested import rejected
    try {
      bundleProgramSync(
        "a.json",
        makeMemoryResolver({
          "a.json": ["lambda", [], ["import", "b.json"]],
        })
      );
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(BundleError);
      expect((err as BundleError).code).toBe("nested");
      expect((err as BundleError).pointer).toBe("/2");
    }

    // 5. Quoted ["import", ...] is inert data and allowed anywhere
    const quotedProg: LionExpressionType = [
      "begin",
      ["define", "q", ["quote", ["import", "not-loaded.json"]]],
      "q",
    ];
    expect(hasTopLevelImports(quotedProg)).toBe(false);
    const quotedRes = bundleProgramSync(
      "a.json",
      makeMemoryResolver({ "a.json": quotedProg })
    );
    expect(quotedRes.program).toEqual(quotedProg);
  });
});
