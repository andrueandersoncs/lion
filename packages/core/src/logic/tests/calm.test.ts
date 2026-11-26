import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import {
  analyzeCalm,
  extractMonotonicDelta,
  mergeMonotonicDelta,
} from "@/logic/calm";
import { LogicDatabase } from "@/logic/database";
import { sameValue } from "@/logic/terms";
import { safeStdlib } from "@/modules";

const nodeId = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))
);
const metricVal = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 }))
);

const edgeListArb = Arbitrary.array(Arbitrary.all({ a: nodeId, b: nodeId }), {
  maxLength: 6,
  minLength: 1,
});

const metricListArb = Arbitrary.array(
  Arbitrary.all({ k: nodeId, v: metricVal }),
  { maxLength: 6, minLength: 1 }
);

const initMonotonicDb = () =>
  Effect.gen(function* () {
    const db = new LogicDatabase();
    yield* run(
      [
        "begin",
        ["relation", "edge", ["from", "to"]],
        ["relation", "reach", ["from", "to"]],
        ["rule", ["reach", "?x", "?y"], ["edge", "?x", "?y"]],
        [
          "rule",
          ["reach", "?x", "?z"],
          ["edge", "?x", "?y"],
          ["reach", "?y", "?z"],
        ],
        [
          "relation",
          "peak",
          ["node", "val"],
          { key: ["node"], merge: { val: "aggregate/max" } },
        ],
        [
          "relation",
          "low",
          ["node", "val"],
          { key: ["node"], merge: { val: "aggregate/min" } },
        ],
      ],
      safeStdlib,
      { database: db }
    );
    return db;
  });

describe("CALM monotonicity analysis and coordination-free lattice sync", () => {
  it.effect.prop(
    "classifies monotonic/lattice programs as coordination-free and pinpoints non-monotonic boundaries",
    { threshold: metricVal },
    ({ threshold }) =>
      Effect.gen(function* () {
        const mono = yield* initMonotonicDb();
        const monoReport = analyzeCalm(mono);
        expect(monoReport.coordinationFree).toBe(true);
        expect(monoReport.coordinatedRelations).toEqual([]);
        expect(monoReport.confluentRelations).toEqual([
          "edge",
          "low",
          "peak",
          "reach",
        ]);

        // Add non-monotonic points of order: unmerged keyed upsert, negation,
        // non-lattice sum aggregate, transitive dependency, and invariant.
        const mixed = yield* initMonotonicDb();
        yield* run(
          [
            "begin",
            ["relation", "kv", ["k", "v"], { key: ["k"] }],
            ["relation", "kv_view", ["k", "v"]],
            ["rule", ["kv_view", "?k", "?v"], ["kv", "?k", "?v"]],
            ["relation", "isolated", ["node"]],
            [
              "rule",
              ["isolated", "?n"],
              ["peak", "?n", "?_"],
              ["not", ["edge", "?n", "?_"]],
            ],
            ["relation", "total", ["n", "s"]],
            [
              "rule",
              ["total", "?n", ["aggregate/sum", "?v"]],
              ["peak", "?n", "?v"],
            ],
            [
              "invariant",
              [
                "and",
                ["peak", "?_", "?v"],
                ["number/lessThan", "?v", threshold - 1000],
              ],
              { assert: "none" },
            ],
          ],
          safeStdlib,
          { database: mixed }
        );

        const mixedReport = analyzeCalm(mixed);
        expect(mixedReport.coordinationFree).toBe(false);
        expect(mixedReport.confluentRelations).toEqual([
          "edge",
          "low",
          "peak",
          "reach",
        ]);
        expect(mixedReport.coordinatedRelations).toEqual([
          "isolated",
          "kv",
          "kv_view",
          "total",
        ]);

        const kinds = new Set(mixedReport.points.map((p) => p.kind));
        expect(kinds.has("unmerged-keyed-upsert")).toBe(true);
        expect(kinds.has("dependency")).toBe(true);
        expect(kinds.has("negation")).toBe(true);
        expect(kinds.has("non-lattice-aggregate")).toBe(true);
        expect(kinds.has("invariant")).toBe(true);

        // Extracting a delta for a coordinated relation is refused.
        const refusedExtract = yield* Effect.exit(
          extractMonotonicDelta(mixed, ["kv"])
        );
        expect(Exit.isFailure(refusedExtract)).toBe(true);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "merges monotonic and lattice deltas commutatively, associatively, and idempotently across replicas",
    {
      edgesA: edgeListArb,
      edgesB: edgeListArb,
      metricsA: metricListArb,
      metricsB: metricListArb,
    },
    ({ edgesA, edgesB, metricsA, metricsB }) =>
      Effect.gen(function* () {
        const replicaA = yield* initMonotonicDb();
        const replicaB = yield* initMonotonicDb();

        yield* run(
          [
            "fact",
            ...edgesA.map(({ a, b }) => ["edge", `n${a}`, `n${b}`]),
            ...metricsA.map(({ k, v }) => [
              "peak",
              `n${k}`,
              ["number/divide", v, 3],
            ]),
            ...metricsA.map(({ k, v }) => [
              "low",
              `n${k}`,
              ["number/divide", v, 3],
            ]),
          ],
          safeStdlib,
          { database: replicaA }
        );
        yield* run(
          [
            "fact",
            ...edgesB.map(({ a, b }) => ["edge", `n${a}`, `n${b}`]),
            ...metricsB.map(({ k, v }) => [
              "peak",
              `n${k}`,
              ["number/divide", v, 3],
            ]),
            ...metricsB.map(({ k, v }) => [
              "low",
              `n${k}`,
              ["number/divide", v, 3],
            ]),
          ],
          safeStdlib,
          { database: replicaB }
        );

        const deltaA = yield* extractMonotonicDelta(replicaA);
        const deltaB = yield* extractMonotonicDelta(replicaB);

        // Target 1: merge A then B.
        const targetAB = yield* initMonotonicDb();
        yield* mergeMonotonicDelta(targetAB, deltaA, safeStdlib);
        yield* mergeMonotonicDelta(targetAB, deltaB, safeStdlib);

        // Target 2: merge B then A, then replay A and B (commutativity + idempotence).
        const targetBA = yield* initMonotonicDb();
        yield* mergeMonotonicDelta(targetBA, deltaB, safeStdlib);
        yield* mergeMonotonicDelta(targetBA, deltaA, safeStdlib);
        yield* mergeMonotonicDelta(targetBA, deltaA, safeStdlib);
        yield* mergeMonotonicDelta(targetBA, deltaB, safeStdlib);

        const checkQuery = {
          low: ["query", ["low", "?n", "?v"], { order: "n" }],
          peak: ["query", ["peak", "?n", "?v"], { order: "n" }],
          reach: ["query", ["reach", "?x", "?y"], { order: ["x", "y"] }],
        };

        const ansAB = yield* run(checkQuery, safeStdlib, {
          database: targetAB,
        });
        const ansBA = yield* run(checkQuery, safeStdlib, {
          database: targetBA,
        });
        expect(sameValue(ansAB, ansBA)).toBe(true);
      })
  );
});
