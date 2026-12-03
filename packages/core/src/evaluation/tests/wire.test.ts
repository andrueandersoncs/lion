import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import {
  decodeWire,
  decodeWireDag,
  encodeWire,
  encodeWireDag,
  parseWire,
  parseWireDag,
  stringifyWire,
  stringifyWireDag,
} from "@/evaluation/wire";
import { sameValue } from "@/logic/terms";
import { safeStdlib } from "@/modules";
import { fromRational, ratio } from "@/numbers/exact";

const numerator = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -10_000, maximum: 10_000 }))
);
const denominator = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }))
);
const bigOffset = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000 }))
);
const simpleText = Arbitrary.schema(
  Schema.String.check(Schema.isMaxLength(20))
);

describe("wire JSON codec for exact Lion values", () => {
  it.effect.prop(
    "round-trips every rational fraction losslessly through JSON text",
    { d: denominator, n: numerator },
    ({ d, n }) =>
      Effect.gen(function* () {
        const value = fromRational(ratio(BigInt(n), BigInt(d)));
        const text = stringifyWire(value);
        // Must always be valid standard JSON.
        expect(() => JSON.parse(text)).not.toThrow();
        const decoded = yield* parseWire(text);
        expect(sameValue(decoded, value)).toBe(true);

        // Exact equality holds inside Lion evaluation too.
        const eq = yield* run(
          ["number/equals?", decoded, ["number/divide", n, d]],
          safeStdlib
        );
        expect(eq).toBe(true);
      })
  );

  it.effect.prop(
    "round-trips integers beyond 2^53 without precision loss",
    { offset: bigOffset },
    ({ offset }) =>
      Effect.gen(function* () {
        const huge = fromRational(
          ratio(9_007_199_254_740_992n + BigInt(offset))
        );
        const text = stringifyWire({ id: huge, nested: [huge] });
        const decoded = (yield* parseWire(text)) as {
          readonly id: unknown;
          readonly nested: readonly unknown[];
        };
        expect(sameValue(decoded.id, huge)).toBe(true);
        expect(sameValue(decoded.nested[0], huge)).toBe(true);
      })
  );

  it.effect.prop(
    "preserves user records that happen to contain wire tag keys",
    {
      d: denominator,
      n: numerator,
      text: simpleText,
    },
    ({ d, n, text }) =>
      Effect.gen(function* () {
        const exact = fromRational(ratio(BigInt(n), BigInt(d)));
        const original = {
          escapedCollision: { "$lion/escaped": { inner: text } },
          normal: [1, true, null, text, exact],
          rationalCollision: { "$lion/rational": ["not", "decoded"] },
          wrappedTwice: { "$lion/escaped": { "$lion/rational": [exact] } },
        };
        const viaPlainJson = JSON.parse(JSON.stringify(encodeWire(original)));
        const restored = yield* decodeWire(viaPlainJson);
        expect(sameValue(restored, original)).toBe(true);
      })
  );

  it.effect.prop(
    "rejects zero denominators and malformed rational pairs",
    { n: numerator },
    ({ n }) =>
      Effect.gen(function* () {
        const zeroDen = yield* Effect.exit(
          decodeWire({ "$lion/rational": [String(n), "0"] })
        );
        expect(Exit.isFailure(zeroDen)).toBe(true);

        const badPair = yield* Effect.exit(
          decodeWire({ "$lion/rational": [n, 1] })
        );
        expect(Exit.isFailure(badPair)).toBe(true);

        const badEscape = yield* Effect.exit(
          decodeWire({ "$lion/escaped": [n] })
        );
        expect(Exit.isFailure(badEscape)).toBe(true);
      })
  );

  it.effect.prop(
    "encodeWireDag / decodeWireDag round-trips exact rationals, repeated subtrees, and colliding $lion/dag tags losslessly",
    {
      d: denominator,
      n: numerator,
      repeats: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 8 }))
      ),
      text: simpleText,
    },
    ({ d, n, repeats, text }) =>
      Effect.gen(function* () {
        const exact = fromRational(ratio(BigInt(n), BigInt(d)));
        const sharedLeaf = {
          dagTagCollision: { "$lion/dag": 1 },
          label: text,
          value: exact,
        };
        let tree: unknown = sharedLeaf;
        for (let i = 0; i < repeats; i += 1) {
          tree = { left: tree, right: tree };
        }
        const dagText = stringifyWireDag(tree);
        const plainText = stringifyWire(tree);
        expect(() => JSON.parse(dagText)).not.toThrow();
        // Repeated diamond tree compresses strictly smaller than plain wire JSON.
        expect(dagText.length).toBeLessThan(plainText.length);
        const restored = yield* parseWireDag(dagText);
        expect(sameValue(restored, tree)).toBe(true);
      }),
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "decodeWireDag enforces forward-only acyclicity and blocks billion-laughs expansion bombs with LogicError",
    {
      depth: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 14, maximum: 22 }))
      ),
      maxNodes: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 4000 }))
      ),
    },
    ({ depth, maxNodes }) =>
      Effect.gen(function* () {
        const bombNodes: unknown[] = [[0, "x"]];
        for (let i = 1; i <= depth; i += 1) {
          bombNodes.push([1, [i - 1, i - 1]]);
        }
        const bombDoc = { "$lion/dag": 1, nodes: bombNodes, root: depth };
        const budgetExit = yield* Effect.exit(
          decodeWireDag(bombDoc, { maxExpandedNodes: maxNodes })
        );
        expect(Exit.isFailure(budgetExit)).toBe(true);

        // Self-reference (ref === idx) and forward reference (ref > idx) must fail.
        const selfCycle = yield* Effect.exit(
          decodeWireDag({ "$lion/dag": 1, nodes: [[1, [0]]], root: 0 })
        );
        expect(Exit.isFailure(selfCycle)).toBe(true);

        const forwardRef = yield* Effect.exit(
          decodeWireDag({
            "$lion/dag": 1,
            nodes: [
              [1, [1]],
              [0, "later"],
            ],
            root: 0,
          })
        );
        expect(Exit.isFailure(forwardRef)).toBe(true);

        // Duplicate key inside an object record must fail.
        const dupKey = yield* Effect.exit(
          decodeWireDag({
            "$lion/dag": 1,
            nodes: [
              [0, "k"],
              [0, 1],
              [2, [0, 1, 0, 1]],
            ],
            root: 2,
          })
        );
        expect(Exit.isFailure(dupKey)).toBe(true);

        // Smoke-check encodeWireDag always produces valid $lion/dag v1 envelope.
        const small = encodeWireDag({ ok: true });
        expect(small["$lion/dag"]).toBe(1);
      }),
    { arbitrary: { runs: 25 } }
  );
});
