// From the repository root, run bun .lion/proofs/permission/compare.mjs
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { evalLionSync, safeStdlib } from "@lionlang/core";
import { runIncomplete } from "@lionlang/core/effect";
import { run, watch } from "@lionlang/core/evaluation";
import { LogicDatabase } from "@lionlang/core/logic";
import { Effect } from "effect";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const freeze = JSON.parse(read("freeze.json"));
for (const name of ["programs", "protocol"]) {
  strictEqual(
    createHash("sha256")
      .update(read(`${name}.json`))
      .digest("hex"),
    freeze[name]
  );
}
const programs = JSON.parse(read("programs.json"));
const alternatives = ["direct", "library"];
const names = ["group", "A", "B", "C"];
const states = Array.from({ length: 16 }, (_, i) => i);
const subset = (mask) => names.filter((_, i) => mask & (1 << i));
const access = (mask) => Boolean(mask & 8 || (mask & 1 && mask & 6));
const atom = (name) => ["source", "user", name];
const claim = ["can_access", "user"];
const query = ["find", "?user", ["can_access", "?user"]];
const request = {
  goal: ["not", claim],
  actions: names.map((id) => ({ id, cost: 1, edit: ["retract", atom(id)] })),
  preserve: [],
  budget: 128,
};
const quote = (x) => ["quote", x];
const bind = (values) =>
  Object.entries(values).map(([name, value]) => ["define", name, quote(value)]);
const live = () => {
  const database = new LogicDatabase();
  return {
    database,
    ask: (expression) =>
      Effect.runSync(run(expression, safeStdlib, { database })),
  };
};
const start = (mask) => {
  const { database, ask } = live();
  ask([
    "begin",
    ["relation", "source", ["id", "name"]],
    ["relation", "can_access", ["id"]],
    ...[["group", "A"], ["group", "B"], ["C"]].map((parts) => [
      "rule",
      ["can_access", "?u"],
      ...parts.map((key) => ["source", "?u", key]),
    ]),
    ...subset(mask).map((name) => ["fact", atom(name)]),
  ]);
  const changes = [];
  const watcher = Effect.runSync(
    watch(query, safeStdlib, database, (x) => changes.push(x))
  );
  return { ask, changes, watcher };
};
const actions = (plan) =>
  plan.witness.steps.map((step) => step.action.id).sort();
function fresh(ask, mask) {
  const rows = ask(query);
  deepStrictEqual(rows, access(mask) ? ["user"] : []);
  const proof = ask(["proof/prove", claim]);
  strictEqual(proof.proved, access(mask));
  const plan = ask(["plan/make-true", quote(request)]);
  strictEqual(plan.status, "optimal");
  strictEqual(ask(["plan/verify?", quote(request), quote(plan)]), true);
  const cost = Math.min(
    ...states
      .filter((edit) => !access(mask & ~edit))
      .map((edit) => subset(edit).length)
  );
  const steps = actions(plan);
  strictEqual(plan.cost, cost);
  strictEqual(steps.length, cost);
  ok(
    states.some(
      (edit) =>
        isDeepStrictEqual(subset(edit).sort(), steps) && !access(mask & ~edit)
    )
  );
  return { rows, proof, plan };
}
function assess(ask, old, program, problem = request) {
  const args = {
    savedRows: old.rows,
    hadProof: old.proof.proved,
    savedProof: old.proof,
    savedPlan: old.plan,
    problem,
  };
  return ask([
    "begin",
    ...bind(args),
    ...programs.questions,
    ...program.definitions,
    program.reuse,
  ]);
}
const records = [];
function compare(ask, old, now, from, to, mode, bit = 0) {
  // Ground proof terms in this grammar contain no solver variables or alpha-renaming.
  const expected = {
    rows: access(from) === access(to),
    proof:
      access(from) &&
      access(to) &&
      isDeepStrictEqual(old.proof.proof, now.proof.proof),
    plan: mode === "untouched",
  };
  const actual = Object.fromEntries(
    alternatives.map((key) => [key, assess(ask, old, programs[key])])
  );
  records.push({
    mode,
    bit,
    from,
    to,
    expected,
    actual,
    editsEqual: isDeepStrictEqual(actions(old.plan), actions(now.plan)),
    oldEdits: actions(old.plan),
    newEdits: actions(now.plan),
  });
}
function trace(initial, bits, roundTrip) {
  const { ask, changes, watcher } = start(initial);
  let mask = initial;
  let old = fresh(ask, mask);
  if (bits.length === 0) {
    compare(ask, old, old, mask, mask, "untouched");
  }
  for (const bit of bits) {
    const before = mask;
    mask ^= bit;
    const count = changes.length;
    ask([mask & bit ? "fact" : "retract", atom(subset(bit)[0])]);
    const now = fresh(ask, mask);
    const same = access(mask) === access(before);
    strictEqual(changes.length - count, same ? 0 : 1);
    if (!same) {
      deepStrictEqual(changes.at(-1).added, now.rows);
      deepStrictEqual(changes.at(-1).removed, access(before) ? ["user"] : []);
    }
    const mode = roundTrip
      ? mask === initial
        ? "restored"
        : "toggle"
      : "sequence";
    compare(ask, old, now, roundTrip ? initial : before, mask, mode, bit);
    if (!roundTrip) {
      old = now;
    }
  }
  watcher.stop();
}
trace(15, [1, 8], false);
for (const mask of states) {
  trace(mask, [], false);
  for (const bit of [1, 2, 4, 8]) {
    trace(mask, [bit, bit], true);
  }
}
const { ask, watcher } = start(15);
const limited = { ...request, budget: 1 };
const cutoff = ask(["plan/make-true", quote(limited)]);
strictEqual(cutoff.status, "incomplete");
strictEqual(ask(["plan/verify?", quote(limited), quote(cutoff)]), true);
const sample = { ...fresh(ask, 15), plan: cutoff };
for (const key of alternatives) {
  strictEqual(assess(ask, sample, programs[key], limited).plan, false);
}
watcher.stop();
const readIds = ["find", "?id", ["member", "?id"]];
const prove = (xs) => ["proof/prove", ["=", ["array/length", xs], 1]];
const partial = [];
for (const input of [["func/hole", "unknown"], "a", "b"]) {
  const expr = [
    "begin",
    ["relation", "member", ["id"]],
    ["fact", ["member", "b"], ["member", input]],
    ["define", "ids", readIds],
    { named: prove("ids"), inline: prove(readIds) },
  ];
  const result = Effect.runSync(runIncomplete(expr, safeStdlib));
  const value = result.partialResult;
  const args = { complete: result.complete, proved: value.named.proved };
  const admitted = alternatives.map((key) => {
    const p = programs[key];
    return evalLionSync(["begin", ...bind(args), ...p.definitions, p.admit]);
  });
  partial.push({ ...args, inline: value.inline.proved, admitted });
}
deepStrictEqual(
  partial.map((x) => [x.complete, x.proved, x.inline]),
  [
    [false, true, false],
    [true, false, false],
    [true, true, true],
  ]
);
const count = (predicate) => records.filter(predicate).length;
const scores = {};
for (const key of alternatives) {
  const wrong = (property) =>
    count((r) => r.expected[property] !== r.actual[key][property]);
  scores[key] = {
    wrongRows: wrong("rows"),
    wrongProof: wrong("proof"),
    wrongPlan: wrong("plan"),
    extraNotice: count((r) => r.expected.rows && !r.actual[key].rows),
    missedRemoval: count(
      (r) => access(r.from) && !access(r.to) && r.actual[key].rows
    ),
    partialErrors: partial.filter(
      (x, i) => x.admitted[alternatives.indexOf(key)] !== (i === 2)
    ).length,
  };
}
const metrics = {
  assessments: records.length,
  unchanged: count((r) => r.mode === "untouched"),
  toggles: count((r) => r.mode === "toggle"),
  restored: count((r) => r.mode === "restored"),
  removals: count(
    (r) => r.mode === "toggle" && access(r.from) && !access(r.to)
  ),
  proofChecks: count((r) => access(r.from)),
  changedProofSameRow: count(
    (r) =>
      r.mode === "toggle" &&
      access(r.from) &&
      r.expected.rows &&
      !r.expected.proof
  ),
  changedPlanSameRow: count(
    (r) => r.mode === "toggle" && r.expected.rows && !r.expected.plan
  ),
  sameEditsStalePlan: count(
    (r) => r.mode === "toggle" && r.editsEqual && !r.expected.plan
  ),
  restoredProofAndEditsStalePlan: count(
    (r) =>
      r.mode === "restored" &&
      r.expected.proof &&
      r.editsEqual &&
      !r.expected.plan
  ),
  retainedProof: count((r) => r.mode === "toggle" && r.expected.proof),
  verifiedIncompleteRejected: true,
};
// Counterfactual policies scored on the same inputs. The native callbacks
// were checked separately, on consecutive commits, in trace().
const defeats = {
  trustRowsForProof: metrics.changedProofSameRow,
  trustRowsForPlan: metrics.changedPlanSameRow,
  compareEditsOnly: metrics.sameEditsStalePlan,
  notifyEveryToggle: metrics.changedPlanSameRow,
  rejectAllPlans: metrics.unchanged,
  acceptVerifiedCutoff: Number(cutoff.status === "incomplete"),
  trustNestedProof: partial.filter((x) => x.proved && !x.complete).length,
};
for (const n of Object.values(defeats)) {
  ok(n > 0);
}
for (const result of Object.values(scores)) {
  deepStrictEqual(Object.values(result), [0, 0, 0, 0, 0, 0]);
}
deepStrictEqual(
  [metrics.toggles, metrics.unchanged, metrics.restored, metrics.assessments],
  [64, 16, 64, 146]
);
ok(metrics.restoredProofAndEditsStalePlan > 0);
strictEqual(
  new Set(records.map((r) => JSON.stringify([r.mode, r.from, r.bit]))).size,
  146
);
const conclusion =
  "Both programs had 0 errors on all six checks. The shared function removed 0 conditions and caught 0 additional errors.";
const outcome = {
  conclusion,
  metrics,
  defeats,
  request: "01a27685-85df-7870-a595-8cdb96bf9ead",

  scores,
  partial,
  sequence: records.slice(0, 2),
  witness: records.find(
    (r) =>
      r.mode === "restored" &&
      r.expected.proof &&
      r.editsEqual &&
      r.oldEdits.length > 0
  ),
  traceHash: createHash("sha256").update(JSON.stringify(records)).digest("hex"),
};
console.log(JSON.stringify(outcome));
for (const row of records) {
  console.log(JSON.stringify(row));
}
