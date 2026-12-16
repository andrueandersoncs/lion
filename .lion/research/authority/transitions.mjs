// GF.AUTH. Produce the certificates with the installed public evaluator.
// Quote a JSON round trip in a fresh database to avoid any producer identity.
import { evalLionSync } from "@lionlang/core";

const state = [
  "begin",
  ["relation", "start", ["state"]],
  ["relation", "edge", ["from", "action", "to"]],
  ["relation", "safe", ["state"]],
  ["relation", "goal", ["state"]],
  [
    "fact",
    ["start", 0],
    ["edge", 0, "next", 1],
    ["edge", 1, "hold", 1],
    ["safe", 0],
    ["safe", 1],
    ["goal", 0],
    ["goal", 1],
  ],
];
const system = { init: "start", step: "edge", property: "goal" };
const bmc = [...state, ["proof/prove", { ...system, mode: "bmc", depth: 2 }]];
const invariant = [...state, ["proof/prove", { ...system, invariant: "safe" }]];
const calm = [
  "begin",
  ["relation", "base", ["x"]],
  ["relation", "copied", ["x"]],
  ["fact", ["base", 1]],
  ["rule", ["copied", "?x"], ["base", "?x"]],
  ["proof/prove", { mode: "calm", relation: "copied" }],
];
const get = (variable, key) => ["object/get", variable, key];
const kInduction = [
  "proof/prove",
  {
    vars: { a: "value/integer?", b: "value/integer?" },
    k: 3,
    init: [
      "lambda",
      ["s"],
      ["and", ["=", get("s", "a"), 0], ["=", get("s", "b"), 0]],
    ],
    invariant: [
      "lambda",
      ["s"],
      ["number/greaterThanOrEqualTo", get("s", "b"), 0],
    ],
    next: [
      "lambda",
      ["s", "t"],
      ["and", ["=", get("t", "a"), 1], ["=", get("t", "b"), get("s", "a")]],
    ],
  },
];
const count = get("s", "n");
const successor = get("t", "n");
const positive = ["number/greaterThan", count, 0];
const decrement = [
  "and",
  positive,
  ["=", successor, ["number/subtract", count, 1]],
];
const symbolic = [
  "proof/liveness",
  {
    vars: { n: "value/integer?" },
    invariant: ["lambda", ["s"], ["number/greaterThanOrEqualTo", count, 0]],
    next: ["lambda", ["s", "t"], ["or", ["=", successor, count], decrement]],
    fairAction: ["lambda", ["s", "t"], decrement],
    p: ["lambda", ["s"], positive],
    q: ["lambda", ["s"], ["number/lessThanOrEqualTo", count, 0]],
    variant: ["lambda", ["s"], count],
  },
];
const machine = {
  actions: ["array/make", "dec", "stutter"],
  init: ["array/make", 1],
  step: [
    "lambda",
    ["s", "act"],
    [
      "cond",
      [["=", "act", "stutter"], "s"],
      [
        ["number/greaterThan", "s", 0],
        ["number/subtract", "s", 1],
      ],
      ["else", 0],
    ],
  ],
};
const fairness = { ...machine, wf: ["array/make", "dec"] };
const liveness = ["proof/liveness", { ...fairness, p: 1, q: 0 }];
const ltl = [
  "proof/liveness",
  { ...fairness, formula: ["quote", ["eventually", ["always", 0]]] },
];
const refinement = [
  "proof/prove",
  {
    concrete: machine,
    abstract: {
      init: ["array/make", 1],
      step: ["lambda", ["s", "t"], ["=", "t", ["number/subtract", "s", 1]]],
    },
    map: ["lambda", ["s"], "s"],
  },
];

function check(proof, claim) {
  const args = claim === undefined ? [] : [["quote", claim]];
  try {
    return evalLionSync(["proof/valid?", ["quote", proof], ...args]);
  } catch (error) {
    return { error: error._tag ?? error.name, message: error.message };
  }
}
function prove(program) {
  const answer = evalLionSync(program);
  return JSON.parse(JSON.stringify(answer.proof ?? answer));
}
function sample(program, witness, source, change, claim, wrong) {
  const bad = structuredClone(witness);
  change(bad);
  return {
    program,
    witness,
    bad,
    source,
    claim,
    wrong,
    observed: {
      valid: check(witness),
      damaged: check(bad),
      matching: check(witness, claim),
      different: check(witness, wrong),
    },
  };
}
export function transitions() {
  // cohesion-matrix.test.ts: finite reachability, consecution and safety.
  const bound = prove(bmc);
  const inv = prove(invariant);
  const k = prove(kInduction);
  const rank = prove(symbolic);
  const coherence = prove(calm);
  const rows = {
    bmc: sample(
      bmc,
      bound,
      "Two transitions from 0 to 1 and then 1 to 1. Replace the predecessor frontier at depth one.",
      (w) => {
        w.steps[1].proof.prevFrontierIndices = [1];
      },
      bound.claim,
      { ...bound.claim, depth: 3 }
    ),
    calm: sample(
      calm,
      coherence,
      "Positive copying rule from base into copied. Put the target in the coordinated set.",
      (w) => {
        w.coordinatedRelations.push("copied");
      },
      "copied",
      "base"
    ),
    "finite-state-check": sample(
      invariant,
      inv.consecution,
      "Consecution subproof of the two-state invariant. Exclude the destination of the first edge.",
      (w) => {
        w.invMask[1] = false;
      },
      invariant.at(-1)[1],
      { ...invariant.at(-1)[1], invariant: "start" }
    ),
    "inductive-invariant": sample(
      invariant,
      inv,
      "Both reachable states satisfy the safety property. Falsify the property mask at 1.",
      (w) => {
        w.safety.propMask[1] = false;
      },
      inv.claim,
      { ...inv.claim, hasProperty: false }
    ),
    "k-induction": sample(
      kInduction,
      k,
      "Integer pipeline from smt.test.ts. The second register is nonnegative after two steps of induction. Claim one more step than the supplied base.",
      (w) => {
        w.k++;
      },
      k.claim,
      { ...k.claim, k: k.k + 1 }
    ),
    liveness: sample(
      liveness,
      prove(liveness),
      "Decrement from 1 to 0 with stuttering. Withdrawing weak fairness permits stuttering forever.",
      (w) => {
        w.wf = [];
      },
      liveness[1],
      { ...liveness[1], wf: ["array/make"] }
    ),
    ltl: sample(
      ltl,
      prove(ltl),
      "Eventually always zero from lean-tla-wave2.test.ts. Removing weak fairness permits a fair accepting cycle.",
      (w) => {
        w.wf = [];
      },
      ltl[1],
      { ...ltl[1], wf: ["array/make"] }
    ),
    refinement: sample(
      refinement,
      prove(refinement),
      "Identity simulation of the finite decrement machine. The abstract edge no longer explains the concrete step.",
      (w) => {
        w.abstractEdgeKeys = ["1=>1"];
      },
      refinement[1],
      { ...refinement[1], map: ["lambda", ["s"], ["number/add", "s", 1]] }
    ),
    "symbolic-liveness": sample(
      symbolic,
      rank,
      "Nonnegative integer countdown with the fair decrement and rank n from lean-tla-wave2.test.ts. Delete the final contradiction from the decrease subproof.",
      (w) => {
        w.decrease.rup.proof = [];
      },
      symbolic[1],
      { ...symbolic[1], variant: ["lambda", ["s"], 0] }
    ),
  };
  // Keep every subproof and clause. Replace only the displayed formula.
  // The public solver can answer the new formula independently.
  const formula = ["=", 1, 1];
  const program = ["proof/prove", ["quote", formula]];
  const old = rank.decrease;
  const changed = { ...old, formula };
  rows["symbolic-liveness"].diagnostic = {
    source:
      "Only decrease.formula changed. The original DPLL(T) proof is for a contradiction, whereas 1 = 1 has a model.",
    program,
    answer: evalLionSync(program),
    originalClaim: check(old, { formula: old.formula }),
    originalOnNewClaim: check(old, { formula }),
    changedOnNewClaim: check(changed, { formula }),
    changedOnArray: check(changed, formula),
    changedOnOldClaim: check(changed, { formula: old.formula }),
    changedInParent: check({ ...rank, decrease: changed }),
    changedOnBoolean: check({ ...old, formula: true }, { formula: true }),
  };
  return rows;
}

if (import.meta.main) {
  console.log(JSON.stringify(transitions()));
}
