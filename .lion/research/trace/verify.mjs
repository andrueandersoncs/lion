import invariant from "node:assert/strict";
import { proof } from "./audit.mjs";
import { exhaustive } from "./compare.mjs";
import { cost } from "./cost.mjs";
import { live } from "./live.mjs";
import { publicLimits } from "./public.mjs";

import { disagreement } from "./world.mjs";

const cases = exhaustive(),
  disagreementCase = await disagreement(),
  installed = await live(),
  api = await publicLimits(),
  sizes = cost(),
  law = proof();
const has = (name) => law.proof.some((x) => x.includes(`.${name}'`));
invariant.deepEqual(cases.different, {
  equality: 240,
  budget: 102,
  order: 1296,
});
invariant.equal(cases.asks, 7197);
invariant.equal(cases.completions, 4125);
invariant.deepEqual(installed.states, {
  optimal: 23,
  incomplete: 25,
  impossible: 1,
});
invariant.deepEqual(installed.witnesses[0].path, installed.witnesses[1].path);
invariant.equal(installed.witnesses[0].record, 1);
invariant.equal(installed.witnesses[1].record, null);
invariant.ok(api.values);
invariant.deepEqual(
  Object.values(api.calls).map((c) => c.steps),
  [
    [240, 240, 285],
    [160, 160, 205],
    [268, 268, 313],
  ]
);
const metrics = {
  law:
    [
      "continuation",
      "stack",
      "checked",
      "complete",
      "coverage",
      "cutExactly",
      "Controls.tampered",
    ].every(has) && law.rejected >= 10,
  expression: cases.expression === 1074,
  all: cases.tested === 5832 && cases.cut === 1707,
  mutations: Object.values(cases.different).every((x) => x > 0),
  interrupted:
    cases.incumbent === 63 &&
    installed.witnesses[1].status === "incomplete" &&
    installed.witnesses[0].status === "optimal",
  coverage:
    cases.required === 4952 &&
    installed.omissions.length === 5 &&
    has("coverage"),
  attacks: installed.attacks === 327,
  threshold: api.threshold,
  repeat: api.repeat,
  growth: sizes.candidate.nodes > sizes.original.nodes,
  parity: false,
};
console.log(
  JSON.stringify({
    metrics,
    cases,
    installed,
    api,
    sizes,
    law,
    disagreementCase,
  })
);
