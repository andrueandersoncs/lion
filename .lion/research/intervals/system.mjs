import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { install as basis } from "../breadth/system.mjs";
import { typescript } from "../match/census.mjs";
import { compare } from "./compare.mjs";
export async function install(dir) {
  const base = await basis(dir);
  const target = join(dir, "restored"),
    entry = join(target, "packages/core/dist/index.mjs");
  const code = readFileSync(new URL("intervals.mjs", import.meta.url), "utf8");
  const c = typescript({ "intervals.mjs": code });
  const extra = { nodes: c.raw.nodes, bytes: c.raw.bytes, sites: c.total };
  const candidate = Object.fromEntries(
    Object.entries(extra).map(([k, v]) => [k, base.candidate[k] + v])
  );
  for (const name of ["breadth", "intervals"]) {
    mkdirSync(join(target, name));
  }
  for (const name of ["groups.mjs", "bids.json"]) {
    renameSync(join(target, name), join(target, "breadth", name));
  }
  for (const name of ["intervals.mjs", "offers.json"]) {
    copyFileSync(
      join(import.meta.dirname, name),
      join(target, "intervals", name)
    );
  }
  const live = JSON.parse(
    execFileSync(
      "bun",
      [
        "intervals/intervals.mjs",
        "intervals/offers.json",
        "../packages/core/dist/index.mjs",
      ],
      { cwd: target, encoding: "utf8" }
    )
  );
  const results = compare(await import(entry));
  invariant.deepEqual(live.before, [[4, 1]]);
  invariant.equal(live.verified, true);
  invariant.equal(live.plan.cost, 3);
  invariant.deepEqual(live.plan.best, [{ must: [0, 2, 4], may: [0, 2, 4] }]);
  invariant.equal(live.calls, results.observed.calls);
  invariant.equal(live.answers, results.observed.answers);
  return {
    report: base.report,
    original: base.candidate,
    extra,
    candidate,
    strict: base.strict + extra.sites,
    live,
    ...results,
  };
}
export async function run(output) {
  const temp = output ? null : mkdtempSync(join(tmpdir(), "lion-intervals-"));
  try {
    return await install(temp ? join(temp, "test") : resolve(output));
  } finally {
    if (temp) {
      rmSync(temp, { recursive: true, force: true });
    }
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(await run(process.argv[2])));
}
