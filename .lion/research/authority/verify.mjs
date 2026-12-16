import invariant from "node:assert/strict";
import { audit } from "./audit.mjs";
import { contexts } from "./contexts.mjs";
import { inspect, inventory, samples, survey, valid } from "./routes.mjs";

const rows = samples();
invariant.deepEqual(rows, JSON.parse(JSON.stringify(rows)));
const keys = inventory();
const answers = survey(rows);
const yes = (field) => keys.filter((k) => answers[k][field]);
const accepted = keys.filter((k) => k !== "finite-exhaustion");
invariant.equal(keys.length, 27);
for (const k of ["direct", "wrapper", "array"]) {
  invariant.deepEqual(yes(k), accepted);
}
for (const k of [
  "damage",
  "wrong",
  "mixed",
  "grouped",
  "vacuous",
  "innerVacuous",
  "outerVacuous",
  "ambiguous",
  "unknown",
]) {
  invariant.deepEqual(yes(k), []);
}
for (const k of ["claim", "nested"]) {
  invariant.deepEqual(yes(k), ["calm", "dpll-t", "induction", "optimize"]);
}
invariant.equal(yes("negative").length, 17);
const { parent, badParent, claim, wrong } = rows["finite-exhaustion"];
const inner = inspect(parent, badParent, claim, wrong);
invariant.ok(inner.direct && !inner.damage && inner.claim && !inner.wrong);
for (const k of ["law-bundle", "lemma"]) {
  const { rejected } = rows[k];
  invariant.equal(rejected.proved, true);
  invariant.equal(valid(rejected), false);
}
const { diagnostic } = rows["symbolic-liveness"];
invariant.deepEqual(
  [
    diagnostic.answer.satisfiable,
    diagnostic.originalClaim,
    diagnostic.originalOnNewClaim,
    diagnostic.changedOnNewClaim,
    diagnostic.changedOnOldClaim,
    diagnostic.changedInParent,
  ],
  [true, true, false, true, false, true]
);
const { graphs, formulas, facts } = contexts(rows);
invariant.deepEqual(facts.permits, {
  none: [],
  target: [],
  current: [],
  "current+target": [0],
});
invariant.deepEqual(graphs.permits, {
  none: [],
  witness: [],
  client: [0],
  "witness+client": [0],
});
invariant.deepEqual(formulas.permits, {
  none: [],
  valid: [],
  formula: [0],
  "valid+formula": [0],
});
invariant.ok(
  formulas.zero && formulas.worlds.some((x) => x.local && !x.required)
);
const { first, after, restored, unrelated, portable, portableGroup } =
  facts.result;
invariant.deepEqual(first, restored);
invariant.deepEqual(
  Object.keys(after).filter((k) => after[k]),
  ["other"]
);
invariant.deepEqual(unrelated, {
  ...first,
  cases: false,
  group: false,
  other: false,
});
invariant.ok(portable && portableGroup);
const metrics = {
  kinds: keys.length,
  accepted: yes("direct").length >= 24,
  reject: !answers["finite-exhaustion"].direct,
  vacuous: accepted.every((k) => !answers[k].vacuous),
  unbound: answers.trivial.direct && !answers.trivial.claim,
  wrapped: first.wrapped && !after.wrapped,
  array: first.array && !after.array,
  graph: graphs.worlds.some((x) => x.local && !x.required),
};
console.log(
  JSON.stringify({
    metrics,
    proof: audit(),
    rows,
    answers,
    inner,
    graphs,
    formulas,
    facts,
  })
);
