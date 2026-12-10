/**
 * Lion benchmark CLI supporting process-isolated --against comparisons, DuckDB-style --paired alternating median regression confirmation (5 fast pairs + 30-100 confirmation runs on threshold breach), and cooperative --max-ms wall-clock interrupts.
 */

import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { Effect } from "effect";
import {
  BENCHMARKS,
  type Benchmark,
  comparePairedBenchmark,
  type EvaluationProfileSummary,
  type PairedBenchmarkComparison,
  type PairedBenchmarkOptions,
  profileEvaluation,
  timeOf,
} from "./src/benchmarks.ts";
import { withCheckout } from "./src/checkout.ts";
import { load } from "./src/lion.ts";
import { isValidMaxMsBudget } from "./src/paired-bench-kernel.ts";
import { shouldCollectEvaluationProfile } from "./src/profiler-autofix-kernel.ts";
import {
  assertKnownFlags,
  readArguments,
  selectByNameWords,
  table,
} from "./src/report.ts";
import { CORE, commitOf, REPOSITORY } from "./src/sources.ts";

type Times = readonly (number | undefined)[];

const args = readArguments(process.argv.slice(2), [
  "against",
  "source",
  "max-ms",
  "threshold",
  "initial-runs",
]);

const ref = args.option("against");

const commit = ref === undefined ? undefined : commitOf(ref);

const chosen = selectByNameWords(BENCHMARKS, args.rest);

const source = args.option("source");

const pairedMode = args.flag("paired");

const jsonMode = args.flag("json");

const profileMode = args.flag("profile");

const parsePositiveNumber = (
  raw: string | undefined,
  flagName: string
): number | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  const val = Number(raw);
  if (!(Number.isFinite(val) && isValidMaxMsBudget(val))) {
    throw new Error(`--${flagName} must be a positive number.`);
  }
  return val;
};

const timesHere = (
  sourcePath: string,
  benchmarks: readonly Benchmark[]
): Effect.Effect<readonly (number | undefined)[]> =>
  Effect.flatMap(load(sourcePath), (lion) =>
    Effect.forEach(benchmarks, (benchmark) =>
      timeOf(
        lion,
        benchmark,
        maxMsOpt === undefined ? undefined : { maxMs: maxMsOpt }
      )
    )
  );

const times = (sourcePath: string): Effect.Effect<Times> =>
  Effect.sync(() => {
    const __d0 = spawnSync(
      process.execPath,
      [
        import.meta.filename,
        "--source",
        sourcePath,
        ...(maxMsOpt === undefined ? [] : ["--max-ms", String(maxMsOpt)]),
        ...args.rest,
      ],
      { encoding: "utf8" }
    );
    const status = __d0.status;
    const stderr = __d0.stderr;
    const stdout = __d0.stdout;
    if (status !== 0) {
      throw new Error(`Timing ${sourcePath} failed: ${stderr}`);
    }
    const lines = stdout.trim().split("\n");
    return (JSON.parse(lines.at(-1) ?? "[]") as (number | null)[]).map(
      (time) => time ?? undefined
    );
  });

const milliseconds = (time: number | undefined): string =>
  time === undefined ? "fails" : `${time.toFixed(1)} ms`;

const ratio = (before: number | undefined, now: number | undefined): string =>
  before === undefined || now === undefined
    ? ""
    : `${(before / now).toFixed(2)}×`;

const runPairedAgainst = (
  baseRef: string,
  baseCommit: string
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const pairedOpts = {
      initialRuns: initialRunsOpt,
      maxMs: maxMsOpt,
      regressionThreshold: thresholdOpt,
    } as PairedBenchmarkOptions;
    const comparisons = yield* withCheckout(baseCommit, (directory) =>
      Effect.gen(function* () {
        const baseLion = yield* load(join(directory, CORE));
        const nowLion = yield* load(join(REPOSITORY, CORE));
        return yield* Effect.forEach(chosen, (benchmark) =>
          comparePairedBenchmark(baseLion, nowLion, benchmark, pairedOpts)
        );
      })
    );
    let hasRegression = false;
    const rows = chosen.map((bm, idx) => {
      const cmp = comparisons[idx] as PairedBenchmarkComparison | undefined;
      if (cmp === undefined) {
        return [bm.name, "fails", "fails", "0", "fails"];
      }
      const finalMeas = cmp.confirmed ?? cmp.initial;
      if (cmp.verdict === "confirmed-regression") {
        hasRegression = true;
      }
      return [
        bm.name,
        milliseconds(finalMeas.baselineMedianMs),
        milliseconds(finalMeas.candidateMedianMs),
        String(cmp.confirmationRuns),
        cmp.verdict,
      ];
    });
    console.log(
      table([["benchmark", baseRef, "now", "confirmRuns", "verdict"], ...rows])
    );
    if (hasRegression) {
      process.exitCode = 1;
    }
  });

const runMain = (): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (ref !== undefined && commit === undefined) {
      console.error(`git knows no commit called "${ref}".`);
      process.exitCode = 1;
      return;
    }
    if (pairedMode && ref !== undefined && commit !== undefined) {
      yield* runPairedAgainst(ref, commit);
      return;
    }
    const before =
      ref === undefined || commit === undefined
        ? undefined
        : yield* withCheckout(commit, (directory) =>
            times(join(directory, CORE))
          );
    const now = yield* times(join(REPOSITORY, CORE));
    const profiles = shouldCollectEvaluationProfile(profileMode)
      ? yield* Effect.forEach(chosen, (bm) =>
          profileEvaluation(bm.program, {
            goalDirected: bm.goalDirected ?? true,
            maxMs: maxMsOpt,
            name: bm.name,
          }).pipe(Effect.orElseSucceed(() => undefined))
        )
      : undefined;
    const compared = ref !== undefined && before !== undefined;
    if (jsonMode) {
      const items = chosen.map((__b, index) => ({
        beforeMs: before === undefined ? null : (before[index] ?? null),
        ms: now[index] ?? null,
        name: __b.name,
      }));
      const totalMs =
        Math.round(
          now.reduce(
            (sum: number, t: number | undefined) => sum + (t ?? 0),
            0
          ) * 10
        ) / 10;
      const jsonOut =
        profiles === undefined
          ? { benchmarks: items, totalMs, unit: "ms" }
          : {
              benchmarks: items,
              profiles: profiles.map((p) =>
                p === undefined
                  ? null
                  : {
                      durationMs: p.durationMs,
                      name: p.name,
                      recursiveStrata: p.recursiveStrata,
                      ruleCount: p.ruleCount,
                      steps: p.steps,
                      totalBaseFacts: p.totalBaseFacts,
                      totalDerivedRows: p.totalDerivedRows,
                    }
              ),
              totalMs,
              unit: "ms",
            };
      console.log(JSON.stringify(jsonOut, null, 2));
      return;
    }
    console.log(
      table([
        [
          "benchmark",
          ...(compared ? [ref] : []),
          "now",
          ...(compared ? ["speed"] : []),
        ],
        ...chosen.map((__p0, index) => {
          const name = __p0.name;
          return [
            name,
            ...(before === undefined ? [] : [milliseconds(before[index])]),
            milliseconds(now[index]),
            ...(before === undefined ? [] : [ratio(before[index], now[index])]),
          ];
        }),
      ])
    );
    if (compared) {
      console.log("\nspeed: how many times as fast the working tree is.");
    }
    if (profiles !== undefined) {
      console.log("\nEvaluation profile (--profile):");
      console.log(
        table([
          [
            "benchmark",
            "steps",
            "profileMs",
            "baseFacts",
            "derived",
            "rules",
            "recStrata",
          ],
          ...profiles.map((prof, idx) => {
            const p = prof as EvaluationProfileSummary | undefined;
            const bmItem = chosen[idx];
            const bmName = bmItem === undefined ? "" : bmItem.name;
            return p === undefined
              ? [bmName, "fails", "", "", "", "", ""]
              : [
                  bmName,
                  String(p.steps),
                  milliseconds(p.durationMs),
                  String(p.totalBaseFacts),
                  String(p.totalDerivedRows),
                  String(p.ruleCount),
                  String(p.recursiveStrata),
                ];
          }),
        ])
      );
    }
  });

const maxMsOpt = parsePositiveNumber(args.option("max-ms"), "max-ms");

const thresholdOpt = parsePositiveNumber(args.option("threshold"), "threshold");

const initialRunsOpt = parsePositiveNumber(
  args.option("initial-runs"),
  "initial-runs"
);

assertKnownFlags("bench", args, ["paired", "json", "profile"]);

if (source === undefined) {
  await Effect.runPromise(runMain());
} else {
  const measured = await Effect.runPromise(timesHere(source, chosen));
  console.log(JSON.stringify(measured.map((time) => time ?? null)));
}
