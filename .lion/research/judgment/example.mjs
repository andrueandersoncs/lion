// Run in a fresh process against the independently generated package.
import invariant from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function exercise({ evalLionSync, createDatabase }, findEvidence) {
  const database = createDatabase();
  const run = (expr) => evalLionSync(expr, { database });
  const earlier = ["owns", "Ada", 1],
    later = ["owns", "Ben", 1];
  run([
    "begin",
    ["relation", "owns", ["name", "id"]],
    ["fact", earlier, later],
  ]);
  const prove = (x) => JSON.parse(JSON.stringify(run(["proof/prove", x])));
  const a = prove(earlier),
    b = prove(later);
  const domain = [{ ...a, vacuous: true }, a, b];
  const observe = (claim) => {
    const { kind, index, cost, trace, witness } = findEvidence(
      run,
      domain,
      claim
    );
    if (kind === "accept") {
      invariant.equal(witness, domain[index]);
    }
    return { kind, index, cost, trace };
  };
  const first = observe(),
    requested = observe(later);
  run(["retract", earlier]);
  const withdrawn = observe(),
    lost = observe(earlier);
  run(["fact", earlier]);
  const restored = observe();
  invariant.deepEqual(
    [first.index, requested.index, withdrawn.index, lost.index, restored.index],
    [1, 2, 2, -1, 1]
  );
  invariant.deepEqual(first, restored);
  invariant.deepEqual(lost, {
    kind: "reject",
    index: -1,
    cost: 3,
    trace: [false, false, false],
  });
  return { first, requested, withdrawn, lost, restored };
}

if (import.meta.main) {
  const base = process.argv[2];
  const load = (name) => import(pathToFileURL(resolve(base, name)).href);
  const { findEvidence } = await load("source/ask.mjs");
  const core = await load("restored/packages/core/dist/index.mjs");
  console.log(JSON.stringify(exercise(core, findEvidence)));
}
