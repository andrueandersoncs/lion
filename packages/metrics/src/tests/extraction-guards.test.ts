import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { measureSource } from "../code.ts";
import {
  bootstrapPassed,
  needsBootstrapCompilerRefresh,
} from "../extract-bootstrap-kernel.ts";
import {
  validateEmittedTypeScript,
  validateSpecExpressions,
} from "../extract-ts.ts";
import { emitImportLine, escapeJsDoc } from "../extract-ts-barrel.ts";
import {
  emitModuleRaw as emitStage0Raw,
  type LionModuleSpec,
  type LionParamSpec,
} from "../extract-ts-core.ts";
import { HISTORY_OUTPUT_FILES } from "../generated-paths.ts";
import { emitModuleRaw as emitStage1Raw } from "../lion-compiler.ts";
import {
  MIN_TRACE_TEST_TIMEOUT_MS,
  scaledTraceTimeout,
  selectNewestMapPath,
  TRACE_TIMEOUT_SCALE,
  wrapperConfig,
} from "../reach.ts";
import {
  classifyConflicts,
  generatedPathsOf,
  shouldRetryHistoryWrite,
} from "../regen.ts";
import { JS_AND_LION_RESERVED_WORDS } from "./policy-test-helpers.ts";

const REPO_ROOT = join(import.meta.dirname, "../../../..");
const REC_FN_NAME_RE = /^[a-z][a-zA-Z]{2,8}$/;
const REC_PKG_NAME_RE = /^[a-z]{2,8}$/;
const recFnNameArb = Arbitrary.filter(
  Arbitrary.schema(Schema.String.check(Schema.isPattern(REC_FN_NAME_RE))),
  (name) => !JS_AND_LION_RESERVED_WORDS.has(name)
);
const recPkgNameArb = Arbitrary.filter(
  Arbitrary.schema(Schema.String.check(Schema.isPattern(REC_PKG_NAME_RE))),
  (name) => !JS_AND_LION_RESERVED_WORDS.has(name)
);
const INVALID_METHOD_KIND_RE = /Invalid classMethod\.kind/;

const invalidOpArb = Schema.Literals(["!==", "==", "===", "&&", "||", "!"]);
const identArb = Schema.Literals(["alpha", "beta", "gamma", "handleTx"]);

describe("extraction safety guards, bare statement roots, and enclosing closure names", () => {
  it.prop(
    "validateSpecExpressions rejects invalid operator heads while ignoring quoted data",
    { fnName: identArb, op: invalidOpArb },
    ({ fnName, op }) => {
      const badSpec: LionModuleSpec = {
        description: "test",
        functions: [
          {
            body: [op, "a", "b"],
            name: fnName,
            params: [
              ["a", "number"],
              ["b", "number"],
            ],
            returns: "boolean",
          },
        ],
        module: "test-mod",
        target: "packages/core/src/test-mod.ts",
        theorems: [],
      };
      const errs = validateSpecExpressions(badSpec);
      expect(errs.length).toBeGreaterThan(0);
      expect(errs[0]).toContain(op);

      const quotedSpec: LionModuleSpec = {
        ...badSpec,
        functions: [
          {
            body: ["quote", [op, "a", "b"]],
            name: fnName,
            params: [],
            returns: "unknown",
          },
        ],
      };
      expect(validateSpecExpressions(quotedSpec)).toEqual([]);
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "Stage 0 and Stage 1 compile bare statement-root function bodies identically to syntax-valid TypeScript",
    { fnName: identArb },
    ({ fnName }) => {
      const spec: LionModuleSpec = {
        description: "statement root test",
        functions: [
          {
            body: [
              "if",
              ["number/greaterThan", "x", 0],
              ["return", "x"],
              ["return", 0],
            ],
            name: fnName,
            params: [["x", "number"]],
            returns: "number",
            runtimeOnly: true,
          },
        ],
        module: "stmt-root",
        target: "packages/core/src/stmt-root.ts",
        theorems: [],
        tier: "compiled-module",
      };
      const s0 = emitStage0Raw(spec, "specs/stmt-root.lion.json", []);
      const s1 = emitStage1Raw(
        spec as unknown as Record<string, unknown>,
        "specs/stmt-root.lion.json",
        []
      );
      expect(s1).toBe(s0);
      expect(validateEmittedTypeScript(s1, spec.target)).toEqual([]);
      expect(
        validateEmittedTypeScript(
          "export const broken = () => !=(1, 2);",
          "x.ts"
        ).length
      ).toBeGreaterThan(0);
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "measureSource attributes nested anonymous closures to their enclosing function or method name",
    { methodName: identArb },
    ({ methodName }) => {
      const code = `
        export class Worker {
          ${methodName}(x: number) {
            return run(function* () {
              if (x > 0 && x < 10) {
                return x === 1 ? 1 : x === 2 ? 2 : 3;
              }
              return 0;
            });
          }
        }
      `;
      const metrics = measureSource("worker.ts", code);
      expect(metrics.worst.name).toBe(`${methodName} (anonymous)`);
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "validateSpecExpressions enforces call arities for sibling, rest, and fromSpec-imported functions while respecting shadowed bindings",
    {
      argCount: Schema.Int.check(Schema.isBetween({ maximum: 7, minimum: 0 })),
      optionalCount: Schema.Int.check(
        Schema.isBetween({ maximum: 2, minimum: 0 })
      ),
      requiredCount: Schema.Int.check(
        Schema.isBetween({ maximum: 3, minimum: 1 })
      ),
    },
    ({ argCount, optionalCount, requiredCount }) => {
      const params: LionParamSpec[] = [
        ...Array.from(
          { length: requiredCount },
          (_, i): LionParamSpec => [`r${i}`, "number"]
        ),
        ...Array.from(
          { length: optionalCount },
          (_, i): LionParamSpec => [`o${i}?`, "number"]
        ),
      ];
      const args = Array.from({ length: argCount }, (_, i) => i);
      const siblingSpec: LionModuleSpec = {
        description: "arity test",
        functions: [
          {
            body: 0,
            name: "callee",
            params,
            returns: "number",
          },
          {
            body: ["callee", ...args],
            name: "caller",
            params: [],
            returns: "number",
          },
          {
            body: ["lambda", ["callee"], ["callee", ...args]],
            name: "shadowedCaller",
            params: [],
            returns: "unknown",
          },
        ],
        module: "arity-test",
        target: "packages/core/src/arity-test.ts",
        theorems: [],
      };
      const errs = validateSpecExpressions(siblingSpec);
      const valid =
        argCount >= requiredCount && argCount <= requiredCount + optionalCount;
      expect(errs.length === 0).toBe(valid);
      for (const e of errs) {
        expect(e).toContain("function caller");
        expect(e).not.toContain("shadowedCaller");
      }

      const restSpec: LionModuleSpec = {
        description: "rest arity test",
        functions: [
          {
            body: 0,
            name: "variadic",
            params: [
              ...Array.from(
                { length: requiredCount },
                (_, i): LionParamSpec => [`r${i}`, "number"]
              ),
              ["...rest", "number[]"],
            ],
            returns: "number",
          },
          {
            body: ["variadic", ...args],
            name: "caller",
            params: [],
            returns: "number",
          },
        ],
        module: "rest-arity-test",
        target: "packages/core/src/rest-arity-test.ts",
        theorems: [],
      };
      expect(validateSpecExpressions(restSpec).length === 0).toBe(
        argCount >= requiredCount
      );

      // Imported fromSpec function: `entryInRange` in specs/journal-kernel.lion.json requires 3 arguments
      // (revision, afterRevision, upToRevision).
      const importedSpec: LionModuleSpec = {
        description: "imported arity test",
        functions: [
          {
            body: ["entryInRange", ...args],
            name: "checkRange",
            params: [],
            returns: "boolean",
          },
        ],
        imports: [
          {
            from: "@/logic/journal-kernel",
            fromSpec: "specs/journal-kernel.lion.json",
            names: ["entryInRange"],
          },
        ],
        module: "imported-arity-test",
        target: "packages/core/src/imported-arity-test.ts",
        theorems: [],
      };
      const impErrs = validateSpecExpressions(importedSpec, REPO_ROOT);
      expect(impErrs.length === 0).toBe(argCount === 3);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "validateEmittedTypeScript rejects strict-mode yield* or await inside non-generator/non-async closures while accepting valid generators",
    { fnName: identArb },
    ({ fnName }) => {
      const badYieldInIife = `
        import { Effect } from "effect";
        export const ${fnName} = () => Effect.gen(function* () {
          (() => {
            const x = yield* Effect.succeed(1);
            return x;
          })();
          return 0;
        });
      `;
      const badYieldDiags = validateEmittedTypeScript(
        badYieldInIife,
        `${fnName}.ts`
      );
      expect(badYieldDiags.length).toBeGreaterThan(0);

      const badAwaitInSync = `
        export const ${fnName} = (p: Promise<number>) => {
          return await p;
        };
      `;
      expect(
        validateEmittedTypeScript(badAwaitInSync, `${fnName}.ts`).length
      ).toBeGreaterThan(0);

      const validGen = `
        import { Effect } from "effect";
        export const ${fnName} = () => Effect.gen(function* () {
          const x = yield* Effect.succeed(1);
          return x;
        });
      `;
      expect(validateEmittedTypeScript(validGen, `${fnName}.ts`)).toEqual([]);
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "validateSpecExpressions rejects unshadowed bare JS global heads while allowing ts/call, new, quotes, and local shadowing",
    {
      fnName: identArb,
      globalName: Schema.Literals([
        "Symbol",
        "Date",
        "Map",
        "Set",
        "Math",
        "JSON",
        "RegExp",
        "Error",
        "Promise",
        "BigInt",
        "Number",
        "String",
        "Object",
        "Array",
      ]),
    },
    ({ fnName, globalName }) => {
      const bareSpec: LionModuleSpec = {
        description: "bare global test",
        functions: [
          {
            body: [globalName, "x"],
            name: fnName,
            params: [["x", "string"]],
            returns: "unknown",
          },
        ],
        module: "bare-global",
        target: "packages/core/src/bare-global.ts",
        theorems: [],
      };
      const errs = validateSpecExpressions(bareSpec);
      expect(errs.length).toBeGreaterThan(0);
      expect(errs[0]).toContain("bare JS global");
      expect(errs[0]).toContain(globalName);

      // Wrapped in ts/call + global is allowed
      const wrappedSpec: LionModuleSpec = {
        ...bareSpec,
        functions: [
          {
            body: ["ts/call", ["global", globalName], "x"],
            name: fnName,
            params: [["x", "string"]],
            returns: "unknown",
          },
        ],
      };
      expect(validateSpecExpressions(wrappedSpec)).toEqual([]);

      // Shadowed by a parameter is allowed
      const shadowedSpec: LionModuleSpec = {
        ...bareSpec,
        functions: [
          {
            body: [globalName, "x"],
            name: fnName,
            params: [
              [globalName, "(v: string) => unknown"],
              ["x", "string"],
            ],
            returns: "unknown",
          },
        ],
      };
      expect(validateSpecExpressions(shadowedSpec)).toEqual([]);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "classifyConflicts partitions spec-generated, doc, and history files cleanly from handwritten sources",
    {
      genPick: Schema.Literals([
        "packages/core/src/logic/calm-kernel.ts",
        "packages/core/src/logic/journal-kernel.ts",
        "docs/docs.html",
        "docs/artifacts/company-brain.html",
        "guidelines/recording-changes.md",
        "CHANGELOG.md",
        "DECISIONS.md",
      ]),
      handPick: Schema.Literals([
        "specs/journal-kernel.lion.json",
        "docs-model/pages/reference/logic-forms.json",
        "packages/core/src/logic/tests/datomic.test.ts",
        "packages/metrics/src/message-rules.json",
        "research/README.md",
      ]),
    },
    ({ genPick, handPick }) => {
      const targets = generatedPathsOf(REPO_ROOT);
      const result = classifyConflicts([genPick, handPick], targets);
      expect(result.generated).toEqual([genPick]);
      expect(result.handwritten).toEqual([handPick]);
      expect(result.generated.length + result.handwritten.length).toBe(2);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "selectNewestMapPath picks the newer reach map and flags shared sync only when local is strictly newer or shared is absent",
    {
      localMtime: Schema.Int.check(
        Schema.isBetween({ minimum: 0, maximum: 5000 })
      ),
      sharedMtime: Schema.Int.check(
        Schema.isBetween({ minimum: 0, maximum: 5000 })
      ),
    },
    ({ localMtime, sharedMtime }) => {
      expect(selectNewestMapPath(undefined, undefined)).toBeUndefined();

      const onlyLocal = selectNewestMapPath(
        { mtimeMs: localMtime, path: "/local/map.json" },
        undefined
      );
      expect(onlyLocal).toEqual({
        path: "/local/map.json",
        syncToShared: true,
      });

      const onlyShared = selectNewestMapPath(undefined, {
        mtimeMs: sharedMtime,
        path: "/shared/lion-reach-map.json",
      });
      expect(onlyShared).toEqual({
        path: "/shared/lion-reach-map.json",
        syncToShared: false,
      });

      const both = selectNewestMapPath(
        { mtimeMs: localMtime, path: "/local/map.json" },
        { mtimeMs: sharedMtime, path: "/shared/lion-reach-map.json" }
      );
      if (localMtime > sharedMtime) {
        expect(both).toEqual({ path: "/local/map.json", syncToShared: true });
      } else {
        expect(both).toEqual({
          path: "/shared/lion-reach-map.json",
          syncToShared: false,
        });
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "scaledTraceTimeout preserves monotonic scaling with the minimum trace floor and wrapperConfig wires scaled timeouts",
    {
      baseMs: Schema.Int.check(
        Schema.isBetween({ minimum: 0, maximum: 300_000 })
      ),
      scale: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 })),
    },
    ({ baseMs, scale }) => {
      const scaled = scaledTraceTimeout(baseMs, scale);
      expect(scaled).toBeGreaterThanOrEqual(MIN_TRACE_TEST_TIMEOUT_MS);
      expect(scaled).toBeGreaterThanOrEqual(baseMs * scale);
      expect(scaledTraceTimeout(baseMs, scale + 1)).toBeGreaterThanOrEqual(
        scaled
      );
      const cfg = wrapperConfig(join(REPO_ROOT, "packages/metrics"), scale);
      expect(cfg).toContain("testTimeout:");
      expect(cfg).toContain("hookTimeout:");
      expect(cfg).toContain(String(MIN_TRACE_TEST_TIMEOUT_MS));
      expect(TRACE_TIMEOUT_SCALE).toBeGreaterThanOrEqual(2);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "shouldRetryHistoryWrite retries only when history write fails AND mutates at least one generated history output",
    {
      changedIdx: Schema.Int.check(
        Schema.isBetween({ minimum: 0, maximum: 2 })
      ),
      exitCode: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
      seed: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999 })),
    },
    ({ changedIdx, exitCode, seed }) => {
      const base = new Map<string, string>(
        HISTORY_OUTPUT_FILES.map((file, i) => [file, `h-${seed}-${i}`])
      );
      const same = new Map(base);
      // Unchanged outputs never trigger a convergence retry, regardless of exit code
      expect(shouldRetryHistoryWrite(base, same, exitCode)).toBe(false);

      const mutated = new Map(base);
      const target = HISTORY_OUTPUT_FILES[changedIdx] as string;
      mutated.set(target, `h-${seed}-changed`);
      // Changed outputs trigger retry iff the first pass exited non-zero
      expect(shouldRetryHistoryWrite(base, mutated, exitCode)).toBe(
        exitCode !== 0
      );
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "validateSpecExpressions rejects raw literal-headed arrays, generic call heads, and bare unary minus with actionable replacement hints",
    {
      fnName: identArb,
      headLit: Schema.Union([
        Schema.Literals([0, 3, true, false]),
        Schema.Null,
      ]),
      typeArg: Schema.Literals(["ProllyNode", "Record<string, unknown>", "T"]),
    },
    ({ fnName, headLit, typeArg }) => {
      const makeSpec = (body: unknown): LionModuleSpec => ({
        description: "spec syntax trap test",
        functions: [
          {
            body,
            name: fnName,
            params: [["x", "number"]],
            returns: "unknown",
          },
        ],
        module: "trap-mod",
        target: "packages/core/src/trap-mod.ts",
        theorems: [],
      });

      const rawArrErrs = validateSpecExpressions(makeSpec([headLit, 4]));
      expect(rawArrErrs.length).toBeGreaterThan(0);
      expect(rawArrErrs[0]).toContain("array/make");

      const genericHeadErrs = validateSpecExpressions(
        makeSpec([`readObj<${typeArg}>`, "x"])
      );
      expect(genericHeadErrs.length).toBeGreaterThan(0);
      expect(genericHeadErrs[0]).toContain(
        `"ts/call-t", "readObj", "${typeArg}"`
      );

      const unaryMinusErrs = validateSpecExpressions(makeSpec(["-", "x"]));
      expect(unaryMinusErrs.length).toBeGreaterThan(0);
      expect(unaryMinusErrs[0]).toContain("number/subtract");

      expect(
        validateSpecExpressions(makeSpec(["array/make", headLit, 4]))
      ).toEqual([]);
      expect(
        validateSpecExpressions({
          ...makeSpec(["ts/call-t", "readObj", typeArg, "x"]),
          imports: [{ from: "./io.ts", names: ["readObj"] }],
        })
      ).toEqual([]);
      expect(
        validateSpecExpressions(makeSpec(["number/subtract", 0, "x"]))
      ).toEqual([]);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "validateSpecExpressions rejects array/spread and expression-position begin containing return/break/continue while allowing statement-position begin and block",
    {
      flow: Schema.Literals(["return", "break", "continue"]),
      fnName: identArb,
      loopKind: Schema.Literals(["for-of", "while"]),
    },
    ({ flow, fnName, loopKind }) => {
      const makeSpec = (body: unknown): LionModuleSpec => ({
        description: "array/spread and begin control-flow guard test",
        functions: [
          {
            body,
            name: fnName,
            params: [["xs", "readonly number[]"]],
            returns: "unknown",
          },
        ],
        module: "begin-guard-mod",
        target: "packages/core/src/begin-guard-mod.ts",
        theorems: [],
      });

      const spreadErrs = validateSpecExpressions(
        makeSpec(["array/spread", ["spread", "xs"]])
      );
      expect(spreadErrs.length).toBeGreaterThan(0);
      expect(spreadErrs[0]).toContain("array/make");
      expect(
        validateSpecExpressions(makeSpec(["array/make", ["spread", "xs"]]))
      ).toEqual([]);

      const flowStmt = flow === "return" ? ["return", "x"] : [flow];
      const badExprBegin = [
        "begin",
        ["define", "res", ["begin", ["define", "x", 1], flowStmt]],
        ["return", "res"],
      ];
      const badErrs = validateSpecExpressions(makeSpec(badExprBegin));
      expect(badErrs.length).toBeGreaterThan(0);
      expect(badErrs[0]).toContain("compiles as an IIFE");
      expect(badErrs[0]).toContain(flow);

      const goodBeginLoop =
        loopKind === "for-of"
          ? ["for-of", "x", "xs", ["begin", ["define", "y", "x"], flowStmt]]
          : ["while", true, ["begin", ["define", "x", 1], flowStmt]];
      expect(
        validateSpecExpressions(makeSpec(["begin", goodBeginLoop]))
      ).toEqual([]);

      const goodBlockLoop =
        loopKind === "for-of"
          ? ["for-of", "x", "xs", ["block", ["define", "y", "x"], flowStmt]]
          : ["while", true, ["block", ["define", "x", 1], flowStmt]];
      expect(
        validateSpecExpressions(makeSpec(["begin", goodBlockLoop]))
      ).toEqual([]);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "Stage-0 and Stage-1 escape */ globs in JSDoc comments and pre-bind self-recursive define lambdas identically",
    {
      fnName: recFnNameArb,
      pkg: recPkgNameArb,
    },
    ({ fnName, pkg }) => {
      const glob = `packages/${pkg}/**/*.ts`;
      const spec: LionModuleSpec = {
        constants: [
          {
            doc: `Tracks ${glob} files`,
            name: "GLOB_TAG",
            runtimeOnly: true,
            value: ["quote", pkg],
          },
        ],
        description: `Scans ${glob} modules safely.`,
        functions: [
          {
            body: [
              "begin",
              [
                "define",
                fnName,
                [
                  "lambda",
                  [["n", "number"]],
                  [
                    "cond",
                    [["number/lessThanOrEqualTo", "n", 0], 0],
                    ["else", [fnName, ["number/subtract", "n", 1]]],
                  ],
                ],
              ],
              ["return", [fnName, "start"]],
            ],
            doc: `Recursively walks ${glob} down from start.`,
            name: "runCountdown",
            params: [["start", "number"]],
            returns: "number",
            runtimeOnly: true,
          },
        ],
        module: `jsdoc-rec-${pkg}`,
        target: `packages/${pkg}/src/jsdoc-rec.ts`,
        theorems: [],
      };
      const thms = [
        {
          kind: "prove" as const,
          name: `handles ${glob} safely`,
          proofValid: true,
          proved: true,
        },
      ];
      const out0 = emitStage0Raw(
        spec,
        `specs/${pkg}/jsdoc-rec.lion.json`,
        thms
      );
      const out1 = emitStage1Raw(
        spec as unknown as Record<string, unknown>,
        `specs/${pkg}/jsdoc-rec.lion.json`,
        thms
      );
      expect(out1).toBe(out0);
      expect(validateEmittedTypeScript(out0, spec.target)).toEqual([]);
      expect(out0).toContain(`packages/${pkg}/**\\/*.ts`);
      expect(out0).toContain(`${fnName}((n - 1))`);
      expect(out0).not.toContain(`"${fnName}"`);

      // Also verify self-reference in argument position (e.g. callback passed to another fn)
      const cbSpec: LionModuleSpec = {
        ...spec,
        functions: [
          {
            body: [
              "begin",
              [
                "define",
                fnName,
                ["lambda", [["x", "number"]], ["array/make", "x", fnName]],
              ],
              ["return", [fnName, 1]],
            ],
            name: "runCallback",
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      const cb0 = emitStage0Raw(cbSpec, `specs/${pkg}/cb.lion.json`, []);
      const cb1 = emitStage1Raw(
        cbSpec as unknown as Record<string, unknown>,
        `specs/${pkg}/cb.lion.json`,
        []
      );
      expect(cb1).toBe(cb0);
      expect(validateEmittedTypeScript(cb0, cbSpec.target)).toEqual([]);
      expect(cb0).toContain(`[x, ${fnName}]`);
      expect(cb0).not.toContain(`"${fnName}"`);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "extract-bootstrap-kernel never refreshes under --check, refreshes stale Stage-1 in write mode, and requires fixed-point + Stage-0 parity",
    {
      allMatchStage0: Schema.Boolean,
      checkOnly: Schema.Boolean,
      onDiskMatches: Schema.Boolean,
      selfFixedPoint: Schema.Boolean,
      specCount: Schema.Int.check(
        Schema.isBetween({ maximum: 500, minimum: 0 })
      ),
    },
    ({
      allMatchStage0,
      checkOnly,
      onDiskMatches,
      selfFixedPoint,
      specCount,
    }) => {
      expect(needsBootstrapCompilerRefresh(onDiskMatches, true)).toBe(false);
      expect(needsBootstrapCompilerRefresh(onDiskMatches, checkOnly)).toBe(
        !(onDiskMatches || checkOnly)
      );
      expect(bootstrapPassed(selfFixedPoint, allMatchStage0, specCount)).toBe(
        selfFixedPoint && allMatchStage0 && specCount > 0
      );
      expect(escapeJsDoc("a/*/b*/c")).toBe("a/*\\/b*\\/c");
      expect(
        emitImportLine({ from: "./x.ts", names: ["z", "a"], typeNames: ["B"] })
      ).toBe('import { a, type B, z } from "./x.ts";');
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "an import that names nothing is a side-effect import, the same from Stage 0 and Stage 1, so bundlers keep it (they drop `import {  } from`)",
    {
      file: identArb,
      ext: Schema.Literals([".css", ".ts", ""]),
      named: Schema.Boolean,
    },
    ({ file, ext, named }) => {
      const from = `./${file}${ext}`;
      const imp = named ? { from, names: [file] } : { from };
      const spec: LionModuleSpec = {
        description: "Side-effect imports.",
        functions: [],
        imports: [imp],
        module: "side-effects",
        target: "packages/ui/src/side-effects.ts",
        tier: "compiled-module",
        theorems: [],
      };
      const out0 = emitStage0Raw(spec, "specs/ui/side-effects.lion.json", []);
      const out1 = emitStage1Raw(
        spec as unknown as Record<string, unknown>,
        "specs/ui/side-effects.lion.json",
        []
      );
      expect(out1).toBe(out0);
      const line = named
        ? `import { ${file} } from ${JSON.stringify(from)};`
        : `import ${JSON.stringify(from)};`;
      expect(emitImportLine(imp)).toBe(line);
      expect(out0).toContain(line);
      expect(out0).not.toContain("import {  }");
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "validateSpecExpressions rejects invalid enum values across all LionModuleSpec enum fields and both Stage 0 and Stage 1 fail closed on invalid classMethod.kind",
    {
      badKind: Schema.Literals([
        "getter",
        "setter",
        "ctor",
        "static",
        "invalidKind",
      ]),
      badMode: Schema.Literals(["float", "decimal", "int"]),
      badRegistryKind: Schema.Literals(["list", "map", "object"]),
      badTheoremKind: Schema.Literals(["lemma", "proof", "check"]),
      badTier: Schema.Literals(["kernel", "module", "host"]),
      methodName: identArb,
    },
    ({
      badKind,
      badMode,
      badRegistryKind,
      badTheoremKind,
      badTier,
      methodName,
    }) => {
      const badSpec = {
        barrel: {
          registries: [{ kind: badRegistryKind, name: "REG" }],
        },
        classes: [
          {
            methods: [
              {
                body: ["return", 1],
                kind: badKind,
                name: methodName,
                params: [],
                returns: "number",
              },
            ],
            name: "Box",
          },
        ],
        constants: [{ name: "C", numericMode: badMode, value: 1 }],
        description: "enum test",
        functions: [
          {
            body: 1,
            name: "f",
            numericMode: badMode,
            params: [],
            returns: "number",
          },
        ],
        module: "enum-test",
        numericMode: badMode,
        target: "packages/ui/src/enum-test.ts",
        theorems: [{ goal: true, kind: badTheoremKind, name: "t" }],
        tier: badTier,
      } as unknown as LionModuleSpec;

      const errs = validateSpecExpressions(badSpec);
      expect(errs.some((e) => e.includes("classMethod.kind"))).toBe(true);
      expect(errs.some((e) => e.includes("module.tier"))).toBe(true);
      expect(errs.some((e) => e.includes("module.numericMode"))).toBe(true);
      expect(errs.some((e) => e.includes("constant.numericMode"))).toBe(true);
      expect(errs.some((e) => e.includes("function.numericMode"))).toBe(true);
      expect(errs.some((e) => e.includes("theorem.kind"))).toBe(true);
      expect(errs.some((e) => e.includes("barrelRegistry.kind"))).toBe(true);
      for (const e of errs) {
        expect(e).not.toContain("undefined");
        expect(
          e.includes("(did you mean ") ||
            e.includes("(allowed: ") ||
            e.includes("(use ")
        ).toBe(true);
      }
      if (badKind === "getter") {
        expect(
          errs.some((e) => e.includes('use "get" instead of "getter"'))
        ).toBe(true);
      }
      if (badKind === "invalidKind") {
        expect(
          errs.some(
            (e) =>
              e.includes("classMethod.kind") &&
              e.includes("(allowed: constructor, get, method, set)")
          )
        ).toBe(true);
      }
      const typoSpec = {
        ...badSpec,
        tier: "verifed-kernel",
      } as unknown as LionModuleSpec;
      const typoErrs = validateSpecExpressions(typoSpec);
      expect(
        typoErrs.some(
          (e) =>
            e.includes("module.tier") &&
            e.includes('(did you mean "verified-kernel"?)')
        )
      ).toBe(true);

      const methodSpec = {
        classes: [
          {
            methods: [
              {
                body: ["return", 1],
                kind: badKind,
                name: methodName,
                params: [],
                returns: "number",
              },
            ],
            name: "Box",
          },
        ],
        description: "bad method kind",
        functions: [],
        module: "bad-method-kind",
        target: "packages/ui/src/bad-method-kind.ts",
        theorems: [],
        tier: "compiled-module",
      } as unknown as LionModuleSpec;
      expect(() =>
        emitStage0Raw(methodSpec, "specs/ui/bad-method-kind.lion.json", [])
      ).toThrow(INVALID_METHOD_KIND_RE);
      expect(() =>
        emitStage1Raw(
          methodSpec as unknown as Record<string, unknown>,
          "specs/ui/bad-method-kind.lion.json",
          []
        )
      ).toThrow(INVALID_METHOD_KIND_RE);

      const goodSpec: LionModuleSpec = {
        classes: [
          {
            methods: [
              {
                body: 1,
                kind: "get",
                modifiers: "static",
                name: methodName,
                params: [],
                returns: "number",
              },
            ],
            name: "Box",
          },
        ],
        description: "good getter",
        functions: [],
        module: "good-getter",
        target: "packages/ui/src/good-getter.ts",
        theorems: [],
        tier: "compiled-module",
      };
      expect(validateSpecExpressions(goodSpec)).toEqual([]);
      const g0 = emitStage0Raw(goodSpec, "specs/ui/good-getter.lion.json", []);
      const g1 = emitStage1Raw(
        goodSpec as unknown as Record<string, unknown>,
        "specs/ui/good-getter.lion.json",
        []
      );
      expect(g1).toBe(g0);
      expect(g0).toContain(`static get ${methodName}(): number`);
    },
    { arbitrary: { runs: 25 } }
  );
});
