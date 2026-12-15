import { deepStrictEqual as equal, ok } from "node:assert/strict";
import {
  absent,
  bounds,
  emit,
  grant,
  neg,
  probe,
  prove,
  rel,
  session,
  valid,
} from "./forms.mjs";

const goal = ["allowed", "u"],
  add = ["fact", grant],
  drop = ["retract", grant];
const rule = ["rule", ["allowed", "?x"], ["grant", "?x"]];
const twice = [...rule, rule[2]];
const cert = session([rel("grant"), rel("allowed"), add, rule])(prove(goal));
const leaf = cert.proof.because[0];
ok(cert.proved && leaf.given);
const results = [];
let rootErrors = 0,
  wrongClaimAccepted = 0,
  unrelatedDeclarationChanges = 0;
for (const granted of ["missing", "empty", "given"]) {
  for (const status of ["missing", "empty", "rule", "duplicate"]) {
    if (granted === "missing" && ["rule", "duplicate"].includes(status)) {
      continue;
    }
    const forms = [];
    if (granted !== "missing") {
      forms.push(rel("grant"));
    }
    if (granted === "given") {
      forms.push(add);
    }
    if (status !== "missing") {
      forms.push(rel("allowed"));
    }
    if (status === "rule") {
      forms.push(rule);
    }
    if (status === "duplicate") {
      forms.push(twice);
    }
    const expected =
      status === "missing" || (status === "rule" && granted === "given");
    const expectedLeaf = granted !== "empty";
    const observe = (extra) => {
      const run = session([...forms, ...extra]);
      const parent = run(valid(cert, goal)),
        child = run(valid(leaf, grant));
      const both = run(valid([cert, leaf]));
      const one = run(valid(cert));
      const wrong = run(valid(cert, grant));
      if (wrong) {
        wrongClaimAccepted++;
      }
      if (
        parent !== expected ||
        child !== expectedLeaf ||
        both !== (expected && expectedLeaf) ||
        one !== expected
      ) {
        rootErrors++;
      }
      return { parent, child, both, one, wrong };
    };
    const original = observe([]);
    if (JSON.stringify(original) !== JSON.stringify(observe([rel("other")]))) {
      unrelatedDeclarationChanges++;
    }
    results.push({ granted, status, ...original });
  }
}
equal(results.length, 10);
const run = session([rel("grant"), rel("extra")]);
const old = () => run(valid(neg, absent));
const before = old();
run(add);
const changed = old();
run(drop);
const restored = old();
run(["rule", ["grant", "?x"], ["extra", "?x"]]);
const dead = old(),
  fresh = run(prove(absent));
equal(run(valid(fresh, absent)), true);
const probes = {
  bound: probe(bounds, { atLeast: 1 }),
  wrongBound: probe(bounds, { atLeast: 2 }),
  parent: probe(cert, goal),
  leaf: probe(leaf, grant),
  negative: probe(neg, absent),
  mixed: probe([bounds, cert]),
};
emit({
  rootErrors,
  independentPremiseFails: results.some((r) => r.parent && !r.child && !r.both),
  unrelatedDeclarationChanges,
  deadRuleChangesAbsenceProof: before && !dead && fresh.proved,
  sameFactsAfterUndo: before && !changed && restored,
  boundReadsDatabase: !probes.bound.ready,
  mixedReadsDatabase: !probes.mixed.ready,
  wrongClaimAccepted,
  rootSwitches:
    results.filter((r) => r.granted === "empty" && r.status === "missing")[0]
      .parent &&
    !results.filter((r) => r.granted === "empty" && r.status === "empty")[0]
      .parent,
});
emit({
  results,
  probes,
  negative: {
    before,
    changed,
    restored,
    dead,
    old: neg.proof,
    fresh: fresh.proof,
  },
});
