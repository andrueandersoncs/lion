/**
 * Property-based tests for deterministic aggregate join-fanout detection in
 * `@lionlang/core/analysis/lint`:
 * - Warns when a rule aggregates a measured relation joined with a repeating
 *   detail relation on a non-unique column (via declared `key` OR live database
 *   profiling), and verifies that the actual derived sum is inflated.
 * - Stays silent when the join covers the detail relation's key (1-to-1) or
 *   uses an idempotent / deduplicating aggregate (`max`, `min`, `countUnique`).
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { lint } from "@/analysis/lint";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import { stdlib } from "@/modules";

const posInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 500 }))
);
const fanoutCount = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 5 }))
);
const aggKind = Arbitrary.schema(
  Schema.Literals(["aggregate/sum", "aggregate/count", "aggregate/mean"])
);
const safeAggKind = Arbitrary.schema(
  Schema.Literals(["aggregate/max", "aggregate/min", "aggregate/countUnique"])
);

describe("aggregate join-fanout lint", () => {
  it.effect.prop(
    "warns whenever a row-duplication-sensitive aggregate joins a detail relation on a non-key column, and derived sum is inflated",
    { agg: aggKind, budget: posInt, fanout: fanoutCount },
    ({ agg, budget, fanout }) =>
      Effect.gen(function* () {
        const shipments = Array.from({ length: fanout }, (_, idx) => [
          "shipment",
          `sh-${idx + 1}`,
          "s1",
          idx + 1,
        ]);
        const program = [
          "begin",
          ["relation", "supplier", ["id", "budget"], { key: ["id"] }],
          [
            "relation",
            "shipment",
            ["id", "supplier_id", "qty"],
            { key: ["id"] },
          ],
          ["relation", "report", ["metric"]],
          ["fact", ["supplier", "s1", budget], ...shipments],
          [
            "rule",
            ["report", [agg, "?b"]],
            ["supplier", "?s", "?b"],
            ["shipment", "?sh", "?s", "?q"],
          ],
          ["find", "?m", ["report", "?m"]],
        ];
        const warnings = yield* lint(program);
        expect(
          warnings.some(
            (w) =>
              w.warning.includes(agg) &&
              w.warning.includes('"shipment"') &&
              w.warning.includes('"supplier_id"')
          )
        ).toBe(true);

        if (agg === "aggregate/sum") {
          const rows = (yield* run(program, stdlib)) as number[];
          expect(rows[0]).toBe(budget * fanout);
        }
      }),
    { fastCheck: { numRuns: 20 } }
  );

  it.effect.prop(
    "detects join fanout via live database profiling even when no key is declared",
    { budget: posInt, fanout: fanoutCount },
    ({ budget, fanout }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const shipments = Array.from({ length: fanout }, (_, idx) => [
          "shipment",
          `sh-${idx + 1}`,
          "s1",
        ]);
        yield* run(
          [
            "begin",
            ["relation", "supplier", ["id", "budget"]],
            ["relation", "shipment", ["id", "supplier_id"]],
            ["fact", ["supplier", "s1", budget], ...shipments],
          ],
          stdlib,
          { database: db }
        );

        const ruleProgram = [
          "begin",
          ["relation", "report", ["total"]],
          [
            "rule",
            ["report", ["aggregate/sum", "?b"]],
            ["supplier", "?s", "?b"],
            ["shipment", "?sh", "?s"],
          ],
        ];
        const warnings = yield* lint(ruleProgram, [...db.relations.keys()], db);
        expect(
          warnings.some(
            (w) =>
              w.warning.includes("aggregate/sum") &&
              w.warning.includes('"shipment"')
          )
        ).toBe(true);
      }),
    { fastCheck: { numRuns: 15 } }
  );

  it.effect.prop(
    "stays silent for 1-to-1 key-covered joins and idempotent/deduplicating aggregates",
    { budget: posInt, safeAgg: safeAggKind },
    ({ budget, safeAgg }) =>
      Effect.gen(function* () {
        const oneToOneProgram = [
          "begin",
          ["relation", "supplier", ["id", "budget"], { key: ["id"] }],
          [
            "relation",
            "profile",
            ["supplier_id", "tier"],
            { key: ["supplier_id"] },
          ],
          ["relation", "report", ["total"]],
          ["fact", ["supplier", "s1", budget], ["profile", "s1", "gold"]],
          [
            "rule",
            ["report", ["aggregate/sum", "?b"]],
            ["supplier", "?s", "?b"],
            ["profile", "?s", "?t"],
          ],
        ];
        const safeAggProgram = [
          "begin",
          ["relation", "supplier", ["id", "budget"], { key: ["id"] }],
          [
            "relation",
            "shipment",
            ["id", "supplier_id", "qty"],
            { key: ["id"] },
          ],
          ["relation", "report", ["metric"]],
          [
            "rule",
            ["report", [safeAgg, "?b"]],
            ["supplier", "?s", "?b"],
            ["shipment", "?sh", "?s", "?q"],
          ],
        ];
        const w1 = yield* lint(oneToOneProgram);
        const w2 = yield* lint(safeAggProgram);
        expect(w1.filter((w) => w.warning.includes("inflated"))).toEqual([]);
        expect(w2.filter((w) => w.warning.includes("inflated"))).toEqual([]);
      }),
    { fastCheck: { numRuns: 15 } }
  );
});
