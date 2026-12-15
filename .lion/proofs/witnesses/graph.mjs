import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";
import {
  createSession,
  evalLionSync,
} from "../../../packages/core/src/index.ts";
import { emit, states } from "./model.mjs";

const source = JSON.parse(
  readFileSync("packages/examples/engineering-dev-graph.json", "utf8")
);
const program = JSON.parse(
  readFileSync(new URL("keep.lion.json", import.meta.url), "utf8")
);
const all = source[4].slice(1);
const optional = all.filter((f) => f[0] === "dep" && f[1] !== "spec_42");
const frozen = all.filter((f) => !optional.includes(f));
const edges = source[8][2][2].find(
  (x) => x[0] === "define" && x[1] === "edges"
);
optional.push(edges[2][1][1][1][1], [
  "dep",
  "mig_job",
  "pr_418",
  "return",
  "warn",
]);
const pr = "pr_418",
  mig = "mig_job",
  service = "checkout_svc",
  bill = "billing_svc",
  release = "rel_24";
equal(
  optional.map((e) => e.slice(1, 3)),
  [
    [pr, mig],
    [mig, service],
    [service, bill],
    [bill, release],
    [pr, bill],
    [mig, pr],
  ]
);
const goal = ["impacts", pr, release];
const masks = optional.map((_, i) => 1 << i);
const obs = ["truth", "positive", "full"];
const selected = (w) => optional.filter((_, i) => w & masks[i]);
function session(w) {
  const db = createSession();
  db.evalSync([
    "begin",
    ...source.slice(1, 4),
    ["fact", ...frozen, ...selected(w)],
    ...source.slice(5, 8),
  ]);
  return (x) => db.evalSync(x);
}
const read = { truth: goal, full: ["why", goal] };
const result = {
  worlds: states.length,
  truthClasses: 0,
  positiveClasses: 0,
  fullClasses: 0,
  pathModelErrors: 0,
  prefixModelErrors: 0,
  futureErrors: 0,
  previewErrors: 0,
  restoreErrors: 0,
  proofErrors: 0,
  cycleOnlyAffectsFailure: false,
  additionBreaks: false,
};
const dbs = states.map(session);
const rows = dbs.map((run) => {
  const { truth, full } = run(read);
  const claim = truth ? goal : ["not", goal];
  const cert = run(["proof/prove", claim]);
  return { truth, full, positive: truth ? full : null, claim, cert };
});
const facts = [];
for (const w of states) {
  for (const u of states) {
    if ((w & u) === u) {
      facts.push(["smaller", w, u]);
    }
  }
  for (const bit of masks) {
    if (w & bit) {
      facts.push(["without_one", w, bit, w ^ bit]);
    }
  }
  for (const o of obs) {
    facts.push(["seen_at", o, w, ["quote", rows[w][o]]]);
  }
}
const needed = evalLionSync([
  ...program,
  ["fact", ...facts],
  ["query", ["needed", "?o", "?w", "?e"]],
]);
const cores = Object.fromEntries(obs.map((o) => [o, states.map(() => 0)]));
for (const { o, w, e } of needed) {
  ok(masks.includes(e) && e & w);
  cores[o][w] |= e;
}
const examples = {};
let pairs = 0,
  previews = 0,
  cycleChanges = 0,
  cycleInvalid = 0;
const start = dbs.at(-1);
for (const w of states) {
  const { truth, full, claim, cert } = rows[w];
  const omitted = selected(63 ^ w);
  if (omitted.length) {
    const preview = start([
      "assuming",
      ...omitted.map((f) => ["retract", f]),
      read,
    ]);
    if (!same(preview, { truth, full })) {
      result.previewErrors++;
    }
    if (!same(start(read), { truth: rows[63].truth, full: rows[63].full })) {
      result.restoreErrors++;
    }
    previews++;
  }
  const rep = dbs[cores.full[w]];
  if (
    !(
      cert.proved &&
      same(cert.proof, full) &&
      rep(["proof/valid?", ["quote", cert], ["quote", claim]])
    )
  ) {
    result.proofErrors++;
  }
  // Independent graph model. Two simple paths. Reachability of an edge's
  // source determines whether the edge can be visited from the root.
  const successful = (w & 15) === 15 ? 15 : 0,
    shortcut = (w & 24) === 24 ? 24 : 0;
  const paths = successful | shortcut;
  const reached = new Set([pr]);
  for (const _ of masks) {
    for (const [, a, b] of selected(w)) {
      if (reached.has(a)) {
        reached.add(b);
      }
    }
  }
  const prefix = optional.reduce(
    (m, [, a], i) => (reached.has(a) ? m | (w & masks[i]) : m),
    0
  );
  if (
    truth !== Boolean(paths) ||
    cores.truth[w] !== paths ||
    cores.positive[w] !== paths
  ) {
    result.pathModelErrors++;
  }
  if (prefix !== cores.full[w]) {
    result.prefixModelErrors++;
    examples.prefix ??= { w, prefix, actual: cores.full[w], full };
  }
  if (w & 32) {
    const previous = rows[w ^ 32];
    if (!same(previous.full, full)) {
      cycleChanges++;
      examples.cycle ??= { w, without: previous.full, with: full };
    }
    if (
      !same(previous.positive, rows[w].positive) ||
      previous.truth !== truth
    ) {
      cycleInvalid++;
    }
  }
  for (const o of obs) {
    const reduced = cores[o][w];
    for (const d of states) {
      if (!same(rows[w & ~d][o], rows[reduced & ~d][o])) {
        result.futureErrors++;
      }
      pairs++;
    }
    const added = masks.find(
      (b) => !(b & w || same(rows[w | b][o], rows[reduced | b][o]))
    );
    if (added) {
      examples.addition ??= { o, w, reduced, added };
      result.additionBreaks = true;
    }
  }
}
result.cycleOnlyAffectsFailure = cycleChanges > 0 && !cycleInvalid;
for (const o of obs) {
  result[`${o}Classes`] = new Set(cores[o]).size;
}
equal(pairs, 3 * 64 ** 2);
equal(previews, 63);
emit(result);
emit({
  optional,
  cores,
  pairs,
  previews,
  cycleChanges,
  cycleInvalid,
  examples,
});
