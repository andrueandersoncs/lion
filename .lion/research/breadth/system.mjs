import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { typescript } from "../match/census.mjs";
import { system } from "../preference/system.mjs";
import { compare } from "./compare.mjs";
import { held } from "./held.mjs";
import { native } from "./native.mjs";
export async function install(dir) {
  const base = await system(dir);
  const target = join(dir, "restored"),
    entry = join(target, "packages/core/dist/index.mjs");
  const code = readFileSync(new URL("groups.mjs", import.meta.url), "utf8");
  const c = typescript({ "groups.mjs": code });
  const extra = { nodes: c.raw.nodes, bytes: c.raw.bytes, sites: c.total };
  const candidate = Object.fromEntries(
    Object.entries(extra).map(([k, v]) => [k, base.cost.after[k] + v])
  );
  for (const name of ["groups.mjs", "bids.json"]) {
    copyFileSync(join(import.meta.dirname, name), join(target, name));
  }
  const live = JSON.parse(
    execFileSync(
      "bun",
      ["groups.mjs", "bids.json", "./packages/core/dist/index.mjs"],
      { cwd: target, encoding: "utf8" }
    )
  );
  const { evalLionSync: run } = await import(entry);
  const cases = compare(run);
  invariant.deepEqual(live.actual, cases.example.actual);
  invariant.equal(live.groups, cases.example.hits);
  invariant.equal(live.answers, cases.example.values);
  invariant.equal(live.valid, true);
  return {
    report: base.report,
    original: base.cost.after,
    extra,
    candidate,
    strict: base.cost.strict + extra.sites,
    cases,
    live,
    gate: native(run),
    join: held(run),
  };
}
export async function run(output) {
  const temp = output ? null : mkdtempSync(join(tmpdir(), "lion-breadth-"));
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
