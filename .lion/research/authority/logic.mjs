// Evaluate public proof producers first, including proof/prove with a live
// "using" lemma. The checker receives only the transported JSON afterwards.
import invariant from "node:assert/strict";
import { evalLionSync } from "@lionlang/core";

const quote = (value) => ["quote", value];
const prove = (goal) => ["proof/prove", goal];
const produce = (program) => JSON.parse(JSON.stringify(evalLionSync(program)));
const both = (n) => ["and", ["p", 1], ["p", n]];
const excludes = (x, n) => [
  "not",
  ["exists", [x], ["and", ["in", x, quote([1, 2])], ["=", x, n]]],
];
const integer = (x) => ["schema/fits?", x, "value/integer?"];
const nonnegative = (x, term) => [
  "not",
  ["exists", [x], ["and", integer(x), ["number/lessThan", term, 0]]],
];
const twiceSquare = (n) =>
  nonnegative("?y", ["number/multiply", n, ["number/multiply", "?y", "?y"]]);
const using = (base, goal) => [
  "begin",
  ["define", "base", prove(base)],
  ["proof/prove", goal, { using: ["array/make", "base"] }],
];
const commutes = (op) => ({
  domain: "value/integer?",
  laws: quote(["commutative"]),
  op,
});
const trace = (last) => ({
  mode: "trace",
  init: ["lambda", ["s"], ["=", "s", 0]],
  next: ["lambda", ["s", "t"], ["=", "t", ["number/add", "s", 1]]],
  trace: quote([0, last]),
});

export function logic() {
  const results = {};
  function add(kind, program, claim, wrong, source, damage) {
    const result = produce(program);
    const witness =
      kind === "finite-exhaustion"
        ? result.proof.exhaustion
        : result.kind
          ? result
          : result.proof;
    invariant.equal(witness.kind, kind, JSON.stringify({ program, result }));
    const bad = structuredClone(witness);
    damage(bad);
    invariant.equal(bad.kind, kind);
    invariant.notDeepEqual(bad, witness);
    results[kind] = { witness, bad, source, program, claim, wrong };
    if (kind === "finite-exhaustion") {
      results[kind].parent = result.proof;
      results[kind].badParent = { ...result.proof, exhaustion: bad };
    }
  }

  add(
    "cases",
    [
      "begin",
      ["relation", "p", ["n"]],
      ["fact", ["p", 1]],
      ["fact", ["p", 2]],
      prove(both(2)),
    ],
    both(2),
    both(3),
    "proof/prove splits the conjunction of two given facts. The control withdraws justification for the second fact.",
    (cert) => {
      cert.cases[1].given = false;
    }
  );
  add(
    "finite-exhaustion",
    prove(excludes("?x", 3)),
    excludes("?x", 3),
    excludes("?x", 2),
    "proof/prove enumerates 1 and 2 to exclude 3. Only the enclosing absence binds the enumeration. The control reports one checked case, still positive but incomplete.",
    (cert) => {
      cert.checkedCases = 1;
    }
  );
  add(
    "induction",
    [
      "begin",
      ["schema", "Row", { n: "value/integer?" }],
      ["relation", "src", ["n"], { schema: "Row" }],
      ["relation", "dst", ["n"]],
      ["rule", ["dst", "?n"], ["src", "?n"]],
      ["proof/prove", "dst", "Row"],
    ],
    "dst",
    "src",
    "Rule induction in proof/prove transports the integer column schema to dst. The control negates one certificate multiplier.",
    (cert) => {
      cert.cases[0].certificates[0].steps[0].from[0][1] = -1;
    }
  );
  add(
    "law-bundle",
    prove(commutes("number/add")),
    commutes("number/add"),
    commutes("number/subtract"),
    "proof/prove proves integer addition commutative. The control negates a multiplier in the law's proof, retaining all reported success fields.",
    (cert) => {
      cert.laws.commutative.result.proof.certificate[0].steps[0].from[0][1] =
        -1;
    }
  );
  add(
    "lemma",
    using(nonnegative("?x", ["number/multiply", "?x", "?x"]), twiceSquare(2)),
    twiceSquare(2),
    twiceSquare(-2),
    "As in lean-frontier.test.ts, proof/prove uses nonnegative squares to prove a weighted square nonnegative. The control negates a multiplier in the applied proof.",
    (cert) => {
      cert.in.certificate[0].steps[0].from[0][1] = -1;
    }
  );
  add(
    "optimize",
    [
      "proof/optimize",
      "max",
      "?x",
      ["and", integer("?x"), ["number/lessThanOrEqualTo", "?x", 2]],
    ],
    { max: 2 },
    { max: 1 },
    "proof/optimize maximizes an integer bounded above by 2. The control lowers the certified maximum without changing the derivation.",
    (cert) => {
      cert.optimal = 1;
    }
  );
  add(
    "trace",
    prove(trace(1)),
    trace(1),
    trace(2),
    "proof/prove validates one increment from 0. The control jumps to 2 while preserving step counts and action labels.",
    (cert) => {
      cert.spec.trace[1][1].state = 2;
    }
  );
  add(
    "trivial",
    prove(true),
    true,
    false,
    "proof/prove returns its Boolean certificate for true. The control flips the conclusion.",
    (cert) => {
      cert.value = false;
    }
  );

  // Preserve full positive producer responses that failed public replay.
  const alternatives = {
    "law-bundle": prove(
      commutes(["lambda", ["a", "b"], ["number/add", "a", "b"]])
    ),
    lemma: using(excludes("?x", 3), excludes("?y", 4)),
  };
  for (const [kind, program] of Object.entries(alternatives)) {
    results[kind].rejectedProgram = program;
    results[kind].rejected = produce(program);
  }
  return results;
}
