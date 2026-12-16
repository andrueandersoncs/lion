import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { safeStdlib } from "../../../packages/core/src/modules/index.ts";
import { createPlanner } from "../../../packages/core/src/modules/planning/make-true.ts";
import { runtimeFor } from "../../../packages/core/src/modules/planning/runtime.ts";
import { census, typescript } from "../match/census.mjs";
import { controls, seeded } from "./cases.mjs";
import { link } from "./link.mjs";

const project = "packages/core/src/modules/planning/lineage.ts";
const counts = (...names) => {
  const row = typescript(
    Object.fromEntries(
      names.map((n) => [
        n,
        readFileSync(
          n === project ? n : resolve(import.meta.dirname, n),
          "utf8"
        ),
      ])
    )
  );
  return { ...row.raw, sites: row.total };
};
const add = (...rows) =>
  Object.fromEntries(
    ["files", "nodes", "branches", "sites", "bytes", "lines"].map((key) => [
      key,
      rows.reduce((s, row) => s + row[key], 0),
    ])
  );
export function cost() {
  const c = census(),
    native = { ...c.raw, sites: c.implementation.total };
  const replaced = counts(project);
  const retained = add(
    native,
    Object.fromEntries(Object.entries(replaced).map(([k, v]) => [k, -v]))
  );
  const common = counts(
    "../signed/ground.mjs",
    ...["game", "solve", "check", "grant"].map((n) => `../strategy/${n}.mjs`)
  );
  const old = counts("../signed/language.mjs");
  const language = counts("closure.mjs", "language.mjs");
  const adapter = counts("model.mjs", "ground.mjs");
  const testLink = counts("link.mjs"),
    cli = counts("run.mjs");
  const after = add(retained, common, language, adapter);
  const before = add(native, common, old);
  return {
    native,
    retained,
    common,
    replaced,
    old,
    language,
    adapter,
    before,
    after,
    cli,
    testLink,
    withTools: add(after, cli, testLink),
  };
}
if (import.meta.main) {
  const runtime = runtimeFor(() => safeStdlib);
  const planners = [createPlanner, await link()].map((f) => f(runtime));
  const sample = [...seeded(), ...Object.values(controls())];
  const times = [[], []];
  let baseline;
  for (let i = 0; i < 8; i++) {
    for (const j of i % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      const values = sample.map((p) => planners[j].makeTrue(p));
      const ms = performance.now() - start;
      baseline ??= values;
      invariant.deepEqual(values, baseline);
      if (i) {
        times[j].push(ms);
      }
    }
  }
  console.log(
    JSON.stringify({
      cost: cost(),
      timing: {
        problems: sample.length,
        ms: times.map((row) => row.sort((a, b) => a - b)),
        medians: times.map((row) => row[3]),
      },
    })
  );
}
