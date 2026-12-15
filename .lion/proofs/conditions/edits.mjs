// The compiler below consumes native output vectors alone. The path
// readers and their decision orders do not participate in the construction.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bits, vectors } from "./cover.mjs";
import { live } from "./rules.mjs";

const rows = readFileSync(new URL("transcript.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse);
const distinct = (xs) => [...new Set(xs)].sort((a, b) => a - b);
const classes = (labels) => {
  const seen = new Map();
  return labels.map((key) => {
    if (!seen.has(key)) {
      seen.set(key, seen.size);
    }
    return seen.get(key);
  });
};
function compile(table, n) {
  const nodes = [],
    ids = new Map();
  let shared = 0,
    removed = 0;
  function build(field, index) {
    if (field === n) {
      return ~table[index];
    }
    const lo = build(field + 1, index * 2),
      hi = build(field + 1, index * 2 + 1);
    if (lo === hi) {
      removed++;
      return lo;
    }
    const key = [field, lo, hi].join("/");
    if (ids.has(key)) {
      shared++;
      return ids.get(key);
    }
    ids.set(key, nodes.length);
    nodes.push({ field, lo, hi });
    return nodes.length - 1;
  }
  const root = build(0, 0);
  let inspections = 0;
  function possible(id) {
    const seen = new Set(),
      values = new Set();
    function visit(i) {
      if (i < 0) {
        values.add(~i);
        return;
      }
      if (seen.has(i)) {
        return;
      }
      seen.add(i);
      inspections++;
      const { field, lo, hi } = nodes[i];
      if (id[field] !== "1") {
        visit(lo);
      }
      if (id[field] !== "0") {
        visit(hi);
      }
    }
    visit(root);
    return distinct(values);
  }
  return {
    possible,
    stats: () => ({ nodes: nodes.length, shared, removed, inspections }),
  };
}
const results = [];
let liveChecks = 0;
for (const { name, fields } of rows.filter((r) => r.fields)) {
  const states = rows.filter((r) => r.answers && r.name === name);
  const n = fields.length;
  const alphabet = vectors(n);
  equal(
    states.map((s) => s.id),
    alphabet
  );
  const table = classes(states.map((s) => JSON.stringify(s.answers)));
  const graph = compile(table, n);
  const partial = vectors(n, "?01");
  let automaticErrors = 0;
  for (const known of partial) {
    const expected = distinct(
      states.flatMap(({ id }, i) =>
        [...known].every((c, j) => c === "?" || c === id[j]) ? [table[i]] : []
      )
    );
    if (JSON.stringify(graph.possible(known)) !== JSON.stringify(expected)) {
      automaticErrors++;
    }
  }
  // Refinement adds one common single-field assignment before an
  // observation already distinguished at the previous depth.
  const bit = fields.map((_, i) => 1 << (n - i - 1));
  const next = table.map((_, i) =>
    bit.flatMap((mask) => [i & ~mask, i | mask])
  );
  const layers = [table];
  for (;;) {
    const prev = layers.at(-1);
    const ids = classes(
      next.map((moves, i) => [prev[i], ...moves.map((j) => prev[j])].join("/"))
    );
    if (ids.every((v, i) => prev[i] === v)) {
      break;
    }
    layers.push(ids);
  }
  const essential = bit
    .filter((mask) => table.some((v, i) => table[i ^ mask] !== v))
    .reduce((m, mask) => m | mask, 0);
  // Independent alternative. Apply every overwrite to each side.
  // Multiple writes to one field reduce to the last assignment to it.
  const edits = partial
    .map((code) => {
      const map = states.map(({ id }) =>
        Number.parseInt(
          [...code].map((c, i) => (c === "?" ? id[i] : c)).join(""),
          2
        )
      );
      return { code, map, length: code.replaceAll("?", "").length };
    })
    .sort((a, b) => a.length - b.length);
  let pairs = 0,
    compared = 0,
    errors = 0,
    essentialErrors = 0,
    splits = 0,
    verified = 0;
  const depths = {},
    examples = [];
  for (let i = 0; i < states.length; i++) {
    for (let j = i + 1; j < states.length; j++) {
      pairs++;
      const depth = layers.findIndex((ids) => ids[i] !== ids[j]);
      let first;
      for (const edit of edits) {
        compared++;
        if (table[edit.map[i]] !== table[edit.map[j]]) {
          first ??= edit;
        }
      }
      if ((first?.length ?? -1) !== depth) {
        errors++;
      }
      if (depth >= 0 !== !!((i ^ j) & essential)) {
        essentialErrors++;
      }
      depths[depth] = (depths[depth] ?? 0) + 1;
      if (depth <= 0) {
        continue;
      }
      splits++;
      if (!first) {
        continue;
      }
      const a = states[first.map[i]],
        b = states[first.map[j]];
      if (
        a &&
        b &&
        JSON.stringify(a.answers) !== JSON.stringify(b.answers) &&
        first.length === depth
      ) {
        verified++;
      }
      if (!examples.some((t) => t.depth === depth)) {
        examples.push({
          depth,
          from: [states[i].id, states[j].id],
          same: states[i].answers,
          edit: first.code,
          after: [a.id, b.id],
          answers: [a.answers, b.answers],
        });
      }
    }
  }
  let nativeSplit = false;
  if (name === "rules") {
    for (const state of states) {
      const read = await live(bits(state.id));
      equal(read(), state.answers);
      for (const [index, field] of fields.entries()) {
        for (const value of [false, true]) {
          const target =
            state.id.slice(0, index) +
            Number(value) +
            state.id.slice(index + 1);
          equal(read(field, value), states[alphabet.indexOf(target)].answers);
          equal(read(field, state.id[index] === "1"), state.answers);
          liveChecks++;
        }
      }
    }
    for (const t of examples) {
      const pair = await Promise.all(t.from.map((id) => live(bits(id))));
      equal(
        pair.map((read) => read()),
        [t.same, t.same]
      );
      for (const [j, c] of [...t.edit].entries()) {
        if (c !== "?") {
          for (const read of pair) {
            read(fields[j], c === "1");
          }
        }
      }
      equal(
        pair.map((read) => read()),
        t.answers
      );
      nativeSplit = true;
    }
  }
  ok(table.length === 2 ** n);
  results.push({
    name,
    fields,
    answers: table.length,
    partial: partial.length,
    automaticErrors,
    ...graph.stats(),
    classes: layers.map((ids) => new Set(ids).size),
    essential: fields.filter((_, i) => bit[i] & essential),
    pairs,
    compared,
    errors,
    essentialErrors,
    depths,
    splits,
    verified,
    examples,
    nativeSplit,
  });
}
const sum = (key) => results.reduce((n, r) => n + r[key], 0);
const edits = {
  automaticErrors: sum("automaticErrors"),
  sharedBranchesExist: sum("shared") > 0,
  currentAnswersFailAfterEdit: sum("splits") > 0,
  oneEditInsufficient: results.some((r) => r.classes.length > 2),
  stablePartitionErrors: sum("errors"),
  matchesEssentialFields: sum("essentialErrors") === 0,
  properReductionSurvives: results.some((r) => r.classes.at(-1) < r.answers),
  nativePermissionSplit: results[0].nativeSplit,
  everySplitHasWitness: sum("splits") > 0 && sum("splits") === sum("verified"),
};
for (const r of [
  { edits },
  {
    liveChecks,
    pairs: sum("pairs"),
    compared: sum("compared"),
    splits: sum("splits"),
    partial: sum("partial"),
  },
  ...results,
]) {
  console.log(JSON.stringify(r));
}
