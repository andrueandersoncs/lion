import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { holds } from "../conflict/language.mjs";
import { typescript } from "../match/census.mjs";
import { experiment } from "../reopen/dependencies.mjs";
import { proof } from "./audit.mjs";
import { client } from "./client.mjs";
import { coordinates, cube, summarize } from "./cube.mjs";
import { reuse } from "./reuse.mjs";
import { testPackage } from "./suite.mjs";

const data = cube();
invariant.deepEqual(
  [data.tables, data.choices, data.tried, data.full],
  [6560, 2040, 52_480, 256]
);
invariant.deepEqual(
  [data.disconnected, data.unsafe, data.tied],
  [268, 1024, 628]
);
invariant.deepEqual(data.example, {
  worlds: [1, 2],
  outputs: [true, false],
  S: 0,
  global: [[0], [1]],
});

const user = client();
invariant.ok(
  user.rows.length === 8 && Object.values(user.checks).every(Boolean)
);
const results = (...keys) =>
  summarize(user.rows.map((r) => keys.map((k) => r[k])));
const support = Object.fromEntries(
  [
    "answer",
    "evidence",
    "why",
    "preview",
    "price",
    "path",
    "verified",
    "replay",
    "withdraw",
  ].map((k) => [k, results(k)])
);
const combined = results("answer", "evidence");
const delivered = results("price", "replay");
function joint(a, b, c) {
  for (let mask = 0; mask < 8; mask++) {
    const given = coordinates.filter((i) => mask & (1 << i));
    const test = (xs, ys, zs) =>
      invariant.equal(holds(xs, given) && holds(ys, given), holds(zs, given));
    test(a.global, b.global, c.global);
    for (let i = 0; i < 8; ++i) {
      test(a.local[i], b.local[i], c.local[i]);
    }
  }
}
joint(support.answer, support.evidence, combined);
joint(support.price, support.replay, delivered);
for (const [key, d] of Object.entries({
  answer: 1,
  evidence: 2,
  why: 2,
  preview: 3,
  price: 3,
  path: 3,
  verified: 0,
  replay: 3,
  withdraw: 2,
})) {
  invariant.deepEqual(support[key].global, [coordinates.slice(0, d)], key);
}
invariant.deepEqual(
  user.rows.map((r) => r.price),
  [0, 3, 0, 5, 0, 8, 0, 10]
);
invariant.deepEqual(
  user.rows.flatMap((r, i) => (r.valid === r.withdraw.valid ? [] : [i])),
  [3, 7]
);
invariant.deepEqual(
  [support.price.localReuse, support.replay.localReuse, delivered.localReuse],
  [12, 12, 0]
);

const { table, visible } = experiment();
const basis = Object.fromEntries(
  ["direct", "bound", "answer"].map((k) => [
    k,
    summarize(table.map((r) => r[k])),
  ])
);
invariant.deepEqual(basis.direct.global, [[0]]);
invariant.deepEqual(basis.bound.global, [[0, 1]]);
invariant.deepEqual(basis.answer, basis.bound);
invariant.ok(!visible.includes("grant"));
const test = reuse();
const { roles } = test;
const summary = Object.fromEntries(
  Object.entries(roles).map(([k, r]) => [
    k,
    [
      r.counts.ground,
      r.counts.scan,
      r.counts.invariant,
      r.counts.restoredGround,
      r.counts.restoredScan,
      r.work.allRead.minimum,
    ],
  ])
);
invariant.deepEqual(summary, {
  normal: [2, 5, 5, 8, 8, 2],
  goal: [8, 5, 5, 5, 8, 2],
  global: [8, 8, 5, 8, 8, 3],
  recheck: [2, 5, 8, 8, 8, 2],
  goalRecheck: [8, 5, 8, 5, 8, 2],
  globalRecheck: [8, 8, 8, 8, 8, 3],
  marker: [8, 8, 8, 8, 8, 2],
  selective: [8, 8, 8, 8, 8, 3],
});
invariant.deepEqual(test.successes, ["globalRecheck", "marker", "selective"]);
invariant.equal(test.witnesses.wrongMarker.sameAsBaseline, true);
invariant.notDeepEqual(test.witnesses.marker, test.witnesses.normal);
const suite = testPackage();
invariant.deepEqual(suite.inputs.changed, roles.marker.source);
invariant.deepEqual(suite.inputs.pin, roles.normal.source);
invariant.deepEqual(suite.observed.unknown, []);
for (const counts of Object.values(suite.observed.counts)) {
  invariant.deepEqual(
    [counts.tested, counts.ground, counts.scan, counts.fresh, counts.invariant],
    [4, 4, 4, 4, 4]
  );
}
const law = proof();
invariant.deepEqual([law.proof.length, law.rejected], [22, 24]);
const metrics = {
  local: data.choices === 255 * 8,
  least: data.full === 256,
  disconnected: data.unsafe > 0 && data.tied > 0,
  precise: data.tried === 8 * (3 ** 8 - 1),
  combined: combined.global[0].length > support.answer.global[0].length,
  proof: law.proof.length === 22 && law.rejected === 24,
  ...test.metrics,
};
const code = (f) => readFileSync(join(import.meta.dirname, f), "utf8");
function price(...files) {
  const p = typescript(Object.fromEntries(files.map((f) => [f, code(f)])));
  return { nodes: p.raw.nodes, bytes: p.raw.bytes, sites: p.total };
}
const lean = code("../../proofs/footprint/Footprint.lean");
const source = {
  law: price("derive.mjs"),
  complete: price(
    "derive.mjs",
    "../conflict/language.mjs",
    "../strategy/game.mjs"
  ),
  tests: price("cube.mjs", "reuse.mjs", "suite.mjs", "client.mjs"),
  lean: { lines: lean.split("\n").length - 1, bytes: Buffer.byteLength(lean) },
};
console.log(
  JSON.stringify({
    metrics,
    data,
    user,
    support,
    combined,
    delivered,
    visible,
    basis,
    test,
    summary,
    suite,
    law,
    source,
  })
);
