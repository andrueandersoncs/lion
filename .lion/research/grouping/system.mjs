import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { held } from "../focus/held.mjs";
import { typescript } from "../match/census.mjs";
import { system } from "../seed/system.mjs";
import { compare, source } from "./compare.mjs";
import { controls } from "./controls.mjs";
import { grouping } from "./group.mjs";
import { scale } from "./scale.mjs";

export async function install(dir) {
  const base = await system(dir);
  const target = join(dir, "restored"),
    entry = join(target, "packages/core/dist/index.mjs");
  const code = readFileSync(new URL("group.mjs", import.meta.url), "utf8");
  const c = typescript({ "group.mjs": code });
  const extra = { nodes: c.raw.nodes, bytes: c.raw.bytes, sites: c.total };
  const candidate = Object.fromEntries(
    Object.entries(extra).map(([k, v]) => [k, base.cost.after[k] + v])
  );
  copyFileSync(
    join(import.meta.dirname, "group.mjs"),
    join(target, "group.mjs")
  );
  copyFileSync(
    join(import.meta.dirname, "../focus/selection.json"),
    join(target, "selection.json")
  );
  const live = JSON.parse(
    execFileSync(
      "bun",
      ["group.mjs", "selection.json", "./packages/core/dist/index.mjs"],
      { cwd: target, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" }
    )
  );
  invariant.equal(live.plans.protect.proposal.cost, 7);
  invariant.ok(live.counts.valid && live.evidence.valid);
  const { createSession } = await import(entry);
  const test = source(held());
  const f = grouping(createSession, { ...test, budget: 3 });
  const record = f.plan("single");
  invariant.equal(record.proposal.status, "incomplete");
  invariant.ok(record.proposal.witness);
  invariant.equal(record.after, undefined);
  invariant.equal(f.check(f.goals.single, record.proposal), true);
  const cases = compare(createSession),
    traps = controls(createSession),
    budget = scale(createSession);
  return {
    report: base.report,
    reference: base.cost.reference,
    original: base.cost.after,
    extra,
    candidate,
    strict: base.cost.strict + extra.sites,
    cases,
    traps,
    budget,
    incumbent: record.proposal.cost,
  };
}
export async function run(output) {
  const dir = output
    ? resolve(output)
    : mkdtempSync(join(tmpdir(), "group-lion-"));
  try {
    return await install(dir);
  } finally {
    if (!output) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(await run(process.argv[2])));
}
