/**
 * Property-based tests for @lionlang/typesafe-ai Understudy shadow-graduation
 * proxy: Wilson lower-bound gating, canonical 5-in-1 `@lionlang/core` Datalog
 * rule export & loading, calibrated abstention, rolling-window drift demotion,
 * and crash-safe outage snapshot fallback.
 */

import { describe, expect, it } from "@effect/vitest";
import {
  BEL_T,
  createKernel,
  DatalogEngine,
  objGet,
  rat,
  vRat,
  vStr,
} from "@lionlang/core";
import { Arbitrary, Effect, Schema } from "effect";
import {
  canonicalShadowKey,
  createUnderstudyProxy,
  exportShadowLionRules,
  loadGraduatedRules,
  predictShadowStudent,
  wilson,
} from "../index.ts";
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
    "wilson lower bound, canonicalShadowKey, and shadow-kernel gates satisfy exact mathematical invariants",
    {
      auditRate: int(-50, 1500),
      conf: int(0, 1000),
      floor: int(1, 1000),
      rawInput: Schema.String,
      successes: int(0, 200),
      total: int(1, 200),
    },
    ({ auditRate, conf, floor, rawInput, successes, total }) => {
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

      // canonicalShadowKey is idempotent and trims/lowercases whitespace.
      const k1 = canonicalShadowKey(rawInput);
      expect(canonicalShadowKey(k1)).toBe(k1);
      expect(canonicalShadowKey(`  ${rawInput}  `)).toBe(k1);

      // Prototype-key inputs never leak Object.prototype members.
      const protoPred = predictShadowStudent({}, {}, {}, "constructor", 0.5);
      expect(protoPred.abstained).toBe(true);
      expect(protoPred.label).toBeNull();
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "graduates after Wilson gate, exports runnable 5-in-1 Lion Datalog rules, abstains on OOD, demotes on drift, and serves outage snapshot fallback",
    {
      positiveTag: Schema.Literals(["billing", "security", "shipping"]),
      negativeTag: Schema.Literals(["general", "spam", "other"]),
    },
    ({ positiveTag, negativeTag }) =>
      Effect.promise(async () => {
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
              return Promise.reject(new Error("upstream 503 outage"));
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
          const res = await proxy.decide("urgent invoice refund");
          expect(res.label).toBe(positiveTag);
        }
        expect(proxy.getStatus().mode).toBe("graduated");
        const callsAfterGrad = teacherCalls;

        // Graduated local serving skips teacher on non-audit ticks.
        let sawLocal = false;
        for (let i = 0; i < 4; i += 1) {
          const res = await proxy.decide("urgent invoice refund");
          if (res.route === "graduated_local") {
            sawLocal = true;
          }
          expect(res.label).toBe(positiveTag);
        }
        expect(sawLocal).toBe(true);
        expect(teacherCalls).toBeLessThan(callsAfterGrad + 4);

        // Exported canonical 5-in-1 Lion Datalog rules execute directly in createKernel().
        const lionProgram = proxy.exportLionRules("shadow_rules");
        expect(Array.isArray(lionProgram)).toBe(true);
        if (Array.isArray(lionProgram)) {
          expect(lionProgram[0]).toBe("begin");
          expect(lionProgram[1]).toEqual([
            "rel",
            "shadow_rules",
            ["quote", ["str", "str", "int"]],
          ]);
        }

        const kernel = createKernel();
        const loadOut = kernel.eval(lionProgram);
        expect(loadOut.tag).toBe("ok");

        const queryOut = kernel.eval([
          "query",
          ["shadow_rules", ["quote", "urgent invoice refund"], "?lbl", "?n"],
        ]);
        expect(queryOut.tag).toBe("ok");
        if (queryOut.tag === "ok" && queryOut.value.tag === "arr") {
          expect(queryOut.value.items.length).toBe(1);
          const row = queryOut.value.items[0];
          expect(row?.tag).toBe("obj");
          if (row?.tag === "obj") {
            expect(objGet(row, "?lbl")).toEqual(vStr(positiveTag));
            const countVal = objGet(row, "?n");
            expect(countVal?.tag).toBe("rat");
          }
        }

        // Direct DatalogEngine loading matches exported S-expression program exactly.
        const db = new DatalogEngine();
        const loaded = proxy.loadLionRules(db, "shadow_rules");
        expect(loaded.tag).toBe("ok");
        if (loaded.tag === "ok") {
          expect(loaded.value).toBeGreaterThanOrEqual(1);
        }
        const directRows = db.query({
          rel: "shadow_rules",
          args: [
            { tag: "val", value: vStr("urgent invoice refund") },
            { tag: "var", name: "?lbl" },
            { tag: "var", name: "?n" },
          ],
        });
        expect(directRows.length).toBe(1);
        expect(directRows[0]?.get("?lbl")).toEqual(vStr(positiveTag));

        // Standalone loadGraduatedRules + exportShadowLionRules check on explicit entries.
        const manualDb = new DatalogEngine();
        const manualRules = {
          "invoice help": { agreements: 5, label: positiveTag, total: 5 },
          "ambiguous case": { agreements: 2, label: negativeTag, total: 4 },
        };
        expect(loadGraduatedRules(manualDb, manualRules, "manual_rel")).toEqual(
          { tag: "ok", value: 1 }
        );
        expect(
          manualDb.truthOf("manual_rel", [
            vStr("invoice help"),
            vStr(positiveTag),
            vRat(rat(5n)),
          ])
        ).toEqual(BEL_T);
        expect(exportShadowLionRules(manualRules, "manual_rel")).toEqual([
          "begin",
          ["rel", "manual_rel", ["quote", ["str", "str", "int"]]],
          [
            "fact",
            "manual_rel",
            ["quote", "invoice help"],
            ["quote", positiveTag],
            5,
          ],
        ]);

        // Unseen out-of-distribution input abstains to teacher.
        const ood = await proxy.decide("quantum_unseen_xyzzy_token");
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
          teacher: () => Promise.reject(new Error("upstream 503 outage")),
        });
        const fallbackRes = await outageProxy.decide("urgent invoice refund");
        expect(fallbackRes.outageFallback).toBe(true);
        expect(fallbackRes.route).toBe("snapshot_fallback");
        expect(fallbackRes.label).toBe(positiveTag);

        // V1 snapshots restore classifier state cleanly with a fresh audit window.
        const snapV2 = proxy.exportSnapshot();
        const v1Proxy = createUnderstudyProxy({
          initialSnapshot: {
            agreements: snapV2.agreements,
            auditCount: 3,
            auditDisagreements: 2,
            exactRules: snapV2.exactRules,
            labelCounts: snapV2.labelCounts,
            mode: snapV2.mode,
            samples: snapV2.samples,
            tokenCounts: snapV2.tokenCounts,
            version: 1,
          },
          teacher: () => positiveTag,
        });
        expect(v1Proxy.getStatus().auditCount).toBe(0);
        expect(v1Proxy.getStatus().auditDisagreements).toBe(0);

        // Invalid demotionWindow and corrupted/unknown snapshots fail explicitly.
        expect(() =>
          createUnderstudyProxy({
            demotionWindow: 0,
            teacher: () => positiveTag,
          })
        ).toThrow(RangeError);
        expect(() =>
          v1Proxy.loadSnapshot(JSON.stringify({ ...snapV2, version: 99 }))
        ).toThrow("Unknown proxy snapshot version");
        expect(() =>
          v1Proxy.loadSnapshot({
            ...snapV2,
            auditCount: 5,
            auditDisagreements: 0,
            disagreements: [],
            version: 2,
          })
        ).toThrow("Invalid audit history");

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
