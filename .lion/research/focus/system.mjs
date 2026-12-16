import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { typescript } from "../match/census.mjs";
import { system } from "../seed/system.mjs";
import { compare } from "./compare.mjs";
import { focus } from "./focus.mjs";
import selection from "./selection.json";

function count(file) {
  const c = typescript({
    [file]: readFileSync(new URL(file, import.meta.url), "utf8"),
  });
  return { nodes: c.raw.nodes, sites: c.total, bytes: c.raw.bytes };
}
function controls(createSession) {
  const f = focus(createSession, selection);
  const p = f.plan("absent").proposal;
  invariant.deepEqual(f.before.values, ["Ana", "Ana", "Bo", "Bo"]);
  invariant.equal(p.cost, 3);
  invariant.equal(f.plan("remove").proposal.cost, 1);
  invariant.equal(f.plan("protect").proposal.cost, 7);
  invariant.equal(f.check(f.goals.protect, p), false);
  const s = createSession();
  s.evalSync(selection.program);
  const req = [
    "quote",
    {
      goal: f.goals.absent,
      actions: selection.actions,
      budget: selection.budget,
      preserve: [],
    },
  ];
  // Equal facts in another session do not carry a plan's authority.
  const foreign = s.evalSync(["plan/verify?", req, ["quote", p]]);
  invariant.equal(foreign, false);
  const local = s.evalSync(["plan/make-true", req]);
  invariant.equal(local.cost, p.cost);
  invariant.notEqual(local.revision, p.revision);
  const check = () => s.evalSync(["plan/verify?", req, ["quote", local]]);
  invariant.ok(check());
  const proof = f.why(selection.selected).proof;
  const live = () => s.evalSync(["proof/valid?", ["quote", proof]]);
  invariant.ok(live());
  s.evalSync(selection.actions[0].edit);
  invariant.equal(check(), false);
  invariant.equal(live(), false);
  const low = focus(createSession, { ...selection, budget: 0 }).plan(
    "absent"
  ).proposal;
  invariant.equal(low.status, "incomplete");
  // A witnessed price can still be provisional when a visit limit stops
  // the search. Returning the proposal must not request replay.
  const partial = focus(createSession, { ...selection, budget: 3 }).plan(
    "absent"
  );
  invariant.equal(partial.proposal.status, "incomplete");
  invariant.ok(partial.proposal.witness);
  invariant.equal(partial.after, undefined);
  const impossible = focus(createSession, { ...selection, actions: [] }).plan(
    "absent"
  ).proposal;
  invariant.equal(impossible.status, "impossible");
  return {
    price: p.cost,
    foreign,
    stalePlan: check(),
    staleProof: live(),
    empty: impossible.status,
    limited: low.status,
    provisional: partial.proposal.cost,
  };
}
export async function build(dir) {
  const base = await system(dir);
  const target = join(dir, "restored");
  const entry = join(target, "packages/core/dist/index.mjs");
  const extra = count("focus.mjs"),
    client = count("clients.mjs");
  const candidate = Object.fromEntries(
    Object.entries(extra).map(([k, v]) => [k, base.cost.after[k] + v])
  );
  copyFileSync(
    join(import.meta.dirname, "focus.mjs"),
    join(target, "focus.mjs")
  );
  copyFileSync(
    join(import.meta.dirname, "selection.json"),
    join(target, "selection.json")
  );
  const result = JSON.parse(
    execFileSync(
      "bun",
      ["focus.mjs", "selection.json", "./packages/core/dist/index.mjs"],
      { cwd: target, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" }
    )
  );
  const { createSession } = await import(entry);
  const cases = compare(createSession);
  const simple = controls(createSession);
  invariant.equal(result.plans.absent.proposal.cost, simple.price);
  invariant.equal(result.plans.protect.proposal.cost, 7);
  invariant.equal(result.evidence.filter((t) => t.valid).length, 4);
  return {
    report: base.report,
    reference: base.cost.reference,
    original: base.cost.after,
    extra,
    client,
    candidate,
    strict: base.cost.strict + extra.sites,
    cases,
    simple,
  };
}
export async function run(output) {
  const dir = output
    ? resolve(output)
    : mkdtempSync(join(tmpdir(), "focus-lion-"));
  try {
    return await build(dir);
  } finally {
    if (!output) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(await run(process.argv[2])));
}
