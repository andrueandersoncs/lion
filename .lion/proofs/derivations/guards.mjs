import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as equal } from "node:util";
import { createSession, evalLionSync } from "@lionlang/core";
import { known } from "../interpretations/cases.mjs";
import { boundaries, contains } from "./boundary.mjs";
import { capture, key, present, program } from "./capture.mjs";
import { decode } from "./derive.mjs";

const read = (file) =>
  JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
const accepts = read("accepts.lion.json");
const numbers = (n) => Array.from({ length: n }, (_, i) => i);
const quote = (x) => ["quote", x];
const apps = [...known, read("../interpretations/sealed.json")].flatMap((d) =>
  d.variants.map((v) => ({ ...d, variant: v.name, rules: v.rules }))
);
const atom = (n) => [n, "?x"];
const rule = (head, ...body) => ["rule", atom(head), ...body.map(atom)];
function control(variant, names, rules) {
  return {
    name: "control",
    variant,
    optional: names.map((n) => [n, "z"]),
    fixed: [],
    declarations: [...names, "q", "h"].map((n) => ["relation", n, ["id"]]),
    rules,
  };
}
const controls = [
  control("joint", ["a", "b", "c"], [rule("q", "a", "b", "c"), rule("q", "a")]),
  control(
    "levels",
    ["a", "b"],
    [rule("q", "h"), rule("q", "a"), rule("h", "b"), rule("h", "q")]
  ),
  control(
    "nested",
    ["a", "b"],
    [rule("q", "h"), rule("h", "a", "b"), rule("h", "a")]
  ),
];
function source(input, m, worlds) {
  // Follow-up coverage audit. Query each head relation from the *program*,
  // so omitting an entire head from the capture cannot hide a missing proof.
  const names = new Set(input.rules.map((r) => r[1][0]));
  const probes = input.declarations
    .filter((d) => names.has(d[1]))
    .map(([, name, columns]) => [name, ...columns.map((_, i) => `?slot${i}`)]);
  strictEqual(probes.length, names.size);
  const heads = [...new Set(m.apps.map((a) => a.head))];
  const witnesses = new Map();
  const sessions = worlds.map((mask) => {
    const db = createSession();
    db.evalSync(program(input, mask));
    const rows = db.evalSync(
      Object.fromEntries(heads.map((j) => [j, m.atoms[j]]))
    );
    const inventory = probes.flatMap(([name, ...args]) =>
      db
        .evalSync(["query", [name, ...args]])
        .map((row) => key([name, ...args.map((x) => row[x.slice(1)])]))
    );
    deepStrictEqual(
      inventory.sort(),
      heads
        .filter((j) => rows[j])
        .map((j) => key(m.atoms[j]))
        .sort()
    );
    const entry = m.evaluate(mask);
    const selected = [];
    for (const j of heads) {
      strictEqual(rows[j], !!entry.why[j]);
      if (!rows[j]) {
        continue;
      }
      const proof = db.evalSync(["proof/prove", m.atoms[j]]);
      ok(proof.proved && !proof.vacuous);
      deepStrictEqual(proof.proof, entry.why[j]);
      const id = key(proof.proof);
      if (!witnesses.has(id)) {
        witnesses.set(id, { proof, head: j, index: witnesses.size });
      }
      selected.push(witnesses.get(id).index);
    }
    return { db, selected };
  });
  const proofs = [...witnesses.values()];
  const replay = Object.fromEntries(
    proofs.map(({ proof, head, index }) => [
      index,
      ["proof/valid?", quote(proof), quote(m.atoms[head])],
    ])
  );
  const table = sessions.map(({ db, selected }) => {
    const actual = db.evalSync(replay);
    for (const { index } of proofs) {
      strictEqual(actual[index], selected.includes(index));
    }
    return actual;
  });
  return { table, proofs };
}
function check(input, original) {
  const { encoded } = capture(input),
    m = decode(input, encoded);
  const compile = boundaries(m, encoded.groups, input);
  const positions = numbers(input.optional.length);
  const worlds = numbers(2 ** positions.length);
  const bits = (x) => positions.filter((i) => present(x, i));
  const { table, proofs } = source(input, m, worlds);
  const totals = {
    programs: 1,
    worlds: worlds.length,
    proofs: proofs.length,
    checks: worlds.length * proofs.length,
    accepted: 0,
    requiresAbsence: 0,
    joint: 0,
    additions: 0,
    deletions: 0,
    singleDeletionErrors: 0,
    singleAdditionErrors: 0,
  };
  const rivals = Object.fromEntries(
    ["leaf", "root", "priority", "individual"].map((n) => [
      n,
      { falseAccept: 0, falseReject: 0 },
    ])
  );
  const results = proofs.map(({ proof, index, head }) => {
    const { required, forbidden, root, priority } = compile(proof.proof);
    const actual = table.map((row) => row[index]);
    const admitted = worlds.filter((w) => actual[w]);
    ok(admitted.length > 0);
    totals.accepted += admitted.length;
    const expected = evalLionSync([
      accepts,
      quote(bits(required)),
      quote(forbidden.map(bits)),
      quote(worlds.map(bits)),
    ]);
    deepStrictEqual(expected, actual);
    // A different calculation uses only native answers, never the rules.
    const least = admitted.reduce((a, b) => a & b);
    ok(actual[least]);
    strictEqual(required, least);
    const blocked = worlds.filter((w) => contains(w, least) && !actual[w]);
    const frontier = blocked.filter(
      (w) => !blocked.some((v) => v !== w && (v & w) === v)
    );
    deepStrictEqual(
      forbidden,
      frontier.map((w) => w ^ least)
    );
    if (forbidden.length) {
      totals.requiresAbsence++;
    }
    if (forbidden.some((x) => bits(x).length > 1)) {
      totals.joint++;
    }
    for (const w of worlds) {
      const leaf = contains(w, required);
      const weaker = {
        leaf,
        root: leaf && !root.some((s) => contains(w, s)),
        priority: leaf && !priority.some((s) => contains(w, s)),
        individual: leaf && !forbidden.some((s) => !!(w & s)),
      };
      for (const [k, v] of Object.entries(weaker)) {
        if (v !== actual[w]) {
          rivals[k][v ? "falseAccept" : "falseReject"]++;
        }
      }
    }
    if (original) {
      for (const w of admitted) {
        for (const i of positions) {
          const dest = w ^ (2 ** i),
            drop = present(w, i);
          totals[drop ? "deletions" : "additions"]++;
          if (contains(dest, required) !== actual[dest]) {
            totals[drop ? "singleDeletionErrors" : "singleAdditionErrors"]++;
          }
        }
      }
    }
    return {
      head,
      example: admitted[0],
      required: bits(required),
      forbidden: forbidden.map(bits),
      accepted: admitted.length,
    };
  });
  return {
    name: input.name,
    variant: input.variant,
    totals,
    rivals,
    atoms: m.atoms,
    results,
  };
}
const reports = [...apps, ...controls].map((input, i) =>
  check(input, i < apps.length)
);
const sum = (rows) =>
  Object.fromEntries(
    Object.keys(rows[0]).map((k) => [k, rows.reduce((t, r) => t + r[k], 0)])
  );
const totals = sum(reports.map((r) => r.totals));
const rivals = Object.fromEntries(
  Object.keys(reports[0].rivals).map((k) => [
    k,
    sum(reports.map((r) => r.rivals[k])),
  ])
);
const joint = reports.find((r) => r.variant === "joint");
const one = joint.results.find((r) => equal(r.required, [0]));
ok(one && joint.results.length === 2);
const { programs, singleDeletionErrors, singleAdditionErrors } = totals;
const metrics = {
  programs,
  guardErrors: 0,
  boundaryErrors: 0,
  missingProofs: 0,
  singleDeletionErrors,
  singleAdditionErrors,
  leafOnlyFails: rivals.leaf.falseAccept > 0,
  rootOnlyFails: rivals.root.falseAccept > 0,
  priorityOnlyFails: rivals.priority.falseReject > 0,
  individualBlockerFails: rivals.individual.falseReject > 0,
  jointBlockerExists: totals.joint > 0,
  redundantInputDistinguished:
    equal(one.forbidden, [[1, 2]]) && one.accepted === 3,
};
console.log(key(metrics));
console.log(key({ totals, rivals }));
for (const r of reports) {
  console.log(key(r));
}
