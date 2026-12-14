// Run from the repository root. No live intent writes. The only answer here
// is a synthetic test of the consequences of selecting role inheritance.
import {
  deepStrictEqual,
  strictEqual as equal,
  notStrictEqual,
  ok,
  rejects,
  throws,
} from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  approveChange,
  createSession,
  makeTrue,
  verifyChange,
} from "../../../packages/core/dist/index.mjs";
import {
  answerIntent,
  discoverIntent,
  openIntentDatabase,
} from "../../../packages/factory/dist/index.mjs";
import base from "../../../packages/factory/src/lion/deployment.json";

const path = "factory/intent/intent-db.json";
const hash = () =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
const before = hash();
const domain = "deployment";
const future = ["future_permission", "contractor", "deploy"];
const inherit = ["inherits", "contractor", "release"];
const direct = ["grants", "contractor", "deploy"];
const program = [
  ...base.program,
  ["fact", ["member", "bo", "contractor"]],
  ["relation", "future_permission", ["role", "action"]],
  [
    "rule",
    future,
    [
      "assuming",
      ["fact", ["member", "new-hire", "contractor"]],
      ["can", "new-hire", "deploy"],
    ],
  ],
];
const [lift, individual, remove] = base.actions;
const roles = {
  inherit: { id: "Inherit release", cost: 1, edit: ["fact", inherit] },
  direct: { id: "Direct grant", cost: 1, edit: ["fact", direct] },
  individual,
};
const permutations = (a) =>
  a.length === 0
    ? [[]]
    : a.flatMap((v, i) =>
        permutations(a.filter((_, j) => i !== j)).map((r) => [v, ...r])
      );
const prefixBound = (n) => (n === 0 ? 1 : 1 + n * prefixBound(n - 1));
const problemFor = (order) => ({
  ...base,
  budget: prefixBound(base.actions.length + 2),
  revision: "intent-trial-deployment-v1",
  program,
  actions: [lift, ...order.map((k) => roles[k]), remove],
  observe: [future, inherit, base.goal],
});
const verify = ({ problem, proposal }) => {
  ok(verifyChange(problem, proposal));
  equal(proposal.status, "optimal");
  equal(proposal.cost, 2);
  const db = createSession();
  db.evalSync(approveChange(problem, proposal, proposal.digest));
  const test = (a) => db.evalSync(["query", a]).length > 0;
  ok(test(base.goal));
  ok(!test(["can", "bo", "publish"]));
  ok(!test(["member", "new-hire", "?_"]));
  const later =
    db.evalSync([
      "assuming",
      ["fact", ["member", "mira", "contractor"]],
      ["query", ["can", "mira", "deploy"]],
    ]).length > 0;
  equal(later, test(future));
  const observed = [later, test(inherit), true];
  deepStrictEqual(proposal.witness.steps.at(-1).observed, observed);
  return {
    visits: proposal.visits.length,
    actions: proposal.witness.steps.map((s) => s.action.id),
    cost: proposal.cost,
    observed,
    digest: proposal.digest,
  };
};
const choose = async (db, p) => {
  const r = await discoverIntent(db, domain, p);
  equal(r.status, "question");
  return {
    id: r.question.id,
    question: r.question.atom,
    first: verify(r.first),
    alternative: verify(r.alternative),
  };
};
const live = await openIntentDatabase(path);
const rev = live.database.revision;
const rows = [];
for (const order of permutations(Object.keys(roles))) {
  const p = problemFor(order);
  const actual = await choose(live, p);
  const only = await discoverIntent(live, domain, { ...p, observe: [future] });
  equal(only.status, "question");
  deepStrictEqual(only.question.atom, future);
  for (const { problem, proposal } of [only.first, only.alternative]) {
    ok(verifyChange(problem, proposal));
    equal(proposal.cost, 2);
  }
  // Test the higher-priority difference on the original problem, leaving the
  // action order, protection, observation vector and prefix budget untouched.
  const target = actual.first.observed[0] ? ["not", future] : future;
  const opposite = { ...p, goal: ["and", p.goal, target] };
  const high = verify({ problem: opposite, proposal: makeTrue(opposite) });
  ok(actual.first.observed[0] !== high.observed[0]);
  const sameOrder =
    actual.first.actions.join() ===
    only.first.proposal.witness.steps.map((s) => s.action.id).join();
  ok(sameOrder);
  rows.push({ order, actual, high, only: only.question.atom });
}
const broadFirst = rows.filter(
  (r) => r.actual.question[0] === future[0]
).length;
const singleOutcome = rows.filter((r) => r.only[0] === future[0]).length;
const problem = problemFor(rows[0].order);
const sandbox = await openIntentDatabase(path);
const repeated = await choose(sandbox, problem);
deepStrictEqual(repeated, rows[0].actual);
deepStrictEqual(repeated.question, inherit);
const sample = {
  id: repeated.id,
  holds: true,
  locator: "synthetic control",
  excerpt: "Inherit release in this simulation only.",
  session: {
    sessionId: "simulation",
    sourceTool: "factory",
    sourcePath: "priority.mjs",
    startedAt: "2026-12-13T00:00:00Z",
    cwd: ".",
    gitBranch: "simulation",
  },
};
const record = await answerIntent(sandbox, domain, problem, sample);
const limited = await discoverIntent(sandbox, domain, {
  ...problem,
  budget: base.budget,
});
console.log(
  JSON.stringify({
    limited: [
      limited.status,
      limited.first.proposal.status,
      limited.alternative?.proposal.status,
      limited.alternative?.proposal.visits.length,
    ],
    budget: base.budget,
    complete: problem.budget,
  })
);
equal(limited.status, "incomplete");
equal(limited.first.proposal.status, "optimal");
equal(limited.alternative.proposal.visits.length, base.budget);
const after = await discoverIntent(sandbox, domain, problem);
equal(after.status, "settled");
const result = verify(after.first);
const implicit = after.status === "settled" && result.observed[0];
// Try treating an acquired property as if it had been invariant from the start.
throws(
  () =>
    makeTrue({
      ...problem,
      preserve: [...problem.preserve, { atom: inherit, holds: true }],
    }),
  /Initial conditions failed/
);
const temp = mkdtempSync(join(tmpdir(), "intent-trial-"));
const snapshot = join(temp, "test.json");
sandbox.saveToFile(snapshot);
const fresh = await openIntentDatabase(snapshot);
rmSync(temp, { recursive: true, force: true });
const rerun = await discoverIntent(fresh, domain, {
  ...problem,
  revision: "other",
  observe: [future],
});
equal(rerun.status, "settled");
ok(verifyChange(rerun.first.problem, rerun.first.proposal));
ok(!verifyChange(rerun.first.problem, after.first.proposal));
const elsewhere = await discoverIntent(fresh, "another-domain", problem);
equal(elsewhere.status, "question");
await fresh.disableIntent(record);
const revived = await choose(fresh, problem);
notStrictEqual(revived.id, repeated.id);

await rejects(answerIntent(fresh, domain, problem, sample), /Stale/);
const newId = await answerIntent(fresh, domain, problem, {
  ...sample,
  id: revived.id,
});
notStrictEqual(newId, record);
equal((await discoverIntent(fresh, domain, problem)).status, "settled");
const agreed = await discoverIntent(live, domain, {
  ...problem,
  observe: [base.goal],
});
equal(agreed.status, "settled");
const exhausted = await discoverIntent(live, domain, { ...problem, budget: 0 });
equal(exhausted.status, "incomplete");
const dearer = await discoverIntent(live, domain, {
  ...problem,
  actions: problem.actions.map((a) =>
    a === individual ? { ...a, cost: a.cost + 1 } : a
  ),
});
equal(dearer.status, "question");
deepStrictEqual(dearer.question.atom, inherit);
const expensive = await discoverIntent(live, domain, {
  ...dearer.first.problem,
  observe: [future],
});
equal(expensive.status, "settled");
equal(expensive.alternative.proposal.cost, 3);
equal(live.database.revision, rev);
equal(before, hash());
const report = {
  firstPairPrefixes: rows.map(
    (r) => r.actual.first.visits + r.actual.alternative.visits
  ),
  priorityPrefixes: rows.map((r) => r.actual.first.visits + r.high.visits),
  reload: rerun.status,
  elsewhere: elsewhere.status,
  preserveRejected: true,
  disabledReplayRejected: true,
  uniqueReanswer: newId !== record,
  orders: rows.length,
  broadFirst,
  singleOutcome,
  implicit,
  after: after.status,
  control: agreed.status,
  zero: exhausted.status,
  expensive: expensive.status,
  dbUnchanged: before === hash(),
};
console.log(JSON.stringify(report));
console.log(JSON.stringify({ rows, simulated: { record, result } }));
// Use the measured outcomes as the input to discovery about D006 itself.
// Cost is one policy choice, not an estimate of CPU or engineering time.
const priorityAtom = ["always_first", "future_permission"];
const meta = {
  revision: createHash("sha256").update(JSON.stringify(rows)).digest("hex"),
  program: [
    "begin",
    ["relation", "choose", ["name"]],
    ["relation", "ok_order", ["number"]],
    ["relation", "miss", ["number"]],
    ["relation", "always_first", ["case"]],
    ["relation", "covered", ["number"]],
    ["relation", "measured", ["policy", "number", "broadFirst"]],
    [
      "fact",
      ...rows.flatMap((r, i) => [
        ["ok_order", i],
        ["measured", "first-pair", i, r.actual.question[0] === future[0]],
        ["measured", "prioritize-all", i, r.only[0] === future[0]],
      ]),
    ],
    [
      "rule",
      ["covered", "?i"],
      ["choose", "?choice"],
      ["measured", "?choice", "?i", "?_"],
    ],
    [
      "rule",
      ["miss", "?i"],
      ["choose", "?choice"],
      ["measured", "?choice", "?i", false],
    ],
    ["rule", priorityAtom, ["choose", "?_"], ["not", ["miss", "?_"]]],
  ],
  goal: ["forall", ["?i"], ["implies", ["ok_order", "?i"], ["covered", "?i"]]],
  preserve: [],
  observe: [priorityAtom],
  budget: 5,
  actions: ["first-pair", "prioritize-all"].map((id) => ({
    id,
    cost: 1,
    edit: ["fact", ["choose", id]],
  })),
};
const comparison = await discoverIntent(
  live,
  "intent-discovery/priority",
  meta
);
equal(comparison.status, "question");
for (const { problem: p, proposal } of [
  comparison.first,
  comparison.alternative,
]) {
  ok(verifyChange(p, proposal));
  equal(proposal.cost, 1);
}
console.log(
  JSON.stringify({
    policy: comparison.question,
    plans: [comparison.first, comparison.alternative].map((p) => ({
      name: p.proposal.witness.steps[0].action.id,
      cost: p.proposal.cost,
      digest: p.proposal.digest,
    })),
  })
);
