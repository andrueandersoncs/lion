import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  evaluateTostEquivalence,
  hierarchicalClusterBootstrap,
  holmBonferroniAdjust,
  pairedInteractionDiD,
  pairedSignFlipPermutation,
  stratifiedCompare,
  type TaskObservation,
  wilcoxonSignedRank,
} from "../harness-stats.ts";

const scoreArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
);

const pValArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
).pipe((arb) => Arbitrary.map(arb, (n) => n / 1000));

const taskListArb = Arbitrary.array(
  Arbitrary.all({
    baselineRounds: Arbitrary.array(scoreArb, { maxLength: 4, minLength: 2 }),
    treatmentRounds: Arbitrary.array(scoreArb, { maxLength: 4, minLength: 2 }),
  }),
  { maxLength: 20, minLength: 4 }
).pipe((arb) =>
  Arbitrary.map(arb, (rows): readonly TaskObservation[] =>
    rows.map((r, idx) => ({
      baselineRounds: r.baselineRounds,
      taskId: `t-${idx}`,
      treatmentRounds: r.treatmentRounds,
    }))
  )
);

describe("@lionlang/metrics paired task-level harness statistics", () => {
  it.prop(
    "pairedSignFlipPermutation is antisymmetric in delta, symmetric in pValue, and returns p=1 on identical arms",
    {
      seed: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000 }))
      ),
      tasks: taskListArb,
    },
    ({ seed, tasks }) => {
      const fwd = pairedSignFlipPermutation(tasks, { replicates: 300, seed });
      const swapped: TaskObservation[] = tasks.map((t) => ({
        baselineRounds: t.treatmentRounds,
        taskId: t.taskId,
        treatmentRounds: t.baselineRounds,
      }));
      const rev = pairedSignFlipPermutation(swapped, { replicates: 300, seed });

      expect(fwd.delta).toBeCloseTo(-rev.delta, 10);
      expect(fwd.pValue).toBeCloseTo(rev.pValue, 10);
      expect(fwd.pValue).toBeGreaterThan(0);
      expect(fwd.pValue).toBeLessThanOrEqual(1);

      const identical: TaskObservation[] = tasks.map((t) => ({
        baselineRounds: t.baselineRounds,
        taskId: t.taskId,
        treatmentRounds: t.baselineRounds,
      }));
      const idRes = pairedSignFlipPermutation(identical, {
        replicates: 100,
        seed,
      });
      expect(idRes.delta).toBe(0);
      expect(idRes.pValue).toBe(1);
    }
  );

  it.prop(
    "hierarchicalClusterBootstrap nests 90% CI inside 95% CI and is deterministic under a fixed seed",
    {
      seed: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000 }))
      ),
      tasks: taskListArb,
    },
    ({ seed, tasks }) => {
      const a = hierarchicalClusterBootstrap(tasks, { replicates: 400, seed });
      const b = hierarchicalClusterBootstrap(tasks, { replicates: 400, seed });
      expect(a).toEqual(b);
      expect(a.ci95.low).toBeLessThanOrEqual(a.ci90.low + 1e-12);
      expect(a.ci90.low).toBeLessThanOrEqual(a.ci90.high + 1e-12);
      expect(a.ci90.high).toBeLessThanOrEqual(a.ci95.high + 1e-12);
    }
  );

  it.prop(
    "wilcoxonSignedRank is invariant to sign-flip and positive scaling",
    {
      scale: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 25 }))
      ),
      tasks: taskListArb,
    },
    ({ scale, tasks }) => {
      const base = wilcoxonSignedRank(tasks);
      const flipped = wilcoxonSignedRank(
        tasks.map((t) => ({
          baselineRounds: t.treatmentRounds,
          taskId: t.taskId,
          treatmentRounds: t.baselineRounds,
        }))
      );
      const scaled = wilcoxonSignedRank(
        tasks.map((t) => ({
          baselineRounds: t.baselineRounds.map((v) => v * scale),
          taskId: t.taskId,
          treatmentRounds: t.treatmentRounds.map((v) => v * scale),
        }))
      );
      expect(base.statistic).toBeCloseTo(flipped.statistic, 10);
      expect(base.pValue).toBeCloseTo(flipped.pValue, 10);
      expect(base.statistic).toBeCloseTo(scaled.statistic, 10);
      expect(base.pValue).toBeCloseTo(scaled.pValue, 10);
      expect(base.pValue).toBeGreaterThanOrEqual(0);
      expect(base.pValue).toBeLessThanOrEqual(1);
    }
  );

  it.prop(
    "holmBonferroniAdjust preserves length, dominates raw p-values, stays in [0,1], and is monotone in sorted raw order",
    {
      pValues: Arbitrary.array(pValArb, { maxLength: 30, minLength: 1 }),
    },
    ({ pValues }) => {
      const adjusted = holmBonferroniAdjust(pValues);
      expect(adjusted.length).toBe(pValues.length);
      for (let i = 0; i < pValues.length; i += 1) {
        const raw = pValues[i] ?? 0;
        const adj = adjusted[i] ?? 1;
        expect(adj).toBeGreaterThanOrEqual(raw - 1e-12);
        expect(adj).toBeLessThanOrEqual(1);
      }
      const order = pValues
        .map((p, index) => ({ index, p }))
        .sort((a, b) => a.p - b.p);
      for (let k = 1; k < order.length; k += 1) {
        const prev = adjusted[order[k - 1]?.index ?? 0] ?? 0;
        const curr = adjusted[order[k]?.index ?? 0] ?? 0;
        expect(curr).toBeGreaterThanOrEqual(prev - 1e-12);
      }
      const smallestIdx = order[0]?.index ?? 0;
      expect(adjusted[smallestIdx]).toBeCloseTo(
        Math.min(1, (pValues[smallestIdx] ?? 0) * pValues.length),
        10
      );
    }
  );

  it.prop(
    "evaluateTostEquivalence, pairedInteractionDiD, and stratifiedCompare satisfy exact structural identities",
    {
      lift: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 6, maximum: 20 }))
      ),
      nTasks: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 18 }))
      ),
    },
    ({ lift, nTasks }) => {
      // Zero-difference tasks certify TOST equivalence for any positive margin.
      const zeroTasks: TaskObservation[] = Array.from(
        { length: nTasks },
        (_, i) => ({
          baselineRounds: [50, 50, 50],
          taskId: `z-${i}`,
          treatmentRounds: [50, 50, 50],
        })
      );
      expect(
        evaluateTostEquivalence(zeroTasks, 3, { replicates: 200 }).equivalent
      ).toBe(true);

      // Paired Crutch-to-Cage reversal: lower loses `-lift`, frontier gains `+lift` -> DiD = `2 * lift`.
      const lowerTasks: TaskObservation[] = Array.from(
        { length: nTasks },
        (_, i) => ({
          baselineRounds: [50 + (i % 3)],
          taskId: `tb-${i}`,
          treatmentRounds: [50 + (i % 3) - lift],
        })
      );
      const frontierTasks: TaskObservation[] = Array.from(
        { length: nTasks },
        (_, i) => ({
          baselineRounds: [60 + (i % 3)],
          taskId: `tb-${i}`,
          treatmentRounds: [60 + (i % 3) + lift],
        })
      );
      const didRes = pairedInteractionDiD({
        frontierTasks,
        lowerTasks,
        replicates: 400,
      });
      expect(didRes.matchedTasks).toBe(nTasks);
      expect(didRes.did).toBeCloseTo(2 * lift, 10);
      expect(didRes.did).toBeCloseTo(
        didRes.frontierDelta - didRes.lowerDelta,
        10
      );
      expect(didRes.pPerm).toBeLessThan(0.05);

      // Equal-N stratified settings yield identical macro and micro deltas.
      const eqStrat = stratifiedCompare(
        [
          { name: "lower", tasks: lowerTasks },
          { name: "frontier", tasks: frontierTasks },
        ],
        { replicates: 200 }
      );
      expect(eqStrat.macroDelta).toBeCloseTo(eqStrat.microDelta, 10);
      expect(eqStrat.macroDelta).toBeCloseTo(0, 10);

      // Unequal-N stratified microDelta lies strictly between min and max setting deltas.
      const uneqStrat = stratifiedCompare(
        [
          { name: "small-neg", tasks: lowerTasks.slice(0, 4) },
          { name: "large-pos", tasks: frontierTasks },
        ],
        { replicates: 200 }
      );
      expect(uneqStrat.microDelta).toBeGreaterThan(uneqStrat.macroDelta);
      expect(uneqStrat.microDelta).toBeLessThanOrEqual(lift + 1e-12);
      expect(uneqStrat.microDelta).toBeGreaterThanOrEqual(-lift - 1e-12);
    }
  );
});
