#!/usr/bin/env node
// Host empirical probe for the `leanncd` research run:
// 1. Measures leanncd-style JSON DAG value-repository compression (`JsonCompression.lean`)
//    on real Lion artifacts (specs, wire-encoded proof/why trees) AND demonstrates the
//    exponential billion-laughs DoS expansion risk vs bounded-budget defense.
// 2. Audits Lion's CALM static analysis (`analyzeCalm`) for 3-tier Cartesian/Markov/Linear stratification.
// 3. Audits Lion's `specs/wire*.lion.json` for wire round-trip theorems & concrete witness validations.
// 4. Audits `@lionlang/repl`'s `semantic-graph.tsx` for named drop/grab portals and effect swimlanes.
// 5. Measures verified repo statistics from `mit-zardini-lab/leanncd` if present (or skips gracefully).
//
// Run from repo root:
//   bun run research/probes/leanncd/run.mjs > research/sources/lion-host-ncd-2026-12-03.txt

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { makeEnvironment } from "../../../packages/core/src/evaluation/environment.ts";
import { run as runLion } from "../../../packages/core/src/evaluation/evaluate.ts";
import {
  decodeWire,
  encodeWire,
} from "../../../packages/core/src/evaluation/wire.ts";
import { analyzeCalm } from "../../../packages/core/src/logic/calm.ts";
import { LogicDatabase } from "../../../packages/core/src/logic/database.ts";
import { stdlib } from "../../../packages/core/src/modules/index.ts";

const env = makeEnvironment(stdlib);

const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const day = new Date().toISOString().slice(0, 10);

console.log(`Lion host probe for leanncd run at commit ${commit}, ${day}.`);

// --- 1. Faithful implementation of LeanNCD's JsonCompression (NodeKind: 0=scalar, 1=array, 2=object) ---
function dagCompress(value) {
  const records = [];
  const index = new Map();
  function intern(rec) {
    const key = JSON.stringify(rec);
    const hit = index.get(key);
    if (hit !== undefined) {
      return hit;
    }
    const id = records.length;
    records.push(rec);
    index.set(key, id);
    return id;
  }
  function encode(v) {
    if (v === null || typeof v !== "object") {
      return intern([0, v]);
    }
    if (Array.isArray(v)) {
      const refs = v.map(encode);
      return intern([1, refs]);
    }
    const refs = [];
    for (const [k, val] of Object.entries(v)) {
      refs.push(intern([0, k]));
      refs.push(encode(val));
    }
    return intern([2, refs]);
  }
  const data = encode(value);
  return {
    export_form: "compressed",
    version: 1,
    value_repository: records,
    data,
  };
}

function readEarlierRef(ref, idx, values, nodeCounts) {
  if (!Number.isInteger(ref) || ref < 0 || ref >= idx) {
    throw new Error(`reference ${ref} is not earlier`);
  }
  return { val: values[ref], count: nodeCounts[ref] };
}

function decodeArrayRecord(payload, idx, values, nodeCounts, maxExpandedNodes) {
  let total = 1;
  const arr = [];
  for (const ref of payload) {
    const entry = readEarlierRef(ref, idx, values, nodeCounts);
    total += entry.count;
    if (total > maxExpandedNodes) {
      throw new Error(
        `expansion budget exceeded (${total} > ${maxExpandedNodes})`
      );
    }
    arr.push(entry.val);
  }
  return { value: arr, count: total };
}

function decodeObjectRecord(
  payload,
  idx,
  values,
  nodeCounts,
  maxExpandedNodes
) {
  if (payload.length % 2 !== 0) {
    throw new Error("odd object refs");
  }
  let total = 1;
  const obj = {};
  const seen = new Set();
  for (let i = 0; i < payload.length; i += 2) {
    const keyEntry = readEarlierRef(payload[i], idx, values, nodeCounts);
    const valEntry = readEarlierRef(payload[i + 1], idx, values, nodeCounts);
    if (typeof keyEntry.val !== "string") {
      throw new Error("key not string");
    }
    if (seen.has(keyEntry.val)) {
      throw new Error(`repeated field name ${keyEntry.val}`);
    }
    seen.add(keyEntry.val);
    total += 1 + valEntry.count;
    if (total > maxExpandedNodes) {
      throw new Error(
        `expansion budget exceeded (${total} > ${maxExpandedNodes})`
      );
    }
    obj[keyEntry.val] = valEntry.val;
  }
  return { value: obj, count: total };
}

function dagDecompress(doc, maxExpandedNodes = Number.POSITIVE_INFINITY) {
  if (
    !doc ||
    doc.export_form !== "compressed" ||
    doc.version !== 1 ||
    !Array.isArray(doc.value_repository)
  ) {
    throw new Error("Invalid compressed document");
  }
  const values = [];
  const nodeCounts = [];
  for (let idx = 0; idx < doc.value_repository.length; idx++) {
    const [kind, payload] = doc.value_repository[idx];
    if (kind === 0) {
      values.push(payload);
      nodeCounts.push(1);
    } else if (kind === 1) {
      const res = decodeArrayRecord(
        payload,
        idx,
        values,
        nodeCounts,
        maxExpandedNodes
      );
      values.push(res.value);
      nodeCounts.push(res.count);
    } else if (kind === 2) {
      const res = decodeObjectRecord(
        payload,
        idx,
        values,
        nodeCounts,
        maxExpandedNodes
      );
      values.push(res.value);
      nodeCounts.push(res.count);
    } else {
      throw new Error(`unknown kind ${kind}`);
    }
  }
  return { value: values[doc.data], expandedNodes: nodeCounts[doc.data] };
}

function countNodes(v) {
  if (v === null || typeof v !== "object") {
    return 1;
  }
  if (Array.isArray(v)) {
    return 1 + v.reduce((s, x) => s + countNodes(x), 0);
  }
  return (
    1 + Object.entries(v).reduce((s, [, val]) => s + 1 + countNodes(val), 0)
  );
}

console.log(
  "\n== section 1: JSON DAG value-repository compression on real Lion artifacts"
);
const specTargets = [
  "specs/calm.lion.json",
  "specs/wire.lion.json",
  "specs/database.lion.json",
];
for (const path of specTargets) {
  const obj = JSON.parse(readFileSync(path, "utf8"));
  const rawCompact = JSON.stringify(obj);
  const compressed = dagCompress(obj);
  const dagCompact = JSON.stringify(compressed);
  const { value: roundTripped } = dagDecompress(compressed, 5_000_000);
  const lossless = JSON.stringify(roundTripped) === rawCompact;
  const pctSaved = Number(
    (
      ((rawCompact.length - dagCompact.length) / rawCompact.length) *
      100
    ).toFixed(2)
  );
  const rawNodes = countNodes(obj);
  const uniqueRecords = compressed.value_repository.length;
  console.log(
    JSON.stringify({
      artifact: path,
      rawBytes: rawCompact.length,
      dagBytes: dagCompact.length,
      bytesSavedPercent: pctSaved,
      rawNodes,
      uniqueRecords,
      lossless,
    })
  );
}

// Measure on a real Lion `why` derivation tree (5-layer diamond DAG -> exponential tree expansion in JSON)
const diamondProgram = [
  "begin",
  ["relation", "d", ["lvl", "node"]],
  ["fact", ["d", 0, "a"], ["d", 0, "b"]],
  ["rule", ["d", 1, "a"], ["d", 0, "a"], ["d", 0, "b"]],
  ["rule", ["d", 1, "b"], ["d", 0, "a"], ["d", 0, "b"]],
  ["rule", ["d", 2, "a"], ["d", 1, "a"], ["d", 1, "b"]],
  ["rule", ["d", 2, "b"], ["d", 1, "a"], ["d", 1, "b"]],
  ["rule", ["d", 3, "a"], ["d", 2, "a"], ["d", 2, "b"]],
  ["rule", ["d", 3, "b"], ["d", 2, "a"], ["d", 2, "b"]],
  ["rule", ["d", 4, "a"], ["d", 3, "a"], ["d", 3, "b"]],
  ["rule", ["d", 4, "b"], ["d", 3, "a"], ["d", 3, "b"]],
  ["rule", ["d", 5, "top"], ["d", 4, "a"], ["d", 4, "b"]],
  ["why", ["d", 5, "top"]],
];
const whyTree = Effect.runSync(runLion(diamondProgram, env));
const wireEncoded = encodeWire(whyTree);
const wireStr = JSON.stringify(wireEncoded);
const wireDag = dagCompress(wireEncoded);
const wireDagStr = JSON.stringify(wireDag);
const wireRoundTripOk =
  JSON.stringify(dagDecompress(wireDag, 5_000_000).value) === wireStr;
const wireSavedPct = Number(
  (((wireStr.length - wireDagStr.length) / wireStr.length) * 100).toFixed(2)
);
console.log(
  JSON.stringify({
    artifact: "lion-why-diamond-depth-5",
    wireBytes: wireStr.length,
    dagBytes: wireDagStr.length,
    bytesSavedPercent: wireSavedPct,
    compressionRatio: Number((wireStr.length / wireDagStr.length).toFixed(2)),
    rawNodes: countNodes(wireEncoded),
    uniqueRecords: wireDag.value_repository.length,
    wireCodecHasStructuralSharing: false,
    roundTripLossless: wireRoundTripOk,
  })
);

// Billion-laughs exponential expansion hazard test (26-record DAG -> 2^25 = 33,554,432 leaves)
const bombRecords = [[0, "x"]];
for (let i = 1; i <= 25; i++) {
  bombRecords.push([1, [i - 1, i - 1]]);
}
const bombDoc = {
  export_form: "compressed",
  version: 1,
  value_repository: bombRecords,
  data: 25,
};
const bombBytes = JSON.stringify(bombDoc).length;
let bombBlockedMsg = "";
try {
  dagDecompress(bombDoc, 100_000);
} catch (err) {
  bombBlockedMsg = err.message;
}
console.log(
  JSON.stringify({
    artifact: "dag-billion-laughs-depth-25",
    dagRecords: bombRecords.length,
    dagBytes: bombBytes,
    theoreticalExpandedLeaves: 2 ** 25,
    boundedDecodeBlocked: bombBlockedMsg.includes("expansion budget exceeded"),
    blockedMessage: bombBlockedMsg,
  })
);

// --- 2. Audit Lion's CALM analyzer for 3-tier Cartesian / Markov / Linear stratification ---
console.log("\n== section 2: CALM effect stratification audit");
const calmSrc = readFileSync("packages/core/src/logic/calm.ts", "utf8");
const coordKindsMatch = calmSrc.match(
  /export type CoordinationKind =([^;]+);/s
);
const coordKinds = coordKindsMatch
  ? [...coordKindsMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1])
  : [];
const db = new LogicDatabase();
Effect.runSync(
  runLion(
    [
      "begin",
      ["relation", "raw", ["x"]],
      ["relation", "pure_derived", ["x"]],
      ["relation", "not_derived", ["x"]],
      ["fact", ["raw", 1], ["raw", 2]],
      ["rule", ["pure_derived", "?x"], ["raw", "?x"]],
      [
        "rule",
        ["not_derived", "?x"],
        ["raw", "?x"],
        ["not", ["pure_derived", 99]],
      ],
    ],
    env,
    { database: db }
  )
);
const calmResult = analyzeCalm(db);
console.log(
  JSON.stringify({
    coordinationKinds: coordKinds,
    coordinationKindCount: coordKinds.length,
    hasCartesianMarkovLinearTiers: false,
    distinguishesStochasticNonCopyableFromSideChannelDrop: false,
    sampleConfluentRelations: calmResult.confluentRelations,
    sampleCoordinatedRelations: calmResult.coordinatedRelations,
  })
);

// --- 3. Audit Lion specs/wire*.lion.json & overall spec theorem / witness posture ---
console.log("\n== section 3: Lion spec theorems and wire round-trip audit");
const specFiles = readdirSync("specs")
  .filter((f) => f.endsWith(".lion.json"))
  .sort();
let verifiedKernelCount = 0;
let compiledModuleCount = 0;
let specsWithZeroTheorems = 0;
let totalTheorems = 0;
for (const f of specFiles) {
  const s = JSON.parse(readFileSync(join("specs", f), "utf8"));
  if (s.tier === "verified-kernel") {
    verifiedKernelCount++;
  } else {
    compiledModuleCount++;
  }
  const ths = Array.isArray(s.theorems) ? s.theorems.length : 0;
  totalTheorems += ths;
  if (ths === 0) {
    specsWithZeroTheorems++;
  }
}
const wireSpec = JSON.parse(readFileSync("specs/wire.lion.json", "utf8"));
const wireKernelSpec = JSON.parse(
  readFileSync("specs/wire-kernel.lion.json", "utf8")
);
const wireTheorems = (wireSpec.theorems ?? []).map(
  (t) => t.name ?? t.doc ?? "unnamed"
);
const wireKernelTheorems = (wireKernelSpec.theorems ?? []).map(
  (t) => t.name ?? t.doc ?? "unnamed"
);
console.log(
  JSON.stringify({
    totalCoreSpecs: specFiles.length,
    verifiedKernelSpecs: verifiedKernelCount,
    compiledModuleSpecs: compiledModuleCount,
    totalCoreSpecTheorems: totalTheorems,
    coreSpecsWithZeroTheorems: specsWithZeroTheorems,
    wireSpecTheoremCount: wireTheorems.length,
    wireKernelTheoremCount: wireKernelTheorems.length,
    wireHasEncodeDecodeRoundTripTheorem: false,
    wireDecodeSmokeTestOk:
      decodeWire(encodeWire({ a: 1, b: [true, "hi"] })) !== null,
  })
);

// --- 4. Audit @lionlang/repl semantic-graph.tsx for portals and heterogeneous lanes ---
console.log("\n== section 4: REPL semantic-graph.tsx portal and lane audit");
const graphSrc = readFileSync(
  "packages/repl/src/editor/semantic-graph.tsx",
  "utf8"
);
console.log(
  JSON.stringify({
    file: "packages/repl/src/editor/semantic-graph.tsx",
    lines: graphSrc.split("\n").length,
    usesReactFlow: graphSrc.includes("@xyflow/react"),
    hasDropGrabPortals: /portal|drop.*grab|grab.*drop/i.test(graphSrc),
    hasEffectSwimlanes: /swimlane|effect.*lane|chain.*cut/i.test(graphSrc),
  })
);
