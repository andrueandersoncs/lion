import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { typescript } from "../match/census.mjs";
import { audit } from "./audit.mjs";
import { census } from "./catalog.mjs";
import { clients } from "./clients.mjs";
import { corpus } from "./corpus.mjs";

const law = audit(),
  index = census();
const checks = await clients();
const attempts = [];
for (const mode of [0, 1, 2, 3]) {
  attempts.push(await corpus(mode));
}
const [earlier, absence, callbacks, current] = attempts;
const deltas = [];
const file = new Map(current.files.map((f) => [f.path, f]));
let complete = 0,
  partial = 0,
  unmentioned = 0;
invariant.equal(current.rows.length, index.rows.length);
for (const [
  i,
  { path, kind, name, index: n, exported, mentioned },
] of index.rows.entries()) {
  invariant.deepEqual(file.get(path).exported, exported);
  const row = current.rows[i];
  const statuses = attempts.map((run) => {
    const r = run.rows[i];
    invariant.deepEqual(
      [r.path, r.index, r.kind, r.name],
      [path, n, kind, name]
    );
    invariant.equal(r.source, row.source);
    return r.status;
  });
  if (statuses.some((x) => x !== row.status)) {
    invariant.equal(statuses[0], "conflict");
    invariant.equal(statuses[3], "exercised");
    invariant.equal(
      statuses.slice(1, 3).filter((x) => x === "exercised").length,
      1
    );
    deltas.push({
      path,
      index: n,
      fix: statuses[1] === "exercised" ? "absence" : "callback",
    });
  }
  if (row.status === "exercised") {
    if (mentioned.every((f) => row.called.includes(f))) {
      complete++;
    } else {
      partial++;
    }
    if (!row.called.some((f) => mentioned.includes(f))) {
      unmentioned++;
    }
  }
}
const summaries = attempts.map((x) => x.summary);
invariant.deepEqual(
  summaries.map((x) => x.counts.exercised),
  [158, 168, 162, 172]
);
invariant.deepEqual(
  summaries.map((x) => x.counts.conflict ?? 0),
  [14, 4, 10, 0]
);
invariant.equal(deltas.length, 14);
invariant.equal(absence.summary.calls, 738);
invariant.equal(callbacks.summary.calls, 703);
invariant.deepEqual(current.summary.counts, {
  exercised: 172,
  "source-other": 150,
  unsupported: 4,
  unobserved: 2,
});
invariant.equal(current.summary.reached, 181);
invariant.equal(current.summary.calls, 754);
const count = (names) => {
  const c = typescript(
    Object.fromEntries(
      names.map((n) => [n, readFileSync(new URL(n, import.meta.url), "utf8")])
    )
  );
  return { nodes: c.raw.nodes, sites: c.total, bytes: c.raw.bytes };
};
const cost = {
  adapter: count(["ask.mjs"]),
  replay: count(["ask.mjs", "corpus.mjs"]),
  withCatalog: count(["ask.mjs", "corpus.mjs", "catalog.mjs"]),
};
const metrics = {
  law: law.proof.length === 11 && law.rejected === 22,
  inventory:
    index.repositorySpecs === 99 &&
    current.summary.loaded === 52 &&
    index.totals.theorems === 328 &&
    index.totals.local === 488,
  half: earlier.summary.counts.exercised * 2 >= 328,
  gap: current.summary.reached < index.totals.exported,
  noFalse: !earlier.summary.counts.conflict,
  cartons: checks.cartons,
  outside: checks.outside,
  actual: checks.actual,
  charged: cost.adapter.nodes > 0 && cost.withCatalog.nodes > cost.replay.nodes,
};
invariant.deepEqual(
  Object.keys(metrics).filter((k) => !metrics[k]),
  ["half", "noFalse"]
);
console.log(
  JSON.stringify({
    metrics,
    law,
    checks,
    cost,
    totals: index.totals,
    summaries,
    deltas,
    complete,
    partial,
    unmentioned,
    current,
  })
);
