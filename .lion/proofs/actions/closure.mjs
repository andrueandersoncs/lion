import { ok, deepStrictEqual as same } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evalLionSync } from "../../../packages/core/src/index.ts";

const source = new URL(
  "../../../packages/examples/bisimulation-cofix.json",
  import.meta.url
);
const names = new Set([
  "cofix/unfold",
  "cofix/lift",
  "cofix/phi",
  "cofix/check-bisimulation",
  "tagged/layer",
  "tagged/fmap",
  "tagged/zip",
  "tagged/every",
  "tagged/functor",
]);
const definitions = JSON.parse(readFileSync(source, "utf8")).filter(
  (form) => form[0] === "define" && names.has(form[1])
);
same(definitions.length, names.size);
same(new Set(definitions.map((form) => form[1])), names);

function layers(machine) {
  const { actions, states } = machine;
  ok(Array.isArray(states) && states.length > 0 && Array.isArray(actions));
  same(JSON.parse(JSON.stringify(machine)), machine);
  for (const keys of [actions, states.map((s) => s.id)]) {
    ok(keys.every((k) => typeof k === "string"));
    same(new Set(keys).size, keys.length);
  }
  return states.map(({ view, edges }) => {
    ok(
      view !== undefined &&
        Array.isArray(edges) &&
        edges.length === actions.length
    );
    const children = {};
    for (const [slot, { to, out }] of edges.entries()) {
      ok(
        out !== undefined &&
          Number.isInteger(to) &&
          to >= 0 &&
          to < states.length
      );
      children[`slot${slot}`] = to;
    }
    const payload = JSON.stringify([view, edges.map((e) => e.out)]);
    return [
      "delay",
      ["tagged/layer", ["quote", "state"], ["quote", payload], children],
    ];
  });
}

function relation(reps) {
  const pairs = [];
  for (const [i, a] of reps.entries()) {
    for (const [j, b] of reps.entries()) {
      if (a === b) {
        pairs.push([i, j]);
      }
    }
  }
  return pairs;
}

// Finite, total deterministic machines only. Equality is JSON encoding of
// the view and ordered response vector, including refusals. Children are
// indices. The supplied relation compares them after exactly one unfold.
// This checks closure, never maximality. "only" deliberately bypasses
// coverage for omission controls. Even an empty list passes vacuously.
export function checkClosure(machine, reps, options = {}) {
  const nodes = layers(machine);
  const valid = (i) => Number.isInteger(i) && i >= 0 && i < nodes.length;
  ok(Array.isArray(reps) && reps.length === nodes.length);
  for (const i of reps) {
    ok(valid(i));
  }
  ok(Object.keys(options).every((k) => k === "only"));
  const pairs = options.only === undefined ? relation(reps) : options.only;
  ok(Array.isArray(pairs));
  for (const pair of pairs) {
    ok(Array.isArray(pair) && pair.length === 2);
    const [i, j] = pair;
    ok(valid(i) && valid(j) && reps[i] === reps[j]);
  }
  const at = (i) => ["array/at", "nodes", ["array/at", "ij", i]];
  const result = evalLionSync([
    "begin",
    ...definitions,
    ["define", "nodes", ["array/make", ...nodes]],
    ["define", "classes", ["quote", reps]],
    [
      "cofix/check-bisimulation",
      "tagged/functor",
      [
        "lambda",
        ["i", "j"],
        ["=", ["array/at", "classes", "i"], ["array/at", "classes", "j"]],
      ],
      [
        "array/map",
        ["quote", pairs],
        ["lambda", ["ij"], ["array/make", at(0), at(1)]],
      ],
    ],
  ]);
  same(typeof result, "boolean");
  return result;
}
