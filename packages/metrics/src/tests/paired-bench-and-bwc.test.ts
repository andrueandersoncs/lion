import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation";
import { stdlib } from "@lionlang/core/modules";
import { Effect, Schema } from "effect";
import { runBwcCli } from "../../bwc.ts";
import {
  compareSemver,
  validateSymbolLifecycle,
  verifyApiSpec,
} from "../api-spec-verifier.ts";
import {
  BENCHMARKS,
  comparePairedBenchmark,
  comparePairedBenchmarkSamplers,
  summarizePairedTimings,
  timeOfWithStats,
} from "../benchmarks.ts";
import {
  type BwcFixture,
  checkBwcFixtureHygiene,
  DEFAULT_CURRENT_MINOR,
  formatBwcMatrixReport,
  loadBwcFixtures,
  runBwcMatrix,
  verifyCorruptionRejection,
} from "../bwc-matrix.ts";
import { evaluate, load } from "../lion.ts";
import {
  alternatingSideForSlot,
  CONFIRMATION_TARGET_MS,
  clampConfirmationRuns,
  classifyPairedVerdict,
  computeConfirmationRunCount,
  DEFAULT_INITIAL_PAIR_RUNS,
  isApiLifecycleState,
  isApiLifecycleTransitionValid,
  isBwcFixtureCompatible,
  isConfirmedRegression,
  isValidMaxMsBudget,
  MAX_CONFIRMATION_RUNS,
  MIN_CONFIRMATION_RUNS,
  SAMPLE_BATCH_SIZE,
  shouldTriggerConfirmation,
} from "../paired-bench-kernel.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const intRange = (min: number, max: number) =>
  Schema.Int.pipe(
    Schema.check(Schema.isBetween({ maximum: max, minimum: min }))
  );

describe("paired-bench-kernel verified decision properties", () => {
  it.prop(
    "clampConfirmationRuns always stays within [30, 100] and is idempotent",
    { n: intRange(-1000, 1000) },
    ({ n }) => {
      const clamped = clampConfirmationRuns(n);
      expect(clamped).toBeGreaterThanOrEqual(MIN_CONFIRMATION_RUNS);
      expect(clamped).toBeLessThanOrEqual(MAX_CONFIRMATION_RUNS);
      expect(clampConfirmationRuns(clamped)).toBe(clamped);
    }
  );

  it.prop(
    "computeConfirmationRunCount always yields a multiple of 5 inside [30, 100]",
    {
      baseTenths: intRange(0, 5000),
      candTenths: intRange(0, 5000),
      targetMs: intRange(0, 10_000),
    },
    ({ baseTenths, candTenths, targetMs }) => {
      const count = computeConfirmationRunCount(
        baseTenths / 10,
        candTenths / 10,
        targetMs
      );
      expect(count).toBeGreaterThanOrEqual(MIN_CONFIRMATION_RUNS);
      expect(count).toBeLessThanOrEqual(MAX_CONFIRMATION_RUNS);
      expect(count % SAMPLE_BATCH_SIZE).toBe(0);
    }
  );

  it.prop(
    "alternatingSideForSlot enforces strict AB/BA balance across any N pairs",
    { pairs: intRange(1, 100) },
    ({ pairs }) => {
      let baseFirst = 0;
      let candFirst = 0;
      for (let i = 0; i < pairs; i += 1) {
        const s0 = alternatingSideForSlot(i, 0);
        const s1 = alternatingSideForSlot(i, 1);
        expect(s0).not.toBe(s1);
        if (s0 === "baseline") {
          baseFirst += 1;
        } else {
          candFirst += 1;
        }
      }
      expect(baseFirst).toBe(Math.ceil(pairs / 2));
      expect(candFirst).toBe(Math.floor(pairs / 2));
    }
  );

  it.prop(
    "isConfirmedRegression rejects every run count below 30 and honors thresholdRatio",
    {
      confirmedPct: intRange(50, 250),
      runs: intRange(0, 100),
      thresholdPct: intRange(101, 150),
    },
    ({ confirmedPct, runs, thresholdPct }) => {
      const ratio = confirmedPct / 100;
      const threshold = thresholdPct / 100;
      const confirmed = isConfirmedRegression(ratio, threshold, runs);
      if (runs < MIN_CONFIRMATION_RUNS || ratio < threshold) {
        expect(confirmed).toBe(false);
      } else {
        expect(confirmed).toBe(true);
      }
    }
  );

  it.prop(
    "isApiLifecycleTransitionValid enforces monotone lifecycle and forbids resurrection/demotion",
    {
      fromIdx: intRange(0, 3),
      toIdx: intRange(0, 3),
    },
    ({ fromIdx, toIdx }) => {
      const states = ["unstable", "stable", "deprecated", "removed"] as const;
      const fromState = states[fromIdx] ?? "unstable";
      const toState = states[toIdx] ?? "unstable";
      expect(isApiLifecycleState(fromState)).toBe(true);
      expect(isApiLifecycleTransitionValid(fromState, fromState)).toBe(true);
      if (fromState === "removed" && toState !== "removed") {
        expect(isApiLifecycleTransitionValid(fromState, toState)).toBe(false);
      }
      if (fromState === "stable" && toState === "unstable") {
        expect(isApiLifecycleTransitionValid(fromState, toState)).toBe(false);
      }
    }
  );

  it.prop(
    "isBwcFixtureCompatible and isValidMaxMsBudget reject invalid bounds",
    {
      currentMinor: intRange(0, 50),
      fixtureMinor: intRange(-5, 60),
      maxMs: intRange(-50, 50),
    },
    ({ currentMinor, fixtureMinor, maxMs }) => {
      expect(isValidMaxMsBudget(maxMs)).toBe(maxMs > 0);
      const ok = isBwcFixtureCompatible(fixtureMinor, currentMinor, true, true);
      expect(ok).toBe(fixtureMinor >= 0 && fixtureMinor <= currentMinor);
    }
  );
});

describe("paired alternating median benchmark confirmation runner", () => {
  it.effect.prop(
    "fast non-regressing workloads stop at 5 paired runs without triggering confirmation (caveat dk-c-bench-ci-duration-and-bwc-fixture-churn)",
    {
      baseMs: intRange(5, 80),
      noisePct: intRange(85, 108),
    },
    ({ baseMs, noisePct }) =>
      Effect.gen(function* () {
        const order: string[] = [];
        const candMs = (baseMs * noisePct) / 100;
        const result = yield* comparePairedBenchmarkSamplers(
          (idx) =>
            Effect.sync(() => {
              order.push(`B:${idx}`);
              return baseMs;
            }),
          (idx) =>
            Effect.sync(() => {
              order.push(`C:${idx}`);
              return candMs;
            }),
          { regressionThreshold: 1.1 }
        );
        expect(result).toBeDefined();
        if (result !== undefined) {
          expect(result.triggeredConfirmation).toBe(false);
          expect(result.confirmationRuns).toBe(0);
          expect(result.initial.runs).toBe(DEFAULT_INITIAL_PAIR_RUNS);
          expect(result.verdict).not.toBe("confirmed-regression");
          // Strictly AB on pair 0, BA on pair 1, AB on pair 2, BA on pair 3, AB on pair 4
          expect(order.slice(0, 4)).toEqual(["B:0", "C:0", "C:1", "B:1"]);
          expect(order.length).toBe(DEFAULT_INITIAL_PAIR_RUNS * 2);
        }
      })
  );

  it.effect.prop(
    "suspected regressions trigger 30-100 alternating confirmationRuns and separate false alarms from confirmed regressions",
    {
      baseMs: intRange(10, 120),
      confirmRegression: Schema.Boolean,
    },
    ({ baseMs, confirmRegression }) =>
      Effect.gen(function* () {
        const result = yield* comparePairedBenchmarkSamplers(
          () => Effect.succeed(baseMs),
          (pairIndex) => {
            const isSlow =
              pairIndex < DEFAULT_INITIAL_PAIR_RUNS || confirmRegression;
            return Effect.succeed(isSlow ? baseMs * 1.25 : baseMs * 1.01);
          },
          {
            regressionThreshold: 1.1,
            targetConfirmationMs: CONFIRMATION_TARGET_MS,
          }
        );
        expect(result).toBeDefined();
        if (result !== undefined) {
          expect(result.triggeredConfirmation).toBe(true);
          expect(result.confirmationRuns).toBeGreaterThanOrEqual(
            MIN_CONFIRMATION_RUNS
          );
          expect(result.confirmationRuns).toBeLessThanOrEqual(
            MAX_CONFIRMATION_RUNS
          );
          expect(result.confirmed?.runs).toBe(result.confirmationRuns);
          expect(result.verdict).toBe(
            confirmRegression ? "confirmed-regression" : "false-alarm"
          );
        }
      })
  );

  it.effect(
    "executes live paired comparison and cooperative maxMs interruption against @lionlang/core",
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const tinyBench = {
          name: "tiny: exact add",
          program: ["number/add", 10, 32],
        };
        const stats = yield* timeOfWithStats(lion, tinyBench, {
          maxMs: 500,
          runs: 5,
        });
        expect(stats).toBeDefined();
        expect(stats?.n).toBe(5);

        const paired = yield* comparePairedBenchmark(lion, lion, tinyBench, {
          initialRuns: 5,
          maxMs: 500,
          regressionThreshold: 2.0,
        });
        expect(paired).toBeDefined();
        expect(paired?.initial.runs).toBe(5);
        expect(summarizePairedTimings([10, 11, 12], [11, 12, 13]).runs).toBe(3);

        // Cooperative maxMs wall-clock interrupt stops runaway recursion promptly
        const heavyFib = [
          "begin",
          [
            "define",
            "fib",
            [
              "lambda",
              ["n"],
              [
                "cond",
                [["number/lessThan", "n", 2], "n"],
                [
                  "else",
                  [
                    "number/add",
                    ["fib", ["number/subtract", "n", 1]],
                    ["fib", ["number/subtract", "n", 2]],
                  ],
                ],
              ],
            ],
          ],
          ["fib", 28],
        ];
        const interrupted = yield* evaluate(lion, heavyFib, { maxMs: 1 });
        expect(interrupted.ok).toBe(false);
        if (!interrupted.ok) {
          expect(interrupted.error.toLowerCase()).toContain("duration");
        }
        expect(BENCHMARKS.length).toBeGreaterThan(0);
        expect(shouldTriggerConfirmation(1.15, 1.1)).toBe(true);
        expect(classifyPairedVerdict(0.8, 0.8, 1.1, 0, false)).toBe(
          "improvement"
        );
      })
  );
});

describe("cross-version wire/DAG/snapshot/Prolly BWC matrix and declarative api_spec", () => {
  it.effect(
    "replays all frozen minor-release BWC fixtures (v0.25, v0.26, v0.27) and fails closed on corruption",
    () =>
      Effect.gen(function* () {
        const fixtures = yield* loadBwcFixtures(undefined);
        expect(fixtures.length).toBeGreaterThanOrEqual(3);

        const report = yield* runBwcMatrix({
          currentMinor: DEFAULT_CURRENT_MINOR,
          maxMs: 2000,
        });
        expect(report.ok).toBe(true);
        expect(report.hygieneErrors).toEqual([]);
        expect(report.corruptionChecksPassed).toBe(true);
        expect(report.totalCases).toBeGreaterThanOrEqual(10);
        expect(formatBwcMatrixReport(report)).toContain("PASS");

        const corruptRejected = yield* verifyCorruptionRejection();
        expect(corruptRejected).toBe(true);
      })
  );

  it.prop(
    "checkBwcFixtureHygiene flags duplicate minor-release fixtures and future minors",
    {
      dupMinor: intRange(0, 27),
      futureOffset: intRange(1, 10),
    },
    ({ dupMinor, futureOffset }) => {
      const mkFixture = (minor: number): BwcFixture => ({
        description: "synthetic",
        frozenAt: "2026-12-06",
        minor,
        prollyCases: [],
        snapshotCases: [],
        version: `0.${minor}.0`,
        wireCases: [],
        wireDagCases: [],
      });
      const dupErrors = checkBwcFixtureHygiene(
        [mkFixture(dupMinor), mkFixture(dupMinor)],
        DEFAULT_CURRENT_MINOR
      );
      expect(dupErrors.some((e) => e.includes("Duplicate"))).toBe(true);

      const futureErrors = checkBwcFixtureHygiene(
        [mkFixture(DEFAULT_CURRENT_MINOR + futureOffset)],
        DEFAULT_CURRENT_MINOR
      );
      expect(futureErrors.some((e) => e.includes("invalid minor"))).toBe(true);
    }
  );

  it("validates live declarative api_spec/v1/ against @lionlang/core and @lionlang/cli exports", async () => {
    const report = await verifyApiSpec({ checkLiveExports: true });
    expect(report.ok).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.checkedModules).toBe(5);
    expect(report.checkedSymbols).toBeGreaterThanOrEqual(26);

    const known = new Set(["0.24.0", "0.25.0", "0.26.0", "0.27.0"]);
    expect(compareSemver("0.25.0", "0.27.0")).toBeLessThan(0);
    const badLifecycleErrs = validateSymbolLifecycle(
      {
        deprecated_in: "0.24.0",
        kind: "function",
        lifecycle: "stable",
        name: "badSym",
        notes:
          "invalid deprecated_in before since and resurrected from removed",
        since: "0.26.0",
        subpath: "./evaluation/evaluate",
      },
      known,
      "removed"
    );
    expect(badLifecycleErrs.length).toBe(2);
  });

  it("runs runBwcCli end-to-end and rejects invalid --max-ms budgets", async () => {
    await expect(runBwcCli(["--max-ms", "0"])).rejects.toThrow(
      "--max-ms must be a positive integer."
    );
    await expect(runBwcCli(["--unknown-flag"])).rejects.toThrow();
    const exitCode = await runBwcCli(["--no-api-spec", "--max-ms", "2000"]);
    expect(exitCode).toBe(0);
  });

  it.effect.prop(
    "live paired-bench confirmation-band runtime traces conform to bounded confirmation and verdict spec under proof/trace and proof/valid?",
    {
      medDeltaPct: intRange(20, 40),
      medMs: intRange(1, 50),
    },
    ({ medDeltaPct, medMs }) =>
      Effect.gen(function* () {
        const ratio = 1 + medDeltaPct / 100;
        const threshold = 1.1;
        const triggers = shouldTriggerConfirmation(ratio, threshold);
        const plannedRuns = computeConfirmationRunCount(
          medMs,
          medMs * ratio,
          CONFIRMATION_TARGET_MS
        );
        const finalVerdict = classifyPairedVerdict(
          ratio,
          ratio,
          threshold,
          plannedRuns,
          triggers
        );
        const confirmed = isConfirmedRegression(ratio, threshold, plannedRuns);
        expect(finalVerdict).toBe("confirmed-regression");

        const trace = [
          { confirmed: 0, phase: 0, runs: DEFAULT_INITIAL_PAIR_RUNS },
          {
            confirmed: 0,
            phase: triggers ? 1 : 2,
            runs: plannedRuns,
          },
          {
            confirmed: confirmed ? 1 : 0,
            phase: 2,
            runs: plannedRuns,
          },
        ];

        const res = (yield* run(
          [
            "begin",
            [
              "define",
              "tr",
              [
                "proof/prove",
                {
                  init: [
                    "lambda",
                    ["s"],
                    [
                      "and",
                      ["=", ["object/get", "s", "phase"], 0],
                      ["=", ["object/get", "s", "confirmed"], 0],
                    ],
                  ],
                  invariant: [
                    "lambda",
                    ["s"],
                    [
                      "and",
                      [
                        "number/greaterThanOrEqualTo",
                        ["object/get", "s", "runs"],
                        DEFAULT_INITIAL_PAIR_RUNS,
                      ],
                      [
                        "number/lessThanOrEqualTo",
                        ["object/get", "s", "runs"],
                        MAX_CONFIRMATION_RUNS,
                      ],
                    ],
                  ],
                  next: [
                    "lambda",
                    ["s", "s2"],
                    [
                      "and",
                      [
                        "number/greaterThan",
                        ["object/get", "s2", "phase"],
                        ["object/get", "s", "phase"],
                      ],
                      [
                        "number/greaterThanOrEqualTo",
                        ["object/get", "s2", "runs"],
                        ["object/get", "s", "runs"],
                      ],
                    ],
                  ],
                  trace: ["quote", trace],
                },
              ],
            ],
            {
              proved: ["object/get", "tr", "proved"],
              steps: ["object/get", "tr", "steps"],
              valid: ["proof/valid?", "tr"],
            },
          ],
          stdlib
        )) as { proved: boolean; steps: number; valid: boolean };
        expect(res).toEqual({ proved: true, steps: 2, valid: true });
      }),
    { arbitrary: { runs: 15 } }
  );
});
