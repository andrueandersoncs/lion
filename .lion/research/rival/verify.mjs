import invariant from "node:assert/strict";
import { diagnostics } from "../forced/diagnostics.mjs";
import { verify as initial } from "../forced/verify.mjs";
import { align } from "./align.mjs";
import { proof } from "./audit.mjs";
import { expand } from "./expand.mjs";
import { live } from "./live.mjs";
import { tools } from "./tools.mjs";

export async function verify() {
  const data = diagnostics();
  const forced = initial(data);
  const {
    core,
    prepared,
    added,
    joint,
    tools: toolRows,
    prior,
  } = await align(data);
  invariant.equal(prior, forced.bound.joint.hash);
  const { entries, ...aligned } = joint;
  const { rows, ...additional } = expand(core, entries);
  const extraction = tools(toolRows, prepared);
  const actual = live(),
    site = actual.site;
  const hits = rows.filter(
    ([k, path, at]) =>
      k === site.kind && site.path === path && at === site.offset
  );
  invariant.equal(hits.length, 1);
  invariant.ok(["both", "falsity"].includes(hits[0][3]));
  const { law } = await import("./law.mjs");
  const finite = law(),
    lean = proof();
  const { runtimeUpper, broadUpper, needed } = forced.bound;
  invariant.equal(runtimeUpper + extraction.sites, broadUpper);
  const simple = broadUpper - added.status.accepted - extraction.accepted;
  const full = simple - additional.accepted;
  invariant.equal(entries.length + toolRows.length, 5752);
  invariant.equal(
    full,
    entries.length +
      toolRows.length -
      extraction.accepted -
      aligned.status.accepted -
      additional.accepted
  );
  invariant.equal(needed, 2832);
  const metrics = {
    aligned:
      added.status.unknown === 0 &&
      added.status.accepted + added.status.rejected === 432,
    tools: extraction.identical && extraction.sites === 645,
    covered:
      extraction.unknown === 0 &&
      aligned.status.unknown === 0 &&
      !(additional.byKind.unknown ?? 0),
    accepted: extraction.accepted >= 300 && added.status.accepted >= 120,
    room: simple >= needed,
    extra: additional.accepted >= 100,
    strict: full >= needed,
    ordinary: full >= 2800,
    live: actual.public,
    same: actual.same,
    law: lean.proof.length === 19 && lean.rejected === 14 && finite.metrics.law,
    parity: false,
  };
  return {
    metrics,
    forced,
    added,
    aligned,
    additional,
    extraction,
    actual,
    lean,
    finite,
    simple,
    full,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(await verify()));
}
