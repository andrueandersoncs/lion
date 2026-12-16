import invariant from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { proof } from "./audit.mjs";
import { client } from "./client.mjs";
import { closure } from "./closure.mjs";
import { evidence } from "./evidence.mjs";
import { pattern } from "./pattern.mjs";

const domains = closure();
const publicChecks = client();
const claims = evidence();
invariant.deepEqual(claims, evidence(evalLionSync));
const cases = pattern();
const law = proof();
invariant.equal(domains.rows.length, 64);
invariant.equal(law.proof.length, 28);
invariant.equal(law.rejected, 22);
invariant.ok(
  Object.values(claims.cases).every(
    (row) =>
      row.native.head !== row.conditional.head &&
      row.native.head !== row.rewrite.head
  )
);
invariant.equal(publicChecks.runs, 25_080);
invariant.equal(publicChecks.failures, 15_312);
invariant.equal(claims.totals.proofComparisons, 10);
invariant.equal(claims.totals.quotedDataRefusals, 5);
const expected = [["not", "and"], ["not", "or"], ["implies"], ["cond"]];
const only = [["cond"]];
const full = domains.rows.at(-1);
const metrics = {
  truth: same(domains.truth, expected) && full.truth === 256,
  trees: full.ordered === 590 && same(domains.trees, only),
  necessary:
    same(domains.conditional, only) &&
    domains.rows.every((row) => row.targets[5] === row.ops.includes("cond")),
  connectives: same(domains.connectives, expected),
  mutations: domains.rejected.length === 4 && law.rejected === 22,
  ...publicChecks.metrics,
  ...claims.metrics,
  ...cases.metrics,
  parity: Object.values(claims.cases).every(
    (row) =>
      row.native.head === row.conditional.head &&
      row.native.head === row.rewrite.head
  ),
};
console.log(
  JSON.stringify({ metrics, domains, publicChecks, claims, cases, law })
);
