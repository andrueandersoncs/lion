import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { instantiate } from "../rank/observe.mjs";
import { compileGround } from "../signed/ground.mjs";
import { native, programs } from "../signed/native.mjs";
import { audit } from "./audit.mjs";
import { check, price, solve } from "./balance.mjs";
import { challenge } from "./challenge.mjs";
import { crosscheck, prices } from "./prices.mjs";

function queries() {
  const { rows, issues, counts } = native();
  invariant.deepEqual(issues, []);
  const sum = createHash("sha256");
  let seen = 0;
  for (const { program, expected } of programs(rows)) {
    const { basis, requested, either } = compileGround(program);
    const p = instantiate(basis, 0);
    const t = solve(p);
    invariant.ok(check(p, t));
    const holds = (x) => (x < 0 ? price(p, t[-1 - x][1]) : t[x][0]) <= p.length;
    const found =
      holds(requested) || (either && holds(-1 - requested)) ? [{}] : [];
    invariant.deepEqual(found, expected);
    sum.update(JSON.stringify([program, found]));
    seen++;
  }
  return { seen, counts, digest: sum.digest("hex") };
}

const raw = challenge();
const nativeResults = queries();
const cost = prices();
const cases = crosscheck();
const laws = audit();
invariant.equal(cases.programs, raw.programs);
invariant.equal(laws.compare.tested, raw.tested);
invariant.equal(laws.compare.accepted, raw.accepted);
invariant.equal(raw.multi.tested, 102_400);
invariant.equal(raw.random.damaged, 4592);
invariant.equal(raw.shortWrong, 304);
invariant.equal(raw.naiveWrong, 993);
const metrics = {
  ...raw.metrics,
  queries:
    nativeResults.seen === 6144 &&
    nativeResults.digest ===
      "0fa7fcc391c59fe9423ce9fb3f41e974a3427ce96924b53b19654b3d1d3230ca",
  edits: cases.edits === 15_360,
  games:
    cases.tested === 131_072 &&
    cases.trees === 25_386 &&
    cases.digest ===
      "e53f486aa5aea316c626671fa0dc6198cddba5ea36cebfb4093632fa38954ed4",
  indexed:
    cost.deep.count === String(2n ** 256n) &&
    cost.deep.indices.length === 4 &&
    cost.delays.count === "2" &&
    cost.none.count === "0",
  local: cost.clauses.smaller,
  joint: cost.matched.smaller,
  laws: laws.proof.length === 38 && laws.rejected === 31,
  parity: false,
};
invariant.deepEqual(
  Object.keys(metrics).filter((k) => !metrics[k]),
  ["local", "joint", "parity"]
);
console.log(JSON.stringify({ metrics, raw, nativeResults, cost, cases, laws }));
