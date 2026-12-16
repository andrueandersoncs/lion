import invariant from "node:assert/strict";
import { evalLionSync } from "@lionlang/core";
import { publicCases } from "../cycle/public.mjs";
import { choices } from "./authority.mjs";
import { live } from "./live.mjs";
import { q, valid } from "./routes.mjs";

// A received proof is valid in isolation in every row. The action requires
// this fact to have been established in the intended live database.
function facts() {
  const result = live();
  const worlds = [];
  for (const present of [true, false]) {
    for (const matching of [true, false]) {
      const seen = present ? result.first : result.after;
      const required = matching && present;
      const local = valid(result.p);
      const bound = seen[matching ? "bound" : "wrong"];
      invariant.equal(bound, required);
      worlds.push({
        id: worlds.length,
        present,
        matching,
        required,
        local,
        bound,
      });
    }
  }
  return {
    result,
    worlds,
    permits: choices(worlds, {
      current: (x) => x.present,
      target: (x) => x.matching,
    }),
  };
}

// Contradiction for any real x and its near neighbor which x=0 satisfies.
// A changed formula plus the original evidence is still accepted by Lion.
// Test the inference "valid ⇒ no model" separately from checker parity.
export function substituted(row) {
  const { witness, claim, wrong } = row;
  invariant.deepEqual(claim, ["<", ["*", "x", "x"], 0]);
  invariant.deepEqual(wrong, ["<=", ["*", "x", "x"], 0]);
  const inputs = [claim, wrong];
  const worlds = [];
  for (const proofFor of inputs) {
    const evidence = { ...witness, formula: proofFor };
    for (const target of inputs) {
      const local = valid(evidence, { formula: target });
      invariant.equal(local, valid(evidence, target));
      const required = target === claim;
      invariant.equal(local, proofFor === target);
      worlds.push({ id: worlds.length, proofFor, target, required, local });
    }
  }
  return {
    worlds,
    forged: { ...witness, formula: wrong },
    zero: 0 * 0 <= 0,
    fresh: evalLionSync(["proof/prove", q(wrong)]),
    permits: choices(worlds, {
      valid: (x) => x.local,
      formula: (x) => x.target[0],
    }),
  };
}

function graphs() {
  const {
    cases: { afterGoal, bypass },
    challenge,
  } = publicCases();
  const witness = afterGoal.actual.answer;
  const alternatives = [afterGoal, bypass];
  const worlds = alternatives.map(({ actual, program }, id) => ({
    id,
    program,
    expected: actual.answer,
    local: valid(witness),
    required: actual.answer.holds,
    secondArgument: actual.matching,
  }));
  invariant.ok(worlds.every((x) => x.local));
  invariant.deepEqual(
    worlds.map((x) => x.required),
    [true, false]
  );
  invariant.ok(challenge.actual.conflictingHolds);
  return {
    worlds,
    permits: choices(worlds, {
      witness: () => witness,
      client: (x) => x.program,
    }),
  };
}
export function contexts(rows) {
  return {
    facts: facts(),
    formulas: substituted(rows["dpll-t"]),
    graphs: graphs(),
  };
}
