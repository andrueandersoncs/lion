import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { Effect } from "effect";
import {
  type EvaluationProfileSummary,
  profileEvaluation,
} from "./src/benchmarks.ts";
import { withCheckout } from "./src/checkout.ts";
import { evaluate, load, newDatabase } from "./src/lion.ts";
import { shouldCollectEvaluationProfile } from "./src/profiler-autofix-kernel.ts";
import {
  assertKnownFlags,
  readArguments,
  selectByNameWords,
  table,
} from "./src/report.ts";
import { CORE, commitOf, REPOSITORY } from "./src/sources.ts";
import { growth, WORKLOADS, type Workload } from "./src/workloads.ts";

interface Measured {
  /** Megabytes the database holds once the run is over. */
  readonly kept: number;
  /** Milliseconds the timed programs took. */
  readonly ms: number;
  /** Megabytes the process grew by, at its largest, while they ran. */
  readonly peak: number;
}

type Run = Measured | "fails" | "slow";

const args = readArguments(process.argv.slice(2), [
  "against",
  "limit",
  "size",
  "sizes",
  "source",
  "workload",
]);

const ref = args.option("against");

const commit = ref === undefined ? undefined : commitOf(ref);

const sizes = (args.option("sizes") ?? "1000,10000,100000")
  .split(",")
  .map(Number);

const limit = Number(args.option("limit") ?? "60");

const chosen = selectByNameWords(WORKLOADS, args.rest);

const MEGABYTE = 1_000_000;

const SHORTEST = 20;

const source = args.option("source");

const heap = () => {
  (globalThis as { Bun?: { gc: (force: boolean) => void } }).Bun?.gc(true);
  return process.memoryUsage().heapUsed;
};

const most = () => process.resourceUsage().maxRSS * 1024;

const measureHere = (source: string, workload: Workload, n: number) =>
  Effect.gen(function* () {
    const lion = yield* load(source);
    const database = newDatabase(lion, workload.goalDirected ?? true);
    const setup = workload.setup(n);
    const timed = workload.timed(n);
    const empty = heap();
    const ready = yield* evaluate(lion, setup, { database });
    if (!ready.ok) {
      return ready.error;
    }
    heap();
    const before = most();
    const started = performance.now();
    for (const program of timed) {
      const outcome = yield* evaluate(lion, program, { database });
      if (!(outcome.ok || workload.refuses)) {
        return outcome.error;
      }
    }
    const ms = performance.now() - started;
    const peak = (most() - before) / MEGABYTE;
    return { kept: (heap() - empty) / MEGABYTE, ms, peak };
  });

const measure = (source: string, workload: Workload, n: number): Run => {
  const __d0 = spawnSync(
    process.execPath,
    [
      import.meta.filename,
      "--source",
      source,
      "--workload",
      workload.name,
      "--size",
      String(n),
    ],
    { encoding: "utf8", timeout: limit * 1000 }
  );
  const signal = __d0.signal;
  const status = __d0.status;
  const stderr = __d0.stderr;
  const stdout = __d0.stdout;
  if (signal !== null) {
    return "slow";
  }
  if (status !== 0) {
    throw new Error(`Measuring "${workload.name}" failed: ${stderr}`);
  }
  const result = JSON.parse(stdout.trim().split("\n").at(-1) ?? "null") as
    | Measured
    | string;
  if (typeof result === "string") {
    console.error(`"${workload.name}" at ${n} fails: ${result}`);
    return "fails";
  }
  return result;
};

const runsOf = (source: string, workload: Workload): Run[] => {
  const runs: Run[] = [] as Run[];
  for (const n of sizes) {
    const run = measure(source, workload, n);
    runs.push(run);
    if (typeof run === "string") {
      break;
    }
  }
  return runs;
};

const time = (run: Run | undefined) => {
  if (run === undefined) {
    return "";
  }
  if (typeof run === "string") {
    return run === "slow" ? `over ${limit} s` : run;
  }
  return run.ms < 1000
    ? `${run.ms.toFixed(0)} ms`
    : `${(run.ms / 1000).toFixed(1)} s`;
};

const grew = (runs: readonly Run[]) => {
  const ran = runs.flatMap((run, index) =>
    typeof run === "string" ? [] : [[sizes[index] ?? 0, run.ms] as const]
  );
  const __d1 = ran.slice(-2);
  const smaller = __d1[0];
  const larger = __d1[1];
  const power =
    smaller === undefined || larger === undefined
      ? undefined
      : growth(smaller, larger, SHORTEST);
  if (runs.includes("slow")) {
    return "stops";
  }
  return power === undefined ? "" : `n^${power.toFixed(1)}`;
};

const megabytes = (amount: number | undefined) =>
  amount === undefined ? "" : `${(Math.max(0, amount)).toFixed(0)} MB`;

const last = (runs: readonly Run[]) =>
  runs.findLast((run): run is Measured => typeof run !== "string");

const row = (label: string, runs: readonly Run[]) => [
  label,
  ...sizes.map((_, index) => time(runs[index])),
  grew(runs),
  megabytes(last(runs)?.peak),
  megabytes(last(runs)?.kept),
];

const speed = (before: readonly Run[], now: readonly Run[]) => {
  for (let index = sizes.length - 1; index >= 0; index -= 1) {
    const __d2 = [before[index], now[index]];
    const was = __d2[0];
    const is = __d2[1];
    if (
      was !== undefined &&
      is !== undefined &&
      typeof was !== "string" &&
      typeof is !== "string"
    ) {
      return `${(was.ms / is.ms).toFixed(2)}×`;
    }
  }
  return "";
};

const profileWorkloadAtSize = (
  workload: Workload,
  n: number
): Effect.Effect<EvaluationProfileSummary | undefined> =>
  Effect.gen(function* () {
    const database = new LogicDatabase(
      workload.goalDirected === false ? { goalDirected: false } : {}
    );
    const setup = workload.setup(n);
    const timed = workload.timed(n);
    const setupProf = yield* profileEvaluation(setup, {
      database,
      name: workload.name,
    }).pipe(Effect.orElseSucceed(() => undefined));
    if (setupProf === undefined) {
      return undefined;
    }
    let lastProf: EvaluationProfileSummary = setupProf;
    for (const prog of timed) {
      const stepProf = yield* profileEvaluation(prog, {
        database,
        name: workload.name,
      }).pipe(Effect.orElseSucceed(() => undefined));
      if (stepProf !== undefined) {
        lastProf = stepProf;
      }
    }
    return lastProf;
  });

const main = Effect.gen(function* () {
  if (ref !== undefined && commit === undefined) {
    console.error(`git knows no commit called "${ref}".`);
    process.exitCode = 1;
    return;
  }
  const before =
    ref === undefined || commit === undefined
      ? undefined
      : yield* withCheckout(commit, (directory) =>
          Effect.sync(() =>
            chosen.map((workload) => runsOf(join(directory, CORE), workload))
          )
        );
  const now = chosen.map((workload) =>
    runsOf(join(REPOSITORY, CORE), workload)
  );
  const profiles = shouldCollectEvaluationProfile(args.flag("profile"))
    ? yield* Effect.forEach(chosen, (w) =>
        profileWorkloadAtSize(w, sizes[0] ?? 1000)
      )
    : undefined;
  if (args.flag("json")) {
    const workloads = chosen.map((__w, index) => {
      const runs = now[index] ?? [];
      const growText = grew(runs);
      const stopped = growText === "stops";
      const power =
        !stopped && growText.startsWith("n^")
          ? Number(growText.slice(2))
          : null;
      return { grows: growText, name: __w.name, power, stopped };
    });
    const faster = workloads
      .filter((w) => w.stopped || (w.power !== null && w.power > 1.15))
      .map((w) => w.name);
    const jsonPayload =
      profiles === undefined
        ? { faster, limit: 1.15, workloads }
        : {
            faster,
            limit: 1.15,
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
            workloads,
          };
    console.log(JSON.stringify(jsonPayload, null, 2));
    return;
  }
  const head = [
    "workload",
    ...sizes.map((n) => `n = ${n.toLocaleString("en-US")}`),
    "grows",
    "peak",
    "kept",
  ];
  console.log(
    table([
      before === undefined ? head : [...head, "speed"],
      ...chosen.flatMap((__p0, index) => {
        const name = __p0.name;
        const runs = now[index] ?? [];
        const earlier = before?.[index];
        return earlier === undefined
          ? [row(name, runs)]
          : [
              [...row(name, runs), speed(earlier, runs)],
              row(`  at ${ref}`, earlier),
            ];
      }),
    ])
  );
  console.log(
    [
      "",
      "grows: the power of n the time follows between the two largest sizes",
      "that ran. n^1.0 grows as the facts do, and n^2.0 as their square.",
      "peak: the most memory the timed programs added, at the largest size.",
      "kept: the memory the database holds afterwards, at the largest size.",
      ...(before === undefined
        ? []
        : ["speed: how many times as fast the working tree is."]),
    ].join("\n")
  );
  if (profiles !== undefined) {
    console.log(`\nEvaluation profile (--profile at n=${sizes[0] ?? 1000}):`);
    console.log(
      table([
        ["workload", "steps", "baseFacts", "derived", "rules", "recStrata"],
        ...profiles.map((prof, idx) => {
          const wItem = chosen[idx];
          const wName = wItem === undefined ? "" : wItem.name;
          return prof === undefined
            ? [wName, "fails", "", "", "", ""]
            : [
                wName,
                String(prof.steps),
                String(prof.totalBaseFacts),
                String(prof.totalDerivedRows),
                String(prof.ruleCount),
                String(prof.recursiveStrata),
              ];
        }),
      ])
    );
  }
});

assertKnownFlags("scale", args, ["json", "profile"]);

if (source === undefined) {
  await Effect.runPromise(main);
} else {
  const workload = WORKLOADS.find((__p0) => {
    const name = __p0.name;
    return name === args.option("workload");
  });
  if (workload === undefined) {
    throw new Error(`No workload is called "${args.option("workload")}".`);
  }
  const measured = await Effect.runPromise(
    measureHere(source, workload, Number(args.option("size")))
  );
  console.log(JSON.stringify(measured));
}
