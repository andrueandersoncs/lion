import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { audit } from "./audit.mjs";
import { cost } from "./backend.mjs";
import { cases, features, held, projections } from "./checks.mjs";
import { census, index } from "./compare.mjs";

const frozen = createHash("sha256")
  .update(readFileSync(new URL("held.json", import.meta.url)))
  .digest("hex");
invariant.equal(
  frozen,
  "df040214340c48f456bbde6d0b361834b7ee74897cb2546655c064f5423ea60b"
);
const out = {
  basic: cases(),
  features: features(),
  held: held(),
  projections: projections(),
  index: index(),
};
const games = census();
const laws = audit();
invariant.equal(
  games.digest,
  "e53f486aa5aea316c626671fa0dc6198cddba5ea36cebfb4093632fa38954ed4"
);
invariant.deepEqual(cost.previous, { nodes: 3266, sites: 185, bytes: 14_179 });
invariant.equal(out.index.deep.count, String(2n ** 256n));
invariant.equal(out.index.deep.checks, 4);
invariant.equal(out.index.delays.count, "2");
invariant.equal(out.index.none.count, "0");
invariant.deepEqual(out.features, {
  questions: 2048,
  assumptions: 2720,
  changes: 3856,
  aliases: 3312,
});
invariant.deepEqual(
  Object.values(out.projections.levels).map((x) => x.bad.length),
  [0, 16, 20, 24, 16]
);
const metrics = {
  laws: laws.proof.length === 26 && laws.rejected === 24,
  triple: out.basic.all[0].conflicts[0].length === 3 && out.basic.wide === 256,
  reply: out.basic.count === "2" && out.basic.all[1].conflicts.length === 0,
  features: out.features.questions === 2048 && out.features.aliases > 0,
  games:
    games.tested === 131_072 && games.wins === 23_177 && games.rows === 292_420,
  trees: games.trees === 25_386,
  traces: games.traces === 70_240,
  controls: games.rejected === games.tested,
  held:
    out.held.length === 2 &&
    out.held[0].depth === 3 &&
    out.held[0].treeCount === 10 &&
    out.held[0].traces === 70 &&
    out.held[1].depth === null,
  order: out.projections.data.metrics.order,
  loss: out.basic.changed.length === out.basic.original.length + 1,
  cheaper:
    cost.next.nodes < cost.previous.nodes &&
    cost.next.sites < cost.previous.sites,
  parity: false,
};
invariant.deepEqual(
  Object.keys(metrics).filter((k) => !metrics[k]),
  ["cheaper", "parity"]
);
console.log(JSON.stringify({ metrics, out, cost, games, laws, frozen }));
