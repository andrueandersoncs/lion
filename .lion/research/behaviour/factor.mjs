// Run from the repository root. Uses the previous experiment's tables.
// The decision is a one-step factorization test. The reference compares
// full future behavior, independently calculated once for each machine.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";
import { pairs, refine, separate } from "../../proofs/actions/compare.mjs";
import { openPolicy, restrict } from "../../proofs/actions/controls.mjs";
import { machines } from "../../proofs/actions/machines.mjs";

const results = readFileSync(
  new URL("../../proofs/actions/composition.jsonl", import.meta.url),
  "utf8"
)
  .trim()
  .split("\n")
  .map(JSON.parse)
  .slice(3);
const all = machines();
const family = [
  openPolicy(all.find((m) => m.name === "all")),
  ...all.filter(
    (m) => m.name.startsWith("deployment") || m.name.startsWith("authority")
  ),
];
equal(
  family.map((m) => m.name),
  results.map((row) => row.name)
);
function factor(m, q) {
  const summaries = new Map();
  for (const [i, s] of m.states.entries()) {
    const key = q[i];
    if (!summaries.has(key)) {
      summaries.set(key, i);
      continue;
    }
    const k = summaries.get(key);
    const other = m.states[k];
    const ids = [other.id, s.id];
    if (!same(s.view, other.view)) {
      return { ids, action: null };
    }
    const j = s.edges.findIndex(({ out, to }, a) => {
      const e = other.edges[a];
      return !same(e.out, out) || q[e.to] !== q[to];
    });
    if (j >= 0) {
      return { ids, action: m.actions[j] };
    }
  }
  return null;
}
function* splits(n, indices = [0], i = 1) {
  if (i === n) {
    if (indices.length !== n) {
      yield new Set(indices);
    }
    return;
  }
  yield* splits(n, indices, i + 1);
  yield* splits(n, [...indices, i], i + 1);
}
const checks = [];
const rows = [];
for (const [index, m] of family.entries()) {
  const { name } = m;
  const distinct = [...pairs(m)].filter(([x, y]) => separate(m, x, y) !== null);
  const joint = refine(m).reps;
  equal(factor(m, joint), null);
  let total = 0,
    failures = 0;
  for (const set of splits(m.actions.length)) {
    const [l, r] = [true, false].map(
      (flag) => refine(restrict(m, (_, i) => set.has(i) === flag)).reps
    );
    const q = l.map((x, i) => JSON.stringify([x, r[i]]));
    const witness = factor(m, q);
    if (witness) {
      const [x, y] = witness.ids.map((id) =>
        m.states.findIndex((s) => s.id === id)
      );
      equal(q[x], q[y]);
      ok(separate(m, x, y) !== null);
    }
    const unsafe = distinct.some(([x, y]) => q[x] === q[y]);
    const fixed = refine({
      ...m,
      states: m.states.map((s, i) => ({ ...s, view: q[i] })),
    }).reps;
    const id = `${name}-${[...set].join("-")}`;

    checks.push({
      id,
      name,
      failed: witness !== null,
      unsafe,
      refined: fixed.every((v, i) => v === joint[i]),
      witness,
    });
    total++;
    if (unsafe) {
      failures++;
    }
  }
  const runs = checks.filter((c) => c.name === name);
  equal(new Set(runs.map((c) => c.id)).size, 2 ** (m.actions.length - 1) - 1);
  rows.push({
    name,
    splits: total,
    unstable: runs.filter((c) => c.failed).length,
    disagreements: runs.filter((c) => c.failed !== c.unsafe).length,
    lostWhenRefined: runs.filter((c) => !c.refined).length,
  });
  equal(total, results[index].splits);
  equal(failures, results[index].failures);
}
const tally = {
  splits: checks.length,
  unstable: checks.filter((r) => r.failed).length,
  disagreements: checks.filter((r) => r.failed !== r.unsafe).length,
  lostWhenRefined: checks.filter((r) => !r.refined).length,
};
console.log(JSON.stringify(tally));
for (const r of checks) {
  console.log(JSON.stringify(r));
}

// Reuse the original Lion program, stopping before its read-only queries.
const old = JSON.parse(
  readFileSync(
    new URL("../../proofs/actions.lion.json", import.meta.url),
    "utf8"
  )
);
equal(old.at(-2)[1], "evidence");
const save = (file, lines) =>
  writeFileSync(new URL(file, import.meta.url), `${lines.join("\n")}\n`);
save("steps/03-witness.json", [
  "[",
  old
    .slice(0, -2)
    .map((form) => JSON.stringify(form))
    .join(",\n"),
  "]",
]);
const recorded = readFileSync(
  new URL("sources/test.txt", import.meta.url),
  "utf8"
)
  .trim()
  .split("\n")
  .map(JSON.parse);
equal([tally, ...rows], recorded);
const notes = JSON.parse(
  readFileSync(new URL("notes/02-evidence.json", import.meta.url), "utf8")
);
equal(
  notes.claims.filter((c) => c.source === "test").map((c) => c.says),
  recorded.map((r) => ({ name: "total", ...r }))
);
const predictions = JSON.parse(
  readFileSync(new URL("notes/test.json", import.meta.url), "utf8")
).predictions;
equal(tally, predictions);
