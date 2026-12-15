import { deepStrictEqual as equal } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import {
  absent,
  change,
  emit,
  grant,
  guards,
  out,
  rel,
  select,
  session,
  values,
  worlds,
} from "./forms.mjs";

const results = {
  observations: 0,
  queryErrors: 0,
  findCountErrors: 0,
  hiddenCountErrors: 0,
  uniqueErrors: 0,
  derivedErrors: 0,
  alternativeErrors: 0,
};
const edges = values.flatMap((x) => values.map((y) => ["edge", x, y]));
const subsets = (xs) =>
  xs.reduce((ss, x) => ss.concat(ss.map((s) => [...s, x])), [[]]);
const filter = ["and", ["edge", "?x", "?y"], ["sink", "?y"]];
const hide = ["and", ["item", "?x"], ["exists", ["?y"], filter]];
const accepted = ["accepted", "?x"];
const ask = ["find", "?x", hide];
const read = {
  q: ["query", hide],
  f: ["find", "?x", filter],
  h: ask,
  u: ["aggregate/unique", ask],
  d: ["find", "?x", accepted],
  a: ["find", "?x", ["or", filter, filter]],
};
function runFor(rows, sink) {
  return session([
    rel("item"),
    rel("sink"),
    rel("accepted"),
    ["relation", "edge", ["a", "b"]],
    [
      "fact",
      ...values.map((x) => ["item", x]),
      ...rows,
      ...sink.map((y) => ["sink", y]),
    ],
    ["rule", accepted, filter],
  ]);
}
const signatures = [],
  orders = [];
let sample;
function check(a, rows, sink) {
  results.observations++;
  const bag = rows
    .filter((e) => sink.includes(e[2]))
    .map((e) => e[1])
    .sort();
  const support = [...new Set(bag)];
  if (
    !same(a.q.map(({ x }) => x).sort(), support) ||
    a.q.some((r) => Object.keys(r).length !== 1)
  ) {
    results.queryErrors++;
  }
  for (const [key, name] of Object.entries({
    f: "findCountErrors",
    h: "hiddenCountErrors",
    u: "uniqueErrors",
    d: "derivedErrors",
    a: "alternativeErrors",
  })) {
    if (!same([...a[key]].sort(), key === "u" || key === "d" ? support : bag)) {
      results[name]++;
    }
  }
  return a.q.map(({ x }) => x).sort();
}
for (const rows of subsets(edges)) {
  const signature = [];
  for (const sink of subsets(values)) {
    const run = runFor(rows, sink);
    const a = run(read);
    signature.push(check(a, rows, sink));
    if (rows.length === 2 && sink.length === 2 && !sample) {
      sample = { rows, sink, a };
    }
    const reversed = runFor(rows.toReversed(), sink)(read.f);
    if (!same(a.f, reversed)) {
      equal(a.f.toSorted(), reversed.toSorted());
      orders.push({ rows, sink, first: a.f, reversed });
    }
    for (const edge of edges) {
      const drop = rows.includes(edge);
      const next = drop ? rows.filter((e) => e !== edge) : [...rows, edge];
      check(
        run(["assuming", [drop ? "retract" : "fact", edge], read]),
        next,
        sink
      );
      equal(run(read), a);
    }
  }
  signatures.push(signature);
}
const pairs = signatures.flatMap((a, i) =>
  signatures.slice(i + 1).map((b) => [a, b])
);
const agree =
  (k) =>
  ([a, b]) =>
    same(a[k], b[k]);
const missed = pairs.filter(agree(3));
equal(pairs.length, 120);
const classification = {};
for (const policy of ["current", "demand"]) {
  const c = { old: 0, fresh: 0, other: 0, wrongFresh: 0 };
  for (const [name, g, test] of guards.slice(-2)) {
    const body = ["and", ["or", grant, absent], select(g)];
    const rule = ["rule", out, body];
    const find = ["find", "?x", out];
    for (const w of worlds) {
      const run = session([...w.forms, rule], policy);
      const old = run(find).sort();
      equal(old, test(w.g) ? w.l : w.r);
      run(change(!w.g));
      const next = run(find).sort();
      const fresh = session(
        [...worlds[w.id ^ 16].forms, rule],
        policy
      )(find).sort();
      if (!same(fresh, test(!w.g) ? w.l : w.r)) {
        c.wrongFresh++;
      }
      if (same(next, fresh)) {
        c.fresh++;
      } else if (same(next, old)) {
        c.old++;
      } else {
        c.other++;
        if (!c.example || (w.id === 6 && name === "grant")) {
          c.example = { name, id: w.id, old, next, fresh };
        }
      }
    }
  }
  classification[policy] = c;
}
emit({
  ...results,
  supportClasses: new Set(signatures.map((row) => JSON.stringify(row[3]))).size,
  supportMisses: missed.length,
  singletonsMiss: pairs.filter((p) => agree(1)(p) && agree(2)(p)).length,
  constantPredicates: [0, 1, 2, 3].filter((k) => missed.every(agree(k))).length,
  orderVisible: orders.length > 0,
  stockOld: classification.current.old,
  waitingOld: classification.demand.old,
  waitingOther: classification.demand.other,
  freshErrors:
    classification.current.wrongFresh + classification.demand.wrongFresh,
});
emit({
  sample,
  orderChanges: orders.length,
  first: orders[0],
  classification,
  signatures,
});
