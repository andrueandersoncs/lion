import invariant from "node:assert/strict";
import { grantClaim, verifyGrant, verifyLog } from "./certificates.mjs";
import { evaluate, program, run } from "./language.mjs";

export function chain(n) {
  const ids = Array.from({ length: n }, (_, i) => `n${i}`);
  return {
    roots: ["n0", "n1"],
    labels: Object.fromEntries(ids.map((s) => [s, 0])),
    slots: Object.fromEntries(
      ids.map((s, i) => [s, { next: ids[Math.min(i + 1, n - 1)] }])
    ),
  };
}
export function faults() {
  const accepted = [];
  const wrong = { worlds: [{ source: "A", allow: true, reports: "A" }] };
  if (
    verifyGrant(wrong, grantClaim, {
      basis: wrong,
      claim: grantClaim,
      leaves: [{ answer: "A", world: null, blocked: false }],
    })
  ) {
    accepted.push("reports");
  }
  for (const basis of [
    {},
    { depth: -1, fault: false },
    { depth: "0", fault: false },
    { depth: 0 },
    { depth: 0, fault: false, init: { pending: 0, c: 1 } },
    { depth: 0, fault: false, queued: { pending: 0, c: 0 } },
  ]) {
    if (
      verifyLog(basis, "perEntry", {
        basis,
        claim: "perEntry",
        states: [{ c: 0, pending: 0 }],
        result: { verdict: "yes", states: 1, transitions: 0, stutters: 0 },
      })
    ) {
      accepted.push(basis);
    }
  }
  const original = structuredClone(program("bisim"));
  original.find((x) => x[0] === "rounds")[1] = ["$square", "$roots"];
  const x = chain(7);
  const old = evaluate(original, x).value;
  invariant.equal(old.anyDepth.verdict, "open");
  invariant.deepEqual(old.groups, [[], []]);
  const current = run("bisim", x);
  const result = {
    malformedAccepted: accepted.length,
    chainClosed: current.anyDepth.verdict === "same",
  };
  invariant.deepEqual(result, { malformedAccepted: 0, chainClosed: true });
  invariant.deepEqual(current.groups, [x.roots]);
  return result;
}
if (import.meta.main) {
  console.log(JSON.stringify(faults()));
}
