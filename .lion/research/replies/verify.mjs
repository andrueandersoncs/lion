import invariant from "node:assert/strict";
import { prices } from "../balance/prices.mjs";
import { adversary } from "./adversary.mjs";
import { audit } from "./audit.mjs";
import { costs } from "./bundles.mjs";
import { census, index, requests } from "./compare.mjs";

const price = costs();
const baseline = prices().matched;
const binary = census();
const indexed = index();
const questions = requests();
const controls = adversary();
const laws = audit();
const smaller = (x) =>
  x.nodes < baseline.previous.nodes && x.sites < baseline.previous.sites;
invariant.deepEqual(baseline.next, { nodes: 3517, sites: 226, bytes: 15_830 });
invariant.equal(
  binary.digest,
  "e53f486aa5aea316c626671fa0dc6198cddba5ea36cebfb4093632fa38954ed4"
);
invariant.equal(binary.traces, 70_240);
invariant.equal(binary.wins, 23_177);
invariant.equal(binary.rejected, 2 * binary.tested);
invariant.equal(questions.bytes, 409_765);
invariant.deepEqual(controls.faults.correlatedReader, [true, true]);
const metrics = {
  reconstruct: binary.rows === 292_420 && binary.tested === 131_072,
  signed:
    questions.edits === 15_360 &&
    questions.loop.raw[0][1] !== questions.loop.wrong[0][1],
  omission: controls.omission,
  common: controls.common,
  independent: controls.independent,
  cases: controls.cases && binary.trees === 25_386,
  forms: controls.forms,
  index:
    indexed.deep.count === String(2n ** 256n) &&
    indexed.deep.checks === 4 &&
    indexed.delays.count === "2" &&
    indexed.none.count === "0",
  replay: controls.replay,
  shared: smaller(price.shared),
  validated: smaller(price.validated),
  laws: laws.proof.length === 49 && laws.rejected === 37,
  parity: false,
};
invariant.deepEqual(
  Object.keys(metrics).filter((k) => !metrics[k]),
  ["validated", "parity"]
);
console.log(
  JSON.stringify({
    metrics,
    baseline,
    price,
    binary,
    indexed,
    questions,
    controls,
    laws,
  })
);
