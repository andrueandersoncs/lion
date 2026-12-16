import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { implementation } from "../languages/cost.mjs";
import { typescript } from "../match/census.mjs";
import { audit } from "./audit.mjs";
import { census } from "./compare.mjs";
import { examples } from "./examples.mjs";

const laws = audit(),
  examplesRun = examples(),
  counts = census();
const files = {
  "ports.mjs": readFileSync(new URL("ports.mjs", import.meta.url), "utf8"),
};
const { raw, total } = typescript(files);
const code = {
  ...implementation(),
  extra: { nodes: raw.nodes, sites: total, bytes: raw.bytes },
};
const metrics = {
  laws: laws.proof.length === 21 && laws.rejected === 17,
  cases: counts.games === 131_072 && counts.effects === 9_148_992,
  composition:
    counts.products === 3_777_678_520 && counts.trials === 379_131_989,
  complete: counts.witnesses === 1_665_018 && counts.separators === 14_893_624,
  strict: counts.profiles < counts.effects && counts.simpler > 0,
  coarse: counts.later > counts.now && counts.coarse > 0,
  shared:
    examplesRun.forget === null &&
    examplesRun.collapse === null &&
    examplesRun.s.length === 2,
  examples: examplesRun.traces.length === 3 && examplesRun.prevent.length === 2,
  bits: counts.more > 0 && counts.less > 0 && counts.portBits > counts.rawBits,
  tests: examplesRun.diff.length === 2 && examplesRun.blocked.length === 2,
  parity: false,
  quarter: false,
};
invariant.deepEqual(
  Object.keys(metrics).filter((k) => !metrics[k]),
  ["parity", "quarter"]
);
console.log(JSON.stringify({ metrics, counts, examplesRun, laws, code }));
