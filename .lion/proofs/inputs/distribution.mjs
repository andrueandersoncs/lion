import { deepStrictEqual as equal } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { emit, rel, session, values } from "./forms.mjs";

const edges = values.flatMap((x) => values.map((y) => [x, y]));
const subsets = edges.reduce(
  (ss, e) => ss.concat(ss.map((s) => [...s, e])),
  [[]]
);
const row = (r, y = "?y") => [r, "?x", y];
const or = (a, b) => ["or", a, b];
const hide = (g, y = "?y") => ["exists", [y], g];
const domain = (g) => ["and", ["item", "?x"], g];
const find = (g) => ["find", "?x", domain(g)];
const ask = (g) => ["query", domain(g)];
const l = row("a"),
  r = row("b");
const shared = hide(or(l, r)),
  separate = or(hide(l), hide(r));
const observed = {
  shared: find(shared),
  separate: find(separate),
  left: find(hide(l)),
  repeat: find(or(hide(l), hide(l))),
  leftNamed: find(l),
  repeatNamed: find(or(l, l)),
  visible: find(or(l, r)),
  renamed: find(or(hide(l), hide(row("b", "?z"), "?z"))),
  q1: ask(shared),
  q2: ask(separate),
  r1: ["find", "?x", ["outer", "?x"]],
  r2: ["find", "?x", ["inner", "?x"]],
};
const result = {
  worlds: 0,
  distributionChanges: 0,
  queryChanges: 0,
  ruleChanges: 0,
  sharedCountErrors: 0,
  separateCountErrors: 0,
  overlapLawErrors: 0,
  renameChanges: 0,
  visibleChanges: 0,
  idempotenceFailures: 0,
  repeatVisibleErrors: 0,
};
const project = (rows) => rows.map(([x]) => x).sort();
const sizes = {};
for (const a of subsets) {
  for (const b of subsets) {
    const run = session([
      rel("item"),
      rel("outer"),
      rel("inner"),
      ...["a", "b"].map((n) => ["relation", n, ["source", "target"]]),
      [
        "fact",
        ...values.map((x) => ["item", x]),
        ...a.map((e) => ["a", ...e]),
        ...b.map((e) => ["b", ...e]),
      ],
      ["rule", ["outer", "?x"], domain(shared)],
      ["rule", ["inner", "?x"], domain(separate)],
    ]);
    const o = run(observed);
    const union = edges.filter((e) => a.includes(e) || b.includes(e));
    const overlap = a.filter((e) => b.includes(e));
    const support = [...new Set(project(union))];
    const differs = !same(o.shared, o.separate);
    const check = (key, wrong) => {
      if (wrong) {
        result[key]++;
      }
    };
    result.worlds++;
    check("distributionChanges", differs);
    check("queryChanges", !same(o.q1, o.q2));
    check("ruleChanges", !same(o.r1, o.r2));
    equal(o.r1, support);
    equal(o.q1.map((v) => v.x).sort(), support);
    check("sharedCountErrors", !same(o.shared, project(union)));
    check("separateCountErrors", !same(o.separate, project(a.concat(b))));
    check(
      "overlapLawErrors",
      differs !== overlap.length > 0 ||
        !same(o.shared.concat(project(overlap)).sort(), o.separate)
    );
    check("renameChanges", !same(o.renamed, o.separate));
    check("visibleChanges", !same(o.visible, o.shared));
    check("idempotenceFailures", !same(o.left, o.repeat));
    check("repeatVisibleErrors", !same(o.leftNamed, o.repeatNamed));
    const key = overlap.length;
    sizes[key] ??= { a, b, o, total: 0, changes: 0 };
    sizes[key].total++;
    sizes[key].changes += Number(differs);
  }
}
equal(result.worlds, 2 ** 8);
emit(result);
emit(sizes);
