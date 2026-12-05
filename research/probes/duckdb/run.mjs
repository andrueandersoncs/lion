import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { deflateRawSync } from "node:zlib";
import { Effect } from "effect";
import { run } from "../../../packages/core/src/evaluation/evaluate.ts";
import { encodeWire } from "../../../packages/core/src/evaluation/wire.ts";
import { AGGREGATORS } from "../../../packages/core/src/logic/aggregates.ts";
import { LogicDatabase } from "../../../packages/core/src/logic/database.ts";
import { stdlib } from "../../../packages/core/src/modules/index.ts";
import { emitOrSnapshot } from "../safe-runner.mjs";

const root = resolve(import.meta.dirname, "../../..");
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  cwd: root,
  encoding: "utf8",
}).trim();
const day = new Date().toISOString().slice(0, 10);

const medianOf = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

const timeLion = (program, runs = 3) => {
  const times = [];
  let lastResult = null;
  for (let i = 0; i < runs; i += 1) {
    const db = new LogicDatabase();
    const t0 = performance.now();
    lastResult = Effect.runSync(run(program, stdlib, { database: db }));
    times.push(performance.now() - t0);
  }
  return { ms: Number(medianOf(times).toFixed(2)), result: lastResult };
};

// 1. Self-join inequality (`v1 < v2`) vs single-pass `min != max` on 20 groups x 100 values
const selfJoinFacts = [];
for (let g = 0; g < 20; g += 1) {
  for (let k = 0; k < 100; k += 1) {
    selfJoinFacts.push(["reading", `g${g}`, g % 2 === 0 ? k : 42]);
  }
}
const selfJoinNaive = timeLion([
  "begin",
  ["relation", "reading", ["grp", "val"]],
  ["fact", ...selfJoinFacts],
  ["relation", "disputed_naive", ["grp"]],
  [
    "rule",
    ["disputed_naive", "?g"],
    ["reading", "?g", "?v1"],
    ["reading", "?g", "?v2"],
    ["number/lessThan", "?v1", "?v2"],
  ],
  ["aggregate/count", ["find", "?g", ["disputed_naive", "?g"]]],
]);
const selfJoinGrouped = timeLion([
  "begin",
  ["relation", "reading", ["grp", "val"]],
  ["fact", ...selfJoinFacts],
  ["relation", "bounds", ["grp", "lo", "hi"]],
  [
    "rule",
    ["bounds", "?g", ["aggregate/min", "?v"], ["aggregate/max", "?v"]],
    ["reading", "?g", "?v"],
  ],
  ["relation", "disputed_opt", ["grp"]],
  [
    "rule",
    ["disputed_opt", "?g"],
    ["bounds", "?g", "?lo", "?hi"],
    ["number/lessThan", "?lo", "?hi"],
  ],
  ["aggregate/count", ["find", "?g", ["disputed_opt", "?g"]]],
]);

// 2. Range index blindspots: direct vs monotone wrapper vs bound-key range
const orderFacts = [];
for (let i = 0; i < 10_000; i += 1) {
  orderFacts.push(["ord", i, `c${i % 10}`, i]);
}
const rangeDb = new LogicDatabase();
Effect.runSync(
  run(
    [
      "begin",
      ["relation", "ord", ["id", "cust", "amt"]],
      ["fact", ...orderFacts],
    ],
    stdlib,
    { database: rangeDb }
  )
);
const benchOnDb = (queryExpr, runs = 5) => {
  const times = [];
  let res = null;
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    res = Effect.runSync(run(queryExpr, stdlib, { database: rangeDb }));
    times.push(performance.now() - t0);
  }
  return { ms: Number(medianOf(times).toFixed(2)), count: res.length };
};
// Warm up range index once
Effect.runSync(
  run(
    [
      "query",
      ["and", ["ord", "?id", "?c", "?a"], ["number/greaterThan", "?a", 9990]],
    ],
    stdlib,
    { database: rangeDb }
  )
);
const rangeDirect = benchOnDb([
  "query",
  ["and", ["ord", "?id", "?c", "?a"], ["number/greaterThan", "?a", 9990]],
]);
const rangeMonotoneWrapped = benchOnDb([
  "query",
  [
    "and",
    ["ord", "?id", "?c", "?a"],
    ["number/greaterThan", ["number/multiply", "?a", 2], 19_980],
  ],
]);
const rangeWithBoundKey = benchOnDb([
  "query",
  ["and", ["ord", "?id", "c0", "?a"], ["number/greaterThan", "?a", 9950]],
]);

// 3. Two-inequality interval overlap (IEJoin) and ASOF scaling in Lion Datalog
const makeIntervalBench = (n) => {
  const factsA = [];
  const factsB = [];
  for (let i = 0; i < n; i += 1) {
    factsA.push(["iv_a", i, i * 10, i * 10 + 5]);
    factsB.push(["iv_b", i, i * 10 + 3, i * 10 + 8]);
  }
  return timeLion([
    "begin",
    ["relation", "iv_a", ["id", "s", "e"]],
    ["relation", "iv_b", ["id", "s", "e"]],
    ["fact", ...factsA, ...factsB],
    [
      "aggregate/count",
      [
        "find",
        ["array/make", "?a", "?b"],
        [
          "and",
          ["iv_a", "?a", "?s1", "?e1"],
          ["iv_b", "?b", "?s2", "?e2"],
          ["number/lessThanOrEqualTo", "?s1", "?e2"],
          ["number/lessThanOrEqualTo", "?s2", "?e1"],
        ],
      ],
    ],
  ]);
};
const ie400 = makeIntervalBench(400);
const ie800 = makeIntervalBench(800);

const makeAsofBench = (n) => {
  const events = [];
  const quotes = [];
  for (let i = 0; i < n; i += 1) {
    const sym = `s${i % 4}`;
    events.push(["ev", i, sym, i * 10 + 5]);
    quotes.push(["qt", sym, i * 10, 100 + (i % 50)]);
  }
  return timeLion([
    "begin",
    ["relation", "ev", ["id", "sym", "t"]],
    ["relation", "qt", ["sym", "t", "price"]],
    ["fact", ...events, ...quotes],
    ["relation", "asof_price", ["id", "price"]],
    [
      "rule",
      ["asof_price", "?id", ["aggregate/argMax", ["array/make", "?qt", "?p"]]],
      ["ev", "?id", "?sym", "?et"],
      ["qt", "?sym", "?qt", "?p"],
      ["number/lessThanOrEqualTo", "?qt", "?et"],
    ],
    ["aggregate/count", ["find", "?id", ["asof_price", "?id", "?_"]]],
  ]);
};
const asof300 = makeAsofBench(300);
const asof600 = makeAsofBench(600);

// 4. LsmSpine row-by-row JSON vs columnar + dictionary + deflate compression
const spineTuples = [];
for (let i = 0; i < 5000; i += 1) {
  spineTuples.push([
    100_000 + i * 3 + (i % 7),
    `customer_${i % 50}`,
    (i * 137) % 10_000,
    `2026-12-0${1 + Math.floor(i / 1000)}`,
    i % 10 === 0 ? "pending" : "confirmed",
  ]);
}
const rowJsonText = spineTuples
  .map((t, idx) => JSON.stringify({ k: `k${idx}`, t: encodeWire(t), w: 1 }))
  .join("\n");
const rowJsonBytes = Buffer.byteLength(rowJsonText, "utf8");
const col0Deltas = [];
let prev0 = 0;
const col1Idx = [];
const col1Dict = [];
const col1Map = new Map();
const col2 = [];
const col3Rle = [];
const col4Dict = ["confirmed", "pending"];
const col4Idx = [];
for (const t of spineTuples) {
  col0Deltas.push(t[0] - prev0);
  prev0 = t[0];
  let d = col1Map.get(t[1]);
  if (d === undefined) {
    d = col1Dict.length;
    col1Map.set(t[1], d);
    col1Dict.push(t[1]);
  }
  col1Idx.push(d);
  col2.push(t[2]);
  const lastRun = col3Rle.at(-1);
  if (lastRun !== undefined && lastRun[0] === t[3]) {
    lastRun[1] += 1;
  } else {
    col3Rle.push([t[3], 1]);
  }
  col4Idx.push(t[4] === "confirmed" ? 0 : 1);
}
const columnarPayload = JSON.stringify({
  v: 2,
  n: 5000,
  cols: [
    { enc: "delta", vals: col0Deltas },
    { enc: "dict", dict: col1Dict, idx: col1Idx },
    { enc: "raw", vals: col2 },
    { enc: "rle", runs: col3Rle },
    { enc: "dict", dict: col4Dict, idx: col4Idx },
  ],
  w: { enc: "rle", runs: [[1, 5000]] },
});
const columnarJsonBytes = Buffer.byteLength(columnarPayload, "utf8");
const columnarDeflateBytes = deflateRawSync(
  Buffer.from(columnarPayload, "utf8")
).length;
const rowDeflateBytes = deflateRawSync(Buffer.from(rowJsonText, "utf8")).length;

// 5. Codebase inventory at HEAD
const aggregateNames = Object.keys(AGGREGATORS).sort();
const wantedAggregates = [
  "quantile",
  "variance",
  "stddev",
  "histogram",
  "lttb",
  "approxCountDistinct",
];
const presentAnalyticalAggregates = wantedAggregates.filter((a) =>
  aggregateNames.includes(a)
);

const modelSrc = readFileSync(
  join(root, "packages/core/src/logic/model.ts"),
  "utf8"
);
const rangeSrc = readFileSync(
  join(root, "packages/core/src/logic/range-index.ts"),
  "utf8"
);
const spinePushdownSrc = readFileSync(
  join(root, "packages/core/src/logic/spine-pushdown.ts"),
  "utf8"
);
const cliIndexSrc = readFileSync(
  join(root, "packages/cli/src/index.ts"),
  "utf8"
);
const ingestSrc = readFileSync(
  join(root, "packages/cli/src/ingest.ts"),
  "utf8"
);
const benchSrc = readFileSync(
  join(root, "packages/metrics/src/benchmarks.ts"),
  "utf8"
);

const hasGenericJoin = modelSrc.includes("function* genericJoinMatches");
const rangeSkipsBoundKeys = modelSrc.includes("(positionsLength !== 0)");
const rangeSkipsDeferredCalls = rangeSrc.includes(
  "if (arg instanceof DeferredCall)"
);
const spinePushdownHasRangeZoneMap =
  /zoneMayOverlap|zoneContainsPoint|RangeBounds/.test(spinePushdownSrc);
const cliHasBoxFormat = /--format|boxRenderer|duckbox/i.test(cliIndexSrc);
const cliHasSummarizeCmd = /Command\.make\(\s*"summarize"/.test(cliIndexSrc);
const ingestSupportsCsv = /"csv"/.test(ingestSrc);
const benchRunsMatch = benchSrc.match(/const RUNS\s*=\s*(\d+)/);
const benchRuns = benchRunsMatch ? Number(benchRunsMatch[1]) : 0;
const benchUsesMin = benchSrc.includes("Math.min(");
const hasTestConfigsDir = existsSync(join(root, "test/configs"));
const hasApiSpecDir = existsSync(join(root, "api_spec"));
const coreSpecFiles = readdirSync(join(root, "specs")).filter((f) =>
  f.endsWith(".lion.json")
).length;

const lines = [
  `Lion host audit & DuckDB comparison probe at commit ${commit}, ${day}.`,
  "",
  "== 1. Self-join inequality vs single-pass min != max (20 groups x 100 values)",
  `self_join_naive_ms: ${selfJoinNaive.ms} (disputed_groups: ${selfJoinNaive.result})`,
  `self_join_grouped_ms: ${selfJoinGrouped.ms} (disputed_groups: ${selfJoinGrouped.result})`,
  `self_join_speedup_ratio: ${Number((selfJoinNaive.ms / Math.max(selfJoinGrouped.ms, 0.01)).toFixed(2))}x`,
  "",
  "== 2. SortedColumnIndex range-pushdown blindspots (10,000 ord rows)",
  `range_direct_ms: ${rangeDirect.ms} (rows: ${rangeDirect.count})`,
  `range_monotone_wrapped_ms: ${rangeMonotoneWrapped.ms} (rows: ${rangeMonotoneWrapped.count})`,
  `range_wrapped_slowdown_ratio: ${Number((rangeMonotoneWrapped.ms / Math.max(rangeDirect.ms, 0.01)).toFixed(2))}x`,
  `range_with_bound_key_ms: ${rangeWithBoundKey.ms} (rows: ${rangeWithBoundKey.count})`,
  `range_skips_bound_keys: ${rangeSkipsBoundKeys}`,
  `range_skips_deferred_calls: ${rangeSkipsDeferredCalls}`,
  `spine_pushdown_has_range_zone_map: ${spinePushdownHasRangeZoneMap}`,
  "",
  "== 3. Two-inequality interval overlap (IEJoin) & ASOF join scaling",
  `ie_overlap_400_ms: ${ie400.ms} (matches: ${ie400.result})`,
  `ie_overlap_800_ms: ${ie800.ms} (matches: ${ie800.result})`,
  `ie_overlap_2x_n_ratio: ${Number((ie800.ms / Math.max(ie400.ms, 0.01)).toFixed(2))}x`,
  `asof_300_ms: ${asof300.ms} (matches: ${asof300.result})`,
  `asof_600_ms: ${asof600.ms} (matches: ${asof600.result})`,
  `asof_2x_n_ratio: ${Number((asof600.ms / Math.max(asof300.ms, 0.01)).toFixed(2))}x`,
  "",
  "== 4. LsmSpine block serialization (5,000 structured rows)",
  `spine_row_json_bytes: ${rowJsonBytes}`,
  `spine_row_deflate_bytes: ${rowDeflateBytes}`,
  `spine_columnar_json_bytes: ${columnarJsonBytes}`,
  `spine_columnar_deflate_bytes: ${columnarDeflateBytes}`,
  `spine_row_to_columnar_json_ratio: ${Number((rowJsonBytes / columnarJsonBytes).toFixed(2))}x`,
  `spine_row_to_columnar_deflate_ratio: ${Number((rowJsonBytes / columnarDeflateBytes).toFixed(2))}x`,
  "",
  "== 5. Lion HEAD codebase inventory",
  `lion_builtin_aggregates_count: ${aggregateNames.length} (${aggregateNames.join(", ")})`,
  `lion_analytical_aggregates_present_count: ${presentAnalyticalAggregates.length} of ${wantedAggregates.length}`,
  `lion_has_generic_join_wcoj: ${hasGenericJoin}`,
  `lion_cli_has_box_format: ${cliHasBoxFormat}`,
  `lion_cli_has_summarize_cmd: ${cliHasSummarizeCmd}`,
  `lion_ingest_supports_csv: ${ingestSupportsCsv}`,
  `lion_bench_runs_per_workload: ${benchRuns}`,
  `lion_bench_uses_min_not_paired_median: ${benchUsesMin}`,
  `lion_has_test_config_overlays: ${hasTestConfigsDir}`,
  `lion_has_api_spec_dir: ${hasApiSpecDir}`,
  `lion_core_spec_files: ${coreSpecFiles}`,
];

emitOrSnapshot(
  root,
  `research/sources/lion-host-dk-${day}.txt`,
  `${lines.join("\n")}\n`
);
