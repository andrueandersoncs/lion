import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { splitCertificate } from "../signs/native.mjs";
import { tools } from "../signs/price.mjs";
import { assemble } from "../signs/system.mjs";
import { audit } from "./audit.mjs";
import { cases, observations } from "./cases.mjs";
import { cohort } from "./cohort.mjs";
import { testSystem } from "./system.mjs";

const tested = cohort();
const examples = observations();
invariant.deepEqual(
  cases()[0].cert,
  splitCertificate(0, 2, 1, "real", "integer")
);
const { fixed, emitted, choice, overstrict, nested, uses } = tested;
invariant.deepEqual([fixed.masks, emitted.masks], [48, 88]);
invariant.deepEqual([fixed.calls, emitted.calls], [32, 77]);
invariant.deepEqual(overstrict, ["extra", "omitted"]);
const law = audit();
const build = testSystem(assemble());
const { price, changed } = build;
invariant.deepEqual(changed, [
  "signs",
  "innerSplit",
  "grandchild",
  "omittedRoot",
]);
invariant.equal(build.compiler.targets, 52);
invariant.equal(build.compiler.proofs, 328);
invariant.equal(build.checked.files, 52);
invariant.equal(build.inputs, 413);
invariant.equal(build.changedInput, "src/logic/certificate.ts");
invariant.equal(build.tests, 49);
invariant.equal(build.accepted, 41);
const lean = readFileSync(
  join(import.meta.dirname, "../../proofs/domain/Domain.lean"),
  "utf8"
);
const cost = (names) => tools(names.map((x) => `../domain/${x}.mjs`));
const extra = {
  lean: { lines: lean.split("\n").length - 1, bytes: Buffer.byteLength(lean) },
  migration: cost(["repair"]),
  reader: cost(["read"]),
  questions: cost(["language"]),
  checks: cost(["audit", "cohort", "cases", "generated", "system", "verify"]),
  properties: cost([
    "vitest.config",
    "cases.test",
    "language.test",
    "read.test",
  ]),
};
const witness = (id) =>
  examples.some(
    (r) =>
      r.id === id && r.current && !r.root && r.repaired && r.witness.y[1] === 2
  );
const metrics = {
  fixed:
    fixed.masks === 48 &&
    emitted.masks === 88 &&
    fixed.losses > 0 &&
    emitted.losses > 0,
  minimum:
    fixed.calls + emitted.calls === 109 && uses.empty[0].names.length === 0,
  none:
    uses.impossible === null &&
    !examples.find((r) => r.id === "impossible").repaired,
  irrelevant: overstrict.length === 2,
  split: witness("innerSplit") && uses.innerSplit[1].step === null,
  nested: witness("grandchild") && uses.grandchild[2].path.length === 2,
  cancel: uses.cancel[0].names.join() === "x",
  alternative: choice.mistaken.length === 0 && choice.actual.length === 3,
  wire:
    emitted.erased > 0 &&
    emitted.after < emitted.before &&
    nested.after < nested.before,
  generated:
    tested.splits > 0 && tested.count === 33 && build.accepted >= tested.count,
  public: witness("signs") && changed.length === 4 && build.tests === 49,
  proof: law.proof.length === 27 && law.rejected === 38,
  parity: changed.length === 0,
  quarter: price.after.conservative * 4 <= price.reference.sites * 3,
};
console.log(JSON.stringify({ metrics, tested, examples, law, build, extra }));
