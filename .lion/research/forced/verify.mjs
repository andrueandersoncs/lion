import invariant from "node:assert/strict";
import { proof } from "./audit.mjs";
import { live } from "./live.mjs";
import { oracle } from "./oracle.mjs";
import { screen } from "./screen.mjs";

export function verify(rows) {
  const { entries, ...bound } = screen(rows);
  const model = oracle(),
    actual = live(),
    law = proof();
  const site = actual.site;
  const hits = entries.filter(
    ([kind, file, , , offset]) =>
      kind === site.kind &&
      file === `packages/core/${site.path}` &&
      site.offset === offset
  );
  invariant.equal(hits.length, 1);
  invariant.deepEqual([hits[0][2], hits[0][5]], ["===", "accepted"]);
  const { accepted, rejected, unknown } = bound.joint.status;
  invariant.equal(bound.runtimeUpper, rejected + unknown);
  invariant.equal(
    accepted + bound.broadUpper,
    bound.coreScope.count + bound.otherScope.count
  );
  const { unique, ambiguous, none } = model.strategy;
  invariant.equal(unique + ambiguous + none, 8 ** 3);
  invariant.equal(
    model.joint.gaps.reduce((s, x) => s + x, 0),
    2 ** 15
  );
  const metrics = {
    law: law.proof.length === 28 && law.rejected >= 15,
    ...model.metrics,
    ...bound.metrics,
    public: actual.public,
    parity: false,
  };
  return { metrics, bound, model, actual, law };
}
if (import.meta.main) {
  console.log(JSON.stringify(verify()));
}
