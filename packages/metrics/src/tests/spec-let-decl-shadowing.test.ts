import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import {
  applyDeclToConstScope,
  bindingsFromDecl,
} from "../spec-grammar-helpers.ts";
import { validateSpecAst } from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const OPTIONS = { arbitrary: { runs: 40 } };

const globalNameArb = Arbitrary.schema(
  Schema.Literals([
    "Array",
    "Date",
    "Error",
    "JSON",
    "Map",
    "Math",
    "Object",
    "Promise",
    "Set",
  ] as const)
);

const typeAnnArb = Arbitrary.schema(
  Schema.Literals([
    "number",
    "string | undefined",
    "Record<string, unknown> | undefined",
    "(x: number) => number",
    "unknown",
  ] as const)
);

const seqFormArb = Arbitrary.schema(
  Schema.Literals([
    "begin",
    "block",
    "effect/gen",
    "effect/gen-self",
    "while",
    "switch-case",
    "switch-default",
    "for-body",
    "for-of",
    "for-range",
  ] as const)
);

type SeqForm =
  | "begin"
  | "block"
  | "effect/gen"
  | "effect/gen-self"
  | "while"
  | "switch-case"
  | "switch-default"
  | "for-body"
  | "for-of"
  | "for-range";

const WRAP_IN_SEQUENTIAL: Readonly<
  Record<SeqForm, (stmts: readonly unknown[]) => unknown>
> = {
  begin: (stmts) => ["begin", ...stmts],
  block: (stmts) => ["block", ...stmts],
  "effect/gen": (stmts) => ["effect/gen", ...stmts],
  "effect/gen-self": (stmts) => ["effect/gen-self", "self", ...stmts],
  "for-body": (stmts) => [
    "for",
    ["let", "_i", 0],
    ["number/lessThan", "_i", 1],
    ["set!", "_i", ["number/add", "_i", 1]],
    ...stmts,
  ],
  "for-of": (stmts) => ["for-of", "_item", ["array/make"], ...stmts],
  "for-range": (stmts) => ["for-range", "_idx", 0, 1, ...stmts],
  "switch-case": (stmts) => ["switch", 0, ["case", [0], ...stmts]],
  "switch-default": (stmts) => ["switch", 0, ["default", ...stmts]],
  while: (stmts) => ["while", true, ...stmts],
};

const wrapInSequential = (kind: SeqForm, stmts: readonly unknown[]): unknown =>
  WRAP_IN_SEQUENTIAL[kind](stmts);

const makeBaseSpec = (modSlug: string): LionModuleSpec =>
  ({
    description: "let-decl shadowing grammar test spec",
    functions: [],
    module: `let-decl-shadow-${modSlug}`,
    target: `packages/metrics/src/let-decl-shadow-${modSlug}.ts`,
    theorems: [],
    tier: "compiled-module",
  }) as unknown as LionModuleSpec;

describe("let-decl bindingsFromDecl and walkSequential shadowing", () => {
  it.prop(
    "bindingsFromDecl extracts names uniformly for let-decl, define, let, define-destr, and let-destr",
    {
      nameA: safeIdentArb,
      nameB: safeIdentArb,
      typeAnn: typeAnnArb,
    },
    ({ nameA, nameB, typeAnn }) => {
      const a = `a_${nameA}`;
      const b = `b_${nameB}`;

      expect(bindingsFromDecl(["let-decl", a, typeAnn])).toEqual([a]);
      expect(bindingsFromDecl(["let-decl", a])).toEqual([a]);
      expect(bindingsFromDecl(["let-decl"])).toEqual([]);
      expect(bindingsFromDecl(["let", a, 0])).toEqual([a]);
      expect(bindingsFromDecl(["define", a, 0])).toEqual([a]);
      expect(bindingsFromDecl(["let-destr", "object", [a, b], {}])).toEqual([
        a,
        b,
      ]);
      expect(bindingsFromDecl(["define-destr", "array", [a, b], []])).toEqual([
        a,
        b,
      ]);
      expect(bindingsFromDecl(["set!", a, 1])).toEqual([]);
      expect(bindingsFromDecl(["return", a])).toEqual([]);
      expect(bindingsFromDecl([])).toEqual([]);
      expect(bindingsFromDecl(a)).toEqual([]);
      expect(bindingsFromDecl(null)).toEqual([]);
    },
    OPTIONS
  );

  it.prop(
    "applyDeclToConstScope handles define/define-destr additions and let/let-decl/let-destr deletions via bindingsFromDecl",
    {
      nameA: safeIdentArb,
      nameB: safeIdentArb,
      typeAnn: typeAnnArb,
    },
    ({ nameA, nameB, typeAnn }) => {
      const a = `a_${nameA}`;
      const b = `b_${nameB}`;

      const scoped = new Set<string>([a, b]);
      applyDeclToConstScope(["let-decl", a, typeAnn], scoped);
      expect(scoped.has(a)).toBe(false);
      expect(scoped.has(b)).toBe(true);

      // Truncated let-decl and non-array nodes are safe no-ops
      applyDeclToConstScope(["let-decl"], scoped);
      applyDeclToConstScope(a, scoped);
      expect(scoped.has(b)).toBe(true);

      // define adds back, let-destr removes both, define-destr adds both
      applyDeclToConstScope(["define", a, 1], scoped);
      expect(scoped.has(a)).toBe(true);

      applyDeclToConstScope(["let-destr", "object", [a, b], {}], scoped);
      expect(scoped.size).toBe(0);

      applyDeclToConstScope(["define-destr", "array", [a, b], []], scoped);
      expect(scoped.has(a)).toBe(true);
      expect(scoped.has(b)).toBe(true);
    },
    OPTIONS
  );

  it.prop(
    "walkSequential tracks let-decl shadowing for dotted-local checks, call-arity shadowing, and bare-global shadowing across all sequential forms",
    {
      fnSlug: safeIdentArb,
      globalName: globalNameArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      propSlug: safeIdentArb,
      seqForm: seqFormArb,
      typeAnn: typeAnnArb,
    },
    ({
      fnSlug,
      globalName,
      localSlug,
      modSlug,
      propSlug,
      seqForm,
      typeAnn,
    }) => {
      const fnName = `fn_${fnSlug}`;
      const helperName = `helper_${fnSlug}`;
      const localName = `loc_${localSlug}`;
      const dotted = `${localName}.${propSlug}`;
      const base = makeBaseSpec(modSlug);
      const arities = new Map<string, readonly [number, number]>([
        [helperName, [2, 2]],
      ]);

      // 1. Bare dotted string referencing a let-decl local inside any walkSequential container is caught
      const dottedSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: wrapInSequential(seqForm, [
              ["let-decl", localName, typeAnn],
              ["set!", localName, {}],
              ["return", dotted],
            ]),
            export: true,
            name: fnName,
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      const dottedErrs = validateSpecAst(dottedSpec, arities);
      expect(dottedErrs).toEqual([
        `function ${fnName}: bare dotted string "${dotted}" looks like property access on local "${localName}" (use [".", "${localName}", "${propSlug}"] or ["quote", "${dotted}"] for a literal string)`,
      ]);

      // 2. Shadowing a module function with let-decl suppresses module arity check after declaration (but not before)
      const shadowedCallOkSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: ["return", "a"],
            export: true,
            name: helperName,
            params: [
              ["a", "unknown"],
              ["b", "unknown"],
            ],
            returns: "unknown",
            runtimeOnly: true,
          },
          {
            body: wrapInSequential(seqForm, [
              ["let-decl", helperName, "(x: number) => number"],
              ["set!", helperName, ["lambda", [["x", "number"]], "x"]],
              ["return", [helperName, 1]],
            ]),
            export: true,
            name: fnName,
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      expect(validateSpecAst(shadowedCallOkSpec, arities)).toEqual([]);

      const unshadowedBeforeSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: ["return", "a"],
            export: true,
            name: helperName,
            params: [
              ["a", "unknown"],
              ["b", "unknown"],
            ],
            returns: "unknown",
            runtimeOnly: true,
          },
          {
            body: wrapInSequential(seqForm, [
              ["stmt", [helperName, 1]],
              ["let-decl", helperName, "(x: number) => number"],
              ["set!", helperName, ["lambda", [["x", "number"]], "x"]],
              ["return", [helperName, 1]],
            ]),
            export: true,
            name: fnName,
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      const beforeErrs = validateSpecAst(unshadowedBeforeSpec, arities);
      expect(
        beforeErrs.some((e) =>
          e.includes(`call to "${helperName}" passes 1 argument(s)`)
        )
      ).toBe(true);

      // 3. Shadowing a bare JS global with let-decl allows local call & .call target after declaration
      const shadowedGlobalOkSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: wrapInSequential(seqForm, [
              ["let-decl", globalName, "unknown"],
              ["set!", globalName, {}],
              ["return", [".call", globalName, propSlug]],
            ]),
            export: true,
            name: fnName,
            params: [],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      expect(validateSpecAst(shadowedGlobalOkSpec, arities)).toEqual([]);
    },
    OPTIONS
  );

  it.prop(
    "walkTopLevelStatements tracks let-decl shadowing and const-scope unshadowing identically to sequential blocks",
    {
      constSlug: safeIdentArb,
      globalName: globalNameArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      propSlug: safeIdentArb,
      typeAnn: typeAnnArb,
    },
    ({ constSlug, globalName, localSlug, modSlug, propSlug, typeAnn }) => {
      const constName = `CONST_${constSlug}`;
      const localName = `top_${localSlug}`;
      const dotted = `${localName}.${propSlug}`;
      const base = makeBaseSpec(modSlug);

      // Valid top-level statements: let-decl shadows both globalName and immutable module constName
      const okSpec: LionModuleSpec = {
        ...base,
        constants: [
          {
            export: true,
            name: constName,
            runtimeOnly: true,
            type: "number",
            value: 1,
          },
        ],
        statements: [
          ["let-decl", constName, "number"],
          ["set!", constName, 2],
          ["let-decl", globalName, typeAnn],
          ["set!", globalName, {}],
          ["stmt", [".call", globalName, propSlug]],
        ],
      };
      expect(validateSpecAst(okSpec, new Map())).toEqual([]);

      // Invalid top-level statements: set! before let-decl still fails, and dotted local after let-decl is caught
      const badSpec: LionModuleSpec = {
        ...base,
        constants: [
          {
            export: true,
            name: constName,
            runtimeOnly: true,
            type: "number",
            value: 1,
          },
        ],
        statements: [
          ["set!", constName, 2],
          ["let-decl", constName, "number"],
          ["let-decl", localName, typeAnn],
          ["set!", localName, dotted],
        ],
      };
      const errs = validateSpecAst(badSpec, new Map());
      expect(
        errs.some(
          (e) =>
            e.startsWith("statements[0]:") &&
            e.includes(`cannot reassign immutable const "${constName}"`)
        )
      ).toBe(true);
      expect(
        errs.some(
          (e) =>
            e.startsWith("statements[3]:") &&
            e.includes(`bare dotted string "${dotted}"`)
        )
      ).toBe(true);
    },
    OPTIONS
  );
});
