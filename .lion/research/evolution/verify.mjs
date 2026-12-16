import invariant from "node:assert/strict";
import { inventory } from "../implicit/inventory.mjs";
import { typescript } from "../match/census.mjs";
import { read, replacement, retired } from "../seed/boot.mjs";
import { audit } from "./audit.mjs";
import { blind } from "./blind.mjs";
import { ledger } from "./ledger.mjs";
import { projection, replay } from "./replay.mjs";

const measure = (files) => {
  const c = typescript(files);
  return { nodes: c.raw.nodes, sites: c.total, bytes: c.raw.bytes };
};
const impl = inventory().tool;
const original = measure(Object.fromEntries(retired.map((f) => [f, impl[f]])));
const added = measure({ ...replacement(), "cold.mjs": read("cold.mjs") });
const sum = (a, b) =>
  Object.fromEntries(Object.keys(a).map((k) => [k, a[k] + b[k]]));
const accounting = {
  original,
  added,
  charged: sum({ nodes: 559_163, sites: 24_782, bytes: 4_655_785 }, original),
  alone: sum({ nodes: 580_803, sites: 29_310, bytes: 4_691_475 }, added),
};
const law = audit(),
  probe = await blind(),
  log = ledger(),
  history = replay();
const { counts: c, edges, records, examples } = history;
invariant.deepEqual(
  history.changes.map(({ id, parent, paths }) => ({ id, parent, paths })),
  log.changes
);
invariant.equal(log.joint.commits, c.cochanges);
invariant.equal(log.paired, edges.length);
invariant.equal(records.filter((r) => r.clients !== 51).length, 0);
invariant.equal(records.filter((r) => !r.match).length, 1);
invariant.equal(records[0].match, false);
invariant.equal(c.metadata, c.matched);
invariant.equal(c.raw, 0);
invariant.equal(c.changesObserved, 1);
invariant.equal(examples.length, 1);
const js = examples[0].projection;
invariant.ok(js.sameBun && js.sameLineCount);
invariant.equal(js.sameTypescript, false);
invariant.equal(js.changed.length, 2);
for (const { before, after } of js.changed) {
  invariant.equal(
    before,
    after.replace("return ", "return (").replace(/;$/, ");")
  );
}
const emit = (op) => `export const op=(x:number)=>x ${op} 4;`;
for (const op of ["+", "-", "*"]) {
  const change = projection(emit("/"), emit(op));
  invariant.ok(!(change.sameBun || change.sameTypescript));
}
invariant.deepEqual(original, { nodes: 20_193, sites: 1155, bytes: 106_229 });
invariant.deepEqual(added, { nodes: 3053, sites: 79, bytes: 18_659 });
const metrics = {
  laws: law.proof.length === 13 && law.rejected === 19,
  versions: c.versions >= 2,
  older: c.matchedVersions >= 2,
  joint: c.cochanges > 0,
  clients: c.changing > 0,
  blind: probe.blind,
  fixed: probe.fixed,
  stale: probe.stale,
  ledger:
    log.authored === 255 &&
    log.generated === 52 &&
    log.all.touches === 1234 &&
    log.all.removed === 33,
  sufficient: 4 * accounting.charged.sites <= 3 * 29_310,
};
invariant.deepEqual(
  Object.keys(metrics).filter((k) => !metrics[k]),
  ["sufficient"]
);
console.log(JSON.stringify({ metrics, accounting, law, probe, log, history }));
