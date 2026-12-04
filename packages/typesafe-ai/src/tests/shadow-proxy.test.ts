/**
 * Property-based tests for @lionlang/typesafe-ai Understudy shadow-graduation
 * proxy: Wilson lower-bound gating, graduated deterministic Lion Datalog rule
 * export, calibrated abstention, 20-audit drift demotion, and outage snapshot
 * fallback.
 */

import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { createUnderstudyProxy, wilson } from "../index.ts";
import {
  clampAuditRatePermille,
  meetsGraduationGate,
  shouldAbstainConfidence,
  shouldDemoteOnDrift,
} from "../shadow-kernel.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("@lionlang/typesafe-ai Understudy shadow-graduation proxy", () => {
  it.prop(
    "wilson lower bound and shadow-kernel gates satisfy exact mathematical bounds and monotonicity",
    {
      auditRate: int(-50, 1500),
      conf: int(0, 1000),
      floor: int(1, 1000),
      successes: int(0, 200),
      total: int(1, 200),
    },
    ({ auditRate, conf, floor, successes, total }) => {
      const s = Math.min(successes, total);
      const w = wilson(s, total);
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThanOrEqual(1);
      if (s < total) {
        expect(wilson(s + 1, total)).toBeGreaterThanOrEqual(w);
      }

      const clamped = clampAuditRatePermille(auditRate, 100);
      expect(clamped).toBeGreaterThanOrEqual(100);
      expect(clamped).toBeLessThanOrEqual(1000);

      expect(shouldAbstainConfidence(conf, floor)).toBe(conf < floor);
      expect(meetsGraduationGate(total, total + 1, 1000, 850)).toBe(false);
      expect(shouldDemoteOnDrift(20, 20, 3, 2)).toBe(true);
      expect(shouldDemoteOnDrift(19, 20, 3, 2)).toBe(false);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "graduates after Wilson gate, exports runnable Lion Datalog rules, abstains on OOD, demotes on drift, and serves outage snapshot fallback",
    {
      positiveTag: Schema.Literals(["billing", "security", "shipping"]),
      negativeTag: Schema.Literals(["general", "spam", "other"]),
    },
    ({ positiveTag, negativeTag }) =>
      Effect.gen(function* () {
        let teacherCalls = 0;
        let drifted = false;
        let offline = false;

        const proxy = createUnderstudyProxy({
          auditRate: 0.25,
          demotionWindow: 4,
          maxAuditDisagreements: 1,
          minConfidence: 0.8,
          minSamples: 6,
          snapshotFallback: true,
          teacher: (input) => {
            if (offline) {
              return Effect.fail(new Error("upstream 503 outage"));
            }
            teacherCalls += 1;
            if (drifted) {
              return negativeTag;
            }
            return input.includes("invoice") ? positiveTag : negativeTag;
          },
          wilsonFloor: 0.5,
        });

        // Warm up shadow mode with unanimous observations until graduated.
        for (let i = 0; i < 12; i += 1) {
          const res = yield* proxy.decide("urgent invoice refund");
          expect(res.label).toBe(positiveTag);
        }
        expect(proxy.getStatus().mode).toBe("graduated");
        const callsAfterGrad = teacherCalls;

        // Graduated local serving skips teacher on non-audit ticks.
        let sawLocal = false;
        for (let i = 0; i < 4; i += 1) {
          const res = yield* proxy.decide("urgent invoice refund");
          if (res.route === "graduated_local") {
            sawLocal = true;
          }
          expect(res.label).toBe(positiveTag);
        }
        expect(sawLocal).toBe(true);
        expect(teacherCalls).toBeLessThan(callsAfterGrad + 4);

        // Exported graduated Lion Datalog rules execute cleanly in @lionlang/core.
        const lionProgram = proxy.exportLionRules("shadow_rules");
        const db = new LogicDatabase();
        yield* run(lionProgram as never, stdlib as never, { database: db });
        const rows = (yield* run(
          [
            "find",
            "?lbl",
            ["shadow_rules", "urgent invoice refund", "?lbl", "?n"],
          ],
          stdlib as never,
          { database: db }
        )) as readonly string[];
        expect(rows).toEqual([positiveTag]);

        // Unseen out-of-distribution input abstains to teacher.
        const ood = yield* proxy.decide("quantum_unseen_xyzzy_token");
        expect(ood.abstained).toBe(true);
        expect(ood.route).toBe("abstain_teacher");
        expect(ood.label).toBe(negativeTag);

        // Crash-safe snapshot export/load keeps graduated decisions serving during outage.
        const snapshotJson = JSON.stringify(proxy.exportSnapshot());
        offline = true;
        const outageProxy = createUnderstudyProxy({
          auditRate: 1,
          initialSnapshot: snapshotJson,
          snapshotFallback: true,
          teacher: () => Effect.fail(new Error("upstream 503 outage")),
        });
        const fallbackRes = yield* outageProxy.decide("urgent invoice refund");
        expect(fallbackRes.outageFallback).toBe(true);
        expect(fallbackRes.route).toBe("snapshot_fallback");
        expect(fallbackRes.label).toBe(positiveTag);

        // Drift audit demotes back to shadow when teacher disagrees > maxAuditDisagreements.
        offline = false;
        drifted = true;
        let demoted = false;
        for (let i = 0; i < 4; i += 1) {
          const audit = proxy.driftAudit("urgent invoice refund", negativeTag);
          if (audit.demoted) {
            demoted = true;
          }
        }
        expect(demoted).toBe(true);
        expect(proxy.getStatus().mode).toBe("shadow");
        expect(proxy.getStatus().demotionCount).toBeGreaterThanOrEqual(1);
      }),
    { arbitrary: { runs: 10 } }
  );
});
