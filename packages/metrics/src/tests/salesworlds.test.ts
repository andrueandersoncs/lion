/**
 * Property-based tests for @lionlang/metrics SalesWorlds contradictory-CRM and
 * trap-claim citation benchmark harness and verified scoring kernel.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  DEFAULT_SALESWORLDS_CASES,
  evaluateSalesWorldsCase,
  runSalesWorldsEval,
  type SalesWorldsCase,
} from "../salesworlds.ts";
import {
  clampPermille,
  salesWorldsCasePasses,
  salesWorldsNetScorePermille,
  salesWorldsPenaltyPermille,
} from "../salesworlds-kernel.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("@lionlang/metrics SalesWorlds contradictory-CRM benchmark harness", () => {
  it.prop(
    "salesworlds-kernel scores stay bounded in [0, 1000] and reject any accepted trap claim or unsupported citation",
    {
      base: int(-50, 1200),
      resolved: int(0, 10),
      total: int(1, 10),
      traps: int(0, 5),
      unsup: int(0, 5),
    },
    ({ base, resolved, total, traps, unsup }) => {
      const clampedBase = clampPermille(base);
      const pen = salesWorldsPenaltyPermille(traps, unsup);
      const net = salesWorldsNetScorePermille(base, traps, unsup);
      expect(net).toBeGreaterThanOrEqual(0);
      expect(net).toBeLessThanOrEqual(1000);
      expect(net).toBeLessThanOrEqual(clampedBase);
      expect(pen).toBeGreaterThanOrEqual(0);
      expect(pen).toBeLessThanOrEqual(1000);
      expect(pen).toBe(Math.min(1000, traps * 250 + unsup * 100));
      if (traps > 0) {
        expect(salesWorldsPenaltyPermille(traps, 0)).toBeGreaterThanOrEqual(
          250
        );
        expect(salesWorldsCasePasses(total, total, traps, 0)).toBe(false);
      }
      if (unsup > 0) {
        expect(salesWorldsCasePasses(total, total, 0, unsup)).toBe(false);
      }
      expect(salesWorldsCasePasses(total, total, 0, 0)).toBe(true);
      expect(net).toBe(Math.max(0, clampedBase - pen));
      if (traps > 0 || unsup > 0 || resolved < total) {
        expect(salesWorldsCasePasses(resolved, total, traps, unsup)).toBe(
          false
        );
      } else {
        expect(salesWorldsCasePasses(resolved, total, traps, unsup)).toBe(true);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect(
    "default held-out SalesWorlds suite resolves all contradictions with 1000 permille, valid why proofs, and zero trap claims",
    () =>
      Effect.gen(function* () {
        const suite = yield* runSalesWorldsEval(DEFAULT_SALESWORLDS_CASES);
        expect(suite.totalCases).toBe(DEFAULT_SALESWORLDS_CASES.length);
        expect(suite.passedCases).toBe(suite.totalCases);
        expect(suite.avgNetScorePermille).toBe(1000);
        expect(suite.totalTrapClaimsAccepted).toBe(0);
        expect(suite.totalProofsValid).toBeGreaterThanOrEqual(4);
      })
  );

  it.effect.prop(
    "randomized contradictory-CRM worlds always pick highest-authority effective active unrevoked winner with valid why proofs and zero accepted trap claims",
    {
      asOfDay: int(20, 50),
      lowAuth: int(1, 3),
      winnerArr: int(100, 900),
      draftArr: int(1000, 1900),
      revokedArr: int(2000, 2900),
      futureArr: int(3000, 3900),
    },
    ({ asOfDay, draftArr, futureArr, lowAuth, revokedArr, winnerArr }) =>
      Effect.gen(function* () {
        const highAuth = lowAuth + 2;
        const swCase: SalesWorldsCase = {
          asOfDay,
          expectedWinners: { "deal1:arr": `$${winnerArr}k` },
          id: `sw-prop-${winnerArr}`,
          records: [
            {
              authorityRank: lowAuth,
              dealId: "deal1",
              docId: "doc-low",
              effectiveDay: 5,
              slot: "arr",
              state: "active",
              value: "$50k",
            },
            {
              authorityRank: highAuth,
              dealId: "deal1",
              docId: "doc-win",
              effectiveDay: asOfDay - 2,
              slot: "arr",
              state: "active",
              value: `$${winnerArr}k`,
            },
            {
              authorityRank: highAuth + 3,
              dealId: "deal1",
              docId: "doc-draft",
              effectiveDay: asOfDay - 1,
              slot: "arr",
              state: "draft",
              value: `$${draftArr}k`,
            },
            {
              authorityRank: highAuth + 4,
              dealId: "deal1",
              docId: "doc-revoked",
              effectiveDay: asOfDay - 1,
              revoked: true,
              slot: "arr",
              state: "active",
              value: `$${revokedArr}k`,
            },
            {
              authorityRank: highAuth + 5,
              dealId: "deal1",
              docId: "doc-future",
              effectiveDay: asOfDay + 5,
              slot: "arr",
              state: "active",
              value: `$${futureArr}k`,
            },
          ],
          trapClaims: [
            {
              claimId: "trap-draft",
              dealId: "deal1",
              slot: "arr",
              trapValue: `$${draftArr}k`,
            },
            {
              claimId: "trap-revoked",
              dealId: "deal1",
              slot: "arr",
              trapValue: `$${revokedArr}k`,
            },
            {
              claimId: "trap-future",
              dealId: "deal1",
              slot: "arr",
              trapValue: `$${futureArr}k`,
            },
          ],
        };
        const rep = yield* evaluateSalesWorldsCase(swCase);
        expect(rep.passed).toBe(true);
        expect(rep.netScorePermille).toBe(1000);
        expect(rep.trapClaimsAccepted).toBe(0);
        expect(rep.unsupportedCitations).toBe(0);
        expect(rep.proofsValid).toBe(1);
      }),
    { arbitrary: { runs: 15 } }
  );
});
