// The input is a finite positive Lion program with independently selectable
// facts. Joins and recursion for grounding are the production evaluator's.
import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { evalLionSync, safeStdlib } from "../../../packages/core/src/index.ts";
import {
  Families,
  UnsupportedFamily,
} from "../../../packages/core/src/modules/planning/families.ts";

const fold = JSON.parse(
  readFileSync(new URL("fold.lion.json", import.meta.url), "utf8")
);
const variable = (x) => typeof x === "string" && x.startsWith("?");
const scalar = (x) =>
  typeof x === "string" || typeof x === "boolean" || Number.isSafeInteger(x);
const unknown = (reason) => ({ status: "unknown", reason });
const quote = (x) => ["quote", x];
const key = (x) => JSON.stringify(x);
const anonymous = (x) => variable(x) && x.startsWith("?_");
function accepts({ declarations, fixed, optional, rules }) {
  const arity = new Map();
  for (const d of declarations) {
    if (
      d[0] !== "relation" ||
      d.length !== 3 ||
      !Array.isArray(d[2]) ||
      arity.has(d[1])
    ) {
      return false;
    }
    arity.set(d[1], d[2].length);
  }
  const fact = (a) =>
    Array.isArray(a) &&
    arity.get(a[0]) === a.length - 1 &&
    a.slice(1).every(scalar);
  const sources = [...fixed, ...optional];
  if (
    new Set(sources.map(key)).size !== sources.length ||
    !sources.every((a) => fact(a) && !a.some(variable))
  ) {
    return false;
  }
  return rules.every(([tag, head, ...body]) => {
    if (tag !== "rule" || !fact(head) || !body.length || !body.every(fact)) {
      return false;
    }
    const bound = new Set(body.flatMap((a) => a.slice(1).filter(variable)));
    return head
      .slice(1)
      .every((x) => !variable(x) || (!anonymous(x) && bound.has(x)));
  });
}
function branch([, head, ...body]) {
  // Query normally hides ?_ variables. Name each anonymous occurrence
  // separately before projection; retain non-head bindings as well.
  const vars = new Map();
  let index = 0;
  function visible(term) {
    if (!variable(term)) {
      return term;
    }
    if (anonymous(term)) {
      return `?capture${index++}`;
    }
    if (!vars.has(term)) {
      vars.set(term, `?capture${index++}`);
    }
    return vars.get(term);
  }
  const atoms = body.map((atom) => atom.map(visible));
  const terms = [head.map(visible), ...atoms];
  const instantiate = (binding) =>
    terms.map((atom) =>
      atom.map((x) => (variable(x) ? binding[x.slice(1)] : x))
    );
  return {
    rule: ["rule", ...terms],
    query: ["query", atoms.length === 1 ? atoms[0] : ["and", ...atoms]],
    instantiate,
  };
}
export const named = (input) => ({
  ...input,
  rules: input.rules.map((rule) => branch(rule).rule),
});
export function ground(input) {
  if (!accepts(input)) {
    return unknown("unsupported-fragment");
  }
  const { declarations, optional, rules, fixed } = input;
  const branches = rules.map(branch);
  const all = [...fixed, ...optional];
  const queries = Object.fromEntries(
    branches.map(({ query }, i) => [`q${i}`, query])
  );
  const result = evalLionSync([
    "begin",
    ...declarations,
    ...(all.length ? [["fact", ...all]] : []),
    ...rules,
    queries,
  ]);
  const atoms = [],
    reasons = [],
    ids = new Map();
  function intern(atom) {
    const k = key(atom);
    if (!ids.has(k)) {
      ids.set(k, atoms.length);
      atoms.push(atom);
      reasons.push([]);
    }
    return ids.get(k);
  }
  for (const atom of [...optional, ...fixed]) {
    intern(atom);
  }
  for (const [i, b] of branches.entries()) {
    for (const env of result[`q${i}`]) {
      const [head, ...premises] = b.instantiate(env);
      const dest = intern(head);
      reasons[dest].push(premises.map(intern));
    }
  }
  return {
    status: "complete",
    atoms,
    reasons,
    n: optional.length,
    k: fixed.length,
  };
}
const union = (x, y) => [...new Set([...x, ...y])].sort((a, b) => a - b);
const minimal = (sets) => {
  const unique = [...new Map(sets.map((s) => [key(s), s])).values()];
  return unique
    .filter(
      (s) =>
        !unique.some(
          (t) => t.length < s.length && t.every((i) => s.includes(i))
        )
    )
    .sort((x, y) => key(x).localeCompare(key(y)));
};
function interpret(
  g,
  { one, zero, input, product, choice },
  bound = g.atoms.length + 1
) {
  const seeds = g.atoms.map((_, i) =>
    i < g.n ? input(i) : i < g.n + g.k ? one : zero
  );
  const binary = (fn) => (a, b) => Effect.succeed(fn(a, b));
  const environment = {
    ...safeStdlib,
    combineChoice: binary(choice),
    combineProduct: binary(product),
  };
  return evalLionSync(
    [
      fold,
      quote(seeds),
      quote(g.reasons),
      quote(one),
      "combineChoice",
      "combineProduct",
      bound,
    ],
    { environment }
  );
}
// Choose one state in which changing bit i alone changes the tuple.
function witness(d, root, i) {
  const lo = d.fix(root, i, false),
    hi = d.fix(root, i, true);
  if (lo === hi) {
    return null;
  }
  let node = d.and(hi, d.not(lo));
  if (!node) {
    throw new Error("Expected monotone inputs");
  }
  const bits = [];
  while (node > 1) {
    const [v, absent, present] = d.read(node);
    if (!absent) {
      bits.push(v);
    }
    node = absent || present;
  }
  return { i, bits };
}
function analyze(g, bound) {
  const d = new Families(() => {});
  const symbolic = interpret(
    g,
    {
      one: 1,
      zero: 0,
      input: (i) => d.branch(i, 0, 1),
      choice: (a, b) => d.or(a, b),
      product: (a, b) => d.and(a, b),
    },
    bound
  );
  if (symbolic.status !== "complete") {
    return unknown("unfinished");
  }
  const structural = interpret(
    g,
    { one: [], zero: [], input: (i) => [i], choice: union, product: union },
    bound
  );
  const provenance = interpret(
    g,
    {
      one: [[]],
      zero: [],
      input: (i) => [[i]],
      choice: (x, y) => minimal([...x, ...y]),
      product: (x, y) => minimal(x.flatMap((a) => y.map((b) => union(a, b)))),
    },
    bound
  );
  if ([structural, provenance].some((x) => x.status !== "complete")) {
    return unknown("unfinished");
  }
  const roots = symbolic.values;
  const essential = roots.map((r) =>
    Array.from({ length: g.n }, (_, i) => witness(d, r, i)).filter(Boolean)
  );
  const affected = Array.from({ length: g.n }, (_, i) =>
    essential.flatMap((ws, j) => (ws.some((w) => w.i === i) ? [j] : []))
  );
  const concrete = (state) =>
    interpret(
      g,
      {
        one: true,
        zero: false,
        input: (i) => state.has(i),
        choice: (a, b) => a || b,
        product: (a, b) => a && b,
      },
      bound
    );
  const symbolicRead = (state) => roots.map((root) => d.contains(root, state));
  function update(previous, after, bit) {
    const next = previous.slice();
    for (const j of affected[bit]) {
      next[j] = d.contains(roots[j], after);
    }
    return next;
  }
  return {
    ...g,
    structural: structural.values,
    supports: provenance.values,
    essential,
    affected,
    concrete,
    symbolicRead,
    update,
  };
}
export function build(input, bound) {
  try {
    const g = ground(input);
    return g.status === "complete" ? analyze(g, bound) : g;
  } catch (error) {
    if (error instanceof UnsupportedFamily) {
      return unknown("diagram-limit");
    }
    throw error;
  }
}
