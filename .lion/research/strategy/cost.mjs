import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { typescript } from "../match/census.mjs";
import { valid } from "./check.mjs";
import { direct, games } from "./oracle.mjs";
import { plan } from "./solve.mjs";
export function cost() {
  const size = (...names) => {
    const counts = typescript(
      Object.fromEntries(
        names.map((n) => [
          n,
          readFileSync(join(import.meta.dirname, n), "utf8"),
        ])
      )
    );
    return { ...counts.raw, sites: counts.total };
  };
  return {
    shared: size("../signed/language.mjs"),
    compiler: size("game.mjs", "solve.mjs"),
    checker: size("check.mjs"),
    adapter: size("grant.mjs"),
    driver: size("run.mjs"),
    reference: size("oracle.mjs"),
  };
}
if (import.meta.main) {
  // Time every matrix. A fixed stride would hold low-order edges constant.
  const sample = [...games()];
  invariant.equal(sample.length, 131_072);
  const answers = sample.map(plan);
  function median(fn) {
    const run = () => {
      const start = performance.now();
      let passed = 0;
      for (let j = 0; j < sample.length; j++) {
        passed += Number(fn(sample[j], answers[j]));
      }
      return [performance.now() - start, passed];
    };
    run();
    return Array.from({ length: 7 }, run).sort(([a], [b]) => a - b)[3];
  }
  const timing = {
    sample: sample.length,
    search: median((g) => plan(g).rows[0][1] !== null),
    check: median((g, cert) => valid(g, cert)),
    direct: median((g) => direct(g).depth !== null),
  };
  invariant.equal(timing.search[1], timing.direct[1]);
  invariant.equal(timing.check[1], sample.length);
  console.log(JSON.stringify({ timing, cost: cost() }));
}
