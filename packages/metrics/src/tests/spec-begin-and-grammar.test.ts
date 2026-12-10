/**
 * Property-based tests verifying whole-class spec compiler unification and
 * grammar diagnostics:
 * 1. Statement-position `begin` compiles identically across Stage-0 and Stage-1
 *    without IIFE wrappers, preserving `return`/`break`/`continue` semantics.
 * 2. Expression-position `begin` containing `return`/`break`/`continue` is
 *    rejected with an actionable IIFE diagnostic.
 * 3. Dynamic `global/*`, unknown hyphenated non-JS heads, `ts/*` aliases, and
 *    unquoted constant array literals fail fast before TypeScript emission.
 * 4. `formatSpecFormsReference` and `scaffoldVerifiedKernel` stay in sync with
 *    canonical Stage-0 operator tables.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  formatSpecFormsReference,
  scaffoldVerifiedKernel,
} from "../../extract.ts";
import { validateSpecExpressions } from "../extract-ts.ts";
import {
  emitModuleRaw as emitStage0Raw,
  type LionModuleSpec,
  STATEMENT_ONLY_FORMS,
  SUPPORTED_SPEC_OPERATORS,
} from "../extract-ts-core.ts";
import { emitModuleRaw as emitStage1Raw } from "../lion-compiler.ts";
import { SKIP_SPEC_HEADS } from "../spec-grammar-helpers.ts";
import {
  BARE_GLOBAL_HINTS,
  CONSTANT_BUILTIN_HEADS,
  EXTRA_SLASH_OPERATORS,
  HYPHENATED_SPEC_HEADS,
  INVALID_OPERATOR_HINTS,
  JS_RESERVED_KEYWORD_HINTS,
  SPECIAL_WALKER_HEADS,
  VALID_SYMBOLIC_SPEC_HEADS,
} from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const identArb = safeIdentArb;
const rawFieldArb = Arbitrary.filter(
  identArb,
  (name) =>
    !(
      SKIP_SPEC_HEADS.has(name) ||
      STATEMENT_ONLY_FORMS.has(name) ||
      SPECIAL_WALKER_HEADS.has(name) ||
      CONSTANT_BUILTIN_HEADS.has(name) ||
      Object.hasOwn(INVALID_OPERATOR_HINTS, name) ||
      Object.hasOwn(JS_RESERVED_KEYWORD_HINTS, name) ||
      Object.hasOwn(BARE_GLOBAL_HINTS, name)
    )
);
const capIdentArb = Schema.String.check(Schema.isPattern(/^[A-Z][a-z]{2,8}$/));
const WHITESPACE_RE = /\s/;

const makeFnSpec = (fnName: string, body: unknown): LionModuleSpec => ({
  description: "spec begin and grammar property test",
  functions: [
    {
      body,
      name: fnName,
      params: [["xs", "readonly number[]"]],
      returns: "unknown",
    },
  ],
  module: "spec-grammar-prop",
  target: "packages/core/src/spec-grammar-prop.ts",
  theorems: [],
});

describe("statement-position begin unification & whole-class spec grammar guards", () => {
  it.prop(
    "statement-position begin inside loops emits zero IIFEs and matches Stage-0 === Stage-1",
    {
      flow: Schema.Literals(["return", "break", "continue"]),
      fnName: identArb,
      loopKind: Schema.Literals(["for-of", "while", "for-range"]),
    },
    ({ flow, fnName, loopKind }) => {
      const flowStmt = flow === "return" ? ["return", "acc"] : [flow];
      let loopForm: unknown;
      if (loopKind === "for-of") {
        loopForm = [
          "for-of",
          "x",
          "xs",
          ["begin", ["define", "acc", "x"], flowStmt],
        ];
      } else if (loopKind === "while") {
        loopForm = ["while", true, ["begin", ["define", "acc", 1], flowStmt]];
      } else {
        loopForm = [
          "for-range",
          "i",
          0,
          [".", "xs", "length"],
          ["begin", ["define", "acc", "i"], flowStmt],
        ];
      }
      const spec = makeFnSpec(fnName, ["begin", loopForm, ["return", 0]]);
      expect(validateSpecExpressions(spec)).toEqual([]);
      const stage0 = emitStage0Raw(spec, "specs/test.lion.json", []);
      const stage1 = emitStage1Raw(
        spec as unknown as Record<string, unknown>,
        "specs/test.lion.json",
        []
      );
      expect(stage1).toBe(stage0);
      expect(stage0).not.toContain("(() => {");
      expect(stage0).toContain(flow);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "expression-position begin containing return/break/continue is rejected with IIFE diagnostic",
    {
      flow: Schema.Literals(["return", "break", "continue"]),
      fnName: identArb,
    },
    ({ flow, fnName }) => {
      const flowStmt = flow === "return" ? ["return", 1] : [flow];
      const spec = makeFnSpec(fnName, [
        "begin",
        ["define", "v", ["begin", ["define", "a", 1], flowStmt]],
        ["return", "v"],
      ]);
      const errs = validateSpecExpressions(spec);
      expect(errs.length).toBeGreaterThan(0);
      expect(errs[0]).toContain("compiles as an IIFE");
      expect(errs[0]).toContain(flow);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "expression-position begin IIFE inside void, dynamicTypes, and bigint functions emits returns without leaking outer returnType or returnAsNumber across Stage-0 and Stage-1",
    {
      elseLabel: identArb,
      fnName: identArb,
      outerKind: Schema.Literals(["void", "dynamic-number", "bigint-number"]),
      tailKind: Schema.Literals(["cond", "expr"]),
      thenLabel: identArb,
    },
    ({ elseLabel, fnName, outerKind, tailKind, thenLabel }) => {
      const iifeTail =
        tailKind === "cond"
          ? [
              "cond",
              [
                ["=", "tmp", 1],
                ["quote", thenLabel],
              ],
              ["else", ["quote", elseLabel]],
            ]
          : ["quote", thenLabel];
      const beginIife = ["begin", ["define", "tmp", 1], iifeTail];
      let fnSpec: LionModuleSpec["functions"][number];
      if (outerKind === "void") {
        fnSpec = {
          body: [
            "begin",
            ["define", "v", beginIife],
            [".call", "out", "push", "v"],
          ],
          name: fnName,
          params: [["out", "string[]"]],
          returns: "void",
        };
      } else if (outerKind === "dynamic-number") {
        fnSpec = {
          body: ["begin", ["define", "v", beginIife], [".", "v", "length"]],
          name: fnName,
          params: [["out", "unknown"]],
          returns: "number",
        };
      } else {
        fnSpec = {
          body: ["begin", ["define", "v", beginIife], [".", "v", "length"]],
          name: fnName,
          numericMode: "bigint",
          params: [["out", "number"]],
          returns: "number",
        };
      }
      const spec: LionModuleSpec = {
        description: "expression-position begin IIFE return emission test",
        ...(outerKind === "dynamic-number" ? { dynamicTypes: true } : {}),
        functions: [fnSpec],
        module: "begin-iife-return-prop",
        target: "packages/metrics/src/begin-iife-return-prop.ts",
        theorems: [],
      };
      expect(validateSpecExpressions(spec)).toEqual([]);
      const stage0 = emitStage0Raw(spec, "specs/test.lion.json", []);
      const stage1 = emitStage1Raw(
        spec as unknown as Record<string, unknown>,
        "specs/test.lion.json",
        []
      );
      expect(stage1).toBe(stage0);
      expect(stage0).toContain("(() => {");
      expect(stage0).toContain(`return "${thenLabel}";`);
      if (tailKind === "cond") {
        expect(stage0).toContain(`return "${elseLabel}";`);
      }
      if (outerKind === "bigint-number") {
        expect(stage0).not.toContain(`return Number("${thenLabel}")`);
      }
      if (outerKind === "dynamic-number") {
        const iifeSlice = stage0.slice(
          stage0.indexOf("(() => {"),
          stage0.indexOf("})();") + 5
        );
        expect(iifeSlice).not.toContain("as unknown as number");
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "unannotated lambda, ts/async-lambda, ts/fn, and ts/gen clear outer returnType and returnAsNumber across Stage-0 and Stage-1 while explicit return types apply locally",
    {
      bodyKind: Schema.Literals(["begin-expr", "begin-cond", "cond-3"]),
      elseLabel: identArb,
      fnKind: Schema.Literals(["lambda", "ts/async-lambda", "ts/fn", "ts/gen"]),
      fnName: identArb,
      outerKind: Schema.Literals(["void", "dynamic-number", "bigint-number"]),
      retMode: Schema.Literals([
        "unannotated",
        "explicit-string",
        "explicit-void",
      ]),
      thenLabel: identArb,
      thirdLabel: identArb,
    },
    ({
      bodyKind,
      elseLabel,
      fnKind,
      fnName,
      outerKind,
      retMode,
      thenLabel,
      thirdLabel,
    }) => {
      let lambdaBody: unknown;
      if (retMode === "explicit-void") {
        lambdaBody = [
          "begin",
          ["define", "tmp", 1],
          [".call", "out", "push", ["quote", thenLabel]],
        ];
      } else if (bodyKind === "begin-expr") {
        lambdaBody = ["begin", ["define", "tmp", 1], ["quote", thenLabel]];
      } else if (bodyKind === "begin-cond") {
        lambdaBody = [
          "begin",
          ["define", "tmp", 1],
          [
            "cond",
            [
              ["=", "tmp", 1],
              ["quote", thenLabel],
            ],
            ["else", ["quote", elseLabel]],
          ],
        ];
      } else {
        lambdaBody = [
          "cond",
          [
            ["=", "x", 1],
            ["quote", thenLabel],
          ],
          [
            ["=", "x", 2],
            ["quote", elseLabel],
          ],
          ["else", ["quote", thirdLabel]],
        ];
      }
      const lambdaExpr =
        retMode === "unannotated"
          ? [fnKind, [["x", "number"]], lambdaBody]
          : [
              fnKind,
              [["x", "number"]],
              lambdaBody,
              retMode === "explicit-void" ? "void" : "string",
            ];
      let fnSpec: LionModuleSpec["functions"][number];
      if (outerKind === "void") {
        fnSpec = {
          body: [
            "begin",
            ["define", "cb", lambdaExpr],
            ["define", "__afterCb", ["typeof", "cb"]],
            [".call", "out", "push", "__afterCb"],
          ],
          name: fnName,
          params: [["out", "string[]"]],
          returns: "void",
        };
      } else if (outerKind === "dynamic-number") {
        fnSpec = {
          body: [
            "begin",
            ["define", "cb", lambdaExpr],
            ["define", "__afterCb", ["typeof", "cb"]],
            [".", "__afterCb", "length"],
          ],
          name: fnName,
          params: [["out", "string[]"]],
          returns: "number",
        };
      } else {
        fnSpec = {
          body: [
            "begin",
            ["define", "cb", lambdaExpr],
            ["define", "__afterCb", ["typeof", "cb"]],
            [".", "__afterCb", "length"],
          ],
          name: fnName,
          numericMode: "bigint",
          params: [["out", "string[]"]],
          returns: "number",
        };
      }
      const spec: LionModuleSpec = {
        description:
          "compileFnLike outer returnType/returnAsNumber clearing test",
        ...(outerKind === "dynamic-number" ? { dynamicTypes: true } : {}),
        functions: [fnSpec],
        module: "compile-fn-like-return-prop",
        target: "packages/metrics/src/compile-fn-like-return-prop.ts",
        theorems: [],
      };
      expect(validateSpecExpressions(spec)).toEqual([]);
      const stage0 = emitStage0Raw(spec, "specs/test.lion.json", []);
      const stage1 = emitStage1Raw(
        spec as unknown as Record<string, unknown>,
        "specs/test.lion.json",
        []
      );
      expect(stage1).toBe(stage0);
      const cbStart = stage0.indexOf("const cb = ");
      const cbEnd = stage0.indexOf("const __afterCb = ", cbStart);
      expect(cbStart).toBeGreaterThan(-1);
      expect(cbEnd).toBeGreaterThan(cbStart);
      const cbSlice = stage0.slice(cbStart, cbEnd);
      if (retMode === "explicit-void") {
        expect(cbSlice).toContain(": void");
        expect(cbSlice).not.toContain("return ");
      } else {
        expect(cbSlice).toContain(`return "${thenLabel}";`);
        if (bodyKind !== "begin-expr") {
          expect(cbSlice).toContain(`return "${elseLabel}";`);
        }
        if (bodyKind === "cond-3") {
          expect(cbSlice).toContain(`return "${thirdLabel}";`);
        }
        expect(cbSlice).not.toContain(`return Number("${thenLabel}")`);
        expect(cbSlice).not.toContain("as unknown as number");
      }
    },
    { arbitrary: { runs: 100 } }
  );

  it.prop(
    "global/* prefixes, unknown hyphenated heads, ts/* aliases, and unquoted constant arrays fail fast",
    {
      fnName: identArb,
      globalName: capIdentArb,
      left: identArb,
      rawField: rawFieldArb,
      right: identArb,
    },
    ({ fnName, globalName, left, right, rawField }) => {
      const globalErrs = validateSpecExpressions(
        makeFnSpec(fnName, [`global/${globalName}`, "xs"])
      );
      expect(globalErrs.length).toBeGreaterThan(0);
      const expectedGlobalHint =
        BARE_GLOBAL_HINTS[globalName] ?? `["global", "${globalName}"]`;
      expect(globalErrs[0]).toContain(expectedGlobalHint);

      const hyphenHead = `${left}-${right}`;
      const hyphenErrs = validateSpecExpressions(
        makeFnSpec(fnName, [hyphenHead, "xs"])
      );
      expect(hyphenErrs.length).toBeGreaterThan(0);
      if (
        !(
          Object.hasOwn(INVALID_OPERATOR_HINTS, hyphenHead) ||
          HYPHENATED_SPEC_HEADS.includes(hyphenHead)
        )
      ) {
        expect(hyphenErrs[0]).toContain("hyphenated");
      }

      const defineMutErrs = validateSpecExpressions(
        makeFnSpec(fnName, ["begin", ["define-mut", "i", 0], ["return", "i"]])
      );
      expect(defineMutErrs.length).toBeGreaterThan(0);
      expect(defineMutErrs[0]).toContain('["let"');

      const tsTypeofErrs = validateSpecExpressions(
        makeFnSpec(fnName, ["ts/typeof", "xs"])
      );
      expect(tsTypeofErrs.length).toBeGreaterThan(0);
      expect(tsTypeofErrs[0]).toContain('["typeof"');

      const badConstSpec: LionModuleSpec = {
        constants: [
          {
            export: true,
            name: "SCHEMA",
            runtimeOnly: true,
            value: { required: [rawField] },
          },
        ],
        description: "unquoted constant array test",
        functions: [],
        module: "const-arr-test",
        target: "packages/cli/src/const-arr-test.ts",
        theorems: [],
        tier: "compiled-module",
      };
      const constErrs = validateSpecExpressions(badConstSpec);
      expect(constErrs.length).toBeGreaterThan(0);
      expect(constErrs[0]).toContain("inside a constant");
      expect(constErrs[0]).toContain('["quote"');

      const goodConstSpec: LionModuleSpec = {
        ...badConstSpec,
        constants: [
          {
            export: true,
            name: "SCHEMA",
            runtimeOnly: true,
            value: ["quote", { required: [rawField] }],
          },
        ],
      };
      expect(validateSpecExpressions(goodConstSpec)).toEqual([]);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "formatSpecFormsReference filters live operators and scaffoldVerifiedKernel writes valid specs without overwriting",
    {
      ns: Schema.Literals(["array/", "string/", "number/", "object/", "map/"]),
      slugName: identArb,
    },
    ({ ns, slugName }) => {
      const refText = formatSpecFormsReference(ns);
      const expectedOps = SUPPORTED_SPEC_OPERATORS.filter((op) =>
        op.startsWith(ns)
      );
      expect(expectedOps.length).toBeGreaterThan(0);
      for (const op of expectedOps) {
        expect(refText).toContain(op);
      }

      const dir = mkdtempSync(join(tmpdir(), "lion-scaffold-kernel-"));
      try {
        const first = scaffoldVerifiedKernel(dir, `cli/${slugName}-kernel`);
        expect(first.ok).toBe(true);
        expect(first.specPath).toBe(`specs/cli/${slugName}-kernel.lion.json`);
        const written = JSON.parse(
          readFileSync(join(dir, first.specPath as string), "utf8")
        ) as LionModuleSpec;
        expect(written.tier).toBe("verified-kernel");
        expect(validateSpecExpressions(written)).toEqual([]);

        const second = scaffoldVerifiedKernel(dir, `cli/${slugName}-kernel`);
        expect(second.ok).toBe(false);
        expect(second.message).toContain("refusing to overwrite");
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "spec grammar head tables contain no whitespace typos and reject whitespace-padded constant heads",
    {
      pad: Schema.Literals([" ", "  ", "\t"]),
      side: Schema.Literals(["leading", "trailing", "both"]),
      symbolicHead: Schema.Literals([
        ".",
        "?.",
        ".call",
        "?.call",
        "??",
        "and",
        "or",
        "not",
        "quote",
        "new",
      ]),
      tableName: Schema.Literals([
        "CONSTANT_BUILTIN_HEADS",
        "VALID_SYMBOLIC_SPEC_HEADS",
        "HYPHENATED_SPEC_HEADS",
        "EXTRA_SLASH_OPERATORS",
        "SPECIAL_WALKER_HEADS",
        "SUPPORTED_SPEC_OPERATORS",
        "STATEMENT_ONLY_FORMS",
        "SKIP_SPEC_HEADS",
      ]),
    },
    ({ pad, side, symbolicHead, tableName }) => {
      const headTables = {
        CONSTANT_BUILTIN_HEADS,
        EXTRA_SLASH_OPERATORS,
        HYPHENATED_SPEC_HEADS,
        SKIP_SPEC_HEADS,
        SPECIAL_WALKER_HEADS,
        STATEMENT_ONLY_FORMS,
        SUPPORTED_SPEC_OPERATORS,
        VALID_SYMBOLIC_SPEC_HEADS,
      } as const;
      for (const entry of headTables[tableName]) {
        expect(entry.length).toBeGreaterThan(0);
        expect(entry).toBe(entry.trim());
        expect(entry).not.toMatch(WHITESPACE_RE);
      }

      let padded: string;
      if (side === "leading") {
        padded = `${pad}${symbolicHead}`;
      } else if (side === "trailing") {
        padded = `${symbolicHead}${pad}`;
      } else {
        padded = `${pad}${symbolicHead}${pad}`;
      }
      expect(CONSTANT_BUILTIN_HEADS.has(padded)).toBe(false);

      const paddedConstSpec: LionModuleSpec = {
        constants: [
          {
            export: true,
            name: "BAD_HEAD_CONST",
            runtimeOnly: true,
            value: { items: [padded, "x"] },
          },
        ],
        description: "whitespace-padded constant head rejection test",
        functions: [],
        module: "const-padded-head-test",
        target: "packages/cli/src/const-padded-head-test.ts",
        theorems: [],
        tier: "compiled-module",
      };
      const errs = validateSpecExpressions(paddedConstSpec);
      expect(errs.length).toBeGreaterThan(0);
      expect(errs[0]).toContain("inside a constant");
    },
    { arbitrary: { runs: 40 } }
  );
});
