/** Exhaustive reference over all single-use action orders, checking every
 * intermediate state even after the abstract goal is reached. No Lion calls
 * in the reference enumerator or predicate. */
import { strict as ensure } from "node:assert/strict";
import {
  approveRealization,
  createSession,
  type MakeTrueProblem,
  type Requirement,
  realizeChange,
  verifyRealization,
} from "@lionlang/core";

let total = 0,
  rejected = 0,
  skipped = 0,
  impossible = 0,
  optimal = 0;
let seed = 122_923;
const rnd = () => {
  seed = (Math.imul(1_664_525, seed) + 1_013_904_223) >>> 0;
  return seed;
};
for (let table = 0; table < 96; table++) {
  const n = (table % 3) + 3;
  const prices = Array.from({ length: n }, () => 1 + ((rnd() >>> 8) % 4));
  const actions = prices.map((cost, i) => ({
    cost,
    id: String(i),
    edit: ["fact", ["assigned", i]] as const,
  }));
  const p: MakeTrueProblem = {
    revision: `r${table}`,
    program: ["begin", ["relation", "assigned", ["k"]]],
    preserve: [
      {
        atom: ["and", ["assigned", 0], ["not", ["assigned", 1]]],
        holds: false,
      },
    ],
    actions,
    budget: 2048,
    goal: ["or", ["assigned", 0], ["assigned", 2]],
    observe: actions.map((a) => a.edit[1]),
  };
  const truth = table < 16 ? table : (rnd() >>> 3) % 256;
  const rules: Requirement[] = [
    {
      name: "contract",
      version: String(truth),
      inspect: (r) => {
        let key = Number(r(0));
        if (r(2)) {
          key += 2 + 4 * Number(r(1));
        }
        return {
          verdict: truth & (1 << key) ? "pass" : "fail",
          evidence: { key },
        };
      },
    },
  ];
  let best = Number.POSITIVE_INFINITY,
    ways = 0;
  const valid = (m: number) =>
    Boolean(truth & (1 << ((m & 1) + ((m & 4) === 0 ? 0 : 2 + 2 * (m & 2)))));
  function visit(mask: number, cost: number) {
    if ((mask & 3) === 1) {
      return;
    }
    total++;
    if (mask & 5 && valid(mask)) {
      best = Math.min(best, cost);
      ways++;
    }
    prices.forEach((price, i) => {
      if (!(mask & (1 << i))) {
        visit(mask | (1 << i), cost + price);
      }
    });
  }
  visit(0, 0);
  const q = await realizeChange(p, rules);
  ensure.equal(q.status, ways ? "optimal" : "impossible");
  ensure.equal(q.cost, ways ? best : null);
  ensure(await verifyRealization(p, rules, q));
  rejected += q.refinement.previous.length;
  for (const round of q.refinement.previous) {
    const trace = round.checks.at(-1);
    ensure(trace);
    let excluded = 0;
    for (let m = 0; m < 1 << n; m++) {
      if (trace.reads.every(([i, b]) => Boolean(m & (1 << i)) === b)) {
        ensure(!valid(m));
        excluded++;
      }
    }
    skipped += excluded;
  }
  if (ways) {
    optimal++;
    const db = createSession();
    db.evalSync(await approveRealization(p, rules, q, q.digest));
    const bits = actions.reduce(
      (m, a, i) =>
        m +
        (Number((db.evalSync(["query", a.edit[1]]) as unknown[]).length > 0) <<
          i),
      0
    );
    ensure(valid(bits) && bits & 5);
  } else {
    impossible++;
  }
}
ensure(optimal && impossible && skipped > rejected);
console.log({
  worlds: 96,
  total,
  optimal,
  impossible,
  rejected,
  matchingFinalAssignmentsAcrossRounds: skipped,
});
