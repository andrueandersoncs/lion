import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  checkEvaluatorSanity,
  computeBasedOnDiff,
  DEFAULT_INVARIANCE_SAMPLE_CAP,
  evalKey,
} from "../loop.ts";
import {
  compareScenarioRuns,
  parseScenarioSpec,
  validateScenarioResult,
} from "../scenario-qa.ts";

const idSchema = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9_-]{2,12}$/)
);
const idArb = Arbitrary.schema(idSchema);
const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));
const idListArb = (minLength: number, maxLength: number) =>
  Arbitrary.schema(
    Schema.Array(idSchema).check(
      Schema.isMinLength(minLength),
      Schema.isMaxLength(maxLength)
    )
  );
const dedupeIds = (arr: readonly string[], minLength: number): string[] => {
  const uniq = [...new Set(arr)];
  while (uniq.length < minLength) {
    uniq.push(`item_${uniq.length}`);
  }
  return uniq;
};
const valuesArb = Arbitrary.schema(
  Schema.Array(
    Schema.Int.check(Schema.isBetween({ maximum: 100, minimum: 1 }))
  ).check(Schema.isMinLength(4), Schema.isMaxLength(20))
);
const commitArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[0-9a-f]{7}$/))
);
const boolArb = Arbitrary.schema(Schema.Boolean);

interface CheckReportModule {
  readonly allowedNumbersFromFacts: (
    facts: unknown,
    options?: Record<string, unknown>
  ) => Set<string>;
  readonly checkReportProse: (
    report: unknown,
    facts: unknown,
    options?: Record<string, unknown>
  ) => {
    readonly judgingWords: readonly string[];
    readonly ok: boolean;
    readonly problems: readonly string[];
    readonly ungroundedNumbers: readonly string[];
  };
  readonly extractProseNumbers: (
    text: string,
    options?: Record<string, unknown>
  ) => Set<string>;
  readonly findJudgingWords: (
    text: string,
    extraAllowedWords?: readonly string[]
  ) => readonly string[];
  readonly renderFallbackSummary: (facts: unknown) => {
    readonly groups: readonly {
      readonly items: readonly string[];
      readonly line: string;
      readonly title: string;
    }[];
    readonly summary: readonly string[];
  };
}

const loadCheckReport = (): Promise<CheckReportModule> =>
  import(
    resolve(
      import.meta.dirname,
      "../../../../skills/lion-research/scripts/check-report.mjs"
    )
  ) as Promise<CheckReportModule>;

describe("Stage-1 Autofit adoptions in @lionlang/metrics & lion-research", () => {
  it.effect.prop(
    "check-report.mjs grounds numbers (sign, %, direction), flags judging words but not hyphenated compounds, checks partitions, and renders valid fallback summaries",
    {
      baselineVal: intBetween(10, 90),
      gainPct: intBetween(1, 25),
      hallucinatedVal: intBetween(200, 999),
      itemIds: idListArb(2, 5),
      lossPct: intBetween(1, 25),
    },
    ({ baselineVal, gainPct, hallucinatedVal, itemIds: rawItemIds, lossPct }) =>
      Effect.promise(async () => {
        const itemIds = dedupeIds(rawItemIds, 2);
        const mod = await loadCheckReport();
        const facts = {
          baselineScore: `${baselineVal}.0`,
          gain: `+${gainPct}%`,
          items: itemIds.map((id, i) => ({
            id,
            status: i % 2 === 0 ? "kept" : "discarded",
          })),
          loss: `-${lossPct}%`,
          metric: "accuracy",
          title: "Experiment run",
        };

        // Grounded prose with hyphenated compound ("small-value") passes.
        const goodReport = {
          groups: [
            {
              items: itemIds,
              line: `Processed small-value columns with ${gainPct}% better accuracy.`,
              title: "All experiments",
            },
          ],
          summary: [
            `Baseline ${baselineVal}.0 changed by ${gainPct}% better on kept items and ${lossPct}% worse on discarded items.`,
          ],
        };
        const goodCheck = mod.checkReportProse(goodReport, facts, {
          expectedEntities: itemIds,
        });
        expect(goodCheck.ok).toBe(true);
        expect(goodCheck.judgingWords).toEqual([]);
        expect(goodCheck.ungroundedNumbers).toEqual([]);

        // Fabricated number + flipped sign + judging word + broken partition all fail.
        const badReport = {
          groups: [
            {
              items: [itemIds[0] ?? "x", itemIds[0] ?? "x", "unknown-entity"],
              line: `A significant ${hallucinatedVal} gain (${lossPct}% better).`,
              title: "Broken group",
            },
          ],
          summary: [`Promising result of +${lossPct}% worse on v1.2.3.`],
        };
        const badCheck = mod.checkReportProse(badReport, facts, {
          expectedEntities: itemIds,
        });
        expect(badCheck.ok).toBe(false);
        expect(badCheck.ungroundedNumbers).toContain(String(hallucinatedVal));
        expect(badCheck.judgingWords).toEqual(
          expect.arrayContaining(["promising", "significant"])
        );
        expect(
          badCheck.problems.some((p) => p.includes("unknown entity"))
        ).toBe(true);
        expect(
          badCheck.problems.some((p) => p.includes("more than one group"))
        ).toBe(true);

        // Deterministic fallback ALWAYS passes checkReportProse.
        const fallback = mod.renderFallbackSummary(facts);
        const fallbackCheck = mod.checkReportProse(fallback, facts, {
          expectedEntities: itemIds,
        });
        expect(fallbackCheck.ok).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "evalKey is canonical and change-sensitive; checkEvaluatorSanity enforces direction and capped row-independence; computeBasedOnDiff resolves lineage",
    {
      dropped: idListArb(1, 4),
      greaterIsBetter: boolArb,
      seed: intBetween(1, 10_000),
      suite: idArb,
      values: valuesArb,
    },
    ({ dropped: rawDropped, greaterIsBetter, seed, suite, values }) => {
      const dropped = dedupeIds(rawDropped, 1);
      const k1 = evalKey({
        dropped,
        evaluator: { a: 1, b: 2 },
        metric: "rmse",
        seed,
        split: { folds: 5, strategy: "stratified" },
        suite,
      });
      const k2 = evalKey({
        dropped: [...dropped].reverse(),
        evaluator: { b: 2, a: 1 },
        metric: "rmse",
        seed,
        split: { strategy: "stratified", folds: 5 },
        suite,
      });
      const kChanged = evalKey({
        dropped,
        evaluator: { a: 1, b: 2 },
        metric: "rmse",
        seed: seed + 1,
        split: { folds: 5, strategy: "stratified" },
        suite,
      });
      expect(k1).toBe(k2);
      expect(k1).not.toBe(kChanged);

      // Row-independent evaluator passing sanity gate in either metric direction.
      const goodEval = {
        evaluate: (xs: readonly number[]) => xs.map((x) => x),
        score: (preds: readonly number[], xs: readonly number[]) => {
          let err = 0;
          for (let i = 0; i < xs.length; i += 1) {
            err += Math.abs((preds[i] ?? 0) - (xs[i] ?? 0));
          }
          return greaterIsBetter ? -err : err;
        },
      };
      const goodSanity = checkEvaluatorSanity(goodEval, values, {
        constantPrediction: 0,
        greaterIsBetter,
      });
      expect(goodSanity.ok).toBe(true);
      expect(goodSanity.invarianceChecked).toBe(true);
      expect(goodSanity.maxInvarianceDelta).toBe(0);

      // Batch-dependent evaluator (mean-centering across batch) must FAIL invariance.
      const leakyEval = {
        evaluate: (xs: readonly number[]) => {
          const sum = xs.reduce((acc, v) => acc + v, 0);
          const mean = xs.length > 0 ? sum / xs.length : 0;
          return xs.map((x) => x - mean + xs.length);
        },
        score: goodEval.score,
      };
      const leakySanity = checkEvaluatorSanity(leakyEval, values, {
        constantPrediction: 0,
        greaterIsBetter,
      });
      expect(leakySanity.ok).toBe(false);
      expect(
        leakySanity.problems.some((p) =>
          p.includes("Row-independence invariance failed")
        )
      ).toBe(true);

      // Sample cap is strictly bounded to DEFAULT_INVARIANCE_SAMPLE_CAP (2000).
      const big = Array.from({ length: 2100 }, (_, i) => i + 1);
      const capped = checkEvaluatorSanity(goodEval, big, {
        constantPrediction: 0,
        greaterIsBetter,
        sampleCap: 5000,
      });
      expect(capped.sampledCount).toBe(DEFAULT_INVARIANCE_SAMPLE_CAP);

      // computeBasedOnDiff respects explicit basedOn parent and closest ancestor.
      const base = { code: "a\nb\nc", id: "exp-0" };
      const parent = { basedOn: "exp-0", code: "a\nb\nd\ne", id: "exp-1" };
      const child = { basedOn: "exp-1", code: "a\nb\nd\nf", id: "exp-2" };
      const diffParent = computeBasedOnDiff(child, [base, parent]);
      expect(diffParent.resolution).toBe("parent");
      expect(diffParent.baseId).toBe("exp-1");
      expect(diffParent.added).toEqual(["f"]);
      expect(diffParent.removed).toEqual(["e"]);

      const orphanChild = { code: "a\nb\nd\ng", id: "exp-3" };
      const diffClosest = computeBasedOnDiff(orphanChild, [base, parent]);
      expect(diffClosest.resolution).toBe("closest-ancestor");
      expect(diffClosest.baseId).toBe("exp-1");
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "scenario-qa parses Expect/Record IDs, flags missing checks as 'not recorded' (never 'pass'), requires evidence, and annotates setup changes",
    {
      commitA: commitArb,
      commitB: commitArb,
      expectIds: idListArb(2, 5),
      recordIds: idListArb(1, 3),
    },
    ({
      commitA,
      commitB,
      expectIds: rawExpectIds,
      recordIds: rawRecordIds,
    }) => {
      const expectIds = dedupeIds(rawExpectIds, 2);
      const recordIds = dedupeIds(rawRecordIds, 1);
      const md = [
        "# Scenario",
        ...expectIds.map((id) => `- [ ] Expect ${id}: verify behavior`),
        ...recordIds.map((id) => `- Record ${id}: capture value`),
      ].join("\n");

      const spec = parseScenarioSpec(md);
      expect(spec.expectIds).toEqual(expectIds);
      expect(spec.recordIds).toEqual(recordIds);
      expect(spec.specHash.length).toBe(64);

      const firstId = expectIds[0] ?? "e1";
      const missingRes = validateScenarioResult(spec, {
        checks: [{ evidence: "observed ok", id: firstId, status: "pass" }],
        recorded: {},
      });
      expect(missingRes.ok).toBe(false);
      expect(missingRes.missingExpectIds).toEqual(expectIds.slice(1));
      for (const missingId of expectIds.slice(1)) {
        const entry = missingRes.checks.find((c) => c.id === missingId);
        expect(entry?.status).toBe("not recorded");
      }

      // Missing evidence on non-skipped check fails; skipped without evidence succeeds.
      const noEvidence = validateScenarioResult(spec, {
        checks: expectIds.map((id, idx) => ({
          evidence: idx === 0 ? "" : "proof",
          id,
          status: "pass",
        })),
        recorded: Object.fromEntries(recordIds.map((r) => [r, "val"])),
      });
      expect(noEvidence.ok).toBe(false);
      expect(
        noEvidence.problems.some((p) => p.includes("missing required evidence"))
      ).toBe(true);

      const validRes = validateScenarioResult(spec, {
        checks: expectIds.map((id, idx) => ({
          evidence: idx === 0 ? "" : "observed output",
          id,
          status: idx === 0 ? "skipped" : "pass",
        })),
        recorded: Object.fromEntries(recordIds.map((r) => [r, "val"])),
      });
      expect(validRes.ok).toBe(true);

      // compareScenarioRuns tracks regressions and setup deltas.
      const cmp = compareScenarioRuns(
        {
          checks: expectIds.map((id) => ({
            evidence: "ok",
            id,
            status: "pass",
          })),
          setup: {
            commit: commitA,
            dirty: false,
            driver: "local",
            model: "m1",
            permissions: "strict",
            specHash: spec.specHash,
          },
        },
        {
          checks: expectIds.map((id, idx) => ({
            evidence: idx === 0 ? "failed" : "",
            id,
            status: idx === 0 ? "fail" : "not recorded",
          })),
          setup: {
            commit: commitB,
            dirty: true,
            driver: "ci",
            model: "m2",
            permissions: "strict",
            specHash: `${spec.specHash}x`,
          },
        }
      );
      expect(cmp.regressed).toEqual([firstId]);
      expect(cmp.newMissing).toEqual([...expectIds.slice(1)].sort());
      expect(cmp.specChanged).toBe(true);
      expect(cmp.setupChanges.map((c) => c.field)).toEqual(
        expect.arrayContaining(["dirty", "driver", "model", "specHash"])
      );
    },
    { arbitrary: { runs: 15 } }
  );
});
