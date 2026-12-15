// Independent public-session controls. The first line reports measured outcomes.
// A forecast mismatch belongs in the output. Assertions check the setup.
import {
  strictEqual as eq,
  deepStrictEqual as equal,
  ok,
} from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "@lionlang/core";

const log = [];
const result = {};
const [q, a, b, h] = ["q", "a", "b", "h"].map((n) => [n, "?x"]);
const [claim, A, B] = [q, a, b].map(([n]) => [n, "z"]);
const qa = ["rule", q, a],
  qb = ["rule", q, b],
  qab = ["rule", q, a, b];
const quote = (value) => ["quote", value];
const rows = (db, goal = q) => db.evalSync(["find", "?x", goal]).sort();
const why = (db, goal = claim) => db.evalSync(["why", goal]);
const replay = (db, p, goal = claim) =>
  db.evalSync(["proof/valid?", quote(p), quote(goal)]);
function setup(rules, facts = [A, B]) {
  const db = createSession();
  db.evalSync([
    "begin",
    ...[q, a, b, h].map(([n]) => ["relation", n, ["id"]]),
    ["relation", "route", ["id", "via"]],
    ...rules,
    ["fact", ...facts],
  ]);
  return db;
}
function read(db) {
  equal(rows(db), ["z"]);
  const reason = why(db);
  const proof = db.evalSync(["proof/prove", claim]);
  eq(proof.proved, true);
  equal(proof.proof, reason);
  eq(replay(db, proof), true);
  eq(replay(db, proof, ["q", "y"]), false);
  return { db, reason, proof };
}
function compare(test, first, second) {
  const priorReplay = replay(second.db, first.proof);
  log.push({ test, before: first.reason, after: second.reason, priorReplay });
  return !same(first.reason, second.reason);
}

const first = read(setup([qa, qb]));
result.ruleOrderMatters = compare("rule order", first, read(setup([qb, qa])));
const renamed = ["rule", ["q", "?who"], ["a", "?who"]];
const one = read(setup([qa]));
result.renamingMatters = compare(
  "variable spelling",
  one,
  read(setup([renamed]))
);
const pair = read(setup([qab]));
result.premiseOrderMatters = compare(
  "premise order",
  pair,
  read(setup([["rule", q, b, a]]))
);
result.repetitionMatters = compare(
  "repeated premise",
  one,
  read(setup([["rule", q, a, a]]))
);

// One rule, two witnesses, no distinguishing column in the head.
const via = ["rule", q, ["route", "?x", "?via"]];
const routes = [
  ["route", "z", 2],
  ["route", "z", 1],
];
const hidden = read(setup([via], routes));
const reversed = read(setup([via], routes.toReversed()));
const winner = hidden.reason.because[0].fact;
equal(
  hidden.db.evalSync(["find", "?via", ["route", "z", "?via"]]).sort(),
  [1, 2]
);
ok(routes.some((r) => same(r, winner)));
result.factOrderMatters = compare("routes 2,1 versus 1,2", hidden, reversed);
hidden.db.evalSync(["retract", winner]);
const other = read(hidden.db);
equal(other.reason.rule, hidden.reason.rule);
result.hiddenValueMatters = compare("removed selected route", hidden, other);

// The second support is optional given the first. Check both deletion choices.
const unused = first.reason.because[0].fact[0] === "a" ? B : A;
first.db.evalSync(["retract", unused]);
compare("remove unselected support", first, read(first.db));

const request = {
  goal: ["not", claim],
  actions: [{ id: "removeA", cost: 1, edit: ["retract", A] }],
  preserve: [],
  budget: 32,
};
const verify = (db, plan) =>
  db.evalSync(["plan/verify?", quote(request), quote(plan)]);
function freshPlan(db) {
  const plan = db.evalSync(["plan/make-true", quote(request)]);
  eq(plan.status, "optimal");
  eq(plan.cost, 1);
  equal(
    plan.witness.steps.map((s) => s.action),
    request.actions
  );
  eq(verify(db, plan), true);
  return plan;
}
const original = read(setup([qab, qa]));
const plan = freshPlan(original.db);
const clone = read(setup([qab, qa]));
equal(original.reason, clone.reason);
const clonePlan = freshPlan(clone.db);
const blank = createSession();
result.portableAccepted = replay(blank, original.proof);
eq(replay(blank, original.proof, ["q", "y"]), false);
blank.evalSync(["relation", "q", ["id"]]);
equal(rows(blank), []);
result.declaredEmptyAccepted = replay(blank, original.proof);

original.db.evalSync(["retract", B]);
equal(rows(original.db, b), []);
const reduced = read(original.db);
result.redundantInputMatters = compare(
  "q <- a,b then q <- a, remove b",
  original,
  reduced
);
original.db.evalSync(["fact", B]);
equal(rows(original.db, b), ["z"]);
const restored = read(original.db);
compare("put b back", reduced, restored);
equal(restored.reason, original.reason);
const replacement = freshPlan(restored.db);
result.restoredProofAccepted = replay(restored.db, original.proof);
result.restoredPlanAccepted = verify(restored.db, plan);
result.otherPlanAccepted = verify(clone.db, plan);
log.push({
  test: "replay",
  claim,
  proof: original.proof,
  request,
  freshPlans: [plan, clonePlan, replacement].map((p) => ({
    cost: p.cost,
    edits: p.witness.steps.map((s) => s.action.edit),
    sameRevision: p.revision === plan.revision,
  })),
  blank: result.portableAccepted,
  declaredEmpty: result.declaredEmptyAccepted,
  restored: [result.restoredProofAccepted, result.restoredPlanAccepted],
  otherSession: [replay(clone.db, original.proof), result.otherPlanAccepted],
});

// Both candidates succeed. A back edge changes recursive membership while
// preserving the available q <- h <- b and q <- a derivations.
const qh = ["rule", q, h],
  hb = ["rule", h, b],
  hq = ["rule", h, q];
const nonrecursive = read(setup([qh, qa, hb]));
const recursive = read(setup([qh, qa, hb, hq]));
for (const { db, reason } of [nonrecursive, recursive]) {
  equal(rows(db, h), ["z"]);
  equal(rows(db, a), ["z"]);
  ok(same(reason.rule, qh) || same(reason.rule, qa));
}
compare("add h <- q", nonrecursive, recursive);
result.recursiveLevelMatters =
  same(nonrecursive.reason.rule, qh) && same(recursive.reason.rule, qa);
result.globalDepthWrong = same(nonrecursive.reason.rule, qh);

const seed = read(setup([qh, hb, hq], [B]));
equal(rows(seed.db, h), ["z"]);
seed.db.evalSync(["retract", B]);
equal(rows(seed.db, b), []);
const afterCycle = [rows(seed.db), rows(seed.db, h)];
result.lostSeedBreaksCycle = afterCycle.every((xs) => xs.length === 0);
log.push({
  test: "last cycle seed",
  rules: [qh, hb, hq],
  before: seed.reason,
  removed: B,
  afterCycle,
  priorReplay: replay(seed.db, seed.proof),
});
seed.db.evalSync(["fact", B]);
equal(read(seed.db).reason, seed.reason);

// A second rule cannot fire with b empty, even for the positive control z.
const simple = read(setup([qa], [A])),
  richer = read(setup([qa, qb], [A]));
equal(rows(richer.db, b), []);
equal(simple.reason, richer.reason);
const absent = ["q", "y"];
const failures = [simple, richer].map(({ db }) => why(db, absent));
for (const f of failures) {
  equal(f.absent, absent);
}
result.inactiveRuleChangesAbsence = !same(...failures);
log.push({
  test: "inactive rule",
  samePositive: simple.reason,
  absent,
  failures,
});

// The positive guard fixes the entire two-value universe. Exhaust all four
// blocker subsets. Compare the all-present body matches with their union.
const domain = ["y", "z"];
const guards = domain.map((x) => ["a", x]);
const negative = ["rule", q, a, ["not", b]];
const worlds = [[], ["y"], ["z"], domain].map((blocked) => {
  const db = setup([negative], [...guards, ...blocked.map((x) => ["b", x])]);
  equal(rows(db, a), domain);
  equal(rows(db, b), blocked);
  const body = rows(db, ["and", a, ["not", b]]);
  const actual = rows(db);
  equal(
    actual,
    domain.filter((x) => !blocked.includes(x))
  );
  equal(actual, body);
  return { blocked, body, actual };
});
const allPresent = worlds.at(-1).body;
const missing = [...new Set(worlds.flatMap((w) => w.actual))].filter(
  (x) => !allPresent.includes(x)
);
result.negativeGroundingFails = missing.length > 0;
log.push({ test: "all-present grounding", negative, domain, worlds, missing });

const spec = await Bun.file(new URL("controls.json", import.meta.url)).json();
equal(Object.keys(result).sort(), Object.keys(spec.predictions).sort());
const metrics = Object.fromEntries(
  Object.keys(spec.predictions).map((k) => [k, result[k]])
);
for (const record of [metrics, ...log]) {
  console.log(JSON.stringify(record));
}
