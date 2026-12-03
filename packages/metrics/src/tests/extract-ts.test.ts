import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  COMPILER_FILES,
  runAllExtractions,
  selectMergeSpecFiles,
  verifyBootstrapFixedPoint,
} from "../extract-batch.ts";
import {
  checkCoreComplexityCeiling,
  validateSpecExpressions,
  verifyAndExtractSpec,
} from "../extract-ts.ts";
import {
  compileExpr,
  emitModuleRaw,
  type LionModuleSpec,
  STATEMENT_ONLY_FORMS,
  SUPPORTED_SPEC_OPERATORS,
} from "../extract-ts-core.ts";
import { evaluate, load } from "../lion.ts";
import { emitModuleRaw as selfEmitModuleRaw } from "../lion-compiler.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  checkUntypedEmptyCollection,
  JS_RESERVED_KEYWORD_HINTS,
  validateSpecSchema,
} from "../spec-grammar-rules.ts";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -40, maximum: 40 }))
);

const smallPos = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 25 }))
);

const cmpOpArb = Arbitrary.schema(
  Schema.Literals(["=", "!=", "<", "<=", ">", ">="])
);

const calcOpArb = Arbitrary.schema(
  Schema.Literals(["=", "<=", "<", ">=", ">"])
);

describe("verified Lion -> TypeScript extractor", () => {
  it.effect.prop(
    "compiled Pure Lion Core arithmetic/cond/boolean expressions match Lion evaluation identically",
    { a: smallInt, b: smallInt, c: smallPos, op: cmpOpArb },
    ({ a, b, c, op }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const expr = [
          "cond",
          [
            [
              "and",
              ["number/greaterThan", "a", "b"],
              ["value/equals?", "op", ">"],
            ],
            ["number/add", ["number/multiply", "a", 2], "c"],
          ],
          [
            [
              "or",
              ["number/lessThanOrEqualTo", "a", "b"],
              ["value/equals?", "op", "<="],
            ],
            [
              "number/floor",
              ["number/divide", ["number/subtract", "b", "a"], "c"],
            ],
          ],
          ["else", ["number/absolute", ["number/subtract", "a", "b"]]],
        ];

        const lionOutcome = yield* evaluate(lion, [
          "begin",
          ["define", "a", a],
          ["define", "b", b],
          ["define", "c", c],
          ["define", "op", ["quote", op]],
          expr,
        ]);
        expect(lionOutcome.ok).toBe(true);

        const tsBody = compileExpr(expr, {
          imported: new Set(),
          locals: new Set(["a", "b", "c", "op"]),
          nullAsUndefined: false,
          numericMode: "number",
          siblings: new Set(),
        });
        const compiled = new Function(
          "a",
          "b",
          "c",
          "op",
          `return ${tsBody};`
        ) as (x: number, y: number, z: number, o: string) => unknown;

        expect(compiled(a, b, c, op)).toEqual(
          lionOutcome.ok ? lionOutcome.value : undefined
        );
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "refuses to emit TypeScript when any declared theorem is false",
    { offset: smallPos },
    ({ offset }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const badSpec: LionModuleSpec = {
          description: "Spec with an intentionally false theorem",
          functions: [
            {
              body: ["number/add", "x", offset],
              name: "bump",
              params: [["x", "number"]],
              returns: "number",
            },
          ],
          module: "bad-spec",
          target: "packages/core/src/logic/bad-spec.ts",
          theorems: [
            {
              goal: [
                "not",
                [
                  "exists",
                  ["?x"],
                  [
                    "and",
                    ["schema/fits?", "?x", "value/integer?"],
                    ["number/greaterThan", ["bump", "?x"], "?x"],
                  ],
                ],
              ],
              name: "false claim that bump(x) <= x",
            },
          ],
        };

        const res = yield* verifyAndExtractSpec(
          lion,
          badSpec,
          "specs/bad-spec.lion.json"
        );
        expect(res.ok).toBe(false);
        expect(res.code).toBeUndefined();
        expect(res.theorems[0]?.proved).toBe(false);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect(
    "all live specs/*.lion.json pass formal proof/valid? verification with zero drift",
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const check = yield* runAllExtractions(lion, REPOSITORY, true);
        expect(check.ok).toBe(true);
        expect(check.drift).toEqual([]);
        expect(check.results.length).toBeGreaterThanOrEqual(3);
      })
  );

  it.effect.prop(
    "extracted quorum and calc-ops kernels obey their algebraic laws across inputs",
    { a: calcOpArb, b: calcOpArb, n: smallPos },
    ({ a, b, n }) =>
      Effect.gen(function* () {
        const { composeCalcOp } = yield* Effect.promise(
          () => import("@lionlang/core/logic/calc-ops")
        );
        const { quorumSizeOf } = yield* Effect.promise(
          () => import("@lionlang/core/logic/quorum-core")
        );
        expect(2 * quorumSizeOf(n)).toBeGreaterThan(n);
        expect(quorumSizeOf(n)).toBeLessThanOrEqual(n);
        const composed = composeCalcOp(a, b);
        expect(
          composed === undefined ||
            ["<", "<=", "=", ">", ">="].includes(composed)
        ).toBe(true);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "v2 compiler lowers bigint tail-recursion to while(true) and higher-order array/string/object ops identically to Lion",
    { a: smallInt, b: smallInt, k: smallPos },
    ({ a, b, k }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const gcdBody = [
          "cond",
          [
            ["=", "y", 0],
            ["number/absolute", "x"],
          ],
          ["else", ["gcdLoop", "y", ["number/remainder", "x", "y"]]],
        ];
        const hoExpr = [
          "array/reduce",
          [
            "array/map",
            [
              "array/filter",
              ["array/make", "a", "b", "k"],
              ["lambda", ["v"], ["number/greaterThan", "v", 0]],
            ],
            ["lambda", ["v"], ["number/multiply", "v", 2]],
          ],
          0,
          ["lambda", ["acc", "v"], ["number/add", "acc", "v"]],
        ];

        const lionRes = yield* evaluate(lion, [
          "begin",
          ["define", "gcdLoop", ["lambda", ["x", "y"], gcdBody]],
          ["define", "a", a],
          ["define", "b", b],
          ["define", "k", k],
          { gcd: ["gcdLoop", a, b], ho: hoExpr },
        ]);
        expect(lionRes.ok).toBe(true);
        const expected = (
          lionRes as {
            readonly ok: true;
            readonly value: { gcd: number; ho: number };
          }
        ).value;

        const spec: LionModuleSpec = {
          description: "v2 test spec",
          functions: [
            {
              body: gcdBody,
              name: "gcdLoop",
              numericMode: "bigint",
              params: [
                ["x", "bigint"],
                ["y", "bigint"],
              ],
              returns: "bigint",
            },
          ],
          module: "v2-test",
          target: "v2-test.ts",
          theorems: [],
        };
        const rawTs = emitModuleRaw(spec, "specs/v2-test.lion.json", []);
        expect(rawTs).toContain("while (true)");
        expect(rawTs).toContain("let y = __init_y;");
        expect(rawTs).toContain("0n");

        const hoTs = compileExpr(hoExpr, {
          imported: new Set(),
          locals: new Set(["a", "b", "k"]),
          nullAsUndefined: false,
          numericMode: "number",
          siblings: new Set(),
        });
        const compiledHo = new Function("a", "b", "k", `return ${hoTs};`) as (
          x: number,
          y: number,
          z: number
        ) => number;
        expect(compiledHo(a, b, k)).toBe(expected.ho);
        expect(expected.gcd).toBeGreaterThanOrEqual(0);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect(
    "self-hosted lion-compiler reaches exact Stage-1 === Stage-2 bootstrap fixed point",
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const report = yield* verifyBootstrapFixedPoint(lion, REPOSITORY);
        expect(report.ok).toBe(true);
        expect(report.selfFixedPoint).toBe(true);
        expect(report.allSpecsMatchStage0).toBe(true);
        expect(report.stage1Bytes).toBe(report.stage2Bytes);
        expect(report.specCount).toBeGreaterThanOrEqual(37);
      })
  );

  it.effect.prop(
    "Lion-generated metaEval matches @lionlang/core evaluator on closures, cond, and begin",
    { a: smallInt, b: smallInt, k: smallPos },
    ({ a, b, k }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const { metaEval } = yield* Effect.promise(
          () => import("@lionlang/core/evaluation/meta-eval")
        );
        const program = [
          "begin",
          [
            "define",
            "adder",
            ["lambda", ["x"], ["lambda", ["y"], ["number/add", "x", "y"]]],
          ],
          ["define", "base", [["adder", a], b]],
          [
            "cond",
            [
              ["number/greaterThan", "base", 0],
              ["number/add", "base", k],
            ],
            ["else", ["number/subtract", "base", k]],
          ],
        ];
        const lionOutcome = yield* evaluate(lion, program);
        expect(lionOutcome.ok).toBe(true);
        expect(metaEval(program, {})).toEqual(
          lionOutcome.ok ? lionOutcome.value : undefined
        );
      }),
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "v3 compiler lowers containers, loops, Effect.gen, interop, templates, and re-exports identically in Stage 0 and Stage 1",
    { a: smallInt, b: smallInt, k: smallPos },
    ({ a, b, k }) => {
      const v3Spec: LionModuleSpec = {
        description: "v3 lowering parity spec",
        functions: [
          {
            body: [
              "begin",
              ["define", "m", ["map/new", "string, number"]],
              ["define", "seen", ["set/new", "number"]],
              ["let", "acc", 0, "number"],
              [
                "for-of",
                "x",
                "xs",
                ["set/add!", "seen", "x"],
                ["map/set!", "m", ["template", "k:", "x"], "x"],
                ["set!", "acc", ["number/add", "acc", "x"]],
              ],
              [
                "for-range",
                "i",
                0,
                "limit",
                [
                  "if",
                  ["number/greaterThan", "i", 0],
                  ["set!", "acc", ["number/add", "acc", "i"]],
                ],
              ],
              [
                "return",
                [
                  "object/spread",
                  ["kv", "acc", "acc"],
                  ["kv", "distinct", ["set/size", "seen"]],
                  [
                    "when",
                    ["number/greaterThan", "limit", 0],
                    "label",
                    ["template", "n=", "limit"],
                  ],
                ],
              ],
            ],
            name: "summarize",
            params: [
              ["xs", "readonly number[]"],
              ["limit", "number", 0],
            ],
            returns: "Record<string, unknown>",
            runtimeOnly: true,
          },
          {
            body: [
              "effect/gen",
              ["define", "v", ["yield*", ["effect/succeed", "x"]]],
              ["if", ["=", "v", 0], ["return", ["??", "fallback", 1]]],
              ["return", "v"],
            ],
            name: "runEff",
            params: [
              ["x", "number"],
              ["fallback?", "number"],
            ],
            returns: "Effect.Effect<number>",
            runtimeOnly: true,
          },
        ],
        imports: [{ from: "effect", names: ["Effect"] }],
        interfaces: { "private:InternalBox": "{ readonly v: number; }" },
        module: "v3-parity",
        reExports: [{ from: "./other", typeNames: ["Foo"] }],
        target: "v3-parity.ts",
        theorems: [],
      };
      const stage0 = emitModuleRaw(v3Spec, "specs/v3-parity.lion.json", []);
      const stage1 = selfEmitModuleRaw(
        v3Spec as unknown as Record<string, unknown>,
        "specs/v3-parity.lion.json",
        []
      );
      expect(stage1).toBe(stage0);
      expect(stage0).toContain('export type { Foo } from "./other";');
      expect(stage0).toContain("interface InternalBox { readonly v: number; }");
      expect(stage0).toContain("Effect.gen(function* () {");
      expect(stage0).toContain("for (const x of xs)");
      expect(stage0).toContain("for (let i = 0; i < limit; i += 1)");

      const loopExpr = [
        "begin",
        ["define", "seen", ["set/new"]],
        ["let", "sum", 0],
        [
          "for-of",
          "x",
          ["array/make", "a", "b", "a"],
          [
            "if",
            ["not", ["set/has?", "seen", "x"]],
            [
              "begin",
              ["set/add!", "seen", "x"],
              ["set!", "sum", ["number/add", "sum", "x"]],
            ],
          ],
        ],
        [
          "object/spread",
          ["kv", "distinct", ["set/size", "seen"]],
          ["kv", "sum", "sum"],
          [
            "when",
            ["number/greaterThan", "k", 10],
            "tag",
            ["template", "big:", "k"],
          ],
        ],
      ];
      const compiled = compileExpr(loopExpr, {
        imported: new Set(),
        locals: new Set(["a", "b", "k"]),
        nullAsUndefined: false,
        numericMode: "number",
        siblings: new Set(),
      });
      const fn = new Function("a", "b", "k", `return ${compiled};`) as (
        x: number,
        y: number,
        z: number
      ) => { distinct: number; sum: number; tag?: string };
      const res = fn(a, b, k);
      expect(res.distinct).toBe(a === b ? 1 : 2);
      expect(res.sum).toBe(a === b ? a : a + b);
      expect(res.tag).toBe(k > 10 ? `big:${k}` : undefined);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "rejects != and non-2-arg member access (., ?.) in both validateSpecExpressions and Stage-0 compileExpr",
    {
      extraArgs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))
      ),
      memberOp: Arbitrary.schema(Schema.Literals([".", "?."])),
      prop: Arbitrary.schema(Schema.Literals(["foo", "bar", "size"])),
    },
    ({ extraArgs, memberOp, prop }) => {
      const env = {
        imported: new Set<string>(),
        locals: new Set(["obj", "x", "y"]),
        nullAsUndefined: false,
        numericMode: "number" as const,
        siblings: new Set<string>(),
      };
      // != always fails with explicit hint
      const neqSpec: LionModuleSpec = {
        description: "neq test",
        functions: [
          {
            body: ["!=", "x", "y"],
            name: "f",
            params: [
              ["x", "number"],
              ["y", "number"],
            ],
            returns: "boolean",
            runtimeOnly: true,
          },
        ],
        module: "neq-test",
        target: "neq-test.ts",
        theorems: [],
        tier: "compiled-module",
      };
      expect(
        validateSpecExpressions(neqSpec).some((e) =>
          e.includes('["not", ["=", a, b]]')
        )
      ).toBe(true);
      expect(() => compileExpr(["!=", "x", "y"], env)).toThrow(
        '["not", ["=", a, b]]'
      );

      // Member access (., ?.) accepts exactly 2 args and rejects all other arities
      const callArgs =
        extraArgs === 0
          ? ["obj"]
          : [
              "obj",
              prop,
              ...Array.from({ length: extraArgs - 1 }, (_, i) => i),
            ];
      const memberExpr = [memberOp, ...callArgs];
      const memberSpec: LionModuleSpec = {
        description: "member arity test",
        functions: [
          {
            body: memberExpr,
            name: "g",
            params: [["obj", "Record<string, unknown>"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "member-arity-test",
        target: "member-arity-test.ts",
        theorems: [],
        tier: "compiled-module",
      };
      const errs = validateSpecExpressions(memberSpec);
      if (callArgs.length === 2) {
        expect(errs).toEqual([]);
        expect(compileExpr(memberExpr, env)).toBe(`obj${memberOp}${prop}`);
      } else {
        expect(errs.some((e) => e.includes("takes exactly 2 arguments"))).toBe(
          true
        );
        expect(() => compileExpr(memberExpr, env)).toThrow(
          "takes exactly 2 arguments"
        );
      }
    }
  );

  it.effect.prop(
    "runAllExtractions writes zero files when any spec in a multi-spec batch fails",
    { offset: smallPos },
    ({ offset }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const dir = mkdtempSync(join(tmpdir(), "lion-atomic-extract-"));
        try {
          const goodTarget = "good.ts";
          const badTarget = "bad.ts";
          const sentinel = `// sentinel-${offset}\n`;
          writeFileSync(join(dir, goodTarget), sentinel, "utf8");

          const goodSpecPath = join(dir, "good.lion.json");
          const badSpecPath = join(dir, "bad.lion.json");
          writeFileSync(
            goodSpecPath,
            JSON.stringify({
              description: "valid spec",
              functions: [
                {
                  body: ["number/add", "x", offset],
                  name: "inc",
                  params: [["x", "number"]],
                  returns: "number",
                  runtimeOnly: true,
                },
              ],
              module: "good",
              target: goodTarget,
              theorems: [],
              tier: "compiled-module",
            }),
            "utf8"
          );
          writeFileSync(
            badSpecPath,
            JSON.stringify({
              description: "bad spec with invalid operator",
              functions: [
                {
                  body: ["!=", "x", offset],
                  name: "neq",
                  params: [["x", "number"]],
                  returns: "boolean",
                  runtimeOnly: true,
                },
              ],
              module: "bad",
              target: badTarget,
              theorems: [],
              tier: "compiled-module",
            }),
            "utf8"
          );

          const batch = yield* runAllExtractions(lion, dir, false, [
            goodSpecPath,
            badSpecPath,
          ]);
          expect(batch.ok).toBe(false);
          expect(batch.results[0]?.ok).toBe(true);
          expect(batch.results[1]?.ok).toBe(false);
          // Good target must remain untouched because the batch failed atomically
          expect(readFileSync(join(dir, goodTarget), "utf8")).toBe(sentinel);
          expect(existsSync(join(dir, badTarget))).toBe(false);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "selectMergeSpecFiles skips already-verified one-sided MERGE_HEAD specs/compiler edits while staying sound on conflicts and cross-branch interactions",
    {
      conflictCompiler: Arbitrary.schema(Schema.Boolean),
      conflictSpec: Arbitrary.schema(Schema.Boolean),
      headCompiler: Arbitrary.schema(Schema.Boolean),
      headSpec: Arbitrary.schema(Schema.Boolean),
      otherCompiler: Arbitrary.schema(Schema.Boolean),
      otherSpec: Arbitrary.schema(Schema.Boolean),
    },
    ({
      conflictCompiler,
      conflictSpec,
      headCompiler,
      headSpec,
      otherCompiler,
      otherSpec,
    }) => {
      const allRelSpecs = [
        "specs/a.lion.json",
        "specs/b.lion.json",
        "specs/c.lion.json",
      ];
      const targetToSpec = new Map<string, string>([
        ["packages/core/src/a.ts", "specs/a.lion.json"],
        ["packages/core/src/b.ts", "specs/b.lion.json"],
        ["packages/core/src/c.ts", "specs/c.lion.json"],
      ]);
      const dependents = new Map<string, readonly string[]>([
        ["specs/a.lion.json", ["specs/c.lion.json"]],
      ]);
      const compilerFile = "packages/metrics/src/extract-ts.ts";
      const sets = {
        conflict: [
          ...(conflictCompiler ? [compilerFile] : []),
          ...(conflictSpec ? ["specs/a.lion.json"] : []),
        ],
        head: [
          "packages/metrics/src/reach.ts",
          ...(headCompiler ? [compilerFile] : []),
          ...(headSpec ? ["specs/a.lion.json"] : []),
        ],
        other: [
          "packages/history/src/cache.ts",
          ...(otherCompiler ? [compilerFile] : []),
          ...(otherSpec ? ["packages/core/src/b.ts"] : []),
        ],
      };
      const got = selectMergeSpecFiles({
        allRelSpecs,
        dependents,
        sets,
        targetToSpec,
      });

      if (conflictCompiler) {
        expect(got).toStrictEqual(allRelSpecs);
        return;
      }
      const want = new Set<string>();
      if (
        conflictSpec ||
        (otherCompiler && headSpec) ||
        (headSpec && otherSpec)
      ) {
        want.add("specs/a.lion.json");
        want.add("specs/c.lion.json");
      }
      if ((headCompiler && otherSpec) || (headSpec && otherSpec)) {
        want.add("specs/b.lion.json");
      }
      expect(got).toStrictEqual(allRelSpecs.filter((s) => want.has(s)));
    },
    { arbitrary: { runs: 64 } }
  );

  it.prop(
    "COMPILER_FILES includes compiler/verifier modules and excludes batch orchestration modules",
    {
      batchFile: Arbitrary.schema(
        Schema.Literals([
          "packages/metrics/src/extract-batch.ts",
          "packages/metrics/extract.ts",
        ])
      ),
      compilerFile: Arbitrary.schema(
        Schema.Literals([
          "specs/lion-compiler.lion.json",
          "packages/metrics/src/lion-compiler.ts",
          "packages/metrics/src/extract-ts-core.ts",
          "packages/metrics/src/extract-ts.ts",
        ])
      ),
    },
    ({ batchFile, compilerFile }) => {
      expect(COMPILER_FILES.has(compilerFile)).toBe(true);
      expect(COMPILER_FILES.has(batchFile)).toBe(false);
    }
  );

  it.prop(
    "checkCoreComplexityCeiling flags core functions above complexity 14 with an actionable lookup-table hint",
    {
      branches: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 18, minimum: 1 }))
      ),
      isCoreTarget: Schema.Boolean,
    },
    ({ branches, isCoreTarget }) => {
      const checks = Array.from(
        { length: branches },
        (_, i) => `if (x === "k${i}") return ${i};`
      ).join("\n  ");
      const code = `export const f = (x: string): number => {\n  ${checks}\n  return -1;\n};\n`;
      const target = isCoreTarget
        ? "packages/core/src/logic/sample.ts"
        : "packages/metrics/src/sample.ts";
      const errors = checkCoreComplexityCeiling(code, target);
      const cyclomatic = branches + 1;
      if (isCoreTarget && cyclomatic > 14) {
        expect(errors.length).toBe(1);
        expect(errors[0]).toContain("lookup table");
      } else {
        expect(errors).toEqual([]);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "validateSpecExpressions rejects every statement-only form in expression position, every JS reserved keyword call head, and unknown slash operators with edit-distance suggestions",
    {
      keyword: Arbitrary.schema(
        Schema.Literals(
          Object.keys(JS_RESERVED_KEYWORD_HINTS) as [string, ...string[]]
        )
      ),
      stmtHead: Arbitrary.schema(
        Schema.Literals([...STATEMENT_ONLY_FORMS] as [string, ...string[]])
      ),
      unknownOp: Arbitrary.schema(
        Schema.Literals([
          "number/modulo",
          "string/contain",
          "array/mapp",
          "boolean/notx",
        ])
      ),
    },
    ({ keyword, stmtHead, unknownOp }) => {
      const makeSpec = (body: unknown): LionModuleSpec => ({
        description: "synthetic grammar guard test",
        functions: [
          {
            body,
            export: true,
            name: "f",
            params: [["x", "number"]],
            returns: "number",
            runtimeOnly: true,
          },
        ],
        module: "test-grammar",
        target: "packages/metrics/src/tmp.ts",
        theorems: [],
        tier: "compiled-module",
      });

      const stmtErrors = validateSpecExpressions(
        makeSpec(["begin", ["define", "y", [stmtHead, "x"]], ["return", "y"]])
      );
      expect(stmtErrors.some((e) => e.includes("statement-only form"))).toBe(
        true
      );

      const kwErrors = validateSpecExpressions(
        makeSpec(["begin", [keyword, "x"], ["return", "x"]])
      );
      expect(kwErrors.some((e) => e.includes("JS reserved keyword"))).toBe(
        true
      );

      const opErrors = validateSpecExpressions(
        makeSpec(["return", [unknownOp, "x", 1]])
      );
      expect(
        opErrors.some(
          (e) =>
            e.includes("unknown Lion spec operator") &&
            e.includes("did you mean")
        )
      ).toBe(true);
      expect(SUPPORTED_SPEC_OPERATORS.includes("number/remainder")).toBe(true);
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "verifyAndExtractSpec normalizes omitted theorems on compiled-module specs without throwing TypeError",
    { n: smallInt },
    ({ n }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const specWithoutTheorems = {
          description: "compiled-module spec omitting optional theorems",
          functions: [
            {
              body: ["return", ["number/add", "x", n]],
              export: true,
              name: "shift",
              params: [["x", "number"]],
              returns: "number",
              runtimeOnly: true,
            },
          ],
          module: "test-omitted-theorems",
          target: "packages/metrics/src/tmp-omitted.ts",
          tier: "compiled-module",
        } as unknown as LionModuleSpec;
        const result = yield* verifyAndExtractSpec(
          lion,
          specWithoutTheorems,
          "specs/metrics/tmp-omitted.lion.json",
          REPOSITORY
        );
        expect(result.ok).toBe(true);
        expect(result.theorems).toEqual([]);
      }),
    { arbitrary: { runs: 8 } }
  );

  it.prop(
    "validateSpecSchema rejects unknown or misspelled keys across every spec section with hints or edit-distance suggestions",
    {
      badImportKey: Arbitrary.schema(
        Schema.Literals(["default", "namespace", "namez"])
      ),
      badFnKey: Arbitrary.schema(
        Schema.Literals(["returnType", "exported", "paramz"])
      ),
      badTheoremKey: Arbitrary.schema(
        Schema.Literals(["statement", "quantified", "gaol"])
      ),
    },
    ({ badImportKey, badFnKey, badTheoremKey }) => {
      const invalidSpec = {
        description: "schema test",
        functions: [
          {
            [badFnKey]: true,
            body: ["return", 1],
            name: "f",
            params: [],
            returns: "number",
          },
        ],
        imports: [{ [badImportKey]: "ts", from: "typescript" }],
        module: "schema-test",
        target: "packages/metrics/src/tmp-schema.ts",
        theorems: [{ [badTheoremKey]: true, name: "t" }],
        tier: "compiled-module",
      } as unknown as LionModuleSpec;

      const schemaErrors = validateSpecSchema(invalidSpec);
      expect(
        schemaErrors.some(
          (e) => e.includes("imports[0]") && e.includes(`"${badImportKey}"`)
        )
      ).toBe(true);
      expect(
        schemaErrors.some(
          (e) => e.includes("functions[0]") && e.includes(`"${badFnKey}"`)
        )
      ).toBe(true);
      expect(
        schemaErrors.some(
          (e) => e.includes("theorems[0]") && e.includes(`"${badTheoremKey}"`)
        )
      ).toBe(true);

      const exprErrors = validateSpecExpressions(invalidSpec);
      expect(exprErrors.length).toBeGreaterThanOrEqual(3);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "checkUntypedEmptyCollection and validateSpecExpressions reject untyped new Set/Map/WeakSet/WeakMap([]) while allowing generic or cast forms",
    {
      ctor: Arbitrary.schema(
        Schema.Literals(["Set", "Map", "WeakSet", "WeakMap"])
      ),
      emptyForm: Arbitrary.schema(Schema.Literals(["array/make", "quote"])),
    },
    ({ ctor, emptyForm }) => {
      const emptyArg =
        emptyForm === "array/make" ? ["array/make"] : ["quote", []];
      const badExpr = ["new", ctor, emptyArg];
      expect(checkUntypedEmptyCollection("fn f", badExpr)).toContain(
        "never-typed"
      );

      const makeSpec = (body: unknown): LionModuleSpec => ({
        description: "empty collection test",
        functions: [
          {
            body,
            export: true,
            name: "f",
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: "empty-collection-test",
        target: "packages/metrics/src/tmp-empty-coll.ts",
        theorems: [],
        tier: "compiled-module",
      });

      const badErrors = validateSpecExpressions(makeSpec(["return", badExpr]));
      expect(badErrors.some((e) => e.includes("never-typed"))).toBe(true);

      const genericCtor =
        ctor === "Map" || ctor === "WeakMap"
          ? `${ctor}<string, number>`
          : `${ctor}<string>`;
      expect(
        validateSpecExpressions(makeSpec(["return", ["new", genericCtor]]))
      ).toEqual([]);
      expect(
        validateSpecExpressions(
          makeSpec(["return", ["as", badExpr, genericCtor]])
        )
      ).toEqual([]);
    },
    { arbitrary: { runs: 30 } }
  );
});
