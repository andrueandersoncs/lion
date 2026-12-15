import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "../../../packages/core/src/index.ts";
import { encode, render, summaries, unordered } from "./graph.mjs";

export const goal = ["out", "u"];
export const rule = (...names) => ["rule", ...names.map((n) => [n, "?x"])];
export const declare = (names) => names.map((n) => ["relation", n, ["id"]]);
export function read(db, tree) {
  const get = (name) =>
    new Set(db.evalSync([name, ["quote", tree]]).map((x) => JSON.stringify(x)));
  return { facts: get("proof/facts"), assumptions: get("proof/assumptions") };
}
const heads = ["p", "q", "r"];
const names = [...heads, "out"];
const declarations = declare(names);
const optional = heads.flatMap((h) => names.map((n) => [h, n]));
const key = (n) => JSON.stringify([n, "u"]);
const fixed = [
  ["out", "p"],
  ["out", "q"],
];

// Independent of the tree. Take a fixed point over the input relation.
function reachable(edges, seeds, excluded) {
  const found = new Set(seeds);
  let size;
  do {
    size = found.size;
    for (const [a, b] of edges) {
      if (found.has(a) && b !== excluded) {
        found.add(b);
      }
    }
  } while (found.size !== size);
  return found;
}
function expectedGraph(edges) {
  const nodes = new Map();
  for (const n of reachable(edges, ["out"])) {
    nodes.set(
      key(n),
      edges
        .filter(([a]) => a === n)
        .map(([a, b]) => ({ rule: rule(a, b), prefix: [], target: key(b) }))
    );
  }
  return { root: key("out"), nodes };
}
function owners(tree) {
  const found = new Map();
  function visit(node, owner) {
    if (!node.because) {
      return;
    }
    const n = node.absent[0];
    ok(!found.has(n));
    found.set(n, owner);
    for (const step of node.because) {
      visit(step.but, owner);
    }
  }
  for (const branch of tree.because) {
    visit(branch.but, branch.but.absent[0]);
  }
  return found;
}
function measure(edges) {
  const db = createSession();
  const tree = db.evalSync([
    "begin",
    ...declarations,
    ...edges.map((pair) => rule(...pair)),
    ["why", goal],
  ]);
  const graph = encode(tree);
  const expected = expectedGraph(edges);
  return {
    tree,
    graph,
    owners: owners(tree),
    summary: read(db, tree),
    expected,
  };
}
export function reverseRoot(tree) {
  return { ...tree, because: tree.because.toReversed() };
}
function rerender({ root, nodes }) {
  return render({
    root,
    nodes: new Map([...nodes, [root, nodes.get(root).toReversed()]]),
  });
}

export function family() {
  const results = {
    programPairs: 0,
    changedTrees: 0,
    changedBags: 0,
    changedGraphs: 0,
    ownershipErrors: 0,
    projectionErrors: 0,
    summaryErrors: 0,
    reconstructionErrors: 0,
  };
  const histogram = [0, 0, 0, 0];
  const digest = createHash("sha256");
  let rootFalsePositives = 0;
  const first = {};
  for (let mask = 0; mask < 2 ** optional.length; mask++) {
    const choices = optional.filter((_, i) => (mask & (1 << i)) !== 0);
    const edges = [...fixed, ...choices];
    const l = measure(edges);
    const r = measure([...fixed.toReversed(), ...choices]);
    const a = reachable(edges, ["p"], "out");
    const b = reachable(edges, ["q"], "out");
    const expected = heads.filter((n) => a.has(n) && b.has(n));
    const moved = heads.filter((n) => l.owners.get(n) !== r.owners.get(n));
    const bagChanged = !same(l.tree, reverseRoot(r.tree));
    const all = reachable(edges, ["p"]);
    if (
      !expected.length &&
      [...reachable(edges, ["q"])].some((n) => all.has(n))
    ) {
      rootFalsePositives++;
    }
    histogram[moved.length]++;
    results.programPairs++;
    results.changedTrees += Number(!same(l.tree, r.tree));
    results.changedBags += Number(bagChanged);
    results.changedGraphs += Number(
      !same(unordered(l.graph), unordered(r.graph))
    );
    const tests = {
      ownershipErrors:
        same(moved, expected) &&
        bagChanged === Boolean(expected.length) &&
        heads.every(
          (n) =>
            l.owners.get(n) === (a.has(n) ? "p" : b.has(n) ? "q" : undefined) &&
            r.owners.get(n) === (b.has(n) ? "q" : a.has(n) ? "p" : undefined)
        ),
      projectionErrors: [l, r].every((x) => same(x.graph, x.expected)),
      summaryErrors:
        [l, r].every((x) => same(x.summary, summaries(x.expected))) &&
        same(l.summary, r.summary),
      reconstructionErrors:
        [l, r].every((x) => same(render(x.graph), x.tree)) &&
        same(rerender(l.graph), r.tree) &&
        same(rerender(r.graph), l.tree),
    };
    for (const [test, pass] of Object.entries(tests)) {
      if (!pass) {
        results[test]++;
        first[test] ??= { mask, expected, moved, bagChanged };
      }
    }
    digest.update(
      `${JSON.stringify([mask, l.tree, r.tree, moved, bagChanged, tests])}\n`
    );
  }
  equal(results.programPairs, 16 ** 3);
  return {
    results,
    histogram,
    rootFalsePositives,
    first,
    sha256: digest.digest("hex"),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(family()));
}
