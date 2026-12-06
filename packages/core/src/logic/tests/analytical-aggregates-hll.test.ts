import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { readJson } from "@/evaluation/reading";
import {
  BUILTIN_AGGREGATE_KINDS,
  isFanoutSensitiveAggregateKind,
} from "@/logic/aggregate-kernel";
import { AGGREGATORS, isMultiplicitySensitive } from "@/logic/aggregates";
import {
  hllApproxCountDistinct,
  hllEmpty,
  hllEstimate,
  hllFromValues,
  hllMerge,
} from "@/logic/hyperloglog";
import { approxStdlib, safeStdlib, stdlib } from "@/modules";
import {
  compareNumbers,
  difference,
  type LionNumber,
  product,
  quotient,
} from "@/numbers/exact";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const numList = (minLength: number, maxLength: number) =>
  Arbitrary.array(int(-500, 500), { maxLength, minLength });

describe("exact rational analytical aggregates", () => {
  it.effect.prop(
    "aggregate/quantile satisfies boundary, median-equivalence, monotonicity, and 1-arg/2-arg/rule-head equivalence",
    {
      nums: numList(1, 14),
      p1Num: int(0, 10),
      p2Num: int(0, 10),
    },
    ({ nums, p1Num, p2Num }) =>
      Effect.gen(function* () {
        const loP = Math.min(p1Num, p2Num) / 10;
        const hiP = Math.max(p1Num, p2Num) / 10;
        const facts = nums.map((x, idx) => ["sample", idx, x]);
        const program = [
          "begin",
          ["relation", "sample", ["id", "x"]],
          ["fact", ...facts],
          ["relation", "qstats", ["q0", "q50", "q100", "qLo", "qHi"]],
          [
            "rule",
            [
              "qstats",
              ["aggregate/quantile", ["array/make", 0, "?x"]],
              ["aggregate/quantile", ["array/make", 0.5, "?x"]],
              ["aggregate/quantile", ["array/make", 1, "?x"]],
              ["aggregate/quantile", ["array/make", loP, "?x"]],
              ["aggregate/quantile", ["array/make", hiP, "?x"]],
            ],
            ["sample", "?id", "?x"],
          ],
          {
            med: ["aggregate/median", ["quote", nums]],
            min: ["aggregate/min", ["quote", nums]],
            max: ["aggregate/max", ["quote", nums]],
            plain2Arg: ["aggregate/quantile", ["quote", nums], loP],
            plain1Arg: [
              "aggregate/quantile",
              ["quote", nums.map((x) => [loP, x])],
            ],
            rule: ["query", ["qstats", "?q0", "?q50", "?q100", "?qLo", "?qHi"]],
          },
        ];
        const out = (yield* run(program, stdlib)) as {
          readonly med: LionNumber;
          readonly min: LionNumber;
          readonly max: LionNumber;
          readonly plain2Arg: LionNumber;
          readonly plain1Arg: LionNumber;
          readonly rule: readonly {
            readonly q0: LionNumber;
            readonly q50: LionNumber;
            readonly q100: LionNumber;
            readonly qLo: LionNumber;
            readonly qHi: LionNumber;
          }[];
        };
        const row = out.rule[0];
        if (row === undefined) {
          throw new Error("Expected qstats row");
        }
        expect(compareNumbers(row.q0, out.min)).toBe(0);
        expect(compareNumbers(row.q100, out.max)).toBe(0);
        expect(compareNumbers(row.q50, out.med)).toBe(0);
        expect(compareNumbers(row.qLo, out.plain2Arg)).toBe(0);
        expect(compareNumbers(row.qLo, out.plain1Arg)).toBe(0);
        expect(compareNumbers(row.qLo, row.qHi)).toBeLessThanOrEqual(0);
        expect(compareNumbers(out.min, row.qLo)).toBeLessThanOrEqual(0);
        expect(compareNumbers(row.qHi, out.max)).toBeLessThanOrEqual(0);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "aggregate/variance and aggregate/varianceSample are exact, non-negative, shift-invariant, and quadratically homogeneous",
    {
      nums: numList(2, 12),
      shift: int(-200, 200),
      scale: int(-10, 10),
    },
    ({ nums, shift, scale }) =>
      Effect.gen(function* () {
        const shifted = nums.map((x) => x + shift);
        const scaled = nums.map((x) => x * scale);
        const program = [
          "begin",
          {
            v: ["aggregate/variance", ["quote", nums]],
            vs: ["aggregate/varianceSample", ["quote", nums]],
            vShift: ["aggregate/variance", ["quote", shifted]],
            vScale: ["aggregate/variance", ["quote", scaled]],
          },
        ];
        const out = (yield* run(program, stdlib)) as {
          readonly v: LionNumber;
          readonly vs: LionNumber;
          readonly vShift: LionNumber;
          readonly vScale: LionNumber;
        };
        expect(compareNumbers(out.v, 0)).toBeGreaterThanOrEqual(0);
        expect(compareNumbers(out.vs, 0)).toBeGreaterThanOrEqual(0);
        expect(compareNumbers(out.v, out.vShift)).toBe(0);
        const expectedScaled = product(out.v, scale * scale);
        expect(compareNumbers(out.vScale, expectedScaled)).toBe(0);
        const expectedSample = quotient(
          product(out.v, nums.length),
          nums.length - 1
        ) as LionNumber;
        expect(compareNumbers(out.vs, expectedSample)).toBe(0);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "aggregate/covar and aggregate/covarSample are symmetric, shift-invariant, and match variance on identical pairs",
    {
      xs: numList(2, 10),
      shiftX: int(-100, 100),
      shiftY: int(-100, 100),
    },
    ({ xs, shiftX, shiftY }) =>
      Effect.gen(function* () {
        const ys = xs.map((x, i) => x * 2 - i * 3 + 5);
        const pairs = xs.map((x, i) => [x, ys[i] ?? 0]);
        const swapped = xs.map((x, i) => [ys[i] ?? 0, x]);
        const shifted = xs.map((x, i) => [x + shiftX, (ys[i] ?? 0) + shiftY]);
        const selfPairs = xs.map((x) => [x, x]);
        const program = [
          "begin",
          {
            cxy: ["aggregate/covar", ["quote", pairs]],
            cyx: ["aggregate/covar", ["quote", swapped]],
            cShift: ["aggregate/covar", ["quote", shifted]],
            cSelf: ["aggregate/covar", ["quote", selfPairs]],
            vX: ["aggregate/variance", ["quote", xs]],
            csxy: ["aggregate/covarSample", ["quote", pairs]],
            csyx: ["aggregate/covarSample", ["quote", swapped]],
          },
        ];
        const out = (yield* run(program, stdlib)) as {
          readonly cxy: LionNumber;
          readonly cyx: LionNumber;
          readonly cShift: LionNumber;
          readonly cSelf: LionNumber;
          readonly vX: LionNumber;
          readonly csxy: LionNumber;
          readonly csyx: LionNumber;
        };
        expect(compareNumbers(out.cxy, out.cyx)).toBe(0);
        expect(compareNumbers(out.cxy, out.cShift)).toBe(0);
        expect(compareNumbers(out.cSelf, out.vX)).toBe(0);
        expect(compareNumbers(out.csxy, out.csyx)).toBe(0);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "aggregate/histogram and aggregate/binnedHistogram conserve total counts and exact rational bin boundaries",
    {
      nums: numList(1, 20),
      bins: int(1, 8),
    },
    ({ nums, bins }) =>
      Effect.gen(function* () {
        const program = [
          "begin",
          {
            hist: ["aggregate/histogram", ["quote", nums]],
            distinct: ["aggregate/countUnique", ["quote", nums]],
            binned2: ["aggregate/binnedHistogram", ["quote", nums], bins],
            binned1: [
              "aggregate/binnedHistogram",
              ["quote", nums.map((x) => [bins, x])],
            ],
            min: ["aggregate/min", ["quote", nums]],
            max: ["aggregate/max", ["quote", nums]],
          },
        ];
        const out = (yield* run(program, stdlib)) as {
          readonly hist: readonly [number, number][];
          readonly distinct: number;
          readonly binned2: readonly {
            readonly count: number;
            readonly lower: LionNumber;
            readonly upper: LionNumber;
          }[];
          readonly binned1: readonly {
            readonly count: number;
            readonly lower: LionNumber;
            readonly upper: LionNumber;
          }[];
          readonly min: LionNumber;
          readonly max: LionNumber;
        };
        expect(out.hist.length).toBe(out.distinct);
        expect(out.hist.reduce((acc, [, c]) => acc + c, 0)).toBe(nums.length);
        expect(out.binned2).toEqual(out.binned1);
        expect(out.binned2.reduce((acc, b) => acc + b.count, 0)).toBe(
          nums.length
        );
        const firstBin = out.binned2[0];
        const lastBin = out.binned2.at(-1);
        expect(firstBin).toBeDefined();
        expect(lastBin).toBeDefined();
        if (firstBin !== undefined && lastBin !== undefined) {
          expect(compareNumbers(firstBin.lower, out.min)).toBe(0);
          expect(compareNumbers(lastBin.upper, out.max)).toBe(0);
        }
        for (let i = 0; i + 1 < out.binned2.length; i++) {
          const cur = out.binned2[i];
          const nxt = out.binned2[i + 1];
          if (cur !== undefined && nxt !== undefined) {
            expect(compareNumbers(cur.upper, nxt.lower)).toBe(0);
          }
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "aggregate/lttb preserves endpoints, output length min(n, threshold), sorted x order, and exact input subset",
    {
      ys: numList(2, 24),
      threshold: int(2, 10),
    },
    ({ ys, threshold }) =>
      Effect.gen(function* () {
        const pts: [number, number][] = ys.map((y, idx) => [idx * 10, y]);
        const reversed = [...pts].reverse();
        const program = [
          "begin",
          {
            down: ["aggregate/lttb", ["quote", pts], threshold],
            downRev: ["aggregate/lttb", ["quote", reversed], threshold],
            down1Arg: [
              "aggregate/lttb",
              ["quote", pts.map(([x, y]) => [threshold, x, y])],
            ],
          },
        ];
        const out = (yield* run(program, stdlib)) as {
          readonly down: readonly [LionNumber, LionNumber][];
          readonly downRev: readonly [LionNumber, LionNumber][];
          readonly down1Arg: readonly [LionNumber, LionNumber][];
        };
        expect(out.down).toEqual(out.downRev);
        expect(out.down).toEqual(out.down1Arg);
        expect(out.down.length).toBe(Math.min(pts.length, threshold));
        expect(out.down[0]).toEqual(pts[0]);
        expect(out.down.at(-1)).toEqual(pts.at(-1));
        const ptKeys = new Set(pts.map(([x, y]) => `${x},${y}`));
        for (let i = 0; i < out.down.length; i++) {
          const pt = out.down[i];
          if (pt === undefined) {
            continue;
          }
          const [x, y] = pt;
          expect(ptKeys.has(`${x},${y}`)).toBe(true);
          const prev = out.down[i - 1];
          if (i > 0 && prev !== undefined) {
            expect(compareNumbers(prev[0], x)).toBeLessThanOrEqual(0);
          }
        }
      }),
    { arbitrary: { runs: 20 } }
  );
});

describe("opt-in Otmar Ertl HyperLogLog lattice sketches & strict proof separation", () => {
  it.prop(
    "hllMerge forms a CALM join-semilattice (commutative, associative, idempotent, empty identity, homomorphic union)",
    {
      a: Arbitrary.array(int(0, 1000), { maxLength: 30, minLength: 0 }),
      b: Arbitrary.array(int(0, 1000), { maxLength: 30, minLength: 0 }),
      c: Arbitrary.array(int(0, 1000), { maxLength: 30, minLength: 0 }),
    },
    ({ a, b, c }) => {
      const sa = hllFromValues(a, 6);
      const sb = hllFromValues(b, 6);
      const sc = hllFromValues(c, 6);
      const empty = hllEmpty(6);
      expect(hllMerge(sa, sb)).toEqual(hllMerge(sb, sa));
      expect(hllMerge(hllMerge(sa, sb), sc)).toEqual(
        hllMerge(sa, hllMerge(sb, sc))
      );
      expect(hllMerge(sa, sa)).toEqual(sa);
      expect(hllMerge(empty, sa)).toEqual(sa);
      expect(hllMerge(sa, sb)).toEqual(hllFromValues([...a, ...b], 6));
      expect(hllEstimate(empty)).toBe(0);
    },
    { arbitrary: { runs: 30 } }
  );

  it("Otmar Ertl estimator accurately estimates distinct counts across small and medium cardinalities", () => {
    expect(hllApproxCountDistinct([], 10)).toBe(0);
    const items500 = Array.from({ length: 500 }, (_, i) => `user-${i}`);
    const est500 = hllApproxCountDistinct([...items500, ...items500], 10);
    // p=10 -> m=1024 -> standard error ~3.25%, 3*SE ~10%
    expect(est500).toBeGreaterThan(440);
    expect(est500).toBeLessThan(560);
  });

  it.effect(
    "sketch/* is strictly opt-in (absent from stdlib/safeStdlib) and explicitly rejected by exact symbolic proofs",
    () =>
      Effect.gen(function* () {
        expect("sketch/hll-empty" in stdlib).toBe(false);
        expect("sketch/hll-empty" in safeStdlib).toBe(false);
        expect("sketch/hll-empty" in approxStdlib).toBe(true);

        // Works when opted into approxStdlib
        const approxOut = (yield* run(
          [
            "begin",
            [
              "define",
              "s1",
              ["sketch/hll-from", ["quote", ["a", "b", "c"]], 8],
            ],
            [
              "define",
              "s2",
              ["sketch/hll-from", ["quote", ["c", "d", "e"]], 8],
            ],
            ["define", "merged", ["sketch/hll-merge", "s1", "s2"]],
            ["sketch/hll-estimate", "merged"],
          ],
          approxStdlib
        )) as number;
        expect(approxOut).toBeGreaterThan(3);
        expect(approxOut).toBeLessThan(8);

        // Strictly refused inside proof/prove with explicit separation reason
        const proofErr = yield* run(
          [
            "proof/prove",
            [
              "not",
              [
                "exists",
                ["?x"],
                [
                  "and",
                  ["schema/fits?", "?x", "value/integer?"],
                  [
                    "=",
                    [
                      "sketch/approx-count-distinct",
                      ["array/make", "?x", 2, 3],
                    ],
                    3,
                  ],
                ],
              ],
            ],
          ],
          approxStdlib
        ).pipe(
          Effect.flip,
          Effect.map((e) => String((e as { message?: unknown }).message))
        );
        expect(proofErr).toContain("approximate sketch/approx-count-distinct");

        // Also refused for sketch/hll-estimate and sketch/hll-merge inside proof/prove
        const estimateErr = yield* run(
          [
            "proof/prove",
            [
              "not",
              [
                "exists",
                ["?x"],
                [
                  "and",
                  ["schema/fits?", "?x", "value/integer?"],
                  [
                    "number/greaterThan",
                    [
                      "sketch/hll-estimate",
                      ["sketch/hll-add", ["sketch/hll-empty", 8], "?x"],
                    ],
                    0,
                  ],
                ],
              ],
            ],
          ],
          approxStdlib
        ).pipe(
          Effect.flip,
          Effect.map((e) => String((e as { message?: unknown }).message))
        );
        expect(estimateErr).toContain("approximate sketch/hll-add");
      })
  );

  it.prop(
    "BUILTIN_AGGREGATE_KINDS, AGGREGATORS, and isMultiplicitySensitive stay single-sourced with aggregate-kernel",
    {
      idx: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({
            minimum: 0,
            maximum: BUILTIN_AGGREGATE_KINDS.length - 1,
          })
        )
      ),
    },
    ({ idx }) => {
      expect(Object.keys(AGGREGATORS)).toEqual([...BUILTIN_AGGREGATE_KINDS]);
      const kind = BUILTIN_AGGREGATE_KINDS[idx] as string;
      expect(isMultiplicitySensitive(kind)).toBe(
        isFanoutSensitiveAggregateKind(kind)
      );
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "sketch/hll-merge composes natively as a keyed Datalog relation lattice merge with assuming regardless of arrival order",
    {
      a: Arbitrary.array(int(0, 200), { maxLength: 15, minLength: 1 }),
      b: Arbitrary.array(int(0, 200), { maxLength: 15, minLength: 1 }),
      extra: Arbitrary.array(int(0, 200), { maxLength: 10, minLength: 1 }),
    },
    ({ a, b, extra }) =>
      Effect.gen(function* () {
        const makeProg = (order: readonly (readonly number[])[]) => [
          "begin",
          [
            "relation",
            "bucket",
            ["k", "sk"],
            {
              key: ["k"],
              merge: {
                sk: ["lambda", ["x", "y"], ["sketch/hll-merge", "x", "y"]],
              },
            },
          ],
          [
            "fact",
            ...order.map((vals) => [
              "bucket",
              "g",
              ["sketch/hll-from", ["quote", vals], 6],
            ]),
          ],
          {
            base: ["query", ["bucket", "g", "?sk"]],
            assumed: [
              "assuming",
              [
                "fact",
                ["bucket", "g", ["sketch/hll-from", ["quote", extra], 6]],
              ],
              ["query", ["bucket", "g", "?sk"]],
            ],
          },
        ];
        const fwd = (yield* run(makeProg([a, b]), approxStdlib)) as {
          readonly base: readonly { readonly sk: unknown }[];
          readonly assumed: readonly { readonly sk: unknown }[];
        };
        const rev = (yield* run(makeProg([b, a]), approxStdlib)) as {
          readonly base: readonly { readonly sk: unknown }[];
          readonly assumed: readonly { readonly sk: unknown }[];
        };
        expect(fwd.base[0]?.sk).toEqual(rev.base[0]?.sk);
        expect(fwd.base[0]?.sk).toEqual(hllFromValues([...a, ...b], 6));
        expect(fwd.assumed[0]?.sk).toEqual(
          hllFromValues([...a, ...b, ...extra], 6)
        );
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect(
    "standalone Lion formal specification & TLA+ model (analytical-aggregates-and-hll.json) verifies all proofs",
    () =>
      Effect.gen(function* () {
        const examplePath = fileURLToPath(
          new URL(
            "../../../../examples/analytical-aggregates-and-hll.json",
            import.meta.url
          )
        );
        const program = yield* readJson(readFileSync(examplePath, "utf8"));
        const out = (yield* run(program, stdlib)) as {
          readonly analytics: readonly {
            readonly p50: LionNumber;
            readonly p90: LionNumber;
            readonly var_pop: LionNumber;
            readonly var_samp: LionNumber;
            readonly cov_pop: LionNumber;
            readonly bins: readonly { readonly count: number }[];
            readonly downsampled: readonly [LionNumber, LionNumber][];
          }[];
          readonly hll_lattice_valid: boolean;
          readonly shift_invariance_unsat: boolean;
          readonly hll_rank_bounds_valid: boolean;
          readonly tla_invariant_valid: boolean;
          readonly tla_bmc_bug_caught: boolean;
          readonly tla_liveness_wf_valid: boolean;
          readonly tla_liveness_sf_valid: boolean;
          readonly tla_refines_valid: boolean;
        };
        expect(out.hll_lattice_valid).toBe(true);
        expect(out.shift_invariance_unsat).toBe(true);
        expect(out.hll_rank_bounds_valid).toBe(true);
        expect(out.tla_invariant_valid).toBe(true);
        expect(out.tla_bmc_bug_caught).toBe(true);
        expect(out.tla_liveness_wf_valid).toBe(true);
        expect(out.tla_liveness_sf_valid).toBe(true);
        expect(out.tla_refines_valid).toBe(true);

        const row = out.analytics[0];
        if (row === undefined) {
          throw new Error("Expected service_analytics row");
        }
        expect(compareNumbers(row.p50, 30)).toBe(0);
        expect(compareNumbers(row.p90, 46)).toBe(0);
        expect(compareNumbers(row.var_pop, 200)).toBe(0);
        expect(compareNumbers(row.var_samp, 250)).toBe(0);
        expect(compareNumbers(row.cov_pop, 300)).toBe(0);
        expect(row.bins.reduce((acc, b) => acc + b.count, 0)).toBe(5);
        expect(row.downsampled.length).toBe(3);
        // Nanosecond timestamps preserved with exact BigInt precision
        const firstPt = row.downsampled[0];
        const lastPt = row.downsampled[2];
        expect(firstPt).toBeDefined();
        expect(lastPt).toBeDefined();
        if (firstPt !== undefined && lastPt !== undefined) {
          expect(compareNumbers(difference(lastPt[0], firstPt[0]), 4)).toBe(0);
        }
      })
  );
});
