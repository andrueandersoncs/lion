import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { proof as bridge } from "./bridge.mjs";
import { proof as check } from "./check-audit.mjs";
import { proof as common } from "./common.mjs";
import { proof as connect } from "./connect.mjs";
import { exhibit } from "./exhibit.mjs";
import { games } from "./games-run.mjs";
import { proof as local } from "./local.mjs";
import { parcel } from "./parcel.mjs";
import { crosscheck, prices } from "./prices.mjs";
import { proof as produce } from "./produce.mjs";
import { queries } from "./queries.mjs";

const evidence = {
  local: local(),
  produce: produce(),
  bridge: bridge(),
  connect: connect(),
  check: check(),
  common: common(),
};
const proofs = Object.values(evidence).flatMap((x) => x.proof);
const rejected = Object.values(evidence).reduce(
  (sum, x) => sum + x.rejected,
  0
);
const comparison = evidence.check.compare;
const signed = queries();
const binary = games();
const matched = crosscheck();
const cost = prices();
const { html, checked } = exhibit();
invariant.equal(
  html,
  readFileSync(new URL("exhibit.html", import.meta.url), "utf8")
);
const a = parcel("clear", "clear", 1);
const b = parcel("clear", "clear", 1, true);
const c = parcel("clear", "clear", 0);
invariant.deepEqual(c.options, [1, 2]);
invariant.equal(binary.digest, matched.digest);
const s = signed.exact.summaries;
const metrics = {
  signed:
    signed.programs === 1024 &&
    signed.unique === signed.programs &&
    signed.levels === 3072 &&
    matched.programs === signed.programs &&
    signed.counts.conflict === 0 &&
    signed.counts.unsupported === 0,
  native: signed.seen === 6144,
  edits:
    signed.edits === 15_360 &&
    matched.edits === signed.edits &&
    signed.conflicts > 0 &&
    signed.tied > 0,
  plans:
    binary.tested === 131_072 &&
    binary.programs === 25_386 &&
    matched.tested === binary.tested &&
    matched.trees === binary.programs &&
    binary.extra > 0,
  unique:
    s.assignments === 262_144 && s.bad === 0 && s.accepted === signed.programs,
  naive: s.artificial > 0 && s.accepted + s.artificial === s.naive,
  complete:
    evidence.common.compared === signed.programs &&
    comparison.tested === 789_504 &&
    comparison.accepted === 2474 &&
    comparison.unary.tested === s.orders,
  height:
    s.alternate > 0 && signed.maxHeight > 1 && s.orders === 3 * s.assignments,
  examples:
    checked === 72 &&
    a.status === 1 &&
    a.validProof &&
    a.plan?.depth === 1 &&
    !b.validProof &&
    b.plan === null &&
    c.status === -1 &&
    parcel("clear", "loop", 1).status === 0 &&
    parcel("silent", "clear", 1).status === -1 &&
    parcel("missing", "clear", 1).status === -1,
  laws:
    new Set(proofs).size === 84 &&
    rejected === 101 &&
    proofs.every((p) => p.endsWith("does not depend on any axioms")),
  smaller: cost.smaller,
  parity: false,
};
invariant.deepEqual(
  Object.keys(metrics).filter((k) => !metrics[k]),
  ["smaller", "parity"]
);
console.log(
  JSON.stringify({
    metrics,
    signed,
    binary,
    matched,
    cost,
    checked,
    evidence,
    rejected,
  })
);
