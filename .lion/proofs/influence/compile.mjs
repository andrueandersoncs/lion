// Compile every condition and implication before opening any oracle session.
import { deepStrictEqual as equal, ok, throws } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "../../../packages/core/src/index.ts";
import { key, program } from "../derivations/capture.mjs";
import { bits, compile, gap, keys } from "./engine.mjs";
import { classify, range, refine } from "./mixed.mjs";
import { table } from "./programs.mjs";

const emit = (x) => console.log(key(x));
const result = {
  programs: 0,
  stateErrors: 0,
  proofErrors: 0,
  updateErrors: 0,
  partitionErrors: 0,
  implicationErrors: 0,
};
const totals = {
  worlds: 0,
  roots: 0,
  applications: 0,
  cases: 0,
  certificates: 0,
  replays: 0,
  policies: 0,
  classes: 0,
  losses: 0,
  changes: 0,
};
const issues = {};
function error(type, detail) {
  result[type]++;
  issues[type] ??= detail;
}
const modes = (n) => [
  ["remove", range(n).map(() => "-")],
  ["add", range(n).map(() => "+")],
  ["free", range(n).map(() => "*")],
  ["mixed", range(n).map((i) => "-+*"[i % 3])],
  ["last", range(n).map((i) => (i === n - 1 ? "*" : "-"))],
];
function build(p) {
  const m = compile(p);
  const roots = range(m.atoms.length - m.sources).map((i) => {
    const j = i + m.sources;
    const o = m.observe(j);
    const policies = modes(p.optional.length).map(([name, policy]) => {
      const answer = keys(m.d, o.answer, policy),
        proof = keys(m.d, o.evidence, policy);
      equal(gap(m.d, proof, answer), 0);
      return {
        name,
        policy,
        answer,
        proof,
        determines: gap(m.d, answer, proof) === 0,
      };
    });
    return { j, ...o, policies };
  });
  return { p, m, roots };
}
const tests = table().map(build);
const negative = {
  ...tests[0].p,
  rules: [
    [
      "rule",
      ["can_access", "?x"],
      ["source", "?x", "A"],
      ["not", ["source", "?x", "B"]],
    ],
  ],
};
throws(() => compile(negative), /positive rules required/);
result.negationRejected = true;
const reports = {};
function assess({ p, m, roots }) {
  const { name, optional } = p;
  const states = range(2 ** optional.length);
  const indices = states.map(
    (w) => new Set(range(optional.length).filter((i) => w & (1 << i)))
  );
  const query = Object.fromEntries(
    p.declarations.map(([, r, names]) => [
      r,
      ["query", [r, ...names.map((_, i) => `?v${i}`)]],
    ])
  );
  const sessions = states.map((w) => {
    const db = createSession();
    const data = db.evalSync([...program(p, w), query]);
    const rows = p.declarations.flatMap(([, n, fields]) =>
      data[n].map((r) => [n, ...fields.map((_, i) => r[`v${i}`])])
    );
    const present = new Set(rows.map(key));
    const expected = m.atoms.filter((_, i) =>
      m.d.contains(m.truth[i], indices[w])
    );
    if (!same(rows.map(key).sort(), expected.map(key).sort())) {
      error("stateErrors", { name, w, rows, expected });
    }
    const reasons = new Map();
    for (const { j, explain } of roots) {
      const a = m.atoms[j],
        prediction = explain(indices[w]);
      totals.cases++;
      let actual = null;
      if (present.has(key(a))) {
        actual = db.evalSync(["why", a]);
        const cert = db.evalSync(["proof/prove", a]);
        if (
          !cert.proved ||
          cert.vacuous ||
          !same(cert.proof, actual) ||
          !db.evalSync(["proof/valid?", ["quote", cert], ["quote", a]])
        ) {
          error("proofErrors", { name, w, a, cert, actual });
        }
        totals.certificates++;
      }
      if (!same(actual, prediction)) {
        error("proofErrors", { name, w, a, prediction, actual });
      }
      reasons.set(j, actual);
    }
    return { db, reasons };
  });
  totals.worlds += states.length;
  totals.roots += roots.length;
  totals.applications += m.apps.length;
  result.programs++;
  const summary = [];
  for (const { j, policies, proof } of roots) {
    const atom = m.atoms[j];
    const evidence = sessions.map((s) => s.reasons.get(j));
    const holds = evidence.map(Boolean);
    const profile = {};
    for (const row of policies) {
      const a = refine(holds, row.policy),
        b = refine(evidence, row.policy);
      const keysAt = (v) =>
        indices.map((s) => v.map((id) => m.d.contains(id, s)));
      const left = keysAt(row.answer),
        right = keysAt(row.proof);
      const ca = classify(left),
        cb = classify(right);
      if (!(same(ca, a.ids) && same(cb, b.ids))) {
        error("partitionErrors", { name, atom, policy: row.name });
      }
      const counter = states.find((w) =>
        states.some((v) => a.ids[w] === a.ids[v] && b.ids[w] !== b.ids[v])
      );
      if (row.determines !== (counter === undefined)) {
        error("implicationErrors", { name, atom, policy: row.name, counter });
      }
      totals.policies++;
      const classes = [new Set(ca).size, new Set(cb).size];
      totals.classes += classes[0] + classes[1];
      profile[row.name] = { classes, determines: row.determines };
      if (counter !== undefined) {
        const v = states.find(
          (z) => a.ids[counter] === a.ids[z] && b.ids[counter] !== b.ids[z]
        );
        profile[row.name].first = [counter, v];
        totals.losses++;
      }
    }
    // Check prior evidence against a fresh destination for each one-bit change.
    for (const [w, old] of evidence.entries()) {
      if (!old) {
        continue;
      }
      for (const bit of range(optional.length)) {
        const t = w ^ (1 << bit);
        const valid = sessions[t].db.evalSync([
          "proof/valid?",
          ["quote", old],
          ["quote", atom],
        ]);
        const expected = proof.every(
          (id) => m.d.contains(id, indices[w]) === m.d.contains(id, indices[t])
        );
        if (valid !== expected || expected !== same(old, evidence[t])) {
          error("updateErrors", { name, atom, w, t });
        }
        if (!valid && holds[t]) {
          totals.changes++;
        }
        totals.replays++;
      }
    }
    summary.push({
      atom,
      truthInputs: bits(m.d, [proof[0]]).variables,
      proofInputs: bits(m.d, proof).variables,
      profile,
    });
  }
  reports[name] = summary;
}
for (const t of tests) {
  assess(t);
}
const forAtom = (name, r) => reports[name].find((t) => t.atom[0] === r);
const first = forAtom("badge", "access"),
  last = forAtom("plain", "access");
const left = forAtom("separate", "q"),
  right = forAtom("joined", "q"),
  absorbed = forAtom("absorbed", "q");
result.prioritySeparated =
  same(first.truthInputs, last.truthInputs) &&
  first.proofInputs.length === 6 &&
  last.proofInputs.length === 4 &&
  !first.profile.remove.determines &&
  last.profile.remove.determines;
result.deadChangesProofOnly =
  same(left.truthInputs, right.truthInputs) &&
  same(left.proofInputs, [0, 1, 2]) &&
  same(right.proofInputs, [0, 2]);
const apps = (name) => tests.find((t) => t.p.name === name).m.apps;
result.deadSameApplications = same(apps("separate"), apps("joined"));
result.globalTestFails =
  same(absorbed.truthInputs, absorbed.proofInputs) &&
  !absorbed.profile.remove.determines;
result.insertionRestores = absorbed.profile.last.determines;
ok(totals.roots > 0 && totals.policies === totals.roots * 5);
emit(result);
emit({ totals, issues });
for (const [name, rows] of Object.entries(reports)) {
  emit({ name, rows });
}
