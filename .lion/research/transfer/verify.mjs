import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { typescript } from "../match/census.mjs";
import { audit } from "./audit.mjs";
import { controls } from "./controls.mjs";
import { run } from "./run.mjs";

const law = audit(),
  checks = controls(),
  result = await run();
const { summary: s } = result;
invariant.equal(s.claims, 40);
invariant.equal(s.modules, 22);
invariant.equal(s.conjuncts, 91);
invariant.equal(s.quantified, 41);
invariant.equal(s.representatives, 6355);
invariant.equal(s.largest, 4683);
invariant.equal(s.exports, 43);
invariant.equal(s.calls, 7992);
invariant.equal(Object.keys(checks.rejected).length, 9);
invariant.ok(
  result.accepted.every(
    (a) => a.decisions.length > 0 && a.decisions.every((d) => d.classes > 0)
  )
);
const files = Object.fromEntries(
  ["goal.mjs", "run.mjs"].map((n) => [
    n,
    readFileSync(new URL(n, import.meta.url), "utf8"),
  ])
);
const c = typescript(files);
const text = readFileSync(
  new URL("../../proofs/transfer/Transfer.lean", import.meta.url),
  "utf8"
);
const added = {
  nodes: c.raw.nodes,
  sites: c.total,
  bytes: c.raw.bytes,
  lean: { bytes: Buffer.byteLength(text), lines: text.split("\n").length - 1 },
};
const metrics = {
  law: law.proof.length === 10 && law.rejected === 17,
  inventory:
    s.inventory === 150 && result.excluded.length + s.claims === s.inventory,
  five: s.claims >= 5,
  partial: s.claims < s.inventory,
  truth: s.claimsFalse === 0 && s.different === 0,
  exercised: s.observed === s.claims,
  literal: checks.literal,
  negative: checks.negative,
  extra: added.nodes > 0 && added.sites > 0,
};
invariant.ok(Object.values(metrics).every(Boolean));
console.log(JSON.stringify({ metrics, law, checks, added, result }));
