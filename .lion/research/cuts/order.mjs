// Post-discovery control. Swap two clauses for each intermediate goal.
// The question and the cheapest edit stay fixed. The explanation can grow.
import invariant from "node:assert/strict";
import { createSession } from "@lionlang/core";
import { explicit, inspect, recorded, subsets, tags } from "./oracle.mjs";

const ids = (n) => Array.from({ length: n + 1 }, (_, i) => i);
const fact = (i) => ["f", i];
const opt = (i) => ["opt", i];
const claim = ["ok", 1];
const quote = (v) => ["quote", v];
const valid = (proof) => ["proof/valid?", quote(proof), quote(claim)];

export function program(n, sharedFirst, removed = []) {
  invariant.ok(Number.isSafeInteger(n) && n > 0);
  invariant.equal(typeof sharedFirst, "boolean");
  const indices = ids(n);
  const cheap = indices.slice(1);
  const kept = indices.filter((i) => !removed.includes(i));
  invariant.equal(kept.length + removed.length, n + 1);
  return [
    "begin",
    ...["f", "opt", "ok"].map((name) => ["relation", name, ["id"]]),
    ...(kept.length ? [["fact", ...kept.map(fact)]] : []),
    ...cheap.flatMap((i) =>
      (sharedFirst ? [0, i] : [i, 0]).map((j) => ["rule", opt(i), fact(j)])
    ),
    ["rule", claim, fact(0), ...cheap.map(opt)],
    ["proof/prove", claim],
  ];
}

// A fresh session for each change. Public query, evidence and verification
// must all agree. Collect sensitivity separately from the adaptive calls.
function observe(n, sharedFirst, removed, prior) {
  const session = createSession();
  const proof = session.evalSync(program(n, sharedFirst, removed));
  const run = (p) => session.evalSync(p);
  const kept = ids(n).filter((i) => !removed.includes(i));
  const answer = kept.includes(0);
  invariant.deepEqual(
    run(["query", ["f", "?id"]]),
    kept.map((id) => ({ id }))
  );
  invariant.deepEqual(run(["query", claim]), answer ? [{}] : []);
  invariant.equal(proof.proved, answer);
  invariant.equal(run(valid(proof)), answer);
  let facts = null;
  if (proof.proved) {
    const leaves = run(["proof/facts", quote(proof.proof)]);
    invariant.deepEqual(leaves, proof.facts);
    invariant.deepEqual(leaves, (sharedFirst ? [0] : kept).map(fact));
    facts = leaves.map(([, i]) => i);
  }
  if (!prior) {
    return facts;
  }
  const oldValid = run(valid(prior));
  invariant.equal(oldValid, sharedFirst ? answer : removed.length === 0);
  const sensitivity = run(["proof/sensitivity", claim]);
  invariant.deepEqual(sensitivity, {
    holds: answer,
    critical: answer ? [fact(0)] : [],
    redundant: facts?.slice(1).map(fact) ?? [],
    minimalCuts: answer ? [[fact(0)]] : [],
    minCutSize: Number(answer),
    resilient: false,
  });
  return { removed, answer, facts, oldValid, sensitivity };
}

export function trial(n, sharedFirst) {
  // Even all n unit-price withdrawals together cost less than removing f(0).
  const prices = ids(n).map((i) => (i ? 1 : n + 1));
  const input = { prices, supports: [[0]] };
  // Search sees only prices and the live reader. The compact basis is used
  // afterwards to certify the results and independently check every world.
  const result = recorded(input, (gone) => observe(n, sharedFirst, gone));
  const prior = createSession().evalSync(program(n, sharedFirst));
  const worlds = subsets(n + 1).map((gone) =>
    observe(n, sharedFirst, gone, prior)
  );
  const expected = explicit(input);
  invariant.ok(inspect(input, result, expected));
  invariant.equal(result.price, n + 1);
  invariant.deepEqual(result.cuts, [[0]]);
  const losing = worlds.filter(
    (w) => w.answer && !(sharedFirst && w.removed.length)
  );
  const failures = result.log.slice(0, -1);
  invariant.deepEqual(
    tags(failures.map(([p]) => p)),
    tags(losing.map((w) => w.removed))
  );
  invariant.deepEqual(result.log.at(-1), [[0], null]);
  invariant.equal(result.log.length, sharedFirst ? 2 : 2 ** n + 1);
  return { input, worlds, result };
}

function summarize({ worlds, result }) {
  return {
    calls: result.log.length,
    learned: result.learned.length,
    initial: worlds[0],
    after: worlds.find((w) => w.removed.length === 1 && w.removed[0] === 1),
    oldValid: worlds.filter((w) => w.oldValid).length,
  };
}

export function orders() {
  const cases = [];
  let worlds = 0,
    calls = 0;
  for (let n = 1; n <= 6; ++n) {
    const a = trial(n, false);
    const b = trial(n, true);
    const { price, cuts } = a.result;
    invariant.equal(price, b.result.price);
    invariant.deepEqual(cuts, b.result.cuts);
    const answers = (t) =>
      t.worlds.map(({ removed, answer }) => [removed, answer]);
    invariant.deepEqual(answers(a), answers(b));
    const local = summarize(a);
    const shared = summarize(b);
    cases.push({ n, price, cuts, subsets: a.worlds.length, local, shared });
    worlds += a.worlds.length + b.worlds.length;
    calls += local.calls + shared.calls;
  }
  return { cases, worlds, calls };
}

if (import.meta.main) {
  console.log(JSON.stringify(orders()));
}
