import invariant from "node:assert/strict";
import { proof } from "./audit.mjs";
import { census } from "./census.mjs";
import { deep, delays, edits, labels, partial } from "./controls.mjs";
import { cost } from "./cost.mjs";
import { compare } from "./grants.mjs";
import permission from "./permission.json";
import { ask } from "./run.mjs";
import slack from "./slack.json";

const binary = census(),
  grants = await compare(),
  delay = delays(),
  replies = labels(),
  blocked = partial(),
  edit = edits(),
  large = deep(8),
  sizes = cost();
invariant.deepEqual(ask(slack, 1n).program, delay.trees[1]);
invariant.deepEqual(
  ask(permission).choices.map((x) => x.edits),
  edit.edits
);
invariant.equal(ask(permission).least, String(edit.price));
invariant.deepEqual(binary.cases, { 0: 107_895, 1: 21_064, 2: 2065, 4: 48 });
invariant.equal(binary.programs, 25_386);
invariant.equal(binary.extra, 888);
invariant.equal(binary.tied, 2113);
invariant.equal(grants.leaves, 1148);
invariant.equal(grants.extra, 30);
invariant.equal(replies.attacks, 16);
invariant.equal(
  sizes.all.sites,
  sizes.shared.sites +
    sizes.forest.sites +
    sizes.proposal.sites +
    sizes.changes.sites +
    sizes.grants[1].sites
);
const law = proof();
const has = (name) => law.proof.some((x) => x.includes(`.${name}'`));
const metrics = {
  law:
    [
      "allCheapest",
      "exactPlans",
      "signedLayer",
      "proposal",
      "Controls.slack",
      "independent",
    ].every(has) && law.rejected >= 12,
  binary: binary.tested === 131_072 && binary.tiedFirst === 1273,
  grants: grants.families === 421 && grants.must === 20 && grants.may === 210,
  independent: replies.independent === 4 && replies.merged === 2,
  slack: delay.trees.length === 2 && delay.local === 1 && delay.later === 3,
  order:
    replies.paths.length === 3 &&
    replies.paths[0][1][0] === replies.paths[2][1][0],
  partial:
    blocked.some((x) => x[3] === null) &&
    blocked.some((x) => x[3] !== null) &&
    edit.decisions[6][1] === null,
  changes: edit.once === 1 && edit.edits.length === 2 && edit.price === 2,
  sharing: BigInt(large.programs) >= BigInt(large.nodes) * 1000n,
  growth:
    sizes.all.nodes > sizes.first.nodes && sizes.all.sites > sizes.first.sites,
  parity: false,
};
console.log(
  JSON.stringify({
    metrics,
    binary,
    grants,
    delay,
    replies,
    blocked,
    edit,
    large,
    sizes,
    law,
  })
);
