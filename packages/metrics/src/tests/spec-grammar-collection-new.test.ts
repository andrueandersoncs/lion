import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { SKIP_SPEC_HEADS } from "../spec-grammar-helpers.ts";
import {
  SPECIAL_WALKER_HEADS,
  validateSpecAst,
} from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const OPTIONS = { arbitrary: { runs: 40 } };

const collectionNewHeadArb = Arbitrary.schema(
  Schema.Literals(["map/new", "set/new", "weakmap/new"] as const)
);

const extraCollectionNewCountArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: 2 }))
);

const invalidCollectionTypeArgKindArb = Arbitrary.schema(
  Schema.Literals([
    "expr-array",
    "quoted-string",
    "number",
    "boolean",
    "null",
    "object",
    "empty-string",
    "whitespace-string",
  ] as const)
);

const makeBaseSpec = (modSlug: string): LionModuleSpec => ({
  description: "spec-grammar-rules collection/new type-slot property test",
  functions: [],
  module: `collection-new-${modSlug}`,
  target: `packages/metrics/src/collection-new-${modSlug}.ts`,
  theorems: [],
  tier: "compiled-module",
});

const expectedTypeArgDesc = (
  head: "map/new" | "set/new" | "weakmap/new"
): string =>
  head === "set/new"
    ? 'type-arg string (use ["set/new", "T"])'
    : `comma-separated type-args string (use ["${head}", "K, V"])`;

describe("walkSpecExpr walkCollectionNewForm handles map/new, set/new, and weakmap/new", () => {
  it.prop(
    "skips valid non-empty node[1] type-arg strings across constants, class fields, methods, param defaults, functions, and statements while enforcing max-1-arg arity",
    {
      collectionHead: collectionNewHeadArb,
      extraArgCount: extraCollectionNewCountArb,
      fnSlug: safeIdentArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      typeMemberSlug: safeIdentArb,
    },
    ({
      collectionHead,
      extraArgCount,
      fnSlug,
      localSlug,
      modSlug,
      typeMemberSlug,
    }) => {
      expect(SPECIAL_WALKER_HEADS.has(collectionHead)).toBe(true);
      expect(SKIP_SPEC_HEADS.has(collectionHead)).toBe(false);

      const fnName = `fn_${fnSlug}`;
      const paramName = `ns_${localSlug}`;
      const dottedType = `${paramName}.${typeMemberSlug}`;
      const base = makeBaseSpec(modSlug);

      // 1. 0-arg and 1-arg non-empty type-arg strings (including dotted shadowed-local namespace types) pass across all AST positions
      const okSpec: LionModuleSpec = {
        ...base,
        classes: [
          {
            export: true,
            fields: [
              {
                init: [collectionHead, dottedType],
                name: `f_${localSlug}`,
                type: "unknown",
              },
            ],
            methods: [
              {
                body: ["return", [collectionHead, dottedType]],
                name: `m_${fnSlug}`,
                params: [
                  [paramName, "unknown"],
                  [`opt_${localSlug}`, "unknown", [collectionHead, dottedType]],
                ],
                returns: "unknown",
              },
            ],
            name: `Cls_${fnSlug}`,
          },
        ],
        constants: [
          {
            export: true,
            name: `CONST_${fnSlug}`,
            runtimeOnly: true,
            value: [collectionHead, dottedType],
          },
        ],
        functions: [
          {
            body: [
              "begin",
              ["define", "a", [collectionHead]],
              ["define", "b", [collectionHead, dottedType]],
              ["return", ["array/make", paramName, "a", "b"]],
            ],
            export: true,
            name: fnName,
            params: [
              [paramName, "unknown"],
              [`def_${localSlug}`, "unknown", [collectionHead, dottedType]],
            ],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        statements: [
          ["define", paramName, 1],
          ["define", `top_${localSlug}`, [collectionHead, dottedType]],
        ],
      };
      expect(validateSpecAst(okSpec, new Map())).toEqual([]);

      // 2. 2+ args are rejected with the exact max-1-arg diagnostic and zero leaked dotted-string diagnostics
      const tooManyArgs = Array.from(
        { length: extraArgCount },
        (_, i) => `${paramName}.${typeMemberSlug}_${i}`
      );
      const badAritySpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: [
              "begin",
              ["define", "bad", [collectionHead, ...tooManyArgs]],
              ["return", ["array/make", paramName, "bad"]],
            ],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      expect(validateSpecAst(badAritySpec, new Map())).toEqual([
        `function ${fnName}: "${collectionHead}" takes at most 1 ${expectedTypeArgDesc(collectionHead)}, got ${extraArgCount}`,
      ]);
    },
    OPTIONS
  );

  it.prop(
    "rejects non-string or empty/whitespace-only node[1] type args for map/new, set/new, and weakmap/new with actionable hints",
    {
      badTypeArgKind: invalidCollectionTypeArgKindArb,
      collectionHead: collectionNewHeadArb,
      fnSlug: safeIdentArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      typeMemberSlug: safeIdentArb,
    },
    ({
      badTypeArgKind,
      collectionHead,
      fnSlug,
      localSlug,
      modSlug,
      typeMemberSlug,
    }) => {
      const fnName = `fn_${fnSlug}`;
      const paramName = `ns_${localSlug}`;
      const dottedType = `${paramName}.${typeMemberSlug}`;
      const base = makeBaseSpec(modSlug);

      const badTypeArgs = {
        boolean: true,
        "empty-string": "",
        "expr-array": ["array/make", paramName],
        null: null,
        number: 42,
        object: { k: paramName },
        "quoted-string": ["quote", dottedType],
        "whitespace-string": "   \t ",
      } as const;
      const badTypeArg: unknown = badTypeArgs[badTypeArgKind];

      const fromHint =
        collectionHead === "weakmap/new"
          ? ""
          : ` (for initial elements use ["${collectionHead === "set/new" ? "set/from" : "map/from"}", ...])`;
      const badTypeArgSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: [
              "begin",
              ["define", "bad", [collectionHead, badTypeArg]],
              ["return", ["array/make", paramName, "bad"]],
            ],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };

      expect(validateSpecAst(badTypeArgSpec, new Map())).toEqual([
        `function ${fnName}: "${collectionHead}" type-arg must be a non-empty ${expectedTypeArgDesc(collectionHead)}${fromHint}`,
      ]);
    },
    OPTIONS
  );
});
