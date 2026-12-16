import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { census, typescript } from "../match/census.mjs";
import { proof } from "./audit.mjs";
import { boundary, caseFor, reader } from "./boundary.mjs";
import { live } from "./live.mjs";
import { inspect, recorded, small, tags } from "./oracle.mjs";
import { orders } from "./order.mjs";
import { plans, program } from "./plans.mjs";

const b = boundary(),
  ground = small(),
  native = plans(),
  sequence = orders();
const selected = [];
let calls = 0,
  peak = 0;
for (let position = 1; position <= 72; position++) {
  const c = caseFor(position);
  const candidate = recorded(c, reader(c));
  const ok = inspect(c, candidate, { price: 2, all: [c.pair] });
  invariant.ok(ok);
  const visits = candidate.log.length;
  invariant.ok(visits <= c.supports.length + 1);
  calls += visits;
  peak = Math.max(peak, visits);
  if ([1, 64, 65, 72].includes(position)) {
    selected.push({ position, candidate });
  }
}
invariant.deepEqual(
  [b.positions, b.found, b.missed, b.subsets],
  [72, 64, 8, 9_437_184]
);
invariant.equal(peak, 5);
invariant.deepEqual(
  sequence.cases.map((row) => [row.local.calls, row.shared.calls]),
  [3, 5, 9, 17, 33, 65].map((n) => [n, 2])
);
invariant.deepEqual([sequence.calls, sequence.worlds], [144, 504]);
invariant.equal(ground.scores.trials, 128 * 8);
invariant.equal(ground.scores.answers, 1171);
invariant.equal(ground.rejections.omitted, 1171);
invariant.equal(ground.rejections.history, ground.scores.applications);
invariant.equal(ground.scores.applications, 3087);
invariant.equal(ground.scores.unknown, 1024);
const measure = (x) => ({
  nodes: nodes(x),
  bytes: Buffer.byteLength(JSON.stringify(x)),
});
function nodes(x) {
  if (Array.isArray(x)) {
    return 1 + x.reduce((sum, i) => sum + nodes(i), 0);
  }
  if (x && typeof x === "object") {
    return 1 + Object.values(x).reduce((sum, i) => sum + 1 + nodes(i), 0);
  }
  return 1;
}
const examples = [];
let tied = 0,
  mixed = 0,
  visits = 0,
  answers = 0;
for (const row of native.cases) {
  const { prices, supports } = row;
  const input = { prices, supports };
  const report = live(input);
  const { candidate: c } = report;
  invariant.ok(inspect(input, c, row));
  invariant.deepEqual(tags(c.cuts), tags(row.all));
  invariant.ok(c.cuts.some((xs) => same(xs, row.chosen)));
  invariant.equal(report.previews.length, c.cuts.length);
  visits += report.calls;
  answers += c.cuts.length;
  tied += Number(c.cuts.length > 1);
  const varied = new Set(c.cuts.map((xs) => xs.length)).size > 1;
  mixed += Number(varied);
  if (varied) {
    examples.push({ row, report });
  }
}
invariant.deepEqual([answers, tied, mixed, visits], [202, 40, 3, 458]);
const client = {
  prices: [1, 2, 1],
  supports: [
    [0, 1],
    [1, 2],
  ],
};
const demo = live(client);
invariant.deepEqual(demo.candidate.cuts, [[0, 2], [1]]);
invariant.equal(demo.calls, 4);
invariant.equal(live(client, 3).candidate.status, "unknown");
const law = proof();
const read = (f) => readFileSync(resolve(import.meta.dirname, f), "utf8");
const count = (xs) => {
  const v = typescript(Object.fromEntries(xs.map((x) => [x, read(x)])));
  return { nodes: v.raw.nodes, sites: v.total, bytes: v.raw.bytes };
};
const total = (a, b) =>
  Object.fromEntries(Object.keys(a).map((k) => [k, a[k] + b[k]]));
const full = census();
const base = {
  nodes: full.raw.nodes,
  sites: full.implementation.total,
  bytes: full.raw.bytes,
};
const core = count(["language.mjs"]);
const library = count(["../conflict/language.mjs", "../strategy/game.mjs"]);
const bridge = count(["live.mjs", "boundary.mjs", "plans.mjs"]);
const all = total(base, total(bridge, total(core, library)));
const tests = count(["verify.mjs", "order.mjs", "oracle.mjs", "audit.mjs"]);
const lean = read("../../proofs/cuts/Cuts.lean");
const cost = {
  base,
  core,
  library,
  bridge,
  all,
  tests,
  lean: { lines: lean.split("\n").length - 1, bytes: Buffer.byteLength(lean) },
  client: measure(client),
  expanded: measure(program(client.supports, client.prices)),
  answer: measure(demo.candidate),
};
const metrics = {
  ...b.metrics,
  coverage: peak <= 5 && selected.length === 4,
  ...native.metrics,
  small: ground.scores.trials === 1024,
  ties: tied > 0 && mixed > 0,
  exact: answers === 202 && ground.scores.answers === 1171,
  budget: ground.scores.unknown === 1024,
  proof: law.proof.length === 23 && law.rejected === 21,
  replay:
    ground.rejections.stale === 1024 && ground.rejections.omitted === 1171,
  saved: calls < b.subsets,
  parity: b.missed === 0 && b.found === b.positions,
  quarter: 4 * all.sites <= 3 * base.sites,
};
console.log(
  JSON.stringify({
    metrics,
    law,
    boundary: b,
    selected,
    calls,
    peak,
    sequence,
    ground,
    native,
    examples,
    demo,
    plans: { tied, mixed, answers, visits },
    cost,
  })
);
