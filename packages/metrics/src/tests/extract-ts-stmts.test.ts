/**
 * Property-based tests for the Stage-0 statement/block-body emitter module
 * (`packages/metrics/src/extract-ts-stmts.ts`) and its Stage-0/Stage-1 parity.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  type CompileEnv,
  compileExpr,
  emitModuleRaw as emitStage0Raw,
  type LionModuleSpec,
} from "../extract-ts-core.ts";
import { createStmtEmitter, wrapRecv } from "../extract-ts-stmts.ts";
import { emitModuleRaw as emitStage1Raw } from "../lion-compiler.ts";

const IDENT_RE = /^[a-z][a-zA-Z0-9]{1,8}$/;
const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(IDENT_RE))
);
const smallIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
);

const baseEnv = (
  locals: readonly string[],
  returnType?: string
): CompileEnv => ({
  imported: new Set(),
  locals: new Set(locals),
  nullAsUndefined: false,
  numericMode: "number",
  paramTypes: Object.fromEntries(locals.map((name) => [name, "number"])),
  ...(returnType === undefined ? {} : { returnType }),
  siblings: new Set(),
});

const stmtEmitter = createStmtEmitter((expr, env) => compileExpr(expr, env));

describe("extract-ts-stmts Stage-0 helper module", () => {
  it.prop(
    "wrapRecv preserves simple receiver chains and parenthesizes compound expressions",
    {
      field: identArb,
      name: identArb,
      rhs: smallIntArb,
    },
    ({ field, name, rhs }) => {
      expect(wrapRecv(name)).toBe(name);
      expect(wrapRecv(`${name}.${field}`)).toBe(`${name}.${field}`);
      expect(wrapRecv(`${name}?.${field}`)).toBe(`${name}?.${field}`);
      expect(wrapRecv(`${name} + ${rhs}`)).toBe(`(${name} + ${rhs})`);
      expect(wrapRecv(`fn(${name})`)).toBe(`(fn(${name}))`);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "createStmtEmitter compiles bindings, compound assignments, control flow, and tail-call updates deterministically",
    {
      acc: identArb,
      limit: smallIntArb,
      step: smallIntArb,
      varName: identArb,
    },
    ({ acc, limit, step, varName }) => {
      if (acc === varName) {
        return;
      }
      const env = baseEnv([acc, varName], "number");

      const blockTs = stmtEmitter.emitBlockBody(
        [
          ["let", "total", acc, "number"],
          [
            "for-range",
            "i",
            0,
            limit,
            ["set!", "total", ["number/add", "total", step]],
          ],
          ["if", ["number/greaterThan", "total", limit], ["return", "total"]],
          "total",
        ],
        env,
        "  "
      );
      expect(blockTs).toContain(`  let total: number = ${acc};`);
      expect(blockTs).toContain(
        `  for (let i = 0; i < ${limit}; i += 1) {\n    total += ${step};\n  }`
      );
      expect(blockTs).toContain(
        `  if (total > ${limit}) {\n    return total;\n  }`
      );
      expect(blockTs).toContain("  return total;");

      const tailTs = stmtEmitter.emitStatementReturn(
        ["loop", ["number/add", varName, step], acc],
        env,
        "    ",
        { name: "loop", params: [varName, acc] }
      );
      expect(tailTs).toBe(`    ${varName} += ${step};\n    continue;`);

      const condTs = stmtEmitter.emitCondStatements(
        [
          [["not", ["value/equals?", varName, 0]], false],
          [["not", ["value/equals?", acc, 0]], false],
          ["else", true],
        ],
        env,
        "  "
      );
      expect(condTs).toContain(
        `  if ((${varName} !== 0) || (${acc} !== 0)) {\n    return false;\n  }`
      );
      expect(condTs).toContain("  return true;");
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "Stage-0 (extract-ts-core + extract-ts-stmts) matches Stage-1 (lion-compiler) byte-for-byte on statement-heavy specs",
    {
      fnName: identArb,
      limit: smallIntArb,
      param: identArb,
    },
    ({ fnName, limit, param }) => {
      if (fnName === param || fnName === "acc" || param === "acc") {
        return;
      }
      const spec: LionModuleSpec = {
        description: "Statement parity test module",
        functions: [
          {
            body: [
              "begin",
              ["let", "acc", 0, "number"],
              [
                "for-range",
                "idx",
                0,
                param,
                [
                  "if",
                  ["number/greaterThan", "idx", limit],
                  ["break"],
                  ["set!", "acc", ["number/add", "acc", "idx"]],
                ],
              ],
              [
                "switch",
                "acc",
                ["case", [0], ["return", 1]],
                ["default", ["return", "acc"]],
              ],
            ],
            name: fnName,
            params: [[param, "number"]],
            returns: "number",
          },
        ],
        module: `test-stmts-${fnName}`,
        target: `packages/metrics/src/${fnName}.ts`,
        theorems: [],
        tier: "compiled-module",
      };
      const stage0 = emitStage0Raw(
        spec,
        `specs/metrics/${fnName}.lion.json`,
        []
      );
      const stage1 = emitStage1Raw(
        spec as unknown as Record<string, unknown>,
        `specs/metrics/${fnName}.lion.json`,
        []
      );
      expect(stage0).toBe(stage1);
    },
    { arbitrary: { runs: 25 } }
  );
});
