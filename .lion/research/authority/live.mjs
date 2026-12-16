import { evalLionSync } from "@lionlang/core";
import { q, valid, wrap } from "./routes.mjs";

const check = (...args) => ["proof/valid?", ...args];
const array = (...args) => ["array/make", ...args];
export function live(i = 1) {
  const goal = ["b", i],
    other = ["b", i + 1];
  const atom = ["object/get", "p", "proof"];
  const both = ["proof/prove", ["and", goal, other]];
  const group = ["proof/valid?", array("p", "both")];
  const test = {
    fact: check(atom),
    answer: check("p"),
    wrapped: check({ proved: true, proof: "p" }),
    array: check(array("p")),
    bound: check("p", q(goal)),
    wrong: check("p", q(other)),
    nestedClaim: check({ proved: true, proof: "p" }, q(goal)),
    cases: check("both"),
    group,
    vacant: check(array()),
    other: check("elsewhere"),
    substitution: check({ ...wrap(atom), constraints: q([]) }),
  };
  const run = evalLionSync([
    "begin",
    ["relation", "b", ["x"]],
    ["fact", goal, other],
    ["define", "p", ["proof/prove", goal]],
    ["define", "both", both],
    ["define", "elsewhere", ["proof/prove", other]],
    ["define", "first", test],
    ["retract", goal],
    ["define", "after", test],
    ["fact", goal],
    ["define", "restored", test],
    ["retract", other],
    {
      first: "first",
      after: "after",
      restored: "restored",
      unrelated: test,
      p: "p",
      both: "both",
    },
  ]);
  // An entirely new evaluator has no live relation b.
  return {
    ...run,
    portable: valid(run.p, goal),
    portableGroup: valid([run.p, run.both]),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(live()));
}
