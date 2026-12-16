// This client receives only public exports from its private core copy.
import invariant from "node:assert/strict";

const q = (x) => ["quote", x];
const wire = (x) => JSON.parse(JSON.stringify(x));
const wrap = (proof) => ({ proved: true, proof });
const cases = (...entries) => ({ kind: "cases", cases: entries });
const lemma = (claim, proof, result) => ({
  kind: "lemma",
  claim,
  proof,
  in: result,
});
const valid = (...args) => ["proof/valid?", ...args.map(q)];
const record = (xs, f) =>
  Object.fromEntries(Object.entries(xs).map(([k, v]) => [k, f(v, k)]));

// Independently instantiate the authority study's complete survey. Each
// entry is an argument list, preserving the presence of the claim argument.
function requests({ witness: w, bad, claim, wrong }) {
  return {
    direct: [w],
    damage: [bad],
    claim: [w, claim],
    wrong: [w, wrong],
    wrapper: [wrap(w)],
    nested: [wrap(wrap(w)), claim],
    array: [[w]],
    grouped: [[w], claim],
    mixed: [[w, bad]],
    negative: [{ ...w, proved: false }],
    vacuous: [{ ...w, vacuous: true }],
    innerVacuous: [wrap({ ...w, vacuous: true })],
    outerVacuous: [{ ...wrap(w), vacuous: true }],
    ambiguous: [{ ...wrap(w), fact: ["unrelated", 0] }],
    unknown: [{ ...w, kind: "unregistered" }],
  };
}

// A stand-alone Lion program with no host calls. The array and lemma each
// lead with a premise that remains true after the second one is withdrawn.
export function example(i = 1) {
  const goal = ["p", i],
    other = ["p", i + 1];
  const check = (...args) => ["proof/valid?", ...args];
  const test = {
    fact: check("saved"),
    nested: check(wrap("answer")),
    mixed: check(["array/make", "kept", "saved"]),
    cases: check("splitProof"),
    lemma: check(lemma(q(JSON.stringify(goal)), "kept", "saved")),
    other: check("kept", q(other)),
    wrong: check("saved", q(other)),
  };
  return [
    "begin",
    ["relation", "p", ["id"]],
    ["fact", goal, other],
    ["define", "answer", ["proof/prove", goal]],
    ["define", "saved", ["object/get", "answer", "proof"]],
    ["define", "kept", ["object/get", ["proof/prove", other], "proof"]],
    [
      "define",
      "splitProof",
      ["object/get", ["proof/prove", ["and", other, goal]], "proof"],
    ],
    ["define", "before", test],
    ["retract", goal],
    { before: "before", gone: test },
  ];
}

export function withdrawal(
  { createDatabase, evalLionSync, verifyProof },
  i = 1
) {
  const database = createDatabase();
  const run = (expr) => evalLionSync(expr, { database });
  const goal = ["p", i],
    other = ["p", i + 1];
  run(["begin", ["relation", "p", ["id"]], ["fact", goal, other]]);
  const prove = (g) => wire(run(["proof/prove", g]));
  const answer = prove(goal),
    fact = answer.proof,
    kept = prove(other).proof;
  const both = prove(["and", other, goal]).proof;
  invariant.deepEqual(both, cases(kept, fact));
  // These lemma records exercise the checker directly with real fact leaves.
  // They do not claim that the producer supports these premises via "using".
  const composed = lemma(JSON.stringify(goal), kept, fact);
  const checks = {
    fact: [fact],
    answer: [answer],
    nested: [wrap(answer)],
    bound: [fact, goal],
    nestedBound: [wrap(answer), goal],
    other: [kept, other],
    array: [[fact]],
    mixed: [[kept, fact]],
    cases: [both],
    lemma: [composed],
    deep: [wrap(cases(wrap(kept), [composed]))],
    relabelled: [{ ...composed, claim: JSON.stringify(other) }],
    wrong: [fact, other],
    nestedWrong: [wrap(answer), other],
    casesWrong: [both, other],
    lemmaWrong: [composed, other],
    arrayWrong: [[fact], other],
  };
  const program = record(checks, (args) => valid(...args));
  const local = record(checks, (args) => verifyProof(...args));
  const portable = evalLionSync(program);
  const before = run(program);
  run(["retract", goal]);
  const gone = run(program);
  run(["fact", goal]);
  const restored = run(program);
  run(["retract", other]);
  const otherGone = run(program);
  return { local, portable, before, gone, restored, otherGone };
}

// This observation uses the public host environment. The throwing accessor
// is deliberately outside the transported JSON witness domain.
export function ordering({ safeStdlib, evalLionSync, verifyProof }) {
  const run = (proof) =>
    evalLionSync(["proof/valid?", ["supply"]], {
      environment: { ...safeStdlib, supply: () => proof },
    });
  function observe(check, pair, which) {
    const trace = [];
    const fault = {
      get kind() {
        trace.push("kind");
        throw new Error("child read");
      },
    };
    const ok = { kind: "trivial", value: true };
    const children =
      which === "swapped" ? [fault, {}] : [which === "accept" ? ok : {}, fault];
    try {
      return { value: check(pair(...children)), trace };
    } catch (e) {
      invariant.equal(e.message, "child read");
      return { error: e.message, trace };
    }
  }
  const pairs = {
    array: (a, b) => [a, b],
    cases,
    lemma: (a, b) => lemma("q", a, b),
  };
  return record({ local: verifyProof, current: run }, (check) =>
    record(pairs, (pair) =>
      ["reject", "swapped", "accept"].map((k) => observe(check, pair, k))
    )
  );
}

export function client(core, rows) {
  const { evalLionSync: run, verifyProof: local } = core;
  const current = (...args) => run(valid(...args));
  const inspect = (w) => ({ local: local(w), current: current(w) });
  const routes = record({ local, current }, (check) =>
    record(rows, (row) => record(requests(row), (args) => check(...args)))
  );
  const producers = {};
  for (const k of ["lemma", "law-bundle"]) {
    const { rejectedProgram } = rows[k];
    const answer = wire(run(rejectedProgram));
    producers[k] = { proved: answer.proved, ...inspect(answer) };
  }
  const w = rows.trivial.witness;
  const malformed = [
    null,
    0,
    "",
    [],
    {},
    wrap(null),
    wrap([]),
    [w, null],
    cases(),
    cases(null),
    { kind: "cases", cases: w },
    lemma("", w, w),
    lemma(null, w, w),
    { kind: "lemma", claim: "a", proof: w },
    { kind: "toString" },
    { kind: null },
    { ...w, fact: ["p", 1] },
    { ...wrap(w), absent: ["p", 1] },
    { ...wrap(w), constraints: [] },
    { ...wrap(w), satisfiable: false },
    { fact: ["p", 1], absent: ["p", 1] },
  ].map((witness) => ({ witness, ...inspect(witness) }));
  const shared = inspect({ ...wrap(w), vacuous: true });
  const contexts = withdrawal(core);
  const standalone = run(wire(example()));
  for (const phase of ["before", "gone"]) {
    for (const [name, value] of Object.entries(standalone[phase])) {
      invariant.equal(value, contexts[phase][name]);
    }
  }
  return {
    routes,
    malformed,
    shared,
    producers,
    order: ordering(core),
    contexts,
  };
}
