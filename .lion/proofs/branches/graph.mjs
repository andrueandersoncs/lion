// Restricted to plain string atoms, given prefixes and first blocked calls.
// Structural encoding of trusted trees. This does not establish rule validity.
import { deepStrictEqual as equal, ok } from "node:assert/strict";

const atom = (a) => {
  ok(Array.isArray(a) && a.length > 0 && a.every((x) => typeof x === "string"));
  return JSON.stringify(a);
};
export function encode(tree) {
  const nodes = new Map();
  function visit(node) {
    const { absent, because } = node;
    const id = atom(absent);
    if (nodes.has(id)) {
      equal(node, { absent });
      return id;
    }
    equal(node, { absent, because });
    ok(Array.isArray(because));
    const edges = [];
    nodes.set(id, edges);
    for (const step of because) {
      const { rule, because: prefix, but } = step;
      equal(step, { rule, because: prefix, but });
      equal(rule[0], "rule");
      rule.slice(1).forEach(atom);
      for (const given of prefix) {
        equal(given, { fact: given.fact, given: true });
        atom(given.fact);
      }
      edges.push({ rule, prefix, target: visit(but) });
    }
    return id;
  }
  const root = visit(tree);
  return { root, nodes };
}

// Forget edge order and definition locations. Keep duplicates and premise order.
export const unordered = ({ root, nodes }) => ({
  root,
  nodes: new Map(
    Array.from(nodes, ([k, edges]) => [
      k,
      edges.map((e) => JSON.stringify(e)).sort(),
    ])
  ),
});

export function render({ root, nodes }) {
  const seen = new Set();
  function visit(id) {
    const absent = JSON.parse(id);
    if (seen.has(id)) {
      return { absent };
    }
    seen.add(id);
    const because = nodes.get(id).map(({ rule, prefix, target }) => ({
      rule,
      because: prefix,
      but: visit(target),
    }));
    return { absent, because };
  }
  return visit(root);
}

export function summaries({ root, nodes }) {
  const counts = new Map([[root, 1]]);
  const facts = new Set();
  for (const edges of nodes.values()) {
    for (const { prefix, target } of edges) {
      for (const given of prefix) {
        facts.add(atom(given.fact));
      }
      counts.set(target, (counts.get(target) ?? 0) + 1);
    }
  }
  const assumptions = new Set();
  for (const [id, edges] of nodes) {
    if (edges.length === 0 || counts.get(id) > 1) {
      assumptions.add(id);
    }
  }
  return { facts, assumptions };
}
