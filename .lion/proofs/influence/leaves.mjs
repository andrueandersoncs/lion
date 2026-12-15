import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "../../../packages/core/src/index.ts";
import { key, program } from "../derivations/capture.mjs";
import { compile, keys } from "./engine.mjs";
import { classify, range, refine } from "./mixed.mjs";
import { prefix } from "./prefix.mjs";
import { table } from "./programs.mjs";

const result = {
  observations: 0,
  prefixErrors: 0,
  successErrors: 0,
  intervalErrors: 0,
  rebuildErrors: 0,
  classErrors: 0,
  coreErrors: 0,
  positiveCofactorErrors: 0,
  hiddenFailureCases: false,
  negativeBreaks: false,
};
const details = [],
  issues = {};
const totals = { intervals: 0, rebuilds: 0, policies: 0, roots: 0, failed: 0 };
function error(k, witness) {
  result[k]++;
  issues[k] ??= witness;
}
function cited(tree, optional) {
  const given = new Set();
  function collect(node) {
    if (!node) {
      return;
    }
    if (node.given) {
      given.add(key(node.fact));
    }
    if (node.because) {
      for (const child of node.because) {
        collect(child);
      }
    }
    if (node.but) {
      collect(node.but);
    }
  }
  collect(tree);
  return optional.reduce(
    (w, x, i) => (given.has(key(x)) ? w | (1 << i) : w),
    0
  );
}
function build(p) {
  const m = compile(p),
    d = m.d;
  const read = prefix(p, m);
  const roots = range(m.atoms.length - m.sources).map((k) => {
    const j = k + m.sources;
    const { success, full, missing } = read(j);
    const hi = (features) => features.map((x, i) => d.fix(x, i, true));
    if (!same(hi(success), m.observe(j).evidence)) {
      error("positiveCofactorErrors", { name: p.name, j });
    }
    const policies = ["-", "+", "*", "-+*"].map((s) => {
      const policy = range(p.optional.length).map((i) => s[i % s.length]);
      return { s, policy, roots: keys(d, hi(full), policy) };
    });
    return { j, success, full, missing, policies };
  });
  return { p, m, roots };
}
const inputs = table().map(build);
for (const { p, m, roots } of inputs) {
  const { name, optional } = p,
    states = range(2 ** optional.length);
  const assignments = states.map(
    (w) => new Set(optional.flatMap((_, i) => (w & (1 << i) ? [i] : [])))
  );
  const stable = process.argv.includes("--fixed") ? createSession() : null;
  if (stable) {
    stable.evalSync(program(p, 0));
  }
  const observed = states.map((w) => {
    const db = stable ?? createSession();
    if (!stable) {
      db.evalSync(program(p, w));
    } else if (w) {
      for (const [i, fact] of optional.entries()) {
        const bit = 1 << i;
        if ((w ^ (w - 1)) & bit) {
          db.evalSync([w & bit ? "fact" : "retract", fact]);
        }
      }
    }
    return roots.map(({ j }) => db.evalSync(["why", m.atoms[j]]));
  });
  function vector(bits) {
    return assignments.map((a) =>
      bits.reduce((w, x, i) => (m.d.contains(x, a) ? w | (1 << i) : w), 0)
    );
  }
  for (const [k, { j, success, full, missing, policies }] of roots.entries()) {
    const atom = m.atoms[j];
    const trees = observed.map((row) => row[k]);
    const leaves = trees.map((t) => cited(t, optional));
    const predicted = vector(full),
      positive = vector(success);
    totals.roots++;
    for (const w of states) {
      const tree = trees[w],
        used = leaves[w];
      result.observations++;
      const witness = { name, atom, w, used, predicted: predicted[w], tree };
      if (predicted[w] !== used) {
        error("prefixErrors", witness);
      }
      if (positive[w] !== (tree.fact ? used : 0)) {
        error("successErrors", witness);
      }
      if (!same(tree, trees[used])) {
        error("rebuildErrors", witness);
      }
      totals.rebuilds++;
      if (tree.absent) {
        totals.failed++;
        if (used) {
          result.hiddenFailureCases = true;
        }
      }
      for (const v of states) {
        if ((w & v) !== v || (v & used) !== used) {
          continue;
        }
        totals.intervals++;
        if (!same(tree, trees[v])) {
          error("intervalErrors", { ...witness, v });
        }
      }
    }
    if (!same(classify(trees), classify(leaves))) {
      error("classErrors", { name, atom });
    }
    const classes = {};
    for (const { s, policy, roots: ks } of policies) {
      const expected = refine(trees, policy).ids;
      const actual = classify(vector(ks));
      totals.policies++;
      if (!same(expected, actual)) {
        error("coreErrors", { name, atom, s });
      }
      classes[s] = new Set(actual).size;
    }
    if (name === "return" && same(atom, ["impacts", "pr_418", "rel_24"])) {
      result.releaseFullClasses = classes["-"];
      result.releaseFreeClasses = classes["*"];
    }
    details.push({ name, atom, classes, missing });
  }
}
const seed = ["seed", "u"],
  blocked = ["blocked", "u"],
  goal = ["q", "u"];
const run = createSession();
const before = run.evalSync([
  "begin",
  ...["seed", "blocked", "q"].map((n) => ["relation", n, ["id"]]),
  ["rule", ["q", "?x"], ["seed", "?x"], ["not", ["blocked", "?x"]]],
  ["rule", ["q", "?x"], ["seed", "?x"]],
  ["fact", seed],
  ["why", goal],
]);
const after = run.evalSync(["begin", ["fact", blocked], ["why", goal]]);
ok(before.fact && after.fact);
result.negativeBreaks =
  !same(before, after) &&
  cited(before, [seed, blocked]) === cited(after, [seed, blocked]);
equal(totals.roots, 94);
for (const row of [result, { totals, issues, before, after }, details]) {
  console.log(key(row));
}
