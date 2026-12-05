import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { selectBestBenchmarkCandidate } from "../benchmarks.ts";
import { invalidateYardstick } from "../eval-gates.ts";
import { runIslandEvolution } from "../evolution-search.ts";
import { evaluateYardstickFidelity } from "../harness-stats.ts";
import { REPOSITORY } from "../sources.ts";
import {
  assertSandboxedYardstickPolicy,
  createYardstickRegistry,
  recordTrueEvalAndRecheckDrift,
  registerTargetYardstick,
  screenCandidateWithSandboxedYardstick,
} from "../yardstick-codiscovery.ts";
import {
  computeNoiseResolvedKendallTau,
  computeStudentTLcb,
  estimatePooledLogResidualNoise,
  selectBestByStudentTLcb,
  type YardstickObservation,
} from "../yardstick-fidelity.ts";
import {
  amdahlSpeedupCeiling,
  canPromoteYardstickCandidate,
  effectiveNoiseFloor,
  evaluateYardstickTransition,
  isNoiseResolvedPair,
  MIN_RELATIVE_NOISE_FLOOR,
  shouldBypassYardstickWarmup,
  studentTCritical95,
  yardstickSpeedupRatio,
} from "../yardstick-fidelity-kernel.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("DuoDiscover Stage 1A + 1B: noise-resolved yardstick fidelity & sandboxed co-discovery", () => {
  it.prop(
    "kernel enforces Amdahl ceiling monotonicity, >=1% relative noise floor, warmup bypass < 8, and fail-closed promotion",
    {
      budget: intRange(0, 40),
      cTrue: intRange(1, 5000),
      cYard: intRange(1, 500),
      sandboxClean: Arbitrary.schema(Schema.Boolean),
      sharePct1: intRange(0, 99),
      sharePct2: intRange(0, 99),
      sigmaBp: intRange(-50, 500),
      testsPassed: Arbitrary.schema(Schema.Boolean),
      trueEvalConfirmed: Arbitrary.schema(Schema.Boolean),
    },
    ({
      budget,
      cTrue,
      cYard,
      sandboxClean,
      sharePct1,
      sharePct2,
      sigmaBp,
      testsPassed,
      trueEvalConfirmed,
    }) => {
      const wLo = Math.min(sharePct1, sharePct2) / 100;
      const wHi = Math.max(sharePct1, sharePct2) / 100;
      const ceilLo = amdahlSpeedupCeiling(wLo);
      const ceilHi = amdahlSpeedupCeiling(wHi);
      expect(ceilLo).toBeGreaterThanOrEqual(1);
      expect(ceilHi).toBeGreaterThanOrEqual(ceilLo);

      const ratio = yardstickSpeedupRatio(cTrue, cYard);
      expect(ratio).toBeCloseTo(cTrue / cYard, 10);
      expect(yardstickSpeedupRatio(0, cYard)).toBe(0);
      expect(yardstickSpeedupRatio(cTrue, 0)).toBe(0);

      const floor = effectiveNoiseFloor(sigmaBp / 10_000);
      expect(floor).toBeGreaterThanOrEqual(MIN_RELATIVE_NOISE_FLOOR);
      expect(effectiveNoiseFloor(floor)).toBe(floor);

      expect(shouldBypassYardstickWarmup(budget, 8)).toBe(budget < 8);
      expect(
        canPromoteYardstickCandidate(
          trueEvalConfirmed,
          testsPassed,
          sandboxClean
        )
      ).toBe(trueEvalConfirmed && testsPassed && sandboxClean);
    }
  );

  it.prop(
    "pooled log-residual noise sigmaHat stays >= 1%, bounds sample log std, and noise-resolved Kendall-tau validates monotonic proxies while invalidating drifted or inverted proxies",
    {
      baseScore: intRange(100, 500),
      jitterBp: intRange(1, 40),
      seed: intRange(1, 50_000),
      stepSize: intRange(30, 80),
    },
    ({ baseScore, jitterBp, seed, stepSize }) => {
      const delta = (baseScore * jitterBp) / 10_000;
      const repeatedGroups = [
        [baseScore, baseScore + delta, baseScore - delta],
        [baseScore + 2 * stepSize, baseScore + 2 * stepSize + delta],
      ];
      const noise = estimatePooledLogResidualNoise(repeatedGroups);
      expect(noise.measured).toBe(true);
      expect(noise.df).toBe(3);
      expect(noise.sigmaHat).toBeGreaterThanOrEqual(MIN_RELATIVE_NOISE_FLOOR);
      expect(noise.sigmaHat).toBeGreaterThanOrEqual(noise.sampleStdLog);

      // Pair within 1% noise floor is unresolved; pair well beyond 2*sigmaHat*mean is resolved.
      expect(isNoiseResolvedPair(baseScore, baseScore * 1.005, 0)).toBe(false);
      expect(
        isNoiseResolvedPair(
          baseScore,
          baseScore * (1 + 4 * noise.sigmaHat),
          noise.sigmaHat
        )
      ).toBe(true);

      // Build 7 well-separated observations where yardstick matches true rank monotonically.
      const sep = Math.max(
        stepSize,
        Math.ceil(baseScore * 5 * noise.sigmaHat) + 5
      );
      const monotonicObs: YardstickObservation[] = Array.from(
        { length: 7 },
        (_, i) => ({
          candidateId: `cand-${i}`,
          contentHash: `hash-${i}`,
          trueScore: baseScore + i * sep,
          yardstickScore: 10 + i * 5,
        })
      );
      const { kendall, sigmaHat } = evaluateYardstickFidelity(
        monotonicObs,
        repeatedGroups,
        { permutations: 120, seed }
      );
      expect(sigmaHat).toBe(noise.sigmaHat);
      expect(kendall.resolvedStates).toBe(7);
      expect(kendall.tau).toBe(1);
      expect(kendall.validated).toBe(true);

      // Determinism under fixed seed.
      const kendall2 = computeNoiseResolvedKendallTau(monotonicObs, sigmaHat, {
        permutations: 120,
        seed,
      });
      expect(kendall2).toEqual(kendall);

      // Reversed yardstick scores must trigger invalidation + forced kind switch.
      const invertedObs: YardstickObservation[] = monotonicObs.map((o, i) => ({
        ...o,
        yardstickScore: 100 - i * 5,
      }));
      const invRes = computeNoiseResolvedKendallTau(invertedObs, sigmaHat, {
        permutations: 120,
        seed,
      });
      expect(invRes.tau).toBe(-1);
      expect(invRes.validated).toBe(false);
      const invDec = evaluateYardstickTransition(
        "validated",
        true,
        invRes.resolvedStates,
        6,
        invRes.tau,
        invRes.pValue,
        0.5,
        0.05
      );
      expect(invDec.nextStatus).toBe("invalidated");
      expect(invDec.forceKindSwitch).toBe(true);
    }
  );

  it.prop(
    "Student-t LCB / benchmark candidate selection beats lucky Math.min outliers and respects variance penalty",
    {
      baseMs: intRange(80, 200),
      outlierSpread: intRange(40, 120),
    },
    ({ baseMs, outlierSpread }) => {
      // Candidate A is steady around baseMs; Candidate B has a lucky low min but high variance/mean.
      const steady = [baseMs, baseMs + 1, baseMs - 1];
      const noisyOutlier = [
        baseMs - 15,
        baseMs + outlierSpread,
        baseMs + outlierSpread + 20,
      ];

      // Naive Math.min would wrongly pick noisyOutlier; Student-t bound picks steady!
      expect(Math.min(...noisyOutlier)).toBeLessThan(Math.min(...steady));
      const benchSelection = selectBestBenchmarkCandidate([
        { id: "steady", samples: steady },
        { id: "noisy-outlier", samples: noisyOutlier },
      ]);
      expect(benchSelection.winnerId).toBe("steady");
      expect(benchSelection.winnerMedian).toBe(baseMs);

      // For higher-is-better scores with identical means, Student-t LCB strictly prefers lower variance.
      const sLoVar = computeStudentTLcb([100, 101, 99], true);
      const sHiVar = computeStudentTLcb(
        [100 - outlierSpread, 100, 100 + outlierSpread],
        true
      );
      expect(sLoVar.mean).toBeCloseTo(sHiVar.mean, 10);
      expect(sLoVar.lowerConfidenceBound).toBeGreaterThan(
        sHiVar.lowerConfidenceBound
      );
      const hiSelection = selectBestByStudentTLcb(
        [
          { id: "low-var", samples: [100, 101, 99] },
          {
            id: "high-var",
            samples: [100 - outlierSpread, 100, 100 + outlierSpread],
          },
        ],
        true
      );
      expect(hiSelection.winnerId).toBe("low-var");
      expect(studentTCritical95(2)).toBeGreaterThan(studentTCritical95(10));
    }
  );

  it.prop(
    "sandbox policy rejects improvement/policy/.git/packages/core writes and secret env keys; drift invalidation transitions validated -> invalidated on rank collapse",
    {
      protectedPrefix: Arbitrary.schema(
        Schema.Literals(["improvement/", "policy/", ".git/", "packages/core/"])
      ),
      secretKey: Arbitrary.schema(
        Schema.Literals([
          "ANTHROPIC_API_KEY",
          "GEMINI_API_KEY",
          "OPENAI_API_KEY",
          "GH_TOKEN",
          "CUSTOM_SECRET_KEY",
        ])
      ),
    },
    ({ protectedPrefix, secretKey }) => {
      const cleanAudit = assertSandboxedYardstickPolicy(
        "safeStdlib_metered",
        [],
        ["NODE_ENV", "LION_SEED"]
      );
      expect(cleanAudit.ok).toBe(true);

      const writeViolation = assertSandboxedYardstickPolicy(
        "safeStdlib_metered",
        [`${protectedPrefix}tamper.json`],
        []
      );
      expect(writeViolation.ok).toBe(false);

      const roViolation = assertSandboxedYardstickPolicy(
        "env_scrubbed_readonly",
        ["scratch/out.txt"],
        []
      );
      expect(roViolation.ok).toBe(false);

      const secretViolation = assertSandboxedYardstickPolicy(
        "safeStdlib_metered",
        [],
        [secretKey]
      );
      expect(secretViolation.ok).toBe(false);

      // Registry lifecycle: untested -> validated (after repeated noise + 6 monotonic states) -> invalidated on drift.
      let reg = createYardstickRegistry();
      reg = registerTargetYardstick(reg, {
        amdahlShare: 0.5,
        id: "y-eval-loop",
        kind: "reduced_input",
        sandboxMode: "safeStdlib_metered",
        targetPath: "packages/metrics/src/evolution-search.ts",
        trueCostMs: 1000,
        yardstickCostMs: 40,
      });
      const initial = reg.byId["y-eval-loop"];
      expect(initial?.fidelity.status).toBe("untested");
      expect(initial?.amdahlCeiling).toBe(2);
      expect(initial?.speedupRatio).toBe(25);

      // Repeat candidate 0 twice (identical contentHash) to establish pooled noise sigmaHat.
      const step0a = recordTrueEvalAndRecheckDrift(
        reg,
        "y-eval-loop",
        {
          candidateId: "c0",
          contentHash: "h-c0",
          trueScore: 100,
          yardstickScore: 10,
        },
        { permutations: 80, seed: 77 }
      );
      reg = step0a.registry;
      expect(step0a.spec.fidelity.status).toBe("untested");

      const step0b = recordTrueEvalAndRecheckDrift(
        reg,
        "y-eval-loop",
        {
          candidateId: "c0",
          contentHash: "h-c0",
          trueScore: 100.5,
          yardstickScore: 10,
        },
        { permutations: 80, seed: 77 }
      );
      reg = step0b.registry;
      expect(step0b.noiseEstimate.measured).toBe(true);

      // Feed 5 more well-separated monotonic observations (total 6 resolved states) -> validates!
      for (let i = 1; i <= 5; i += 1) {
        const res = recordTrueEvalAndRecheckDrift(
          reg,
          "y-eval-loop",
          {
            candidateId: `c${i}`,
            contentHash: `h-c${i}`,
            trueScore: 100 + i * 50,
            yardstickScore: 10 + i * 10,
          },
          { permutations: 120, seed: 77 }
        );
        reg = res.registry;
      }
      expect(reg.byId["y-eval-loop"]?.fidelity.status).toBe("validated");

      // Now inject inverted observations that collapse rank correlation -> eval-gates invalidateYardstick catches drift!
      let rec = reg.byId["y-eval-loop"]?.fidelity;
      expect(rec).toBeDefined();
      const noise = estimatePooledLogResidualNoise([
        [100, 100.5],
        [200, 201],
      ]);
      for (let i = 6; i <= 14; i += 1) {
        if (rec !== undefined) {
          rec = invalidateYardstick(
            rec,
            {
              candidateId: `drift-${i}`,
              contentHash: `h-drift-${i}`,
              trueScore: 500 + i * 60,
              yardstickScore: 100 - i * 12,
            },
            noise,
            { permutations: 120, seed: 77 }
          );
        }
      }
      expect(rec?.status).toBe("invalidated");
    }
  );

  it.effect.prop(
    "sandboxed yardstick screening prunes bad ASTs without bypassing mandatory full true-eval confirmation and integrates cleanly with runIslandEvolution",
    {
      targetOffset: intRange(1, 20),
    },
    ({ targetOffset }) =>
      Effect.gen(function* () {
        // Construct a validated yardstick spec.
        let reg = registerTargetYardstick(createYardstickRegistry(), {
          amdahlShare: 0.5,
          id: "y-add-offset",
          kind: "reduced_input",
          sandboxMode: "safeStdlib_metered",
          targetPath: "packages/metrics/src/evolution-search.ts",
          trueCostMs: 500,
          yardstickCostMs: 50,
        });
        // Establish pooled noise + 6 monotonic states.
        reg = recordTrueEvalAndRecheckDrift(
          reg,
          "y-add-offset",
          {
            candidateId: "b0",
            contentHash: "hb0",
            trueScore: 100,
            yardstickScore: 10,
          },
          { permutations: 80, seed: 11 }
        ).registry;
        reg = recordTrueEvalAndRecheckDrift(
          reg,
          "y-add-offset",
          {
            candidateId: "b0",
            contentHash: "hb0",
            trueScore: 100.2,
            yardstickScore: 10,
          },
          { permutations: 80, seed: 11 }
        ).registry;
        for (let i = 1; i <= 5; i += 1) {
          reg = recordTrueEvalAndRecheckDrift(
            reg,
            "y-add-offset",
            {
              candidateId: `b${i}`,
              contentHash: `hb${i}`,
              trueScore: 100 + i * 50,
              yardstickScore: 10 + i * 10,
            },
            { permutations: 80, seed: 11 }
          ).registry;
        }
        const validatedSpec = reg.byId["y-add-offset"];
        expect(validatedSpec?.fidelity.status).toBe("validated");
        if (validatedSpec === undefined) {
          return;
        }

        const yardstickExamples = [
          { bindings: { x: 1 }, expected: 1 + targetOffset },
        ];
        const fullExamples = [
          { bindings: { x: 1 }, expected: 1 + targetOffset },
          { bindings: { x: 5 }, expected: 5 + targetOffset },
          { bindings: { x: 10 }, expected: 10 + targetOffset },
        ];
        const lossFn = (pred: unknown, exp: unknown) =>
          typeof pred === "number" && typeof exp === "number"
            ? Math.abs(pred - exp)
            : 100;

        // 1. Bad candidate is pruned by validated yardstick without running fullExamples.
        const badDecision = yield* screenCandidateWithSandboxedYardstick({
          ast: ["number/add", "x", 0],
          budgetTrueEvalEquivalents: 20,
          fullExamples,
          limits: { maxDurationMs: 50, maxSteps: 200 },
          lossFn,
          maxYardstickLoss: 0,
          spec: validatedSpec,
          yardstickExamples,
        });
        expect(badDecision.screenedByYardstick).toBe(true);
        expect(badDecision.promoted).toBe(false);
        expect(badDecision.reason).toBe("pruned_by_validated_yardstick");
        expect(badDecision.confirmedTrueScore).toBeUndefined();

        // 2. Overfit candidate passes yardstick on x=1 (returns constant 1 + targetOffset),
        //    but FAILS mandatory true-eval confirmation on x=5, x=10!
        const overfitDecision = yield* screenCandidateWithSandboxedYardstick({
          ast: 1 + targetOffset,
          budgetTrueEvalEquivalents: 20,
          fullExamples,
          limits: { maxDurationMs: 50, maxSteps: 200 },
          lossFn,
          maxYardstickLoss: 0,
          spec: validatedSpec,
          yardstickExamples,
        });
        expect(overfitDecision.screenedByYardstick).toBe(true);
        expect(overfitDecision.promoted).toBe(false);
        expect(overfitDecision.reason).toBe("true_eval_correctness_unmet");
        expect(overfitDecision.confirmedTrueScore).toBeGreaterThan(0);

        // 3. True solution passes yardstick AND mandatory true-eval confirmation -> promoted!
        const goodAst = ["number/add", "x", targetOffset];
        const goodDecision = yield* screenCandidateWithSandboxedYardstick({
          ast: goodAst,
          budgetTrueEvalEquivalents: 20,
          fullExamples,
          limits: { maxDurationMs: 50, maxSteps: 200 },
          lossFn,
          maxYardstickLoss: 0,
          spec: validatedSpec,
          yardstickExamples,
        });
        expect(goodDecision.screenedByYardstick).toBe(true);
        expect(goodDecision.promoted).toBe(true);
        expect(goodDecision.confirmedTrueScore).toBe(0);

        // 4. Budget < 8 bypasses yardstick warmup automatically.
        const warmupBypassed = yield* screenCandidateWithSandboxedYardstick({
          ast: goodAst,
          budgetTrueEvalEquivalents: 5,
          fullExamples,
          limits: { maxDurationMs: 50, maxSteps: 200 },
          lossFn,
          maxYardstickLoss: 0,
          spec: validatedSpec,
          yardstickExamples,
        });
        expect(warmupBypassed.screenedByYardstick).toBe(false);
        expect(warmupBypassed.promoted).toBe(true);

        // 5. Deep integration with runIslandEvolution: prunes bad seed via yardstick while keeping good seed.
        const evo = yield* runIslandEvolution({
          examples: fullExamples,
          maxRounds: 1,
          mutators: [],
          seed: 7,
          seeds: [["number/add", "x", 0], goodAst],
          yardstick: {
            budgetTrueEvalEquivalents: 20,
            examples: yardstickExamples,
            maxLoss: 0,
            spec: validatedSpec,
          },
        });
        expect(evo.timedOutOrFailedCount).toBe(1);
        expect(evo.evaluatedCount).toBe(1);
        expect(evo.best?.solvedAll).toBe(true);
      })
  );

  it.effect(
    "formal-spec.lion.json (8 proofs/SMT/bounds) and tla-model.lion.json (5 TLA+ invariant/neg-BMC/liveness/refines) all verify with holds=true and valid=true",
    () =>
      Effect.gen(function* () {
        const formalAst = JSON.parse(
          readFileSync(
            join(
              REPOSITORY,
              "packages/metrics/yardstick/formal-spec.lion.json"
            ),
            "utf8"
          )
        );
        const tlaAst = JSON.parse(
          readFileSync(
            join(REPOSITORY, "packages/metrics/yardstick/tla-model.lion.json"),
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
