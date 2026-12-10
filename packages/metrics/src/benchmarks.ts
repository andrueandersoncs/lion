/**
 * Standard Lion evaluation and Datalog benchmark workloads and timing runner.
 */

import {
  type DatabasePlan,
  profileRun,
} from "@lionlang/core/evaluation/profile";
import type { ExecutionMetrics } from "@lionlang/core/evaluation/sandbox";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { evaluate, type Lion } from "./lion.ts";
import {
  alternatingSideForSlot,
  CONFIRMATION_TARGET_MS,
  classifyPairedVerdict,
  computeConfirmationRunCount,
  DEFAULT_INITIAL_PAIR_RUNS,
  DEFAULT_REGRESSION_THRESHOLD_RATIO,
  isValidMaxMsBudget,
  MAX_CONFIRMATION_RUNS,
  MIN_CONFIRMATION_RUNS,
  type PairedVerdict,
  shouldTriggerConfirmation,
} from "./paired-bench-kernel.ts";

export interface Benchmark {
  /** False to time full evaluation instead of a goal-directed query. */
  readonly goalDirected?: false;
  readonly name: string;
  readonly program: unknown;
}

export interface BenchmarkRunOptions {
  /** Cooperative wall-clock interrupt budget in milliseconds. */
  readonly maxMs?: number | undefined;
  /** Override repetition count (default 5). */
  readonly runs?: number | undefined;
}

export interface BenchmarkTimingStats {
  readonly lowerConfidenceMs: number;
  readonly meanMs: number;
  readonly medianMs: number;
  readonly n: number;
  readonly samples: readonly number[];
  readonly standardErrorMs: number;
  readonly upperConfidenceMs: number;
}

export interface PairedBenchmarkOptions {
  readonly initialRuns?: number | undefined;
  readonly maxConfirmationRuns?: number | undefined;
  readonly maxMs?: number | undefined;
  readonly minConfirmationRuns?: number | undefined;
  readonly regressionThreshold?: number | undefined;
  readonly targetConfirmationMs?: number | undefined;
}

export interface PairedBenchmarkMeasurement {
  readonly baselineMedianMs: number;
  readonly baselineStats: BenchmarkTimingStats;
  readonly candidateMedianMs: number;
  readonly candidateStats: BenchmarkTimingStats;
  readonly ratio: number;
  readonly runs: number;
}

export interface PairedBenchmarkComparison {
  readonly confirmationRuns: number;
  readonly confirmed?: PairedBenchmarkMeasurement;
  readonly initial: PairedBenchmarkMeasurement;
  readonly regressionThreshold: number;
  readonly triggeredConfirmation: boolean;
  readonly verdict: PairedVerdict;
}

export interface ProfileEvaluationOptions {
  readonly database?: LogicDatabase | undefined;
  readonly environment?: Readonly<Record<string, unknown>> | undefined;
  readonly goalDirected?: boolean | undefined;
  readonly maxMs?: number | undefined;
  readonly name?: string | undefined;
}

export interface EvaluationProfileSummary {
  readonly durationMs: number;
  readonly metrics: ExecutionMetrics;
  readonly name: string;
  readonly plan: DatabasePlan;
  readonly recursiveStrata: number;
  readonly relationCount: number;
  readonly ruleCount: number;
  readonly steps: number;
  readonly totalBaseFacts: number;
  readonly totalDerivedRows: number;
  readonly totalFacts: number;
}

const FACTS = 20_000;

const CUSTOMERS = 500;

const VIPS = [
  ["relation", "vip", ["customer"]],
  ["fact", ["vip", "c1"], ["vip", "c2"]],
];

const PERSONS = 5000;

const TOPICS = 60;

const RULE_CLAIMS = 20;

const FIB = [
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
];

const RUNS = 5;

const range = (length: number): number[] =>
  Array.from({ length }, (_, index) => index);

const chain = (length: number): unknown[] => [
  ["relation", "edge", ["from", "to"]],
  ["relation", "path", ["from", "to"]],
  [
    "rule",
    ["edge", "?n", ["number/add", "?n", 1]],
    ["in", "?n", ["array/range", 0, length]],
  ],
  ["rule", ["path", "?x", "?y"], ["edge", "?x", "?y"]],
  ["rule", ["path", "?x", "?z"], ["path", "?x", "?y"], ["edge", "?y", "?z"]],
];

const roads = (): unknown[][] => {
  let seed = 7;
  const next = (below: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((seed / 2_147_483_648) * below);
  };
  return range(3000).map(() => ["road", next(1000), next(1000), 1 + next(9)]);
};

const once = (
  lion: Lion,
  __p1: Benchmark,
  maxMs: number | undefined
): Effect.Effect<number | undefined> => {
  const goalDirected = __p1.goalDirected;
  const program = __p1.program;
  const runOpts = (goalDirected === false ? { goalDirected } : {}) as Record<
    string,
    unknown
  >;
  if (maxMs !== undefined && isValidMaxMsBudget(maxMs)) {
    runOpts.maxMs = maxMs;
  }
  return Effect.gen(function* () {
    const started = performance.now();
    const outcome = yield* evaluate(lion, program, runOpts);
    return outcome.ok ? performance.now() - started : undefined;
  });
};

const toBenchmarkTimingStats = (
  samples: readonly number[]
): BenchmarkTimingStats => {
  const n = samples.length;
  if (n === 0) {
    return {
      lowerConfidenceMs: 0,
      meanMs: 0,
      medianMs: 0,
      n: 0,
      samples,
      standardErrorMs: 0,
      upperConfidenceMs: 0,
    };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(n / 2);
  const medianMs =
    n % 2 === 1
      ? (sorted[mid] ?? 0)
      : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  const meanMs = samples.reduce((sum, x) => sum + x, 0) / n;
  const variance =
    n > 1
      ? samples.reduce((sum, x) => sum + (x - meanMs) ** 2, 0) / (n - 1)
      : 0;
  const standardErrorMs = Math.sqrt(variance / n);
  const margin = 1.96 * standardErrorMs;
  return {
    lowerConfidenceMs: meanMs - margin,
    meanMs,
    medianMs,
    n,
    samples,
    standardErrorMs,
    upperConfidenceMs: meanMs + margin,
  };
};

/** Times a benchmark over RUNS repetitions (default 5) with optional cooperative maxMs budget and returns median plus one-sided 95% Student-t lower/upper confidence bounds instead of raw Math.min outliers. */
export const timeOfWithStats = (
  lion: Lion,
  benchmark: Benchmark,
  options: BenchmarkRunOptions | undefined
): Effect.Effect<BenchmarkTimingStats | undefined> =>
  Effect.gen(function* () {
    const opts = options ?? {};
    const runCount = opts.runs ?? RUNS;
    const maxMs = opts.maxMs;
    const samples = [] as number[];
    for (let run = 0; run < runCount; run += 1) {
      const time = yield* once(lion, benchmark, maxMs);
      if (time === undefined) {
        return undefined;
      }
      samples.push(time);
    }
    return toBenchmarkTimingStats(samples);
  });

/** Returns the robust median timing across RUNS repetitions (replacing lucky Math.min outliers) with optional cooperative maxMs wall-clock limit. */
export const timeOf = (
  lion: Lion,
  benchmark: Benchmark,
  options: BenchmarkRunOptions | undefined
): Effect.Effect<number | undefined> =>
  Effect.gen(function* () {
    const stats = yield* timeOfWithStats(lion, benchmark, options);
    return stats === undefined ? undefined : stats.medianMs;
  });

/** Summarizes paired baseline and candidate timing samples using robust medians, Student-t confidence bounds, and candidate/baseline latency ratio. */
export const summarizePairedTimings = (
  baselineSamples: readonly number[],
  candidateSamples: readonly number[]
): PairedBenchmarkMeasurement => {
  const baselineStats = toBenchmarkTimingStats(baselineSamples);
  const candidateStats = toBenchmarkTimingStats(candidateSamples);
  const baseMed = baselineStats.medianMs;
  const candMed = candidateStats.medianMs;
  const ratio = baseMed <= 0 ? 1 : candMed / baseMed;
  return {
    baselineMedianMs: baseMed,
    baselineStats,
    candidateMedianMs: candMed,
    candidateStats,
    ratio,
    runs: baselineSamples.length,
  };
};

const runAlternatingPairs = (
  sampleBaseline: (pairIndex: number) => Effect.Effect<number | undefined>,
  sampleCandidate: (pairIndex: number) => Effect.Effect<number | undefined>,
  startPairIndex: number,
  pairCount: number,
  baselineSamples: number[],
  candidateSamples: number[]
): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    for (let offset = 0; offset < pairCount; offset += 1) {
      const pairIdx = startPairIndex + offset;
      for (let slot = 0; slot < 2; slot += 1) {
        const side = alternatingSideForSlot(pairIdx, slot);
        if (side === "baseline") {
          const t = yield* sampleBaseline(pairIdx);
          if (t === undefined) {
            return false;
          }
          baselineSamples.push(t);
        } else {
          const t = yield* sampleCandidate(pairIdx);
          if (t === undefined) {
            return false;
          }
          candidateSamples.push(t);
        }
      }
    }
    return true;
  });

/** Runs fast alternating AB/BA paired median screening (default 5 runs) and escalates to 30-100 alternating confirmationRuns strictly when initial ratio exceeds regressionThreshold (honoring caveat dk-c-bench-ci-duration-and-bwc-fixture-churn). */
export const comparePairedBenchmarkSamplers = (
  sampleBaseline: (pairIndex: number) => Effect.Effect<number | undefined>,
  sampleCandidate: (pairIndex: number) => Effect.Effect<number | undefined>,
  options: PairedBenchmarkOptions | undefined
): Effect.Effect<PairedBenchmarkComparison | undefined> =>
  Effect.gen(function* () {
    const opts = options ?? {};
    const initialRuns = opts.initialRuns ?? DEFAULT_INITIAL_PAIR_RUNS;
    const threshold =
      opts.regressionThreshold ?? DEFAULT_REGRESSION_THRESHOLD_RATIO;
    const targetMs = opts.targetConfirmationMs ?? CONFIRMATION_TARGET_MS;
    const minConfirm = opts.minConfirmationRuns ?? MIN_CONFIRMATION_RUNS;
    const maxConfirm = opts.maxConfirmationRuns ?? MAX_CONFIRMATION_RUNS;
    const baselineSamples = [] as number[];
    const candidateSamples = [] as number[];
    const initOk = yield* runAlternatingPairs(
      sampleBaseline,
      sampleCandidate,
      0,
      initialRuns,
      baselineSamples,
      candidateSamples
    );
    if (!initOk) {
      return undefined;
    }
    const initial = summarizePairedTimings(baselineSamples, candidateSamples);
    const triggered = shouldTriggerConfirmation(initial.ratio, threshold);
    if (!triggered) {
      return {
        confirmationRuns: 0,
        initial,
        regressionThreshold: threshold,
        triggeredConfirmation: false,
        verdict: classifyPairedVerdict(
          initial.ratio,
          initial.ratio,
          threshold,
          0,
          false
        ),
      };
    }
    const rawConfirmRuns = computeConfirmationRunCount(
      initial.baselineMedianMs,
      initial.candidateMedianMs,
      targetMs
    );
    const boundedConfirmRuns = Math.max(
      minConfirm,
      Math.min(maxConfirm, rawConfirmRuns)
    );
    const extraPairs = Math.max(0, boundedConfirmRuns - initialRuns);
    const confirmOk = yield* runAlternatingPairs(
      sampleBaseline,
      sampleCandidate,
      initialRuns,
      extraPairs,
      baselineSamples,
      candidateSamples
    );
    if (!confirmOk) {
      return undefined;
    }
    const confirmed = summarizePairedTimings(baselineSamples, candidateSamples);
    const confirmationRuns = confirmed.runs;
    return {
      confirmationRuns,
      confirmed,
      initial,
      regressionThreshold: threshold,
      triggeredConfirmation: true,
      verdict: classifyPairedVerdict(
        initial.ratio,
        confirmed.ratio,
        threshold,
        confirmationRuns,
        true
      ),
    };
  });

/** Compares baseline and candidate Lion evaluators on one benchmark using alternating AB/BA paired medians with automatic 30-100 confirmation runs on suspected regressions and optional cooperative maxMs wall-clock interrupts. */
export const comparePairedBenchmark = (
  baselineLion: Lion,
  candidateLion: Lion,
  benchmark: Benchmark,
  options: PairedBenchmarkOptions | undefined
): Effect.Effect<PairedBenchmarkComparison | undefined> => {
  const opts = options ?? {};
  const maxMs = opts.maxMs;
  return comparePairedBenchmarkSamplers(
    (_pairIndex) => once(baselineLion, benchmark, maxMs),
    (_pairIndex) => once(candidateLion, benchmark, maxMs),
    options
  );
};

/** Profiles a Lion program via @lionlang/core profileRun and explainPlan, returning execution steps, wall duration, base/derived fact counts, rule count, and recursive strata count. */
export const profileEvaluation = (
  program: unknown,
  options: ProfileEvaluationOptions | undefined
): Effect.Effect<EvaluationProfileSummary, unknown> =>
  Effect.gen(function* () {
    const opts = options ?? {};
    const database =
      opts.database ??
      new LogicDatabase(
        opts.goalDirected === false ? { goalDirected: false } : {}
      );
    const env = { ...stdlib, ...(opts.environment ?? {}) };
    const runOpts =
      opts.maxMs !== undefined && isValidMaxMsBudget(opts.maxMs)
        ? { database, limits: { maxDurationMs: opts.maxMs } }
        : { database };
    const prof = yield* profileRun(program, env, runOpts);
    const plan = prof.plan;
    const metrics = prof.metrics;
    const recursiveStrata = plan.strata.filter((s) => s.recursive).length;
    return {
      durationMs: metrics.durationMs,
      metrics,
      name: opts.name ?? "evaluation",
      plan,
      recursiveStrata,
      relationCount: plan.relations.length,
      ruleCount: plan.rules,
      steps: metrics.steps,
      totalBaseFacts: plan.totalBaseFacts,
      totalDerivedRows: plan.totalDerivedRows,
      totalFacts: metrics.totalFacts,
    };
  });

/** Profiles one standard Benchmark via profileEvaluation, returning undefined if evaluation fails or hits maxMs. */
export const profileBenchmark = (
  benchmark: Benchmark,
  options: BenchmarkRunOptions | undefined
): Effect.Effect<EvaluationProfileSummary | undefined> =>
  profileEvaluation(benchmark.program, {
    goalDirected: benchmark.goalDirected ?? true,
    maxMs: options?.maxMs,
    name: benchmark.name,
  }).pipe(Effect.orElseSucceed(() => undefined));

const orders = range(FACTS).map((id) => [
  "order",
  id,
  `c${id % CUSTOMERS}`,
  (id * 7) % 100,
]);

const ORDERS = [
  ["relation", "order", ["id", "customer", "amount"]],
  ["fact", ...orders],
];

const ROADS = [
  ["relation", "road", ["from", "to", "km"]],
  ["fact", ...roads()],
];

const CUSTOMER_FACTS = [
  ["relation", "customer", ["name"]],
  ["fact", ...range(600).map((index) => ["customer", `c${index}`])],
];

const PEOPLE = [
  ["relation", "person", ["name"]],
  ["relation", "mother", ["child", "mother"], { key: "child" }],
  ["fact", ...range(PERSONS).map((index) => ["person", `p${index}`])],
  [
    "fact",
    ...range(PERSONS / 5).map((index) => [
      "mother",
      `p${5 * index}`,
      `m${index}`,
    ]),
  ],
];

const CLAIMS = [
  ["relation", "claim", ["id", "says"]],
  ["relation", "question", ["q", "open"]],
  ["relation", "answer", ["question", "value", "claim"]],
  ["relation", "said", ["question", "value"]],
  ["relation", "disputed", ["question"]],
  ["relation", "flag", ["kind", "question"]],
  [
    "fact",
    ...range(600).map((id) => [
      "claim",
      `c${id}`,
      id < 400
        ? { topic: `t${id % TOPICS}`, value: (id * 7) % 3 }
        : { rule: `r${id % RULE_CLAIMS}`, holds: id % 2 },
    ]),
  ],
  [
    "fact",
    ...range(TOPICS).map((index) => ["question", { topic: `t${index}` }, true]),
    ...range(RULE_CLAIMS).map((index) => [
      "question",
      { rule: `r${index}` },
      true,
    ]),
  ],
  [
    "rule",
    ["answer", { topic: "?t" }, "?v", "?c"],
    ["claim", "?c", ["schema/open", { topic: "?t", value: "?v" }]],
  ],
  [
    "rule",
    ["answer", { rule: "?r" }, "?v", "?c"],
    ["claim", "?c", ["schema/open", { rule: "?r", holds: "?v" }]],
  ],
  [
    "rule",
    ["said", "?q", "?v"],
    ["question", "?q", true],
    ["answer", "?q", "?v", "?_"],
  ],
  [
    "rule",
    ["disputed", "?q"],
    ["said", "?q", "?v"],
    ["said", "?q", "?w"],
    ["number/lessThan", "?v", "?w"],
  ],
  ["rule", ["flag", "contested", "?q"], ["disputed", "?q"]],
  [
    "rule",
    ["flag", "quiet", "?q"],
    ["question", "?q", "?_"],
    ["not", ["said", "?q", "?_"]],
  ],
];

export const BENCHMARKS: readonly Benchmark[] = [
  {
    name: "plain: fib(17) through a recursive lambda",
    program: ["begin", ["define", "fib", FIB], ["fib", 17]],
  },
  {
    name: "plain: array/map and array/reduce over 20,000 items",
    program: [
      "array/reduce",
      [
        "array/map",
        ["array/range", 0, FACTS],
        ["lambda", ["x"], ["number/multiply", "x", 2]],
      ],
      0,
      ["lambda", ["a", "x"], ["number/add", "a", "x"]],
    ],
  },
  {
    name: "rules: goal-directed path on a 3,000 chain",
    program: ["begin", ...chain(3000), ["query", ["path", 2997, "?to"]]],
  },
  {
    name: "rules: 30 questions asked in turn of one model of 600 claims",
    program: [
      "begin",
      ...CLAIMS,
      ...range(10).flatMap((index) => [
        ["query", ["said", { topic: `t${index}` }, "?v"]],
        [
          "aggregate/count",
          [
            "find",
            "?q",
            [
              "and",
              ["flag", "contested", "?q"],
              ["answer", "?q", "?_", `c${index}`],
            ],
          ],
        ],
        [
          "cond",
          [["flag", "quiet", { rule: `r${index}` }], "yes"],
          ["else", "no"],
        ],
      ]),
    ],
  },
  {
    name: "rules: every path on a 150 chain",
    goalDirected: false,
    program: ["begin", ...chain(150), ["query", ["path", "?x", "?y"]]],
  },
  {
    name: "aggregates: sum and count 20,000 facts into 500 groups",
    program: [
      "begin",
      ...ORDERS,
      ["relation", "spend", ["customer", "total", "orders"]],
      [
        "rule",
        [
          "spend",
          "?c",
          ["aggregate/sum", "?amount"],
          ["aggregate/count", "?id"],
        ],
        ["order", "?id", "?c", "?amount"],
      ],
      ["query", ["spend", "?c", "?t", "?n"]],
    ],
  },
  {
    name: "waiting: filter and compute over 20,000 facts",
    program: [
      "begin",
      ...ORDERS,
      ["relation", "big", ["id", "cents"]],
      [
        "rule",
        ["big", "?id", ["number/multiply", "?amount", 100]],
        ["order", "?id", "?_", "?amount"],
        ["number/greaterThan", "?amount", 50],
      ],
      ["query", ["big", "?id", "?cents"]],
    ],
  },
  {
    name: "aggregates: shortest distances by lattice recursion",
    program: [
      "begin",
      ...ROADS,
      ["relation", "dist", ["to", "km"]],
      [
        "rule",
        ["dist", "?to", ["aggregate/min", "?km"]],
        ["road", 0, "?to", "?km"],
      ],
      [
        "rule",
        ["dist", "?to", ["aggregate/min", ["number/add", "?d", "?km"]]],
        ["dist", "?via", "?d"],
        ["road", "?via", "?to", "?km"],
      ],
      ["query", ["dist", "?to", "?km"]],
    ],
  },
  {
    name: "graph: shortest paths over 3,000 roads",
    program: [
      "begin",
      ...ROADS,
      ["query", ["graph/shortestPath", "road", 0, "?to", "?km", "?_"]],
    ],
  },
  {
    name: "graph: components of 3,000 roads",
    program: [
      "begin",
      ...ROADS,
      ["query", ["graph/components", "road", "?n", "?c"]],
    ],
  },
  {
    name: "negation: over 20,000 facts",
    program: [
      "begin",
      ...ORDERS,
      ["relation", "vip", ["customer"]],
      ["fact", ...range(50).map((index) => ["vip", `c${index}`])],
      ["query", ["and", ["order", "?id", "?c", "?_"], ["not", ["vip", "?c"]]]],
    ],
  },
  {
    name: "explaining: why 200 rows hold or do not, over 20,000 facts",
    program: [
      "begin",
      ...ORDERS,
      ["relation", "vip", ["customer"]],
      ["relation", "plain", ["id"]],
      ["fact", ...range(50).map((index) => ["vip", `c${index}`])],
      [
        "rule",
        ["plain", "?id"],
        ["order", "?id", "?c", "?_"],
        ["not", ["vip", "?c"]],
      ],
      [
        "array/make",
        ...range(200).map((index) => ["why", ["plain", index * 97]]),
      ],
    ],
  },
  {
    name: "asking: one find over 20,000 facts",
    program: [
      "begin",
      ...ORDERS,
      ["aggregate/sum", ["find", "?a", ["order", "?_", "?_", "?a"]]],
    ],
  },
  {
    name: "asking: a find in a rule head for each of 600 customers",
    program: [
      "begin",
      ...ORDERS,
      ...CUSTOMER_FACTS,
      ["relation", "out", ["customer", "orders"]],
      [
        "rule",
        [
          "out",
          "?c",
          ["aggregate/count", ["find", "?id", ["order", "?id", "?c", "?_"]]],
        ],
        ["customer", "?c"],
      ],
      ["query", ["out", "?c", "?n"]],
    ],
  },
  {
    name: "asking: a goal as a value for each of 20,000 rows",
    program: [
      "begin",
      ...ORDERS,
      ...VIPS,
      [
        "query",
        ["and", ["order", "?id", "?c", "?_"], ["=", "?v", ["vip", "?c"]]],
      ],
    ],
  },
  {
    name: "asking: cond on a goal for each of 20,000 rows",
    program: [
      "begin",
      ...ORDERS,
      ...VIPS,
      [
        "query",
        [
          "and",
          ["order", "?id", "?c", "?_"],
          ["=", "?v", ["cond", [["vip", "?c"], "gold"], ["else", "plain"]]],
        ],
      ],
    ],
  },
  {
    name: "asking: not over a join for each of 600 customers",
    program: [
      "begin",
      ...ORDERS,
      ...CUSTOMER_FACTS,
      [
        "query",
        [
          "and",
          ["customer", "?c"],
          [
            "not",
            [
              "and",
              ["order", "?_", "?c", "?a"],
              ["number/greaterThan", "?a", 98],
            ],
          ],
        ],
      ],
    ],
  },
  {
    name: "asking: a relation as a predicate over 20,000 items",
    program: [
      "begin",
      ...ORDERS,
      ...VIPS,
      [
        "array/length",
        ["array/map", ["find", "?c", ["order", "?_", "?c", "?_"]], "vip"],
      ],
    ],
  },
  {
    name: "rules: 300 rules added one form at a time, then a query",
    program: [
      "begin",
      ...range(301).map((index) => ["relation", `r${index}`, ["x"]]),
      ["fact", ...range(50).map((index) => ["r0", index])],
      ...range(300).map((index) => [
        "rule",
        [`r${index + 1}`, "?x"],
        [`r${index}`, "?x"],
        ["number/greaterThan", "?x", -1],
      ]),
      ["aggregate/count", ["find", "?x", ["r300", "?x"]]],
    ],
  },
  {
    name: "inventing: a mother for each of 5,000 people, 1,000 given",
    program: [
      "begin",
      ...PEOPLE,
      ["rule", ["exists", ["?m"], ["mother", "?c", "?m"]], ["person", "?c"]],
      ["aggregate/count", ["find", "?m", ["mother", "?_", "?m"]]],
    ],
  },
  {
    name: "inventing: 2,500 pairs of twins whose unknown mothers a key makes one",
    program: [
      "begin",
      ...PEOPLE,
      ["relation", "twin", ["a", "b"]],
      [
        "fact",
        ...range(PERSONS / 2).map((index) => [
          "twin",
          `p${2 * index}`,
          `p${2 * index + 1}`,
        ]),
      ],
      ["rule", ["exists", ["?m"], ["mother", "?c", "?m"]], ["person", "?c"]],
      [
        "rule",
        ["mother", "?b", "?m"],
        ["twin", "?a", "?b"],
        ["mother", "?a", "?m"],
      ],
      [
        "rule",
        ["mother", "?a", "?m"],
        ["twin", "?a", "?b"],
        ["mother", "?b", "?m"],
      ],
      ["aggregate/countUnique", ["find", "?m", ["mother", "?_", "?m"]]],
    ],
  },
];
