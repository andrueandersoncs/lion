import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { census } from "../match/census.mjs";
import { tools } from "../signs/price.mjs";
import { audit } from "./audit.mjs";
import { join } from "./join.mjs";
import { recover, reply, verify } from "./language.mjs";
import { compare, live } from "./live.mjs";
import { catalog, controls } from "./native.mjs";
import { exhaustive, faults } from "./oracle.mjs";

const { count, histogram, cycle } = exhaustive();
const rejected = faults();
invariant.deepEqual(
  [count.total, count.stable, count.cyclic],
  [60_750, 492, 4]
);
invariant.equal(count.necessary + count.forced, 8 * count.stable);
invariant.equal(rejected, 9);
const observations = controls();
const examples = compare();
const positive = examples.slice(0, 5);
const total = (f) => positive.reduce((s, x) => s + f(x), 0);
const retained = total((x) => x.selected.calls);
invariant.equal(retained, 25);
invariant.equal(
  total((x) => x.full.worlds),
  104
);
invariant.deepEqual(
  positive.map((x) => x.full.broken),
  [0, 0, 0, 10, 9]
);
const bad = examples.slice(5);
invariant.deepEqual(
  bad.map((x) => x.distinct),
  [2, 2]
);
invariant.ok(bad.every((x) => x.selected.wrong > 0 && x.detected.wrong === 2));
const failure = observations.examples.failure;
invariant.deepEqual(failure[0].value.answer, failure[1].value.answer);
invariant.notDeepEqual(failure[0].value.why, failure[1].value.why);
const native = join();
invariant.equal(native.worlds, 200);
invariant.equal(native.calls, 55);
invariant.equal(native.replacement, 54);
const shadow = live("shadow", [1, 2]);
const swap = live("swap", [1, 2]);
invariant.deepEqual(shadow.other, swap.other);
invariant.deepEqual(shadow.evidence, { cost: 2, sets: [[1]] });
invariant.deepEqual(swap.evidence, { cost: null, sets: [] });
invariant.equal(live("swap", [1, 2], 3).status, "unknown");
// Measure actual oracle calls in a clean run, not just table index counts.
const chain = catalog().find((c) => c.id === "chain");
const ledger = [];
const compressed = recover(chain.n, (xs) => {
  ledger.push(xs);
  return chain.ask(xs);
});
invariant.deepEqual(
  ledger,
  compressed.rows.map((r) => r.top)
);
invariant.ok(verify(chain.n, chain.ask, compressed.rows));
const size = (v) => Buffer.byteLength(JSON.stringify(v));
const dense = Array.from({ length: 64 }, (_, i) =>
  Array.from({ length: 6 }, (_, k) => k).filter((k) => i & (1 << k))
);
const all = dense.map((xs) => chain.ask(xs));
invariant.deepEqual(
  dense.map((xs) => reply(compressed, xs)),
  all
);
const bytes = { dense: size(all), compressed: size(compressed) };
const law = audit();
const c = census();
const base = {
  nodes: c.raw.nodes,
  sites: c.implementation.total,
  bytes: c.raw.bytes,
};
const meter = (...names) => tools(names.map((x) => `../maxima/${x}.mjs`));
const engine = meter("language");
const bridge = meter("live", "native", "oracle");
const allIn = Object.fromEntries(
  Object.keys(base).map((k) => [k, base[k] + engine[k] + bridge[k]])
);
const check = meter("audit", "plans", "join", "verify");
const properties = meter(
  "language.test",
  "plans.test",
  "native.test",
  "vitest.config"
);
const src = readFileSync(
  resolve(import.meta.dirname, "../../proofs/maxima/Maxima.lean"),
  "utf8"
);
const lean = {
  lines: src.split("\n").length - 1,
  bytes: Buffer.byteLength(src),
};
const cost = { base, engine, bridge, allIn, check, properties, lean };
const metrics = {
  cover: count.stable === 492 && count.pairs === 5900,
  necessary: count.necessary === 2514 && count.forced === 1422,
  cycle: cycle.calls === 5 && count.cyclic === 4,
  worst: histogram.at(-1) > 0,
  stable: positive.every((x) => !x.successFailures && x.selected.wrong === 0),
  public:
    positive.every((x) => x.full.success === 0) &&
    observations.observations.previews === 105,
  hidden: bad.find((x) => x.id === "hidden").full.change > 0,
  negative: bad.find((x) => x.id === "negative").full.success > 0,
  edits:
    count.questions === 47_232 &&
    total((x) => x.edits) === 416 &&
    total((x) => x.sameTruth) > 0,
  ties: count.ties === 5003 && native.plans === 23,
  native: native.results.length === 15 && native.reordered.length === 2,
  chain: ledger.length === 7,
  work: observations.metrics.work,
  proof: law.proof.length === 43 && law.rejected === 40,
  parity: !observations.metrics.work && total((x) => x.full.broken) === 0,
  quarter: 4 * allIn.sites <= 3 * base.sites,
};
console.log(
  JSON.stringify({
    metrics,
    count,
    histogram,
    cycle,
    rejected,
    observations,
    examples,
    retained,
    native,
    ledger,
    bytes,
    law,
    cost,
  })
);
