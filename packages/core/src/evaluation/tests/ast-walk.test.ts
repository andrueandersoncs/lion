import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  defineTargetName,
  extractLambdaParamNames,
  isQuotedAstForm,
  mapLionAst,
  walkLionAst,
} from "@/evaluation/ast-walk";
import { makeEnvironment } from "@/evaluation/environment";
import { run } from "@/evaluation/evaluate";
import {
  BUILTIN_AGGREGATE_KINDS,
  BUILTIN_AGGREGATE_OPS,
  COUNT_AGGREGATE_OPS,
  FANOUT_AGGREGATE_OPS,
  isCountAggregateKind,
  isFanoutSensitiveAggregateKind,
  isKnownAggregateKind,
  isLatticeAggregateKind,
  LATTICE_AGGREGATE_KINDS,
} from "@/logic/aggregate-kernel";
import {
  classifyEffectTier,
  isBuiltinLatticeAggregate,
  LINEAR_EFFECT_OPS,
  MARKOV_EFFECT_OPS,
} from "@/logic/calm-kernel";
import { fits } from "@/logic/fit";
import { certifyMergeAci } from "@/logic/verify";
import {
  flipComparisonOp,
  isInclusiveRangeOp,
  isLowerBoundOp,
  isUpperBoundOp,
  NUMERIC_ORDER_OPS,
  normalizeComparisonOp,
} from "@/logic/range-index-kernel";
import {
  BinaryHeap,
  describeSchema,
  lowerBound,
  optionalInner,
  ScalarsetAtom,
  stripRenameSuffix,
  throughNames,
} from "@/logic/terms";
import { safeStdlib } from "@/modules";
import { fromRational, ratio } from "@/numbers/exact";
import { LionEnvironmentService } from "@/services/evaluation";

const ident = Arbitrary.schema(
  Schema.Literals(["alpha", "beta", "gamma", "delta", "eps"])
);
const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
);
const posDigit = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999 }))
);

describe("shared scope-aware AST walker and unified core micro-primitives", () => {
  it.prop(
    "walkLionAst skips quoted subtrees unless visitQuoted is enabled or quote is shadowed",
    {
      inner: ident,
      outer: ident,
      visitQuoted: Arbitrary.schema(Schema.Boolean),
    },
    ({ inner, outer, visitQuoted }) => {
      const ast = ["begin", outer, ["quote", ["nested", inner]]];
      const seen: Array<{ readonly quoted: boolean; readonly text: string }> =
        [];
      walkLionAst(
        ast,
        (node, ctx) => {
          if (typeof node === "string") {
            seen.push({ quoted: ctx.quoted, text: node });
          }
        },
        { visitQuoted }
      );
      expect(seen.some((s) => s.text === outer && !s.quoted)).toBe(true);
      expect(seen.some((s) => s.text === "nested" && s.quoted)).toBe(
        visitQuoted
      );
      expect(isQuotedAstForm(["quote", inner])).toBe(true);
      expect(isQuotedAstForm(["begin", inner])).toBe(false);

      // Shadowing `quote` in bound causes `["quote", ...]` to be walked unquoted.
      const shadowedSeen: string[] = [];
      walkLionAst(
        ["quote", inner],
        (node) => {
          if (typeof node === "string") {
            shadowedSeen.push(node);
          }
        },
        { bound: new Set(["quote"]) }
      );
      expect(shadowedSeen).toContain(inner);
    }
  );

  it.prop(
    "walkLionAst tracks lexical scope across lambda contracts, begin/define, and let/let* and records exact paths",
    {
      bodyRef: ident,
      fnName: ident,
      param: ident,
    },
    ({ bodyRef, fnName, param }) => {
      const ast = [
        "begin",
        [
          "define",
          fnName,
          [
            "lambda",
            [[param, "value/integer?"]],
            [bodyRef, param],
            "value/integer?",
          ],
        ],
        [fnName, 1],
      ];
      let paramBoundInBody = false;
      let paramBoundInContract = false;
      let fnBoundAtCall = false;
      const paths: string[] = [];
      walkLionAst(
        ast,
        (node, ctx) => {
          paths.push(ctx.path.join("/"));
          if (node === "value/integer?" && ctx.path.join("/") === "1/2/1/0/1") {
            paramBoundInContract = ctx.bound.has(param);
          }
          if (Array.isArray(node) && node[0] === bodyRef && node[1] === param) {
            paramBoundInBody = ctx.bound.has(param);
          }
          if (Array.isArray(node) && node[0] === fnName && node[1] === 1) {
            fnBoundAtCall = ctx.bound.has(fnName);
          }
        },
        { trackPath: true }
      );
      expect(paramBoundInBody).toBe(true);
      expect(paramBoundInContract).toBe(false);
      expect(fnBoundAtCall).toBe(true);
      expect(paths).toContain("1/2/2");
      expect(extractLambdaParamNames([[param, "value/integer?"]])).toEqual([
        param,
      ]);
      expect(defineTargetName(fnName)).toBe(fnName);
      expect(defineTargetName([fnName, param])).toBe(fnName);
    }
  );

  it.prop(
    "mapLionAst rewrites unquoted targets while preserving quoted subtrees identically",
    {
      fromSym: Arbitrary.schema(Schema.Literals(["foo", "bar"])),
      toSym: Arbitrary.schema(Schema.Literals(["baz", "qux"])),
    },
    ({ fromSym, toSym }) => {
      const ast = [
        "begin",
        [fromSym, 1],
        ["quote", [fromSym, 2]],
        { k: [fromSym, 3] },
      ];
      const mapped = mapLionAst(ast, (node) =>
        node === fromSym ? { handled: true, value: toSym } : undefined
      ) as readonly unknown[];
      expect(mapped[1]).toEqual([toSym, 1]);
      expect(mapped[2]).toEqual(["quote", [fromSym, 2]]);
      expect(mapped[3]).toEqual({ k: [toSym, 3] });
    }
  );

  it.prop(
    "lowerBound, BinaryHeap, and stripRenameSuffix obey exact algebraic invariants",
    {
      base: ident,
      nums: Arbitrary.array(smallInt, { maxLength: 25, minLength: 0 }),
      suffix: posDigit,
      target: smallInt,
    },
    ({ base, nums, suffix, target }) => {
      // lowerBound matches linear scan on sorted arrays.
      const sorted = [...nums].sort((a, b) => a - b);
      const idx = lowerBound(sorted, (x) => x < target);
      const expected = sorted.findIndex((x) => x >= target);
      expect(idx).toBe(expected === -1 ? sorted.length : expected);

      // BinaryHeap pops in exact sorted order.
      const heap = new BinaryHeap<number>((a, b) => a < b);
      for (const n of nums) {
        heap.push(n);
      }
      expect(heap.size).toBe(nums.length);
      const popped: number[] = [];
      while (heap.size > 0) {
        popped.push(heap.pop() as number);
      }
      expect(popped).toEqual(sorted);

      // stripRenameSuffix is idempotent and strips `#<digits>`.
      const renamed = `${base}#${suffix}`;
      expect(stripRenameSuffix(renamed)).toBe(base);
      expect(stripRenameSuffix(stripRenameSuffix(renamed))).toBe(base);
    }
  );

  it.effect.prop(
    "describeSchema, throughNames, optionalInner, fit isPlainObject fix, and proof quote-aware mentionsTypePredicate all hold",
    {
      denom: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 9 }))
      ),
      num: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
      ),
    },
    ({ denom, num }) =>
      Effect.gen(function* () {
        const schemaVal = yield* run(
          [
            "begin",
            ["schema", "Box", { val: ["schema/optional", "value/integer?"] }],
            "Box",
          ],
          safeStdlib
        );
        const namedDesc = describeSchema(schemaVal);
        expect(namedDesc.kind).toBe("named");
        const unwrapped = throughNames(schemaVal) as Record<string, unknown>;
        expect(describeSchema(unwrapped).kind).toBe("record");
        const opt = unwrapped.val;
        expect(describeSchema(opt).kind).toBe("combinator");
        expect(optionalInner(opt)).toBe(safeStdlib["value/integer?"]);
        expect(describeSchema([1, 2]).kind).toBe("tuple");
        expect(describeSchema("lit").kind).toBe("literal");

        // fit.ts must reject Exact rationals and ScalarsetAtom values against record schemas
        // (formerly accepted by the buggy local isRecord check).
        const exactVal = fromRational(ratio(BigInt(num), BigInt(denom)));
        const scalarVal = new ScalarsetAtom("Node", 0, 2);
        const emptyRecordSchema = {};
        expect(yield* fits(emptyRecordSchema, exactVal)).toBe(false);
        expect(yield* fits(emptyRecordSchema, scalarVal)).toBe(false);
        expect(yield* fits(emptyRecordSchema, {})).toBe(true);

        // proof.ts mentionsTypePredicate ignores quoted strings like ["quote", "value/number?"].
        const mergeFn = yield* run(
          [
            "lambda",
            ["a", "b"],
            ["begin", ["quote", "value/number?"], ["number/min", "a", "b"]],
          ],
          safeStdlib
        );
        const aci = yield* certifyMergeAci(
          mergeFn,
          ["begin", ["quote", "value/number?"], ["number/min", "a", "b"]],
          undefined,
          [safeStdlib["value/number?"]]
        );
        expect(aci).toBe(true);
      }).pipe(
        Effect.provideService(
          LionEnvironmentService,
          makeEnvironment(safeStdlib)
        )
      )
  );

  it.prop(
    "aggregate-kernel, calm-kernel, and range-index-kernel tables are mutually consistent",
    {
      aggIdx: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({
            minimum: 0,
            maximum: BUILTIN_AGGREGATE_KINDS.length - 1,
          })
        )
      ),
      opIdx: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({
            minimum: 0,
            maximum: NUMERIC_ORDER_OPS.length - 1,
          })
        )
      ),
    },
    ({ aggIdx, opIdx }) => {
      const kind = BUILTIN_AGGREGATE_KINDS[aggIdx] as string;
      expect(isKnownAggregateKind(kind)).toBe(true);
      expect(BUILTIN_AGGREGATE_OPS).toContain(`aggregate/${kind}`);
      expect(isBuiltinLatticeAggregate(kind)).toBe(
        isLatticeAggregateKind(kind)
      );
      expect(LATTICE_AGGREGATE_KINDS.includes(kind)).toBe(
        isLatticeAggregateKind(kind)
      );
      expect(FANOUT_AGGREGATE_OPS.includes(`aggregate/${kind}`)).toBe(
        isFanoutSensitiveAggregateKind(kind)
      );
      expect(COUNT_AGGREGATE_OPS.includes(`aggregate/${kind}`)).toBe(
        isCountAggregateKind(kind)
      );

      for (const op of LINEAR_EFFECT_OPS) {
        expect(classifyEffectTier(op)).toBe("linear");
      }
      for (const op of MARKOV_EFFECT_OPS) {
        expect(classifyEffectTier(op)).toBe("markov");
      }

      const cmpOp = NUMERIC_ORDER_OPS[opIdx] as string;
      const flipped = flipComparisonOp(cmpOp);
      expect(flipped).toBeDefined();
      expect(flipComparisonOp(flipped as string)).toBe(cmpOp);
      expect(isLowerBoundOp(flipped as string)).toBe(isUpperBoundOp(cmpOp));
      expect(isInclusiveRangeOp(flipped as string)).toBe(
        isInclusiveRangeOp(cmpOp)
      );
      expect(normalizeComparisonOp(cmpOp)).toBeDefined();
    }
  );
});
