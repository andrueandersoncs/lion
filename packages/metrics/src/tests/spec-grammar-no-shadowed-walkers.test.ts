import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { SKIP_SPEC_HEADS } from "../spec-grammar-helpers.ts";
import {
  BARE_GLOBAL_HINTS,
  INVALID_OPERATOR_HINTS,
  JS_RESERVED_KEYWORD_HINTS,
  SPECIAL_WALKER_HEADS,
  validateSpecAst,
} from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const SPEC_GRAMMAR_RULES_PATH = resolve(
  REPO_ROOT,
  "specs/metrics/spec-grammar-rules.lion.json"
);

const OPTIONS = { arbitrary: { runs: 40 } };

interface SpecFunctionEntry {
  readonly body: unknown;
  readonly name: string;
}

interface ParsedSpecFile {
  readonly functions: readonly SpecFunctionEntry[];
}

const extractQuotedString = (node: unknown): string | null => {
  if (
    Array.isArray(node) &&
    node.length === 2 &&
    node[0] === "quote" &&
    typeof node[1] === "string"
  ) {
    return node[1];
  }
  return null;
};

const collectExplicitHeadComparisons = (node: unknown, out: Set<string>) => {
  if (!Array.isArray(node)) {
    return;
  }
  if ((node[0] === "value/equals?" || node[0] === "=") && node.length === 3) {
    const [, lhs, rhs] = node;
    const rhsLit = extractQuotedString(rhs);
    if (lhs === "head" && rhsLit !== null) {
      out.add(rhsLit);
    }
    const lhsLit = extractQuotedString(lhs);
    if (rhs === "head" && lhsLit !== null) {
      out.add(lhsLit);
    }
  }
  for (const child of node) {
    collectExplicitHeadComparisons(child, out);
  }
};

const specGrammarRules = JSON.parse(
  readFileSync(SPEC_GRAMMAR_RULES_PATH, "utf8")
) as ParsedSpecFile;

const walkCallFormEntry = specGrammarRules.functions.find(
  (fn) => fn.name === "walkCallForm"
);

const walkCallFormExplicitHeads = new Set<string>();
if (walkCallFormEntry !== undefined) {
  collectExplicitHeadComparisons(
    walkCallFormEntry.body,
    walkCallFormExplicitHeads
  );
}

const dispatchedBeforeCallHeads = [
  ...SPECIAL_WALKER_HEADS,
  ...SKIP_SPEC_HEADS,
] as const;

const dispatchedHeadIndexArb = Arbitrary.schema(
  Schema.Int.check(
    Schema.isBetween({
      maximum: dispatchedBeforeCallHeads.length - 1,
      minimum: 0,
    })
  )
);

const dotHeadArb = Arbitrary.schema(Schema.Literals([".", "?."] as const));

const arityCountArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: 0 }))
);

describe("spec-grammar-rules SPECIAL_WALKERS and walkCallForm parity", () => {
  it.prop(
    "walkCallForm and its dispatch tables have zero dead branches shadowed by SPECIAL_WALKERS or SKIP_SPEC_HEADS",
    { headIdx: dispatchedHeadIndexArb },
    ({ headIdx }) => {
      expect(walkCallFormEntry).toBeDefined();
      const head = dispatchedBeforeCallHeads[headIdx];
      expect(head).toBeDefined();
      if (head === undefined) {
        return;
      }

      const shadowedExplicitHeads = [...walkCallFormExplicitHeads].filter(
        (h) => SPECIAL_WALKER_HEADS.has(h) || SKIP_SPEC_HEADS.has(h)
      );
      expect(shadowedExplicitHeads).toEqual([]);
      expect(walkCallFormExplicitHeads.has(head)).toBe(false);
      expect(Object.hasOwn(INVALID_OPERATOR_HINTS, head)).toBe(false);
      expect(Object.hasOwn(JS_RESERVED_KEYWORD_HINTS, head)).toBe(false);
      expect(Object.hasOwn(BARE_GLOBAL_HINTS, head)).toBe(false);
    },
    OPTIONS
  );

  it.prop(
    "walkDotForm in SPECIAL_WALKERS enforces exact 2-arg arity for '.' and '?.' across all argument counts",
    {
      argCount: arityCountArb,
      dotHead: dotHeadArb,
      modSlug: safeIdentArb,
      objName: safeIdentArb,
      propName: safeIdentArb,
    },
    ({ argCount, dotHead, modSlug, objName, propName }) => {
      expect(SPECIAL_WALKER_HEADS.has(dotHead)).toBe(true);
      expect(walkCallFormExplicitHeads.has(dotHead)).toBe(false);

      const args: unknown[] = [];
      for (let i = 0; i < argCount; i += 1) {
        if (i === 0) {
          args.push(objName);
        } else if (i === 1) {
          args.push(propName);
        } else {
          args.push(i);
        }
      }

      const spec = {
        description: "dot arity parity property test",
        functions: [
          {
            body: ["return", [dotHead, ...args]],
            export: true,
            name: "probeDot",
            params: [[objName, "Record<string, unknown>"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
        module: `dot-arity-${modSlug}`,
        target: `packages/metrics/src/dot-arity-${modSlug}.ts`,
        theorems: [],
        tier: "compiled-module",
      } as unknown as LionModuleSpec;

      const errs = validateSpecAst(spec, new Map());
      const arityErrs = errs.filter((e) =>
        e.includes(
          `"${dotHead}" takes exactly 2 arguments (object, property), got ${argCount}`
        )
      );

      if (argCount === 2) {
        expect(errs).toEqual([]);
      } else {
        expect(arityErrs).toHaveLength(1);
      }
    },
    OPTIONS
  );
});
