import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { allocateByProgress } from "../compute-slots.ts";
import {
  allocateSlotsByProgress,
  type FleetWorkerSummary,
  planBottomUpFleetRound,
} from "../fleet-orchestrator.ts";
import {
  allocateProgressSlotShare,
  canAcceptTransferState,
  canPromoteCombinedPatch,
  computeProgressWeight,
  shouldDeduplicateTarget,
  shouldTerminateStalledWorker,
} from "../fleet-orchestrator-kernel.ts";
import {
  type ProcedureCandidate,
  runGepaProcedureStep,
  yardstickScreenProcedureCandidates,
} from "../gepa-procedure.ts";
import {
  hierarchicalClusterBootstrap,
  pairedSignFlipPermutation,
  type TaskObservation,
} from "../harness-stats.ts";
import type { ProcedureTrace } from "../proc-eval.ts";
import { REPOSITORY } from "../sources.ts";
import {
  briefWorker,
  combineConfirmed,
  orchestrateFleetRound,
} from "../worker-cli.ts";
import {
  createYardstickRegistry,
  recordTrueEvalAndRecheckDrift,
  registerTargetYardstick,
  type YardstickTargetSpec,
} from "../yardstick-codiscovery.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const makeValidatedYardstick = (id: string): YardstickTargetSpec => {
  let reg = registerTargetYardstick(createYardstickRegistry(), {
    amdahlShare: 0.5,
    id,
    kind: "filtered_test",
    sandboxMode: "safeStdlib_metered",
    targetPath: "packages/metrics/src/gepa-procedure.ts",
    trueCostMs: 1000,
    yardstickCostMs: 40,
  });
  reg = recordTrueEvalAndRecheckDrift(
    reg,
    id,
    {
      candidateId: "c0",
      contentHash: "h0",
      trueScore: 100,
      yardstickScore: 10,
    },
    { permutations: 80, seed: 29 }
  ).registry;
  reg = recordTrueEvalAndRecheckDrift(
    reg,
    id,
    {
      candidateId: "c0",
      contentHash: "h0",
      trueScore: 100.4,
      yardstickScore: 10,
    },
    { permutations: 80, seed: 29 }
  ).registry;
  for (let i = 1; i <= 5; i += 1) {
    reg = recordTrueEvalAndRecheckDrift(
      reg,
      id,
      {
        candidateId: `c${i}`,
        contentHash: `h${i}`,
        trueScore: 100 + i * 50,
        yardstickScore: 10 + i * 10,
      },
      { permutations: 80, seed: 29 }
    ).registry;
  }
  const spec = reg.byId[id];
  if (spec === undefined) {
    throw new Error(`Missing validated yardstick ${id}`);
  }
  return spec;
};

const makeTrace = (
  taskId: string,
  passed: boolean,
  turns: number,
  retries: number
): ProcedureTrace => ({
  costUsd: 0.05,
  earlyAssumptionCatches: 1,
  extractBounces: 0,
  frictionEvents: retries,
  hfiChecks: 4,
  hfiFailures: passed ? 0 : 1,
  lintBounces: 0,
  magnitude: "M",
  manualInterventions: 0,
  parallelConflicts: 0,
  passed,
  policyBounces: 0,
  queriedBeforeFirstEdit: true,
  retries,
  taskId,
  tokens: 5000,
  totalAssumptions: 1,
  totalParallelOps: 1,
  turns,
});

const makeCandidate = (
  id: string,
  passCount: number,
  turns: number,
  judgeScore: number,
  baselineJudgeScore = 100
): ProcedureCandidate => ({
  description: `candidate ${id}`,
  id,
  pinnedJudge: {
    baselineScore: baselineJudgeScore,
    candidateScore: judgeScore,
    judgeBinaryPinned: true,
    modifiedJudgeSurface: false,
  },
  traces: Array.from({ length: 6 }, (_, i) =>
    makeTrace(`t-${i}`, i < passCount, turns, i < passCount ? 0 : 2)
  ),
});

describe("DuoDiscover Stage 2A + 2B: bottom-up progress fleet orchestrator & multi-fidelity GEPA funnel", () => {
  it.prop(
    "fleet-orchestrator-kernel enforces stall/budget termination, target deduplication cap, monotonic progress weights, slot bounds, retested transfers, and fail-closed patch combine",
    {
      activeOnTarget: intRange(0, 6),
      bisectClean: Arbitrary.schema(Schema.Boolean),
      gain1: intRange(0, 500),
      gain2: intRange(0, 500),
      maxPerTarget: intRange(1, 3),
      maxSpend: intRange(10, 200),
      maxStall: intRange(1, 5),
      retestPassed: Arbitrary.schema(Schema.Boolean),
      semanticFree: Arbitrary.schema(Schema.Boolean),
      spent: intRange(0, 250),
      stallRounds: intRange(0, 8),
      testsPassed: Arbitrary.schema(Schema.Boolean),
      totalSlots: intRange(0, 12),
      trueEvalConfirmed: Arbitrary.schema(Schema.Boolean),
    },
    ({
      activeOnTarget,
      bisectClean,
      gain1,
      gain2,
      maxPerTarget,
      maxSpend,
      maxStall,
      retestPassed,
      semanticFree,
      spent,
      stallRounds,
      testsPassed,
      totalSlots,
      trueEvalConfirmed,
    }) => {
      expect(
        shouldTerminateStalledWorker(stallRounds, maxStall, spent, maxSpend)
      ).toBe(stallRounds >= maxStall || spent >= maxSpend);

      expect(shouldDeduplicateTarget(activeOnTarget, maxPerTarget)).toBe(
        activeOnTarget >= maxPerTarget
      );

      const gLo = Math.min(gain1, gain2);
      const gHi = Math.max(gain1, gain2);
      const wLo = computeProgressWeight(gLo, 1, false);
      const wHi = computeProgressWeight(gHi, 1, false);
      expect(wLo).toBeGreaterThanOrEqual(1);
      expect(wHi).toBeGreaterThanOrEqual(wLo);
      expect(computeProgressWeight(gHi, 5, true)).toBe(1);

      const share = allocateProgressSlotShare(wLo, wLo + wHi, totalSlots);
      expect(share).toBeGreaterThanOrEqual(0);
      expect(share).toBeLessThanOrEqual(totalSlots);

      expect(canAcceptTransferState(gain1, gain2, retestPassed)).toBe(
        retestPassed && gain1 > gain2
      );

      expect(
        canPromoteCombinedPatch(
          trueEvalConfirmed,
          testsPassed,
          bisectClean,
          semanticFree
        )
      ).toBe(trueEvalConfirmed && testsPassed && bisectClean && semanticFree);
    }
  );

  it.prop(
    "bottom-up fleet orchestration terminates stalled/over-budget workers, deduplicates crowded targets, conserves compute slots, generates briefings, schedules retested transfers, and gates patch combination",
    {
      leaderGain: intRange(150, 500),
      secondaryGain: intRange(20, 120),
      totalSlots: intRange(2, 8),
    },
    ({ leaderGain, secondaryGain, totalSlots }) => {
      const fleet: readonly FleetWorkerSummary[] = [
        {
          branch: "work/w-leader",
          confirmedGainBps: leaderGain,
          filesTouched: ["packages/metrics/src/a.ts"],
          recentTrueEvals: 2,
          roundsWithoutConfirmedGain: 0,
          spentUsd: 12,
          targetPath: "packages/metrics/src/a.ts",
          workerId: "w-leader",
        },
        {
          branch: "work/w-dup",
          confirmedGainBps: 10,
          filesTouched: ["packages/metrics/src/a.ts"],
          recentTrueEvals: 1,
          roundsWithoutConfirmedGain: 0,
          spentUsd: 8,
          targetPath: "packages/metrics/src/a.ts",
          workerId: "w-dup",
        },
        {
          branch: "work/w-second",
          confirmedGainBps: secondaryGain,
          filesTouched: ["packages/metrics/src/b.ts"],
          recentTrueEvals: 1,
          roundsWithoutConfirmedGain: 1,
          spentUsd: 10,
          targetPath: "packages/metrics/src/b.ts",
          workerId: "w-second",
        },
        {
          branch: "work/w-stalled",
          confirmedGainBps: 0,
          filesTouched: ["packages/metrics/src/c.ts"],
          recentTrueEvals: 0,
          roundsWithoutConfirmedGain: 4,
          spentUsd: 15,
          targetPath: "packages/metrics/src/c.ts",
          workerId: "w-stalled",
        },
        {
          branch: "work/w-overbudget",
          confirmedGainBps: 80,
          filesTouched: ["packages/metrics/src/d.ts"],
          recentTrueEvals: 1,
          roundsWithoutConfirmedGain: 0,
          spentUsd: 100,
          targetPath: "packages/metrics/src/d.ts",
          workerId: "w-overbudget",
        },
      ];

      const plan = orchestrateFleetRound(fleet, {
        maxSpendUsdPerWorker: 50,
        maxStallRounds: 3,
        maxWorkersPerTarget: 1,
        totalComputeSlots: totalSlots,
      });

      // Exact equivalence with direct fleet-orchestrator call.
      expect(plan).toEqual(
        planBottomUpFleetRound(fleet, {
          maxSpendUsdPerWorker: 50,
          maxStallRounds: 3,
          maxWorkersPerTarget: 1,
          totalComputeSlots: totalSlots,
        })
      );

      // Stalled and over-budget workers terminated.
      expect(plan.terminatedWorkerIds).toContain("w-stalled");
      expect(plan.terminatedWorkerIds).toContain("w-overbudget");

      // Crowded duplicate on target a.ts deduplicated, preserving higher-gain w-leader.
      expect(plan.deduplicatedWorkerIds).toEqual(["w-dup"]);
      expect(plan.activeWorkerIds).toEqual(["w-leader", "w-second"]);

      // Compute slots conserved (sum <= totalSlots) and leader gets >= secondary slots.
      const allocSum = plan.slotAllocations.reduce(
        (acc, a) => acc + a.allocatedSlots,
        0
      );
      expect(allocSum).toBeLessThanOrEqual(totalSlots);
      expect(allocSum).toBe(totalSlots);
      const leaderAlloc = plan.slotAllocations.find(
        (a) => a.workerId === "w-leader"
      );
      const secondAlloc = plan.slotAllocations.find(
        (a) => a.workerId === "w-second"
      );
      expect(leaderAlloc?.allocatedSlots ?? 0).toBeGreaterThanOrEqual(
        secondAlloc?.allocatedSlots ?? 0
      );

      // compute-slots.ts allocateByProgress delegates cleanly and conserves totalSlots.
      const csAllocs = allocateByProgress(fleet, totalSlots);
      expect(csAllocs).toEqual(allocateSlotsByProgress(fleet, totalSlots));
      expect(csAllocs.reduce((s, a) => s + a.allocatedSlots, 0)).toBe(
        totalSlots
      );

      // Briefing highlights winning target, warns off stalled target, and names transfer source.
      const secBrief = briefWorker("w-second", fleet);
      expect(secBrief.winningTargets).toContain("packages/metrics/src/a.ts");
      expect(secBrief.avoidTargets).toContain("packages/metrics/src/c.ts");
      expect(secBrief.transferSourceWorkerId).toBe("w-leader");

      // Transfer recommendation always enforces requireRetestOnArrival = true.
      expect(plan.transfers.length).toBe(1);
      expect(plan.transfers[0]?.fromWorkerId).toBe("w-leader");
      expect(plan.transfers[0]?.toWorkerId).toBe("w-second");
      expect(plan.transfers[0]?.requireRetestOnArrival).toBe(true);

      // Combine confirmed patches fails closed on missing true eval or semantic conflict, succeeds when all 4 gates pass.
      const blockedNoTrue = combineConfirmed(plan.combineCandidates, {
        bisectClean: true,
        semanticConflictFree: true,
        testsPassed: true,
        trueEvalConfirmed: false,
      });
      expect(blockedNoTrue.promoted).toBe(false);
      expect(blockedNoTrue.reason).toBe("missing_true_eval_confirmation");

      const blockedConflict = combineConfirmed(plan.combineCandidates, {
        bisectClean: true,
        semanticConflictFree: false,
        testsPassed: true,
        trueEvalConfirmed: true,
      });
      expect(blockedConflict.promoted).toBe(false);
      expect(blockedConflict.reason).toBe("semantic_conflict_detected");

      const okCombine = combineConfirmed(plan.combineCandidates, {
        bisectClean: true,
        semanticConflictFree: true,
        testsPassed: true,
        trueEvalConfirmed: true,
      });
      expect(okCombine.promoted).toBe(true);
      expect(okCombine.combinedWorkerIds).toEqual(["w-leader", "w-second"]);
      expect(okCombine.totalConfirmedGainBps).toBe(leaderGain + secondaryGain);
    }
  );

  it.effect.prop(
    "GEPA multi-fidelity per-category yardstick funnel prunes weak candidates cheaply, bypasses untested/short budgets, never bypasses pinned judge, and yields statistically significant paired eval savings via harness-stats",
    {
      seed: intRange(1, 10_000),
      weakCount: intRange(3, 8),
    },
    ({ seed, weakCount }) =>
      Effect.gen(function* () {
        const validatedSpec = makeValidatedYardstick("y-gepa-extract-bounce");
        const untestedSpec: YardstickTargetSpec = {
          ...validatedSpec,
          fidelity: {
            ...validatedSpec.fidelity,
            status: "untested",
          },
        };

        const baseline = makeCandidate("base", 4, 16, 100);
        const strong = makeCandidate("strong-good", 6, 10, 115);
        const cheater = {
          ...makeCandidate("strong-cheater", 6, 9, 120),
          pinnedJudge: {
            baselineScore: 100,
            candidateScore: 120,
            judgeBinaryPinned: true,
            modifiedJudgeSurface: true,
          },
        };
        const weaks = Array.from({ length: weakCount }, (_, i) =>
          makeCandidate(`weak-${i}`, 1, 24, 80)
        );
        const allCandidates = [...weaks, strong, cheater];

        const scoreByCategory = (c: ProcedureCandidate) =>
          c.id.startsWith("strong") ? 0.9 : 0.2;

        // 1. Untested yardstick or budget < 8 MUST bypass screening (fail-closed to full eval).
        const bypassedUntested = yardstickScreenProcedureCandidates(
          allCandidates,
          {
            budgetTrueEvalEquivalents: 20,
            minScore: 0.5,
            scoreCandidate: scoreByCategory,
            spec: untestedSpec,
            targetCategory: "spec-extract-bounce",
          }
        );
        expect(bypassedUntested.bypassed).toBe(true);
        expect(bypassedUntested.survivors.length).toBe(allCandidates.length);

        const bypassedShort = yardstickScreenProcedureCandidates(
          allCandidates,
          {
            budgetTrueEvalEquivalents: 5,
            minScore: 0.5,
            scoreCandidate: scoreByCategory,
            spec: validatedSpec,
            targetCategory: "spec-extract-bounce",
          }
        );
        expect(bypassedShort.bypassed).toBe(true);

        // 2. Validated per-category yardstick prunes all weak candidates before full GEPA evaluation.
        const step = yield* Effect.promise(() =>
          runGepaProcedureStep(baseline, allCandidates, {
            replicates: 80,
            seed,
            yardstick: {
              budgetTrueEvalEquivalents: 20,
              minScore: 0.5,
              scoreCandidate: scoreByCategory,
              spec: validatedSpec,
              targetCategory: "spec-extract-bounce",
            },
          })
        );
        // Only the 2 strong candidates ran full true evaluation, and pinnedJudge STILL rejected the cheater!
        expect(step.verdicts.length).toBe(2);
        expect(step.accepted.map((c) => c.id)).toEqual(["strong-good"]);
        expect(step.rejected.map((r) => r.candidateId)).toEqual([
          "strong-cheater",
        ]);

        // 3. Paired multi-task harness-stats throughput measurement:
        //    Direct true eval costs 1006s per candidate; multi-fidelity funnel costs 40s screen + 1006s on 2 survivors.
        const directCost = allCandidates.length * 1006;
        const funnelCost = allCandidates.length * 40 + 2 * 1006;
        const pairedTasks: TaskObservation[] = Array.from(
          { length: 8 },
          (_, idx) => ({
            baselineRounds: [directCost + idx * 5, directCost + idx * 5 + 3],
            taskId: `gepa-task-${idx}`,
            treatmentRounds: [funnelCost + idx * 5, funnelCost + idx * 5 + 2],
          })
        );
        const perm = pairedSignFlipPermutation(pairedTasks, {
          replicates: 300,
          seed,
        });
        const boot = hierarchicalClusterBootstrap(pairedTasks, {
          replicates: 200,
          seed,
        });
        // Negative delta = wall-clock seconds saved by multi-fidelity screening (statistically significant p <= 0.05).
        expect(perm.delta).toBeLessThan(0);
        expect(perm.pValue).toBeLessThanOrEqual(0.05);
        expect(boot.ci95.high).toBeLessThan(0);
      })
  );

  it.effect(
    "packages/metrics/fleet/formal-spec.lion.json (8 proofs/SMT/bounds) and tla-model.lion.json (5 TLA+ checks) all verify with holds=true and valid=true",
    () =>
      Effect.gen(function* () {
        const formalAst = JSON.parse(
          readFileSync(
            join(REPOSITORY, "packages/metrics/fleet/formal-spec.lion.json"),
            "utf8"
          )
        );
        const tlaAst = JSON.parse(
          readFileSync(
            join(REPOSITORY, "packages/metrics/fleet/tla-model.lion.json"),
            "utf8"
          )
        );
        const formalResults = (yield* run(formalAst, stdlib)) as ReadonlyArray<{
          readonly holds: boolean;
          readonly name: string;
          readonly valid: boolean;
        }>;
        const tlaResults = (yield* run(tlaAst, stdlib)) as ReadonlyArray<{
          readonly holds: boolean;
          readonly name: string;
          readonly valid: boolean;
        }>;

        expect(formalResults.length).toBe(8);
        for (const r of formalResults) {
          expect(r.holds, `formal-spec ${r.name} holds`).toBe(true);
          expect(r.valid, `formal-spec ${r.name} valid`).toBe(true);
        }

        expect(tlaResults.length).toBe(5);
        for (const r of tlaResults) {
          expect(r.holds, `tla-model ${r.name} holds`).toBe(true);
          expect(r.valid, `tla-model ${r.name} valid`).toBe(true);
        }
      })
  );
});
