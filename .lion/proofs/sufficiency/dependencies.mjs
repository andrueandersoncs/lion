import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { evalLionSync } from "@lionlang/core";

export const path = "packages/examples/engineering-dev-graph.json";

const root = "pr_418";
const billing = "billing_svc";
const release = "rel_24";
const present = (goal) => ["=", ["array/length", ["query", goal]], 1];
const direct = ["find", "?dst", ["dep", root, "?dst", "?r", "?t"]];
const questions = {
  directCount: ["array/length", direct],
  shortcut: present(["dep", root, billing, "?r", "?t"]),
  downstream: ["find", "?dst", ["impacts", root, "?dst"]],
  releaseEdge: present(["dep", billing, release, "?r", "?t"]),
  billingReached: present(["impacts", root, billing]),
  direct,
  releaseReached: present(["impacts", root, release]),
};

// Walk the chosen edges independently of Lion's recursive impacts rules.
function check(edges, result) {
  const next = (node) => edges.filter((e) => e[1] === node).map((e) => e[2]);
  const first = next(root);
  const reached = new Set(first);
  for (const node of reached) {
    for (const child of next(node)) {
      reached.add(child);
    }
  }
  deepStrictEqual(result, {
    directCount: first.length,
    shortcut: first.includes(billing),
    downstream: [...reached].sort(),
    releaseEdge: next(billing).includes(release),
    billingReached: reached.has(billing),
    direct: first.sort(),
    releaseReached: reached.has(release),
  });
}

export async function load(extra = false) {
  const source = await Bun.file(path).json();
  const view = source[8][2][2];
  const edges = view.find((x) => x[0] === "define" && x[1] === "edges");
  const assumption = edges[2][1][1];
  strictEqual(assumption[0], "assuming");
  const facts = source[4].slice(1);
  const optional = facts.filter((f) => f[0] === "dep" && f[1] !== "spec_42");
  const fixed = facts.filter((f) => !optional.includes(f));
  optional.push(assumption[1][1]);
  // The five bits in each row ID follow this order. spec_42 → pr_418 stays fixed.
  deepStrictEqual(
    optional.map((f) => f.slice(0, 3)),
    [
      ["dep", root, "mig_job"],
      ["dep", "mig_job", "checkout_svc"],
      ["dep", "checkout_svc", billing],
      ["dep", billing, release],
      ["dep", root, billing],
    ]
  );
  const fields = [
    "directCount",
    "shortcut",
    "downstream",
    "releaseEdge",
    "billingReached",
  ];
  const targets = ["direct", "releaseReached"];
  const rows = Array.from({ length: 2 ** optional.length }, (_, index) => {
    const id = index.toString(2).padStart(optional.length, "0");
    const chosen = optional.filter((_, i) => id[i] === "1");
    if (extra) {
      chosen.push(["dep", root, "checkout_svc", "DIRECT", "warn"]);
    }
    const result = evalLionSync([
      "begin",
      ...source.slice(1, 4),
      ["fact", ...fixed, ...chosen],
      ...source.slice(5, 8),
      questions,
    ]);
    result.direct.sort();
    result.downstream.sort();
    check(chosen, result);
    return {
      id: extra ? `${id}+edge` : id,
      features: fields.map((field) => result[field]),
      answers: targets.map((target) => result[target]),
    };
  });
  return { name: "dependencies", fields, targets, rows };
}
