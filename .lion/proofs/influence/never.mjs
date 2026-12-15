import { deepStrictEqual as equal } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "../../../packages/core/src/index.ts";
import { key, program } from "../derivations/capture.mjs";
import { compile, keys } from "./engine.mjs";
import { classify, range, refine } from "./mixed.mjs";
import { prefix } from "./prefix.mjs";

const question = ["q", "u"];
const cases = range(6).map((i) => {
  const n = i + 1,
    names = range(n).map((j) => `p${j}`);
  const input = {
    declarations: [...names, "empty", "q"].map((name) => [
      "relation",
      name,
      ["id"],
    ]),
    rules: [
      ["rule", ["q", "?x"], ...[...names, "empty"].map((name) => [name, "?x"])],
    ],
    optional: names.map((name) => [name, "u"]),
    fixed: [],
  };
  const m = compile(input, [question]),
    root = m.atoms.findIndex((x) => same(x, question));
  equal(root, n);
  equal(m.truth[root], 0);
  const { full } = prefix(input, m)(root);
  const coefficients = full.map((x, j) => m.d.fix(x, j, true));
  const policies = ["-", "+", "*"].map((p) => {
    const policy = names.map(() => p);
    return { policy, ks: keys(m.d, coefficients, policy) };
  });
  const states = range(2 ** n);
  const assignments = states.map(
    (w) => new Set(range(n).filter((j) => w & (1 << j)))
  );
  const rows = states.map((w) => {
    const db = createSession();
    db.evalSync(program(input, w));
    const tree = db.evalSync(["why", question]);
    equal(tree.absent, question);
    const given = tree.because[0].because.map((t) => t.fact);
    const predicted = input.optional.filter((_, j) =>
      m.d.contains(full[j], assignments[w])
    );
    const expected = input.optional.slice(
      0,
      range(n).find((j) => !assignments[w].has(j)) ?? n
    );
    return { tree, ok: same(predicted, given) && same(given, expected) };
  });
  let profileErrors = 0;
  const [removeClasses, addClasses, freeClasses] = policies.map(
    ({ policy, ks }, j) => {
      const ids = refine(
        rows.map((r) => r.tree),
        policy
      ).ids;
      const symbolic = classify(
        assignments.map((s) => ks.map((k) => m.d.contains(k, s)))
      );
      const size = new Set(ids).size;
      if (!same(ids, symbolic) || size !== (j ? 2 ** n : n + 1)) {
        profileErrors++;
      }
      return size;
    }
  );
  return {
    n,
    states: states.length,
    applications: m.apps.length,
    positiveClasses: new Set(
      assignments.map((s) => key(m.observe(root).explain(s)))
    ).size,
    removeClasses,
    addClasses,
    freeClasses,
    prefixErrors: rows.filter((r) => !r.ok).length,
    profileErrors,
  };
});
const { positiveClasses, removeClasses, addClasses, freeClasses } =
  cases.at(-1);
const sum = (k) => cases.reduce((v, c) => v + c[k], 0);
console.log(
  key({
    programs: cases.length,
    states: sum("states"),
    applications: sum("applications"),
    positiveClasses,
    removeClasses,
    addClasses,
    freeClasses,
    prefixErrors: sum("prefixErrors"),
    profileErrors: sum("profileErrors"),
  })
);
console.log(key(cases));
