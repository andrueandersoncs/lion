import { readFileSync } from "node:fs";
import { typescript } from "../match/census.mjs";
import { games } from "../strategy/oracle.mjs";
import { search } from "../strategy/solve.mjs";
import { accepts } from "./check.mjs";
import { forest } from "./language.mjs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const size = (...names) => {
  const c = typescript(
    Object.fromEntries(names.map((name) => [name, read(name)]))
  );
  return { ...c.raw, sites: c.total };
};
export function cost() {
  const both = [
    "../signed/language.mjs",
    "../strategy/game.mjs",
    "../strategy/check.mjs",
  ];
  const old = ["../strategy/solve.mjs", "../strategy/grant.mjs"];
  const next = ["language.mjs", "check.mjs", "changes.mjs", "grant.mjs"];
  return {
    shared: size(...both),
    first: size(...both, ...old),
    all: size(...both, ...next),
    rank: size(old[0]),
    forest: size(next[0]),
    proposal: size(next[1]),
    changes: size(next[2]),
    grants: [size(old[1]), size(next[3])],
    cli: size("run.mjs"),
    oracle: size("oracle.mjs"),
  };
}
if (import.meta.main) {
  const results = {};
  const sample = Array.from(games());
  const median = (fn) => {
    const times = [];
    for (let run = 0; run <= 5; run++) {
      const start = performance.now();
      let units = 0;
      for (const g of sample) {
        units += fn(g);
      }
      if (run) {
        times.push(performance.now() - start);
      }
      if (run === 5) {
        return { units, ms: times.sort((a, b) => a - b)[2] };
      }
    }
  };
  results.first = median((g) =>
    Number(search(g).certificate.rows[0][1] !== null)
  );
  results.count = median((g) => Number(forest(g).count));
  results.complete = median((g) => {
    const f = forest(g);
    let checked = 0;
    for (let i = 0n; i < f.count; i++) {
      checked += Number(accepts(g, f.certificate, f.at(i)));
    }
    return checked;
  });
  console.log(JSON.stringify({ sample: sample.length, results, cost: cost() }));
}
