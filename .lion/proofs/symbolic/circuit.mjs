// Symbolic interpretation for the example's positive path rules. Each optional
// edge is a Boolean input. Joining paths uses AND and alternative proofs use OR.
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fields, graph, path } from "./worlds.mjs";

const source = JSON.parse(readFileSync(path, "utf8"));
const clauses = source.filter((s) => s[0] === "rule" && s[1][0] === "impacts");
function pathRule(form) {
  if (
    !(Array.isArray(form) && Array.isArray(form[1])) ||
    form[1].length !== 3
  ) {
    return null;
  }
  const [op, [head, a, b], first, rest] = form;
  const variable = (x) =>
    typeof x === "string" && x.startsWith("?") && !x.startsWith("?_");
  if (
    op !== "rule" ||
    head !== "impacts" ||
    a === b ||
    !variable(a) ||
    !variable(b)
  ) {
    return null;
  }
  if (
    !Array.isArray(first) ||
    first.length !== 5 ||
    first[0] !== "dep" ||
    first[1] !== a
  ) {
    return null;
  }
  const middle = first[2];
  if (
    !variable(middle) ||
    middle === a ||
    !first.slice(3).every((x) => typeof x === "string" && x.startsWith("?_")) ||
    first[3] === first[4]
  ) {
    return null;
  }
  if (form.length === 3) {
    return middle === b ? "edge" : null;
  }
  return form.length === 4 &&
    middle !== b &&
    Array.isArray(rest) &&
    rest.length === 3 &&
    rest[0] === head &&
    rest[1] === middle &&
    rest[2] === b
    ? "join"
    : null;
}
const sorted = (m) => [...m.keys()].sort();
export function compile(
  size,
  augment = false,
  rules = clauses,
  routes = false
) {
  const { root, billing, release, edges } = graph(size, routes);
  const paths = rules.map(pathRule);
  if (!paths.includes("edge") || paths.includes(null)) {
    return null;
  }
  // The only fixed dependency points into the root, from outside its successors.
  const fixed = source[4]
    .slice(1)
    .filter((f) => f[0] === "dep" && f[1] === "spec_42");
  deepStrictEqual(
    fixed.map((f) => f.slice(1, 3)),
    [["spec_42", root]]
  );
  ok(!edges.some(([, v]) => v === "spec_42" || v === root));
  const gates = edges.map((_, i) => ({ op: "input", index: i }));
  const gate = (op, args) => {
    ok(args.length > 0);
    return args.length === 1 ? args[0] : gates.push({ op, args }) - 1;
  };
  const direct = (u) =>
    new Map(edges.flatMap(([from, to], i) => (from === u ? [[to, i]] : [])));
  strictEqual(new Set(edges.map((e) => JSON.stringify(e))).size, size);
  const memo = new Map(),
    active = new Set();
  function reach(node) {
    if (memo.has(node)) {
      return memo.get(node);
    }
    if (active.has(node)) {
      throw new Error("Cyclic rule grounding is outside the graph fragment");
    }
    active.add(node);
    const choices = new Map();
    for (const [next, input] of direct(node)) {
      for (const rule of paths) {
        const add = (dest, wire) =>
          choices.set(dest, [...(choices.get(dest) ?? []), wire]);
        if (rule === "edge") {
          add(next, input);
        } else {
          for (const [dest, tail] of reach(next)) {
            add(dest, gate("and", [input, tail]));
          }
        }
      }
    }
    const result = new Map([...choices].map(([v, ws]) => [v, gate("or", ws)]));
    active.delete(node);
    memo.set(node, result);
    return result;
  }
  const first = direct(root),
    all = reach(root);
  const neighbors = sorted(first),
    reachable = sorted(all);
  const immediate = neighbors.map((n) => first.get(n)),
    downstream = reachable.map((n) => all.get(n));
  // Add the outgoing edge bits, least significant first. Grow on powers of two.
  const count = [];
  for (const [i, x] of immediate.entries()) {
    let carry = x;
    for (const [j, wire] of count.entries()) {
      count[j] = gate("xor", [wire, carry]);
      carry = gate("and", [wire, carry]);
    }
    if (i + 1 === 2 ** count.length) {
      count.push(carry);
    }
  }
  const labels = [...fields],
    reads = [
      count,
      [first.get(billing)],
      downstream,
      [direct(billing).get(release)],
      [all.get(billing)],
    ];
  if (augment) {
    for (const [node, wire] of first) {
      if (!reads.some((r) => r.length === 1 && r[0] === wire)) {
        labels.push(`edge:${node}`);
        reads.push([wire]);
      }
    }
  }
  const targets = [immediate, [all.get(release)]];
  // Conservative baseline. Can we build every target bit from exposed wires?
  function structural(key, t) {
    const known = new Set(key.flatMap((i) => reads[i]));
    for (const [i, g] of gates.entries()) {
      if (g.args?.every((a) => known.has(a))) {
        known.add(i);
      }
    }
    return targets[t].every((i) => known.has(i));
  }
  function interpret(bits) {
    const values = [];
    for (const { op, args, index } of gates) {
      const a = args?.map((i) => values[i]);
      if (op === "input") {
        values.push(bits[index] === "1");
      } else if (op === "and") {
        values.push(a.every(Boolean));
      } else if (op === "or") {
        values.push(a.some(Boolean));
      } else {
        values.push(a[0] !== a[1]);
      }
    }
    const list = (vs, names) => names.filter((_, i) => values[vs[i]]);
    const features = reads.map((r) => values[r[0]]);
    features[0] = count.reduce((n, v, j) => n + Number(values[v]) * 2 ** j, 0);
    features[2] = list(downstream, reachable);
    return {
      features,
      answers: [list(immediate, neighbors), values[targets[1][0]]],
    };
  }
  return { size, routes, gates, labels, reads, targets, structural, interpret };
}

// Encode exactly the live part of two independent circuits as clauses.
// Each gate has both implications. The output of a dead gate is never read.
export function pair(circuit, key, target) {
  const { size, gates, reads, targets } = circuit;
  const cnf = [];
  let last = size * 2;
  const emit = (op, xs) => {
    const z = ++last;
    if (op === "xor") {
      const [x, y] = xs;
      cnf.push([x, y, -z], [-x, -y, -z], [-x, y, z], [x, -y, z]);
    } else {
      const s = op === "and" ? 1 : -1;
      for (const x of xs) {
        cnf.push([-s * z, s * x]);
      }
      cnf.push([s * z, ...xs.map((x) => -s * x)]);
    }
    return z;
  };
  const copy = (offset) => {
    const mapped = new Map();
    function get(v) {
      if (v < size) {
        return offset + v + 1;
      }
      if (!mapped.has(v)) {
        mapped.set(v, emit(gates[v].op, gates[v].args.map(get)));
      }
      return mapped.get(v);
    }
    return get;
  };
  const left = copy(0),
    right = copy(size);
  for (const v of new Set(key.flatMap((i) => reads[i]))) {
    const x = left(v),
      y = right(v);
    cnf.push([-x, y], [x, -y]);
  }
  cnf.push(targets[target].map((v) => emit("xor", [left(v), right(v)])));
  return cnf;
}
