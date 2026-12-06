import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { validateSpecAst } from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const OPTIONS = { arbitrary: { runs: 40 } };

describe("validateSpecAst top-level spec.statements grammar checks", () => {
  it.prop(
    "walks top-level spec.statements for operator, bare-global, bare-nullish, dotted-local, const-reassignment, and arity checks",
    {
      badOp: Arbitrary.schema(
        Schema.Literals([
          "+",
          "===",
          "&&",
          "||",
          "array/len",
          "string/append",
        ] as const)
      ),
      fieldName: safeIdentArb,
      fnName: safeIdentArb,
      globalName: Arbitrary.schema(
        Schema.Literals([
          "Array",
          "Buffer",
          "JSON",
          "Math",
          "Object",
          "Promise",
        ] as const)
      ),
      initVal: int(-50, 50),
      localName: safeIdentArb,
      modSlug: safeIdentArb,
      nextVal: int(-50, 50),
    },
    ({
      badOp,
      fieldName,
      fnName: rawFnName,
      globalName,
      initVal,
      localName: rawLocalName,
      modSlug,
      nextVal,
    }) => {
      const fnName = `fn_${rawFnName}`;
      const localName = `loc_${rawLocalName}`;
      const badSpec = {
        constants: [
          {
            export: true,
            name: "TOP_CONST",
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
        ],
        description: "script spec with invalid top-level statements",
        functions: [
          {
            body: ["return", "a"],
            export: true,
            name: fnName,
            params: [
              ["a", "unknown"],
              ["b", "unknown"],
            ],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: `top-stmts-bad-${modSlug}`,
        statements: [
          ["stmt", [badOp, initVal, nextVal]],
          ["stmt", [".call", globalName, fieldName]],
          ["define", localName, "undefined"],
          ["set!", localName, nextVal],
          ["set!", "TOP_CONST", nextVal],
          ["stmt", [fnName, `${localName}.${fieldName}`]],
          ["stmt", ["??", "TOP_CONST", "null"]],
        ],
        target: `packages/metrics/src/top-stmts-bad-${modSlug}.ts`,
        theorems: [],
        tier: "compiled-module",
      } as unknown as LionModuleSpec;

      const arities = new Map<string, readonly [number, number]>([
        [fnName, [2, 2]],
      ]);
      const errs = validateSpecAst(badSpec, arities);

      expect(
        errs.some(
          (e) =>
            e.startsWith("statements[0]:") &&
            e.includes(`invalid Lion spec operator "${badOp}"`)
        )
      ).toBe(true);
      expect(
        errs.some(
          (e) =>
            e.startsWith("statements[1]:") &&
            e.includes(`bare global "${globalName}" in ".call"`)
        )
      ).toBe(true);
      expect(
        errs.some(
          (e) =>
            e.startsWith("statements[2]:") &&
            e.includes('bare string "undefined"')
        )
      ).toBe(true);
      expect(
        errs.some(
          (e) =>
            e.startsWith("statements[3]:") &&
            e.includes(`cannot reassign immutable const "${localName}"`)
        )
      ).toBe(true);
      expect(
        errs.some(
          (e) =>
            e.startsWith("statements[4]:") &&
            e.includes('cannot reassign immutable const "TOP_CONST"')
        )
      ).toBe(true);
      expect(
        errs.some(
          (e) =>
            e.startsWith("statements[5]:") &&
            e.includes(`call to "${fnName}" passes 1 argument(s)`)
        )
      ).toBe(true);
      expect(
        errs.some(
          (e) =>
            e.startsWith("statements[5]:") &&
            e.includes(`bare dotted string "${localName}.${fieldName}"`)
        )
      ).toBe(true);
      expect(
        errs.some(
          (e) =>
            e.startsWith("statements[6]:") && e.includes('bare string "null"')
        )
      ).toBe(true);

      // Valid script spec using canonical operators, wrapped globals, explicit nullish forms,
      // mutable let / let-decl + set!, and a local shadowing a global passes with zero errors.
      const okSpec = {
        constants: [
          {
            export: true,
            name: "TOP_CONST",
            runtimeOnly: true,
            type: "number",
            value: initVal,
          },
        ],
        description: "script spec with valid top-level statements",
        functions: [
          {
            body: ["return", "a"],
            export: true,
            name: fnName,
            params: [
              ["a", "unknown"],
              ["b", "unknown"],
            ],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: `top-stmts-ok-${modSlug}`,
        statements: [
          ["let", localName, ["number/add", initVal, nextVal]],
          ["set!", localName, ["??", "TOP_CONST", ["null"]]],
          ["let-decl", "TOP_CONST", "number"],
          ["set!", "TOP_CONST", nextVal],
          ["define", "missingVal", ["undefined"]],
          ["stmt", [".call", ["global", globalName], fieldName, "missingVal"]],
          ["define", globalName, { [fieldName]: "TOP_CONST" }],
          ["stmt", [fnName, [".", globalName, fieldName], localName]],
        ],
        target: `packages/metrics/src/top-stmts-ok-${modSlug}.ts`,
        theorems: [],
        tier: "compiled-module",
      } as unknown as LionModuleSpec;

      expect(validateSpecAst(okSpec, arities)).toEqual([]);
    },
    OPTIONS
  );
});
