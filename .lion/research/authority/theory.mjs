// Every witness comes from a public proof/prove call. For a theory lemma the
// formula is the enclosing solver request. A lemma may cover only a single
// step of the result. All entries survive a JSON round trip.
import invariant from "node:assert/strict";
import { evalLionSync } from "@lionlang/core";

const quote = (term) => ["quote", term];
const square = (op) => [op, ["*", "x", "x"], 0];
const row = ["select", ["store", "a", "i", 1], "i"];
const extensional = (op) => [
  "and",
  [op, "a", "b"],
  ["=", ["select", "a", 0], 1],
  ["forall", ["i"], ["=", ["select", "a", "i"], ["select", "b", "i"]]],
];
const congruent = (op) => [
  "and",
  [op, "a", "b"],
  ["!=", ["f", "a"], ["f", "b"]],
];
const instance = (op) => [
  "and",
  ["forall", ["x"], ["=", ["f", "x"], "x"]],
  [op, ["f", "a"], "a"],
];
// logic/tests/proof.test.ts, Omega integer split at zero shift. The real
// solution (1/5, -1/5) obeys both intervals. Raising the first upper bound
// to three also admits the integer point (1, 0).
function interval(upper) {
  const a = ["-", ["*", 3, "x"], ["*", 2, "y"]];
  const b = ["-", ["*", 2, "x"], ["*", 3, "y"]];
  return ["and", [">=", a, 1], ["<=", a, upper], [">=", b, 1], ["<=", b, 2]];
}

export function theory() {
  const results = {};
  function add(kind, claim, wrong, source, damage) {
    const program = ["proof/prove", quote(claim)];
    const result = evalLionSync(program);
    invariant.ok(
      result.proved && result.satisfiable === false,
      JSON.stringify({ program, result })
    );
    const proof = result.proof;
    const whole = proof.kind === kind;
    const witness = whole
      ? proof
      : proof.lemmas.find((item) => item.certificate.kind === kind)
          ?.certificate;
    invariant.equal(witness?.kind, kind, JSON.stringify({ program, result }));
    const bad = structuredClone(witness);
    damage(bad);
    invariant.equal(bad.kind, kind);
    invariant.notDeepEqual(bad, witness);
    const location = whole ? "Full proof" : "First matching theory lemma";
    results[kind] = {
      witness,
      bad,
      source: `${location} from proof/prove. ${source}`,
      program,
      claim,
      wrong,
    };
  }
  add(
    "adt-axiom",
    ["=", ["left", "x"], ["right", "x"]],
    ["=", ["left", "x"], ["left", "x"]],
    "Distinct left and right constructors cannot coincide. The control equates identical constructors.",
    (cert) => {
      cert.rhs = cert.lhs;
    }
  );
  add(
    "array-axiom",
    ["!=", row, 1],
    ["=", row, 1],
    "Reading i immediately after writing 1 at i returns 1. The control expects 2.",
    (cert) => {
      cert.expected = 2;
    }
  );
  add(
    "array-ext",
    extensional("!="),
    extensional("="),
    "Distinct arrays must differ at some index. A ground read seeds the array theory as in lean-tla-wave2.test.ts. The control uses store as a read.",
    (cert) => {
      cert.readOp = "store";
    }
  );
  add(
    "congruence",
    congruent("="),
    congruent("!="),
    "The premise a = b implies f(a) = f(b). The control withdraws the given equality.",
    (cert) => {
      cert.equalities = [];
    }
  );
  add(
    "dpll-t",
    square("<"),
    square("<="),
    "The learned square lemma rules out a negative square. The control turns the nested comparison into a non-strict one, admitting zero.",
    (cert) => {
      cert.lemmas[0].certificate.op = "<=";
    }
  );
  add(
    "forall-inst",
    instance("!="),
    instance("="),
    "Instantiate f(x) = x at a. The control concludes f(a) = b.",
    (cert) => {
      cert.instance[2] = "b";
    }
  );
  add(
    "linear",
    ["=", ["*", 2, "x"], 1],
    ["=", ["*", 2, "x"], 2],
    "Integer tightening excludes 2x = 1. The control admits real x, including one half.",
    (cert) => {
      cert.sorts.x = "real";
    }
  );
  add(
    "rup",
    [[1], [-1]],
    [[1], [1]],
    "Contradictory unit clauses imply the empty clause. The control changes the second literal to positive.",
    (cert) => {
      cert.clauses[1][0] = 1;
    }
  );
  add(
    "sos",
    square("<"),
    square("<="),
    "A square cannot be negative. The control permits equality at zero.",
    (cert) => {
      cert.op = "<=";
    }
  );
  add(
    "split",
    interval(2),
    interval(3),
    "The two intervals in proof.test.ts force 5(x − y) between 2 and 4. The control moves the split bound while retaining both old child proofs.",
    (cert) => {
      cert.bound++;
    }
  );
  return JSON.parse(JSON.stringify(results));
}

if (import.meta.main) {
  const check = (...args) => {
    try {
      return evalLionSync(["proof/valid?", ...args.map(quote)]);
    } catch (error) {
      return { threw: String(error) };
    }
  };
  const observations = {};
  for (const [kind, { witness, bad, claim, wrong }] of Object.entries(
    theory()
  )) {
    observations[kind] = {
      witness: check(witness),
      bad: check(bad),
      claim: check(witness, claim),
      wrong: check(witness, wrong),
    };
  }
  console.log(JSON.stringify(observations));
}
