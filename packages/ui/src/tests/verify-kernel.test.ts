import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  computeHardPass,
  gridRowRequiredWidth,
  isFlowBundleAllProved,
  isRubricScorePassing,
} from "../verify-kernel.ts";

const nonNegInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500 }))
);
const posInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
);
const colArb = Arbitrary.schema(Schema.Literals([1, 2, 3, 4] as const));
const boolArb = Arbitrary.schema(Schema.Boolean);

describe("verify-kernel formally verified decision predicates", () => {
  it.prop(
    "computeHardPass is strictly fail-closed on violations, layout, and flow",
    {
      flowOk: boolArb,
      layoutOk: boolArb,
      violations: nonNegInt,
    },
    ({ flowOk, layoutOk, violations }) => {
      const actual = computeHardPass(violations, layoutOk, flowOk);
      expect(actual).toBe(violations === 0 && layoutOk && flowOk);
    },
    { arbitrary: { runs: 80 } }
  );

  it.prop(
    "isFlowBundleAllProved rejects any failed present invariant, BMC, or liveness obligation",
    {
      bmcProved: boolArb,
      failedLiveness: nonNegInt,
      hasBmc: boolArb,
      hasInv: boolArb,
      invProved: boolArb,
    },
    ({ bmcProved, failedLiveness, hasBmc, hasInv, invProved }) => {
      const expected =
        (!hasInv || invProved) &&
        (!hasBmc || bmcProved) &&
        failedLiveness === 0;
      expect(
        isFlowBundleAllProved(
          hasInv,
          invProved,
          hasBmc,
          bmcProved,
          failedLiveness
        )
      ).toBe(expected);
    },
    { arbitrary: { runs: 80 } }
  );

  it.prop(
    "isRubricScorePassing is monotonic in score and gridRowRequiredWidth matches exact column+gap arithmetic",
    {
      cellReq: posInt,
      cols: colArb,
      gap: nonNegInt,
      score1: nonNegInt,
      score2: nonNegInt,
      threshold: nonNegInt,
    },
    ({ cellReq, cols, gap, score1, score2, threshold }) => {
      const lo = Math.min(score1, score2);
      const hi = Math.max(score1, score2);
      if (isRubricScorePassing(lo, threshold)) {
        expect(isRubricScorePassing(hi, threshold)).toBe(true);
      }
      expect(gridRowRequiredWidth(1, cellReq, gap)).toBe(cellReq);
      expect(gridRowRequiredWidth(cols, cellReq, gap)).toBe(
        cols * cellReq + (cols - 1) * gap
      );
    },
    { arbitrary: { runs: 80 } }
  );
});
