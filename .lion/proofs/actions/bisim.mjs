import { ok, deepStrictEqual as same } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evalLionSync } from "../../../packages/core/src/index.ts";

const source = new URL(
  "../../../packages/examples/bisimulation-cofix.json",
  import.meta.url
);
const program = JSON.parse(readFileSync(source, "utf8"));
const keep = new Set([
  "coalg_state",
  "coalg_child",
  "has_slot",
  "coalg_state_count",
  "datalog_gate_ok",
  "not_bisim",
  "bisim",
  "bisim_rep",
]);
const fragment = program.filter(
  (form) =>
    (form[0] === "relation" && keep.has(form[1])) ||
    (form[0] === "rule" && keep.has(form[1][0]))
);
same(fragment.length, 18);
const pairs = program.at(-1).bisimPairsCount[1];
same(pairs, ["query", ["bisim", "?x", "?y"]]);

function shape(record, keys) {
  same(Object.keys(record).sort(), keys);
}
function labels(names) {
  ok(names.every((s) => typeof s === "string"));
  same(new Set(names).size, names.length);
}
function index(i, n) {
  ok(Number.isInteger(i) && i >= 0 && i < n, "state index out of bounds");
}

export function prepareBisim(machine) {
  shape(machine, ["actions", "name", "states"]);
  const { name, actions, states } = machine;
  ok(
    typeof name === "string" && Array.isArray(actions) && Array.isArray(states)
  );
  ok(
    states.length > 0 && states.length <= 500,
    "the example admits 1–500 states for this test"
  );
  // Reject missing fields, array holes and non-JSON values that would otherwise collapse.
  same(JSON.parse(JSON.stringify(machine)), machine);
  labels(actions);
  labels(states.map((s) => s.id));
  const facts = [];
  for (const [x, state] of states.entries()) {
    shape(state, ["edges", "id", "view"]);
    const { view, edges } = state;
    ok(Array.isArray(edges));
    same(edges.length, actions.length);
    const payload = JSON.stringify([view, edges.map((edge) => edge.out)]);
    facts.push(["coalg_state", x, ["quote", "state"], ["quote", payload]]);
    // Slots are indices in the common alphabet. A refused operation still has a successor.
    for (const [slot, edge] of edges.entries()) {
      shape(edge, ["out", "to"]);
      index(edge.to, states.length);
      facts.push(["coalg_child", x, slot, edge.to]);
    }
  }
  return [
    "begin",
    ...structuredClone(fragment),
    ["fact", ...facts],
    {
      representatives: ["query", ["bisim_rep", "?x", "?rep"]],
      pairs: structuredClone(pairs),
    },
  ];
}

export function bisim(machine) {
  const { representatives, pairs: related } = evalLionSync(
    prepareBisim(machine)
  );
  const n = machine.states.length;
  same(representatives.length, n);
  const reps = new Array(n);
  const sizes = new Uint32Array(n);
  for (const { x, rep } of representatives) {
    index(x, n);
    index(rep, n);
    ok(rep <= x && reps[x] === undefined);
    reps[x] = rep;
    sizes[rep]++;
  }
  // Every row of the relation must contain precisely its representative's class.
  const seen = new Uint8Array(n * n);
  const counts = new Uint32Array(n);
  for (const { x, y } of related) {
    index(x, n);
    index(y, n);
    same(reps[x], reps[y]);
    ok(!seen[x * n + y]);
    seen[x * n + y] = 1;
    counts[x]++;
  }
  for (const [x, rep] of reps.entries()) {
    same(reps[rep], rep);
    same(counts[x], sizes[rep]);
  }
  return reps;
}
