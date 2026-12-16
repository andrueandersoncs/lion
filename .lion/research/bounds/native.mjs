// Public observations only. No compiler internals, signed evaluator, or prover
// used for the expectations. Every operation starts in a fresh database.
import { isDeepStrictEqual as same } from "node:util";
import { evalLionSync } from "@lionlang/core";

const not = (q) => ["not", q];
const implies = (p, q) => ["implies", p, q];
const win = (x) => ["win", x];
const i = "?i";
const all = (p, q) => ["forall", [i], implies(p, q)];
const yes = [{}];
const no = [];
// Strong Kleene truth order false < undecided < true. Negation reverses it.
// Read possible by observing absence of a definite denial, never by treating
// an error or a missing observation as the empty answer.
const signs = (s) => [s === 1 ? yes : no, s === -1 ? yes : no];

function ask(base, form, options) {
  try {
    return evalLionSync([...base, form], options);
  } catch (e) {
    return { error: e._tag ?? e.name, message: e.message };
  }
}

function observe(base, goal) {
  return [goal, not(goal)].map((q) => ask(base, ["query", q]));
}

// The immediate consequence operators, on a single *total* input. This is
// independent of which fixed point a partial interpretation will select.
function separation() {
  const r = ["r", 0];
  const from = ["rule", r, r];
  const against = ["rule", r, not(r)];
  const declarations = {
    fact: [["fact", r]],
    both: [from, against],
    loop: [against],
    positiveLoop: [from],
  };
  const total = [false, true].map((p) => ({
    p,
    fact: true,
    both: p || !p,
    excluded: p || !p,
    implies: !p || p,
  }));
  const rows = {};
  for (const [name, clauses] of Object.entries(declarations)) {
    const base = ["begin", ["relation", "r", ["i"]], ...clauses];
    rows[name] = {
      base,
      atom: observe(base, r),
      denial: observe(base, not(r)),
      excluded: observe(base, ["or", r, not(r)]),
      implies: observe(base, implies(r, r)),
      why: ask(base, ["why", r]),
    };
  }
  const { fact, both, loop, positiveLoop } = rows;
  const partial =
    same(loop.atom, signs(0)) &&
    same(loop.denial, signs(0)) &&
    same(loop.excluded, signs(0)) &&
    same(loop.implies, signs(0)) &&
    same(positiveLoop.atom, signs(-1)) &&
    same(positiveLoop.denial, signs(1)) &&
    same(positiveLoop.excluded, signs(1)) &&
    same(positiveLoop.implies, signs(1));
  const rival =
    total.every((t) => t.fact === t.both && t.excluded && t.implies) &&
    same(fact.atom, signs(1)) &&
    same(fact.denial, signs(-1)) &&
    same(fact.excluded, signs(1)) &&
    same(fact.implies, signs(1)) &&
    same(both.atom, signs(0)) &&
    same(both.denial, signs(0)) &&
    same(both.excluded, signs(0)) &&
    same(both.implies, signs(0));
  return { partial, rival, rows, total };
}

export function game(x = "x", y = "y", z = "z", reverse = false) {
  const edges = [
    ["move", x, x],
    ["move", y, z],
  ];
  return [
    "begin",
    ["relation", "move", ["from", "to"]],
    ["relation", "win", ["node"]],
    ["fact", ...(reverse ? edges.reverse() : edges)],
    ["rule", win("?a"), ["move", "?a", "?b"], not(win("?b"))],
  ];
}

const summary = (rows) => ({
  tested: rows.length,
  matched: rows.filter((row) => row.ok).length,
  unsupported: rows.filter((row) => row.unsupported).length,
  failures: rows.filter((row) => !row.ok),
});

function question(base, goal, s) {
  const actual = observe(base, goal);
  return {
    goal,
    expected: signs(s),
    actual,
    unsupported: actual.some((a) => !Array.isArray(a)),
    ok: same(actual, signs(s)),
  };
}

function proof(base, goal, expected, binding) {
  const form = ["proof/prove", goal];
  const result = ask(base, form);
  const valid = ask(base, ["proof/valid?", form]);
  const unsupported =
    typeof result?.proved !== "boolean" || typeof valid !== "boolean";
  const proved = expected === "proved";
  const ok =
    !unsupported &&
    valid === proved &&
    result.proved === proved &&
    (result.vacuous === true) === (expected === "vacuous") &&
    (result.reason?.vacuous === true) === (expected === "vacuous") &&
    (result.reason?.undecided !== undefined) === (expected === "undecided") &&
    (result.counterexample !== undefined) === (expected === "counterexample") &&
    (!proved || result.proof !== undefined) &&
    (binding === undefined ||
      same(proved ? result.witness : result.counterexample, binding));
  return { goal, expected, result, valid, unsupported, ok };
}

const outcome = (s) =>
  s === 1 ? "proved" : s === -1 ? "counterexample" : "undecided";

// A finite domain is supplied explicitly. Unrestricted variables do not
// implicitly range over the constants occurring in this graph.
export function finite(base, nodes, domain) {
  const [x, y, z] = nodes;
  const goal = all(["in", i, ["quote", domain]], win(i));
  const s = domain.includes(z) ? -1 : domain.includes(x) ? 0 : 1;
  const expected = domain.length ? outcome(s) : "vacuous";
  const binding =
    expected === "counterexample"
      ? { [i]: z }
      : expected === "proved"
        ? { [i]: y }
        : undefined;
  return {
    query: question(base, goal, s),
    proof: proof(base, goal, expected, binding),
  };
}

// Public why requires a relation call. Preserve the direct refusal separately
// and inspect the failed premise of a real rule, including the exact inner
// question. A winning counterexample to not has a derivation. A compound
// counterexample has a check. Neither is evidence for an undecided goal.
export function evidence(base, c, sign, terminal) {
  const premise = win(c);
  const eq = ["=", i, c];
  const head = ["checked", c];
  const rows = [];
  for (const [goal, inner] of [
    [not(premise), premise],
    [implies(premise, win(terminal)), ["and", premise, not(win(terminal))]],
    [all(eq, not(win(i))), ["exists", [i], ["and", eq, win(i)]]],
  ]) {
    const rule = ["rule", head, goal];
    const direct = ask(base, ["why", goal]);
    const tree = ask(
      [...base, ["relation", "checked", ["i"]], rule],
      ["why", head]
    );
    const first = tree.because?.[0];
    const success = sign === -1;
    const child = success ? first : first?.but;
    const key = success
      ? "absent"
      : sign === 0
        ? "undecided"
        : goal[0] === "not"
          ? "fact"
          : "check";
    const ok =
      same(success ? tree.fact : tree.absent, head) &&
      same(success ? tree.rule : first?.rule, rule) &&
      same(child?.[key], inner) &&
      (key !== "fact" || same(child?.rule, base.at(-1))) &&
      (key !== "undecided" || same(child, { undecided: inner }));
    rows.push({
      goal,
      key,
      inner,
      tree,
      direct,
      ok,
      unsupported: !!tree.error,
    });
  }
  return rows;
}

function contexts(base) {
  const p = win("x");
  const assume = (q) => [
    "assuming",
    ["fact", ["move", "x", "z"]],
    ["query", q],
  ];
  const malformed = implies(win("z"), 42);
  const rows = [
    [assume(p), yes],
    [assume(["was", p]), no],
    [assume(not(["was", p])), no],
    [["query", ["boolean/not", p]], yes],
    [["query", not(p)], no],
  ].map(([form, expected]) => {
    const actual = ask(base, form);
    return { form, expected, actual, ok: same(actual, expected) };
  });
  const errors = [
    [["query", malformed], "LogicError"],
    [["proof/prove", malformed], "LogicError"],
    [["query", not(p)], "ResourceLimitError", { limits: { maxSteps: 1 } }],
  ].map(([form, expected, options]) => {
    const actual = ask(base, form, options);
    return {
      form,
      options: options ?? {},
      expected,
      actual,
      ok: actual.error === expected,
    };
  });
  return { rows, errors };
}

export function native() {
  const { partial, rival, ...separationCases } = separation();
  const base = game();
  const nodes = ["x", "y", "z"];
  const values = [0, 1, -1];
  const queries = [],
    proofs = [],
    why = [];
  for (const [a, x] of nodes.entries()) {
    const p = win(x);
    const s = values[a];
    queries.push(
      question(base, p, s),
      question(base, not(p), -s),
      question(base, all(["=", i, x], not(win(i))), -s)
    );
    proofs.push(
      proof(base, not(p), outcome(-s)),
      proof(
        base,
        all(["=", i, x], not(win(i))),
        outcome(-s),
        s === 0 ? undefined : { [i]: x }
      )
    );
    why.push(...evidence(base, x, s, "z"));
    for (const [b, y] of nodes.entries()) {
      const q = win(y);
      const t = values[b];
      const imp = implies(p, q);
      const quantified = all(["and", ["=", i, x], win(i)], q);
      const result = Math.max(-s, t);
      queries.push(
        question(base, ["and", p, q], Math.min(s, t)),
        question(base, ["or", p, q], Math.max(s, t)),
        question(base, imp, result),
        question(base, quantified, result),
        question(base, not(imp), -result)
      );
      // proof/prove requires a definite antecedent, even if the conclusion
      // alone suffices for a true query. Check it before using the result.
      const expected = s === 1 ? outcome(t) : "vacuous";
      const binds = s === 1 && t !== 0;
      proofs.push(
        proof(base, imp, expected, binds ? {} : undefined),
        proof(base, quantified, expected, binds ? { [i]: x } : undefined)
      );
    }
  }
  for (let mask = 0; mask < 8; mask++) {
    const row = finite(
      base,
      nodes,
      nodes.filter((_, bit) => mask & (1 << bit))
    );
    queries.push(row.query);
    proofs.push(row.proof);
  }
  const context = contexts(base);
  const refusals = why.filter(
    (r) =>
      r.direct.error === "LogicError" &&
      r.direct.message.startsWith("why expects relation calls")
  ).length;
  const statuses = ["proved", "counterexample", "undecided", "vacuous"];
  const counts = Object.fromEntries(
    statuses.map((status) => [
      status,
      proofs.filter((r) => r.ok && r.expected === status).length,
    ])
  );
  const distinct = new Set(
    queries.flatMap(({ goal }) =>
      [goal, not(goal)].map((g) => JSON.stringify(g))
    )
  ).size;
  const terms = queries.flatMap(({ goal, expected }) =>
    [goal, not(goal)].map((term, k) => {
      const want = [{ v: expected[k].length > 0 }];
      const actual = ask(base, ["query", ["=", "?v", term]]);
      return {
        goal: term,
        actual,
        expected: want,
        ok: same(actual, want),
        unsupported: !!actual.error,
      };
    })
  );
  const contrast = (goal) => ({
    goal,
    query: queries.find((row) => same(row.goal, goal)).actual,
    proof: proofs.find((row) => same(row.goal, goal)).result,
  });
  return {
    metrics: {
      partial,
      rival,
      compound:
        queries.length === 62 &&
        distinct === 112 &&
        queries.every((r) => r.ok) &&
        context.rows.every((r) => r.ok) &&
        context.errors.every((r) => r.ok),
      witness:
        why.length === 9 && why.every((r) => r.ok) && refusals === why.length,
      proof:
        proofs.length === 32 &&
        proofs.every((r) => r.ok) &&
        statuses.every((s) => counts[s] > 0),
    },
    base,
    separation: separationCases,
    examples: {
      unknownPremiseTrueConclusion: contrast(implies(win("x"), win("y"))),
      truePremiseUnknownConclusion: contrast(implies(win("y"), win("x"))),
      emptyDomain: contrast(all(["in", i, ["quote", []]], win(i))),
    },
    terms: { ...summary(terms), terms },
    compound: {
      ...summary(queries),
      calls: 2 * queries.length,
      distinct,
      queries,
    },
    witness: { ...summary(why), directRefusals: refusals, why },
    proof: { ...summary(proofs), counts, proofs },
    context,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(native()));
}
