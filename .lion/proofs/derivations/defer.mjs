// Session-local intervention. Use the standard db/describe waiting mechanism
// while assembling a question. The verifier and its arguments are unchanged.
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { WaitingError } from "../../../packages/core/src/errors/evaluation.ts";
import { isWriting } from "../../../packages/core/src/evaluation/asking.ts";
import { createSession, safeStdlib } from "../../../packages/core/src/index.ts";

const [, data, ...cases] = readFileSync(
  new URL("context.jsonl", import.meta.url),
  "utf8"
)
  .trim()
  .split("\n")
  .map(JSON.parse);
const { base, goal, optional, proofs, readings } = data;
const verify = safeStdlib["proof/valid?"];
const wrapped = (...args) =>
  Effect.flatMap(isWriting, (writing) =>
    writing ? Effect.fail(new WaitingError({ value: null })) : verify(...args)
  );
const deferred = { ...safeStdlib, "proof/valid?": wrapped };
const pin = ["pin", "same"];
const quote = (x) => ["quote", x];
const test = (x, claim = goal) => ["proof/valid?", x, quote(claim)];
const live = (m, i) => Boolean(m & (2 ** i));
const facts = (m) => optional.filter((_, i) => live(m, i));
function changes(a, b) {
  const edits = optional.flatMap((f, i) =>
    live(a, i) === live(b, i) ? [] : [[live(b, i) ? "fact" : "retract", f]]
  );
  return edits.length ? edits : [["fact", pin]];
}
const numbers = (n) => Array.from({ length: n }, (_, i) => i);
function session(environment, mask) {
  const db = createSession({ environment });
  db.evalSync(["begin", ...base, ["fact", pin, ...facts(mask)]]);
  return db;
}
const original = numbers(16).map((i) => session(safeStdlib, i));
const modified = numbers(16).map((i) => session(deferred, i));
const metrics = {
  baselineDisagreements: 0,
  fixedDisagreements: 0,
  nestedDisagreements: 0,
  dynamicDisagreements: 0,
  topLevelDisagreements: 0,
  badProofAccepted: false,
  badClaimAccepted: false,
  portableChanged: false,
};
const counts = { direct: 0, nested: 0, top: 0 };
for (const [i, proof] of proofs.entries()) {
  const constant = test(quote(proof)),
    dynamic = test(["array/at", ["find", quote(proof), pin], 0]);
  const portable = (env) =>
    createSession({ environment: env }).evalSync(constant);
  strictEqual(portable(safeStdlib), true);
  metrics.portableChanged ||= !portable(deferred);
  for (const [mask, db] of modified.entries()) {
    const baseline = original[mask].evalSync(constant);
    strictEqual(baseline, readings[i][mask]);
    if (baseline !== db.evalSync(constant)) {
      metrics.topLevelDisagreements++;
    }
    counts.top++;
    const broken = structuredClone(proof);
    broken.proof.because = [];
    for (const form of [
      test(quote(broken)),
      test(quote(proof), ["can_access", "other"]),
    ]) {
      strictEqual(original[mask].evalSync(form), false);
      const ok = db.evalSync(["assuming", ["fact", pin], form]);
      if (ok) {
        metrics[
          form[1][1] === broken ? "badProofAccepted" : "badClaimAccepted"
        ] = true;
      }
    }
  }
  for (const { from, to, pairs } of cases) {
    const db = modified[from];
    const assume = (x) => ["assuming", ...changes(from, to), x];
    const expected = readings[i][to];
    const actual = original[from].evalSync(assume(constant));
    deepStrictEqual(
      [actual, original[from].evalSync(assume(dynamic))],
      pairs[i]
    );
    if (actual !== expected) {
      metrics.baselineDisagreements++;
    }
    if (db.evalSync(assume(constant)) !== expected) {
      metrics.fixedDisagreements++;
    }
    if (db.evalSync(assume(dynamic)) !== expected) {
      metrics.dynamicDisagreements++;
    }
    counts.direct++;
    for (const mid of numbers(16)) {
      const nested = [
        "assuming",
        ...changes(from, mid),
        ["assuming", ...changes(mid, to), constant],
      ];
      if (db.evalSync(nested) !== expected) {
        metrics.nestedDisagreements++;
      }
      counts.nested++;
    }
  }
}
console.log(JSON.stringify(metrics));
console.log(JSON.stringify(counts));
