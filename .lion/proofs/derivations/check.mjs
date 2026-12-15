// From the root run bun .lion/proofs/derivations/check.mjs.
// The oracle shares no recorded winners or bindings with the decoder.
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "@lionlang/core";
import { known } from "../interpretations/cases.mjs";
import { ground } from "../interpretations/interpret.mjs";
import { capture, key, present, program } from "./capture.mjs";
import { decode } from "./derive.mjs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const previous = read("../interpretations/transcript.jsonl")
  .trim()
  .split("\n")
  .map(JSON.parse)
  .slice(3);
const scenarios = [
  ...known,
  JSON.parse(read("../interpretations/sealed.json")),
];
const numbers = (n) => Array.from({ length: n }, (_, i) => i);
const sorted = (rows) => rows.map(key).sort();
const quote = (x) => ["quote", x];
const valid = (proof, atom) => ["proof/valid?", quote(proof), quote(atom)];
const selected = (s) => new Set(s.selected.filter((i) => i !== null && i >= 0));
function membership({ declarations }) {
  const query = Object.fromEntries(
    declarations.map(([, name, cols], i) => [
      i,
      ["query", [name, ...cols.map((_, j) => `?arg${j}`)]],
    ])
  );
  const interpret = (rows) =>
    sorted(
      declarations.flatMap(([, name, cols], i) =>
        rows[i].map((r) => [name, ...cols.map((_, j) => r[`arg${j}`])])
      )
    );
  return { query, interpret };
}
function compareInventory(input, m, direct) {
  const g = ground(input);
  strictEqual(g.status, "complete");
  const physical = g.reasons.flatMap((reasons, j) =>
    reasons.map((body) => [g.atoms[j], ...body.map((k) => g.atoms[k])])
  );
  deepStrictEqual(sorted(g.atoms), sorted(m.atoms));
  deepStrictEqual(sorted(physical), sorted(direct));
  deepStrictEqual(
    sorted(
      m.apps.map((a) => [m.atoms[a.head], ...a.body.map((i) => m.atoms[i])])
    ),
    sorted(direct)
  );
  const prior = previous.filter(
    (r) => r.name === input.name && r.variant === input.variant
  );
  strictEqual(prior.length, 1);
  deepStrictEqual(
    sorted(prior[0].evidence.map((e) => e.atom)),
    sorted(m.atoms)
  );
  strictEqual(prior[0].grounded, m.apps.length);
  return prior[0];
}
function oracle(input, m, state, mask, totals) {
  const db = createSession();
  const { query, interpret } = membership(input);
  const rows = interpret(db.evalSync([...program(input, mask), query]));
  const claims = m.atoms.flatMap((a, i) => (rows.includes(key(a)) ? [i] : []));
  const readings = db.evalSync(
    Object.fromEntries(
      claims.map((i) => [
        i,
        { why: ["why", m.atoms[i]], certificate: ["proof/prove", m.atoms[i]] },
      ])
    )
  );
  const tests = {};
  const why = m.atoms.map((_, i) => readings[i]?.why ?? null);
  for (const i of claims) {
    const { certificate } = readings[i];
    ok(certificate.proved && !certificate.vacuous);
    deepStrictEqual(certificate.proof, state.why[i]);
    tests[i] = valid(state.why[i], m.atoms[i]);
  }
  const checked = db.evalSync(tests);
  for (const i of claims) {
    strictEqual(checked[i], true);
  }
  deepStrictEqual(rows, sorted(m.atoms.filter((_, i) => state.why[i])));
  deepStrictEqual(why, state.why);
  totals.positive += claims.length;
  totals.rows += m.atoms.length;
  return { rows, why, readings };
}
function inspectLive({ db, m, target, checks, edit, base, totals, restoring }) {
  const tests = {};
  for (const k of Object.keys(base.readings)) {
    const i = Number(k);
    if (m.derived.has(i)) {
      tests[k] = valid(base.readings[k].certificate, m.atoms[i]);
    }
  }
  const lookup = Object.fromEntries(
    target.why.flatMap((e, i) => (e ? [[i, ["why", m.atoms[i]]]] : []))
  );
  const current = db.evalSync([
    "begin",
    edit,
    { rows: checks.query, why: lookup, replay: tests },
  ]);
  deepStrictEqual(checks.interpret(current.rows), target.rows);
  for (const i of Object.keys(lookup)) {
    deepStrictEqual(current.why[i], target.why[i]);
  }
  for (const i of Object.keys(tests)) {
    const expected = same(base.why[i], target.why[i]);
    strictEqual(current.replay[i], expected);
    if (restoring) {
      totals.restored++;
    } else if (expected) {
      totals.valid++;
    } else if (target.why[i]) {
      totals.switched++;
    } else {
      totals.lost++;
    }
  }
  if (!restoring) {
    totals.directedEdits++;
  }
  return current;
}
function compareEdits(input, m, states, truth, totals) {
  const checks = membership(input);
  let example = null;
  const perGoal = new Map();
  for (const [mask, base] of truth.entries()) {
    const db = createSession();
    deepStrictEqual(
      checks.interpret(db.evalSync([...program(input, mask), checks.query])),
      base.rows
    );
    for (const [i, fact] of input.optional.entries()) {
      const next = mask ^ (2 ** i),
        target = truth[next],
        drop = present(mask, i);
      const move = (restoring) =>
        inspectLive({
          db,
          m,
          target: restoring ? base : target,
          checks,
          edit: [drop === restoring ? "fact" : "retract", fact],
          base,
          totals,
          restoring,
        });
      const changed = move(false);
      for (const j of m.derived) {
        if (
          !(base.why[j] && target.why[j]) ||
          same(base.why[j], target.why[j])
        ) {
          continue;
        }
        const k = key([j, i]);
        perGoal.set(k, { goal: m.atoms[j], input: fact });
        if (drop && !example) {
          // With no rejoin, can today's winning applications serve tomorrow?
          const reuse = m.evaluate(next, selected(states[mask]));
          if (!reuse.why[j]) {
            example = {
              mask,
              next,
              fact,
              goal: m.atoms[j],
              before: base.why[j],
              after: target.why[j],
              oldProofAccepted: changed.replay[j],
              selectedOnly: reuse.why[j],
            };
          }
        }
      }
      move(true);
    }
  }
  return { example, perGoal };
}
function prune(m, states, truth) {
  const winners = new Map();
  for (const [mask, state] of states.entries()) {
    for (const app of selected(state)) {
      if (!winners.has(app)) {
        winners.set(app, mask);
      }
    }
  }
  const keep = new Set(winners.keys());
  for (const [mask, ref] of truth.entries()) {
    deepStrictEqual(m.evaluate(mask, keep).why, ref.why);
  }
  const witnesses = m.apps.map(({ head }, i) => {
    if (!keep.has(i)) {
      return null;
    }
    const subset = new Set(keep),
      mask = winners.get(i);
    subset.delete(i);
    const reduced = m.evaluate(mask, subset).why[head];
    const actual = truth[mask].why[head];
    ok(actual && !same(reduced, actual));
    return { mask, effect: reduced ? "reason" : "row" };
  });
  return witnesses;
}
function run(input) {
  const { encoded, direct } = capture(input);
  const m = decode(input, encoded);
  m.derived = new Set(m.apps.map((a) => a.head));
  const prior = compareInventory(input, m, direct);
  strictEqual(m.evaluate(0, undefined, 0).status, "unknown");
  const totals = {
    programs: 1,
    worlds: 2 ** input.optional.length,
    directedEdits: 0,
    goals: m.atoms.length,
    applications: m.apps.length,
    rows: 0,
    positive: 0,
    valid: 0,
    lost: 0,
    switched: 0,
    restored: 0,
  };
  const states = numbers(totals.worlds).map((mask) => m.evaluate(mask));
  const truth = states.map((s, mask) => oracle(input, m, s, mask, totals));
  const witnesses = prune(m, states, truth);
  const { example, perGoal } = compareEdits(input, m, states, truth, totals);
  strictEqual(totals.rows, prior.namedChecks);
  strictEqual(totals.directedEdits, prior.edits);
  strictEqual(totals.restored, totals.lost + totals.switched + totals.valid);
  const reasonOnly = [];
  for (const [k, pair] of perGoal) {
    const [j, i] = JSON.parse(k);
    const answerSensitive = truth.some(
      (r, w) => Boolean(r.why[j]) !== Boolean(truth[w ^ (2 ** i)].why[j])
    );
    const reference = prior.evidence.find((e) => same(e.atom, pair.goal));
    strictEqual(answerSensitive, reference.essential.includes(i));
    if (!answerSensitive) {
      reasonOnly.push(pair);
    }
  }
  const retained = witnesses.filter(Boolean).length;
  const needsProof = witnesses.filter((w) => w?.effect === "reason").length;
  const projected = m.apps.map((a, i) => [encoded.instances[i][0], a.body]);
  const bytes = (x) => Buffer.byteLength(key(x));
  const encodedBytes = bytes(encoded.instances),
    indexedBytes = bytes(projected);
  const digest = createHash("sha256")
    .update(key(truth.map((t) => [t.rows, t.why])))
    .digest("hex");
  return {
    name: input.name,
    variant: input.variant,
    totals: {
      ...totals,
      retained,
      needsProof,
      locallySensitive: perGoal.size,
      proofOnly: reasonOnly.length,
      encodedBytes,
      indexedBytes,
    },
    reasonOnly,
    example,
    digest,
    instances: encoded.instances,
    witnesses,
  };
}

const reports = scenarios.flatMap((d) =>
  d.variants.map(({ name, rules }) => run({ ...d, variant: name, rules }))
);
strictEqual(reports.length, previous.length);
const totals = Object.fromEntries(
  Object.keys(reports[0].totals).map((k) => [
    k,
    reports.reduce((n, r) => n + r.totals[k], 0),
  ])
);
const { programs, worlds, directedEdits, goals } = totals;
const metrics = {
  programs,
  worlds,
  directedEdits,
  goals,
  applicationErrors: 0,
  encodingErrors: 0,
  rowErrors: 0,
  whyErrors: 0,
  proofErrors: 0,
  liveErrors: 0,
  replayErrors: 0,
  reasonOnlyChanges: totals.switched > 0,
  selectedOnlyFails: reports.some((r) => r.example),
  unusedApplicationsExist: totals.retained < totals.applications,
  prunedErrors: 0,
  unnecessaryRetained: 0,
};
console.log(key(metrics));
console.log(key(totals));
for (const report of reports) {
  console.log(key(report));
}
