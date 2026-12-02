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
} from "../extract-ts-core.ts";
import { emitModuleRaw as emitStage1Raw } from "../lion-compiler.ts";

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
});
