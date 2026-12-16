import { pair, source, unique } from "./examples.mjs";
import { evaluate } from "./trace.mjs";

// World rows here are distinct two-column edges in insertion order.
// Every root holds a tree of witnesses *and* the order of surviving keys.
const key = JSON.stringify;
const keep = (table, answer, by) => {
  const id = key(answer);
  const n = (table.get(id)?.n ?? 0) + by;
  if (n < 0) {
    throw new Error("Missing support");
  }
  if (n === 0) {
    table.delete(id);
  } else {
    table.set(id, { answer, n });
  }
};
export function project(edge, previous) {
  const tree = evaluate(pair, source({ edge }), previous?.tree);
  const support = new Map(previous?.support);
  for (const { proof } of tree.lost) {
    keep(support, proof.answer, -1);
  }
  const rank = new Map(edge.map((row, i) => [key(row), i]));
  const position = ({ owner, proof }) => rank.get(key(proof.path[owner].reply));
  // A two-atom plan starts at the changed occurrence. The other read
  // retains the table's relative order. Stable sorting keeps that order.
  const schedule = previous
    ? tree.gained.toSorted(
        (a, b) => a.owner - b.owner || position(a) - position(b)
      )
    : tree.gained;
  for (const { proof } of schedule) {
    keep(support, proof.answer, 1);
  }
  return {
    tree,
    support,
    rows: [...support.values()].map((r) => r.answer),
    fresh: unique(tree.proofs),
  };
}
export function edit(edge, [op, row]) {
  return op === "fact"
    ? [...edge, row]
    : edge.filter((r) => key(r) !== key(row));
}
export function schedule(start, edits) {
  const base = project(start);
  let state = base,
    edge = start;
  for (const change of edits) {
    edge = edit(edge, change);
    state = project(edge, state);
  }
  return {
    edge,
    initial: base.rows,
    preview: state.fresh,
    sequential: state.rows,
    bulk: project(edge, base).rows,
  };
}
