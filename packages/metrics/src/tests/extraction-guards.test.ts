import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { measureSource } from "../code.ts";
import {
  validateEmittedTypeScript,
  validateSpecExpressions,
} from "../extract-ts.ts";
import {
  emitModuleRaw as emitStage0Raw,
  type LionModuleSpec,
  type LionParamSpec,
} from "../extract-ts-core.ts";
import { emitModuleRaw as emitStage1Raw } from "../lion-compiler.ts";

const REPO_ROOT = join(import.meta.dirname, "../../../..");

const invalidOpArb = Schema.Literals([
  "!=",
  "!==",
  "==",
  "===",
  "&&",
  "||",
  "!",
]);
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

      // Imported fromSpec function: `isForm` in specs/terms.lion.json accepts 2..5 arguments
      // (value + 1 required form name + up to 3 optional form names).
      const importedSpec: LionModuleSpec = {
        description: "imported arity test",
        functions: [
          {
            body: ["isForm", ...args],
            name: "checkForm",
            params: [],
            returns: "boolean",
          },
        ],
        imports: [
          {
            from: "@/logic/terms",
            fromSpec: "specs/terms.lion.json",
            names: ["isForm"],
          },
        ],
        module: "imported-arity-test",
        target: "packages/core/src/imported-arity-test.ts",
        theorems: [],
      };
      const impErrs = validateSpecExpressions(importedSpec, REPO_ROOT);
      expect(impErrs.length === 0).toBe(argCount >= 2 && argCount <= 5);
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
});
