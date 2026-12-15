import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "../../../packages/core/src/index.ts";
import { bits, compile, gap, keys } from "./engine.mjs";
import { range } from "./mixed.mjs";
import { paths } from "./programs.mjs";

const n = 16,
  goal = ["access", "u"];
const result = { inputs: 3 * n, symbolicErrors: 0, nativeErrors: 0 };
const summaries = [],
  orders = [];
const emit = (x) => console.log(JSON.stringify(x));
function model(input) {
  const m = compile(input);
  const id = m.atoms.findIndex((a) => same(a, goal));
  ok(id >= 0);
  const obs = m.observe(id);
  return { m, obs };
}
for (const [name, isBadge] of [
  ["badge", true],
  ["plain", false],
]) {
  const p = paths(n, name);
  const { m, obs } = model(p),
    { d } = m;
  const compare = (x, y) => {
    if (!same(x, y)) {
      result.symbolicErrors++;
    }
  };
  const inputs = p.optional.map((_, i) => d.branch(i, 0, 1));
  const triples = range(n).map((i) => inputs.slice(3 * i, 3 * i + 3));
  const complete = triples.map(([l, , g]) => d.and(l, g));
  const exists = complete.reduce((a, b) => d.or(a, b), 0);
  let earlier = 0;
  const first = complete.map((x) => {
    const selected = d.and(x, d.not(earlier));
    const before = earlier;
    earlier = d.or(earlier, x);
    return { selected, before };
  });
  compare(obs.proof[0], exists);
  // Independent closed forms: first complete path in lexicographic order,
  // then the badge rule iff preferred and the chosen path has a badge.
  for (const [i, app] of m.apps.entries()) {
    const head = m.atoms[app.head];
    const root = same(head, goal);
    const j = Number(root ? m.atoms[app.body[0]][2] : head[2]);
    const selected = first[j].selected;
    const expected = root
      ? selected
      : d.and(
          selected,
          app.body.length === 2
            ? isBadge
              ? triples[j][1]
              : 0
            : isBadge
              ? d.not(triples[j][1])
              : 1
        );
    compare(obs.proof[i + 1], expected);
  }
  const ts = bits(d, [obs.proof[0]]),
    ps = bits(d, obs.proof);
  result.truthBits = ts.variables.length;
  result[`${name}Bits`] = ps.variables.length;
  const sizes = {};
  for (const pattern of ["---", "+++", "***", "-+*"]) {
    const policy = pattern.repeat(n).split("");
    const answers = keys(d, obs.answer, policy),
      proofs = keys(d, obs.evidence, policy);
    const target = [],
      evidence = [];
    for (const [i, [l, b, o]] of triples.entries()) {
      const ready = complete[i],
        early = d.not(first[i].before);
      let t, v;
      if (pattern === "---") {
        t = [ready, 0, ready];
        v = [ready, d.and(b, ready), ready];
      } else if (pattern === "+++") {
        t = [d.and(d.not(l), d.not(exists)), 0, d.and(d.not(o), d.not(exists))];
        v = [l, b, o].map((bit) => d.and(d.not(bit), early));
      } else if (pattern === "***") {
        t = [l, 0, o];
        v = [l, b, o];
      } else {
        t = [l, 0, ready];
        v = [l, d.and(l, d.not(b)), ready];
      }
      target.push(...t);
      evidence.push(v[0], isBadge ? v[1] : 0, v[2]);
    }
    compare(answers, target);
    compare(proofs, evidence);
    sizes[pattern] = bits(d, [...answers, ...proofs]).nodes;
    if (pattern === "---") {
      result[isBadge ? "firstPriorityGap" : "reverseGap"] =
        gap(d, answers, proofs) !== 0;
    }
  }
  const samples = [
    [],
    range(n * 3),
    ...range(n).flatMap((i) => [
      [3 * i, 3 * i + 2],
      [3 * i, 3 * i + 1, 3 * i + 2],
    ]),
    ...range(8).map((j) => range(3 * n).filter((i) => (7 * i + j) % 11 < 6)),
  ];
  const sets = [...new Map(samples.map((s) => [s.join("/"), s])).values()];
  for (const ids of sets) {
    const db = createSession();
    const observed = db.evalSync([
      "begin",
      ...p.declarations,
      ...p.rules,
      ...ids.map((i) => ["fact", p.optional[i]]),
      { holds: goal, why: ["why", goal] },
    ]);
    if (
      !same(obs.explain(new Set(ids)), observed.holds ? observed.why : null)
    ) {
      result.nativeErrors++;
    }
  }
  summaries.push({
    name,
    truthNodes: ts.nodes,
    proofNodes: ps.nodes,
    combinedKeyNodes: sizes,
    statesChecked: sets.length,
    applications: m.apps.length,
  });
}
for (const count of [2, 4, 6, 8]) {
  const sizes = [true, false].map((grouped) => {
    const { m, obs } = model(paths(count, "badge", grouped));
    return {
      truth: bits(m.d, [obs.proof[0]]).nodes,
      positive: bits(m.d, obs.proof).nodes,
    };
  });
  orders.push({ count, grouped: sizes[0], separated: sizes[1] });
}
equal(orders.length, 4);
result.orderCostVisible = orders.every(
  (x) => x.separated.truth > x.grouped.truth
);
emit(result);
emit({ summaries, orders });
