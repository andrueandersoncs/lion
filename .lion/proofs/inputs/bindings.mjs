import { deepStrictEqual as equal } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { emit, rel, session, values } from "./forms.mjs";

const domain = values.map((_, i) => i);
const masks = Array.from({ length: 16 }, (_, i) => i);
const predicates = masks.slice(0, 4);
const bit = (mask, index) => Boolean(mask & (1 << index));
const has = (r, i, j) => bit(r, 2 * i + j);
const edges = domain.flatMap((i) => domain.map((j) => [i, j]));
const facts = (r, name) =>
  edges
    .filter(([i, j]) => has(r, i, j))
    .map(([i, j]) => [name, values[i], values[j]]);
const setup = (r, extra) => [
  rel("item"),
  ["relation", "edge", ["source", "target"]],
  ...extra,
  ["fact", ...values.map((x) => ["item", x]), ...facts(r, "edge")],
];
let nativeErrors = 0,
  scopeLeaks = 0,
  products = 0;
const failures = {
  direct: 0,
  derived: 0,
  preview: 0,
  derivedPreview: 0,
  product: 0,
};
const check = (name, a, b) => {
  if (!same(a, b)) {
    nativeErrors++;
    failures[name]++;
  }
};
const signatures = [];
for (const r of masks) {
  const responses = [];
  const allowed = ["accepted", "?x"];
  const filter = ["and", ["edge", "?x", "?y"], ["sink", "?y"]];
  const observe = {
    test: ["find", "?x", ["and", ["item", "?x"], ["exists", ["?y"], filter]]],
    derived: ["find", "?x", allowed],
  };
  for (const p of predicates) {
    const run = session([
      ...setup(r, [rel("sink"), rel("accepted")]),
      ...domain
        .filter((i) => bit(p, i))
        .map((i) => ["fact", ["sink", values[i]]]),
      ["rule", allowed, filter],
    ]);
    const response = (s) =>
      domain
        .filter((i) => domain.some((j) => has(s, i, j) && bit(p, j)))
        .map((i) => values[i]);
    const a = run(observe);
    check("direct", a.test.sort(), response(r));
    check("derived", a.derived.sort(), response(r));
    responses.push(a.test);
    for (const [i, j] of edges) {
      const hypothetical = run([
        "assuming",
        [has(r, i, j) ? "retract" : "fact", ["edge", values[i], values[j]]],
        observe,
      ]);
      const expected = response(r ^ (1 << (2 * i + j)));
      check("preview", hypothetical.test.sort(), expected);
      check("derivedPreview", hypothetical.derived.sort(), expected);
      const undo = run(observe);
      if (
        !(
          same(undo.test.sort(), a.test) && same(undo.derived.sort(), a.derived)
        )
      ) {
        scopeLeaks++;
      }
    }
  }
  signatures.push(responses);
  for (const s of masks) {
    const goal = ["result", "?x", "?z"];
    const run = session([
      ...setup(
        r,
        ["next", "result"].map((name) => [
          "relation",
          name,
          ["source", "target"],
        ])
      ),
      ...facts(s, "next").map((e) => ["fact", e]),
      ["rule", goal, ["edge", "?x", "?y"], ["next", "?y", "?z"]],
    ]);
    const expected = edges
      .filter(([i, k]) => domain.some((j) => has(r, i, j) && has(s, j, k)))
      .map(([i, k]) => [values[i], values[k]]);
    check(
      "product",
      run(["query", goal])
        .map(({ x, z }) => [x, z])
        .sort(),
      expected
    );
    products++;
  }
}
const pairs = masks.flatMap((i) =>
  masks.filter((j) => j > i).map((j) => [i, j])
);
const matches = (i, j, p) => same(signatures[i][p], signatures[j][p]);
const blindPairs = pairs.filter(([i, j]) => matches(i, j, 3));
const blindPredicates = predicates.filter((p) =>
  blindPairs.every(([i, j]) => matches(i, j, p))
);
const classes = (xs) => new Set(xs.map((v) => JSON.stringify(v))).size;
equal(products, 16 ** 2);
equal(pairs.length, (16 * 15) / 2);
emit({
  relations: signatures.length,
  pairs: pairs.length,
  successClasses: classes(signatures.map((row) => row[3])),
  successMisses: blindPairs.length,
  singletonMisses: pairs.filter(
    ([i, j]) => matches(i, j, 1) && matches(i, j, 2)
  ).length,
  fullClasses: classes(signatures),
  products,
  nativeErrors,
  scopeLeaks,
  constantConsumers: blindPredicates.length,
});
emit({ signatures, blindPredicates, first: blindPairs[0] });
emit({ failures });
