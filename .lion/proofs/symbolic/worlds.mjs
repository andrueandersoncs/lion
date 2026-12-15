// Replay one graph with the example's declarations and recursive impacts rules.
import { deepStrictEqual, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evalLionSync } from "@lionlang/core";

export const path = "packages/examples/engineering-dev-graph.json";
export const fields = [
  "directCount",
  "shortcut",
  "downstream",
  "releaseEdge",
  "billingReached",
];
export const targets = ["direct", "releaseReached"];

const root = "pr_418";
const billing = "billing_svc";
const release = "rel_24";
const source = JSON.parse(readFileSync(path, "utf8"));
const facts = source[4].slice(1);
const fixed = facts.filter((f) => f[0] !== "dep" || f[1] === "spec_42");
const optional = facts.filter((f) => !fixed.includes(f));
const view = source[8][2][2];
const edges = view.find((x) => x[0] === "define" && x[1] === "edges");
const assumption = edges[2][1][1];
deepStrictEqual([assumption[0], assumption[1][0]], ["assuming", "fact"]);
optional.push(assumption[1][1]);
const ends = (f) => f.slice(1, 3);
deepStrictEqual(optional.map(ends), [
  [root, "mig_job"],
  ["mig_job", "checkout_svc"],
  ["checkout_svc", billing],
  [billing, release],
  [root, billing],
]);

// Leftmost bit selects the first edge. In the first family each edge after seven adds one
// independent service to the pull request's direct dependencies.
function choices(size, routes) {
  ok(Number.isSafeInteger(size) && size >= 5);
  const rows = [...optional];
  if (routes) {
    ok(size >= 6 && size % 2 === 0);
    rows.push(["dep", root, "checkout_svc", "DIRECT", "warn"]);
    while (rows.length < size) {
      const id = `via_${rows.length}`;
      rows.push(
        ["dep", "mig_job", id, "VIA", "warn"],
        ["dep", id, "checkout_svc", "VIA", "warn"]
      );
    }
    return rows;
  }
  for (let i = 6; i <= size; i++) {
    const id = i === 6 ? "checkout_svc" : i === 7 ? release : `leaf_${i}`;
    rows.push(["dep", root, id, "DIRECT", "warn"]);
  }
  return rows;
}

export function graph(size, routes = false) {
  return { root, billing, release, edges: choices(size, routes).map(ends) };
}

export function evaluate(size, bits, routes = false) {
  ok(typeof bits === "string" && bits.length === size && /^[01]+$/.test(bits));
  const rows = choices(size, routes);
  const nodes = rows
    .filter(([, , id]) => id.startsWith("via_") || id.startsWith("leaf_"))
    .map(([, , id]) => [
      "dev_node",
      id,
      id,
      "service",
      "payments",
      "Additional dependency",
      "ok",
    ]);
  const chosen = rows.filter((_, i) => bits[i] === "1");
  const { direct, downstream, billingDeps } = evalLionSync([
    "begin",
    ...source.slice(1, 4),
    ["fact", ...fixed, ...nodes, ...chosen],
    ...source.slice(5, 8),
    {
      direct: ["find", "?dst", ["dep", root, "?dst", "?r", "?t"]],
      downstream: ["find", "?dst", ["impacts", root, "?dst"]],
      billingDeps: ["find", "?dst", ["dep", billing, "?dst", "?r", "?t"]],
    },
  ]);
  return {
    features: [
      direct.length,
      direct.includes(billing),
      downstream.sort(),
      billingDeps.includes(release),
      downstream.includes(billing),
    ],
    answers: [direct.sort(), downstream.includes(release)],
  };
}
