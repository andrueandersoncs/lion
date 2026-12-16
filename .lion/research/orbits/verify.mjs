import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { typescript } from "../match/census.mjs";
import { audit } from "./audit.mjs";
import { changed } from "./changed.mjs";
import { checkEquations } from "./equations.mjs";
import { controls } from "./orders.mjs";
import { run } from "./pairs.mjs";

const law = audit(),
  equations = checkEquations(),
  checks = controls(),
  selector = await changed(),
  result = await run();
const { summary: s } = result;
invariant.equal(s.paired, 61);
invariant.equal(s.classes, 6266);
invariant.equal(s.modules, 29);
invariant.equal(s.previous, 31);
invariant.equal(s.identical, 49);
invariant.equal(equations.mutations, s.paired);
invariant.equal(equations.proof.length, s.paired);
invariant.deepEqual(
  selector.map((x) => [x.classes, x.failures, x.visible]),
  [
    [26, 4, 4],
    [62, 2, 0],
  ]
);
invariant.equal(checks.stock.total, 106);
invariant.equal(checks.stock.changed, 11);
const tools = ["language", "orders", "pairs", "target", "equations"];
const source = Object.fromEntries(
  tools.map((n) => [
    `${n}.mjs`,
    readFileSync(new URL(`${n}.mjs`, import.meta.url), "utf8"),
  ])
);
const c = typescript(source);
const lens = ["Orbits", "Equations"].map((n) => {
  const text = readFileSync(
    new URL(`../../proofs/orbits/${n}.lean`, import.meta.url),
    "utf8"
  );
  return {
    name: n,
    bytes: Buffer.byteLength(text),
    lines: text.split("\n").length - 1,
  };
});
const added = { nodes: c.raw.nodes, sites: c.total, bytes: c.raw.bytes, lens };
const metrics = {
  law: law.proof.length === 10 && law.rejected === 20,
  all: s.total === 295 && result.excluded.length + s.paired === s.total,
  ten: s.paired >= 10,
  newModule: s.newModules.length > 0,
  equal: s.mismatches === 0,
  omission: checks.omission,
  chain: checks.chain,
  constant: checks.constant,
  selector: selector.every((x) => x.failures > 0),
  held: checks.held,
  cost: added.nodes > 0 && added.sites > 0,
};
invariant.ok(Object.values(metrics).every((x) => x === true));
console.log(
  JSON.stringify({ metrics, law, equations, checks, selector, added, result })
);
