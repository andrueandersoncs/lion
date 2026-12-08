import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { SKIP_SPEC_HEADS } from "../spec-grammar-helpers.ts";
import {
  findBareUndefinedOrNullStrings,
  SPECIAL_WALKER_HEADS,
  validateSpecAst,
} from "../spec-grammar-rules.ts";
import { safeIdentArb } from "./policy-test-helpers.ts";

const OPTIONS = { arbitrary: { runs: 40 } };

const bareNullishArb = Arbitrary.schema(
  Schema.Literals(["undefined", "null"] as const)
);

const collectionNewHeadArb = Arbitrary.schema(
  Schema.Literals(["map/new", "set/new", "weakmap/new"] as const)
);

const exprTypeSlotHeadArb = Arbitrary.schema(
  Schema.Literals(["map/from", "set/from", "instanceof"] as const)
);

const extraCollectionNewCountArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: 2 }))
);

const exprTypeSlotArityArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: 0 }))
);

const makeBaseSpec = (modSlug: string): LionModuleSpec => ({
  description: "spec-grammar-rules skipped type-slot property test",
  functions: [],
  module: `skip-type-slots-${modSlug}`,
  target: `packages/metrics/src/skip-type-slots-${modSlug}.ts`,
  theorems: [],
  tier: "compiled-module",
});

describe("walkSpecExpr & findBareUndefinedOrNullStrings skip non-expression type slots for let-decl, ts/inst, collections, and instanceof", () => {
  it.prop(
    "skips non-expression type slots for let-decl and ts/inst in findBareUndefinedOrNullStrings while still validating ts/inst callees and surrounding expressions",
    {
      bareNullish: bareNullishArb,
      calleeSlug: safeIdentArb,
      varSlug: safeIdentArb,
      whereSlug: safeIdentArb,
    },
    ({ bareNullish, calleeSlug, varSlug, whereSlug }) => {
      const otherNullish = bareNullish === "undefined" ? "null" : "undefined";
      const callee = `fn_${calleeSlug}`;
      const varName = `v_${varSlug}`;
      const where = `probe_${whereSlug}`;
      const expectedDiag = `${where}: bare string "${bareNullish}" compiles as a string literal (use ["${bareNullish}"] or ["quote", "${bareNullish}"])`;
      const expectedOtherDiag = `${where}: bare string "${otherNullish}" compiles as a string literal (use ["${otherNullish}"] or ["quote", "${otherNullish}"])`;

      // 1. let-decl skips both name and type slots (including bare nullish types and truncated forms)
      expect(
        findBareUndefinedOrNullStrings(
          ["let-decl", varName, bareNullish],
          where
        )
      ).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(
          ["let-decl", bareNullish, otherNullish],
          where
        )
      ).toEqual([]);
      expect(findBareUndefinedOrNullStrings(["let-decl"], where)).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(["let-decl", bareNullish], where)
      ).toEqual([]);
      // Subsequent statements in a begin block are still checked
      expect(
        findBareUndefinedOrNullStrings(
          [
            "begin",
            ["let-decl", varName, bareNullish],
            ["set!", varName, otherNullish],
          ],
          where
        )
      ).toEqual([expectedOtherDiag]);

      // 2. ts/inst skips node[2] type-arg slot across simple and compound callees
      expect(
        findBareUndefinedOrNullStrings(["ts/inst", callee, bareNullish], where)
      ).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(
          ["ts/inst", [".", callee, "run"], bareNullish],
          where
        )
      ).toEqual([]);

      // 3. ts/inst still validates node[1] callee expression (direct and nested) while ignoring node[2]
      expect(
        findBareUndefinedOrNullStrings(
          ["ts/inst", bareNullish, otherNullish],
          where
        )
      ).toEqual([expectedDiag]);
      expect(
        findBareUndefinedOrNullStrings(
          ["ts/inst", ["??", callee, bareNullish], otherNullish],
          where
        )
      ).toEqual([expectedDiag]);

      // 4. Truncated ts/inst forms do not throw and still validate node[1] when present
      expect(findBareUndefinedOrNullStrings(["ts/inst"], where)).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(["ts/inst", callee], where)
      ).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(["ts/inst", bareNullish], where)
      ).toEqual([expectedDiag]);
    },
    OPTIONS
  );

  it.prop(
    "skips non-expression node[1] type-arg slots for map/new, set/new, and weakmap/new in findBareUndefinedOrNullStrings while preserving surrounding expression checks and SKIP_SPEC_HEADS parity",
    {
      bareNullish: bareNullishArb,
      collHead: collectionNewHeadArb,
      varSlug: safeIdentArb,
      whereSlug: safeIdentArb,
    },
    ({ bareNullish, collHead, varSlug, whereSlug }) => {
      const otherNullish = bareNullish === "undefined" ? "null" : "undefined";
      const varName = `c_${varSlug}`;
      const where = `probe_${whereSlug}`;
      const expectedOtherDiag = `${where}: bare string "${otherNullish}" compiles as a string literal (use ["${otherNullish}"] or ["quote", "${otherNullish}"])`;

      // Collection constructors must not enter SKIP_SPEC_HEADS (walkCallForm enforces map/new & weakmap/new arity)
      expect(SKIP_SPEC_HEADS.has(collHead)).toBe(false);

      // 1. Direct zero-arg, typed nullish, and malformed extra-slot forms are skipped cleanly
      expect(findBareUndefinedOrNullStrings([collHead], where)).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings([collHead, bareNullish], where)
      ).toEqual([]);
      expect(
        findBareUndefinedOrNullStrings(
          [collHead, bareNullish, otherNullish],
          where
        )
      ).toEqual([]);

      // 2. Clean compound expressions containing collection constructors with nullish type args produce zero diagnostics
      expect(
        findBareUndefinedOrNullStrings(
          [
            "begin",
            ["let-decl", `${varName}_decl`, bareNullish],
            ["define", varName, [collHead, bareNullish]],
            ["define", `${varName}_inst`, ["ts/inst", varName, bareNullish]],
            [
              "return",
              { items: [collHead, otherNullish], value: [bareNullish] },
            ],
          ],
          where
        )
      ).toEqual([]);

      // 3. Sibling and surrounding bare nullish expressions are still reported
      expect(
        findBareUndefinedOrNullStrings(
          [
            "begin",
            ["define", varName, [collHead, bareNullish]],
            ["return", otherNullish],
          ],
          where
        )
      ).toEqual([expectedOtherDiag]);
      expect(
        findBareUndefinedOrNullStrings(
          [
            "begin",
            ["define", varName, [collHead, bareNullish]],
            ["set!", varName, otherNullish],
          ],
          where
        )
      ).toEqual([expectedOtherDiag]);
      expect(
        findBareUndefinedOrNullStrings(
          ["array/make", [collHead, bareNullish], otherNullish],
          where
        )
      ).toEqual([expectedOtherDiag]);
      expect(
        findBareUndefinedOrNullStrings(
          { bad: otherNullish, ok: [collHead, bareNullish] },
          where
        )
      ).toEqual([expectedOtherDiag]);
    },
    OPTIONS
  );

  it.prop(
    "skips non-expression type-arg slots for map/new, set/new, and weakmap/new in walkSpecExpr while enforcing at-most-1-arg arity",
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

      const fnName = `fn_${fnSlug}`;
      const paramName = `ns_${localSlug}`;
      const dottedType = `${paramName}.${typeMemberSlug}`;
      const base = makeBaseSpec(modSlug);

      // 1. 0-arg and 1-arg forms with a shadowed-local dotted type-arg string pass cleanly
      const okSpec: LionModuleSpec = {
        ...base,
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
            params: [[paramName, "unknown"]],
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

      // 2. 2+ args are rejected with the exact arity diagnostic (and no spurious dotted-string error)
      const tooManyArgs = Array.from(
        { length: extraArgCount },
        (_, i) => `${paramName}.${typeMemberSlug}_${i}`
      );
      const expectedDesc =
        collectionHead === "set/new"
          ? 'type-arg string (use ["set/new", "T"])'
          : `comma-separated type-args string (use ["${collectionHead}", "K, V"])`;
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
        `function ${fnName}: "${collectionHead}" takes at most 1 ${expectedDesc}, got ${extraArgCount}`,
      ]);
    },
    OPTIONS
  );

  it.prop(
    "skips non-expression type-arg/Constructor slots for map/from, set/from, and instanceof in walkSpecExpr while validating expr[1] and enforcing arity",
    {
      argCount: exprTypeSlotArityArb,
      fnSlug: safeIdentArb,
      head: exprTypeSlotHeadArb,
      localSlug: safeIdentArb,
      modSlug: safeIdentArb,
      propSlug: safeIdentArb,
      typeMemberSlug: safeIdentArb,
    },
    ({
      argCount,
      fnSlug,
      head,
      localSlug,
      modSlug,
      propSlug,
      typeMemberSlug,
    }) => {
      expect(SPECIAL_WALKER_HEADS.has(head)).toBe(true);

      const fnName = `fn_${fnSlug}`;
      const paramName = `ns_${localSlug}`;
      const dottedType = `${paramName}.${typeMemberSlug}`;
      const dottedBadExpr = `${paramName}.${propSlug}`;
      const base = makeBaseSpec(modSlug);

      // 1. Valid arity with shadowed-local dotted type-arg / Constructor slot passes cleanly
      const validExprs: unknown[] = [[head, paramName, dottedType]];
      if (head !== "instanceof") {
        validExprs.push([head, paramName]);
      }
      const okSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: ["return", ["array/make", ...validExprs]],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      expect(validateSpecAst(okSpec, new Map())).toEqual([]);

      // 2. Dotted string in expr[1] is STILL rejected even when expr[2] is a dotted type/Constructor
      const badValueSpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: ["return", [head, dottedBadExpr, dottedType]],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      const expectedDottedDiag = `function ${fnName}: bare dotted string "${dottedBadExpr}" looks like property access on local "${paramName}" (use [".", "${paramName}", "${propSlug}"] or ["quote", "${dottedBadExpr}"] for a literal string)`;
      expect(validateSpecAst(badValueSpec, new Map())).toEqual([
        expectedDottedDiag,
      ]);

      // 3. Arity checks hold across all argCounts 0..4 and never leak dotted errors from non-expression slots
      const probeArgs: unknown[] = [];
      for (let i = 0; i < argCount; i += 1) {
        if (i === 0) {
          probeArgs.push(paramName);
        } else {
          probeArgs.push(`${paramName}.${typeMemberSlug}_${i}`);
        }
      }
      const aritySpec: LionModuleSpec = {
        ...base,
        functions: [
          {
            body: ["return", [head, ...probeArgs]],
            export: true,
            name: fnName,
            params: [[paramName, "unknown"]],
            returns: "unknown",
            runtimeOnly: true,
          },
        ],
      };
      const arityValid =
        head === "instanceof" ? argCount === 2 : argCount >= 1 && argCount <= 2;
      const arityErrs = validateSpecAst(aritySpec, new Map());
      if (arityValid) {
        expect(arityErrs).toEqual([]);
      } else if (head === "instanceof") {
        expect(arityErrs).toEqual([
          `function ${fnName}: "instanceof" takes exactly 2 arguments (value, Constructor), got ${argCount}`,
        ]);
      } else {
        const expectedDesc =
          head === "set/from"
            ? 'iterable and optional type-arg string, e.g. ["set/from", items, "T"]'
            : 'entries and optional comma-separated type-args string, e.g. ["map/from", entries, "K, V"]';
        expect(arityErrs).toEqual([
          `function ${fnName}: "${head}" takes 1..2 arguments (${expectedDesc}), got ${argCount}`,
        ]);
      }

      // 4. When arity is invalid and argCount >= 1, expr[1] is still validated alongside the arity error
      if (!arityValid && argCount >= 1) {
        const badArityAndValueSpec: LionModuleSpec = {
          ...base,
          functions: [
            {
              body: ["return", [head, dottedBadExpr, ...probeArgs.slice(1)]],
              export: true,
              name: fnName,
              params: [[paramName, "unknown"]],
              returns: "unknown",
              runtimeOnly: true,
            },
          ],
        };
        const combinedErrs = validateSpecAst(badArityAndValueSpec, new Map());
        expect(combinedErrs).toHaveLength(2);
        expect(combinedErrs[1]).toBe(expectedDottedDiag);
      }
    },
    OPTIONS
  );
});
