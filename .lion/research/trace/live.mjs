// Exercise the real proposal presenter, both world readers, certificate
// kernel and approval path. Only the control program and validation differ.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { safeStdlib } from "../../../packages/core/src/modules/index.ts";
import { certifySet } from "../../../packages/core/src/modules/planning/coverage.ts";
import { createPlanner } from "../../../packages/core/src/modules/planning/make-true.ts";
import {
  digest,
  runtimeFor,
} from "../../../packages/core/src/modules/planning/runtime.ts";
import { patch } from "./public.mjs";

const runtime = runtimeFor(() => safeStdlib);
const root = resolve("packages/core/src/modules/planning");
const original = readFileSync(join(root, "make-true.ts"), "utf8");
export async function planner(which) {
  if (which === "native") {
    return createPlanner(runtime);
  }
  const dir = mkdtempSync(join(tmpdir(), "lion-ordered-"));
  try {
    const file = join(dir, "make-true.ts");
    const body = patch(original, which).replace(
      /from "(\.[^"]+|@\/errors\/evaluation)"/g,
      (_, name) =>
        `from ${JSON.stringify(resolve(root, name === "@/errors/evaluation" ? "../../errors/evaluation.ts" : name))}`
    );
    writeFileSync(file, body, { flag: "wx" });
    return (await import(file)).createPlanner(runtime);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
export function problem(costs, budget, both = false) {
  const a = ["on", 0],
    b = ["on", 1];
  return {
    revision: "r1",
    program: ["begin", ["relation", "on", ["id"]]],
    goal: [both ? "and" : "or", a, b],
    actions: costs.map((cost, i) => ({
      id: String(i),
      cost,
      edit: ["fact", ["on", i]],
    })),
    budget,
    preserve: [],
  };
}

const resigned = ({ digest: _, ...p }) => ({ ...p, digest: digest(p) });
export function exercise(p, solvers) {
  const proposals = solvers.map((s) => s.makeTrue(p)),
    a = proposals[0];
  const results = [];
  for (const [i, solver] of solvers.entries()) {
    invariant.deepEqual(proposals[i], a);
    invariant.ok(solver.verifyChange(p, a));
    invariant.ok(solvers[0].verifyChange(p, proposals[i]));
    invariant.ok(!solver.verifyChange({ ...p, revision: "r2" }, a));
    invariant.throws(() => solver.approveChange(p, a, `${a.digest}0`));
    if (a.status === "optimal") {
      results.push(solver.approveChange(p, a, a.digest));
    } else {
      invariant.throws(() => solver.approveChange(p, a, a.digest));
      results.push(null);
    }
  }
  for (const x of results) {
    invariant.deepEqual(x, results[0]);
  }
  return { answer: a, snapshot: results[0] };
}
export async function live() {
  const solvers = await Promise.all(
    ["native", "candidate", "repeat"].map(planner)
  );
  const hash = createHash("sha256"),
    states = { optimal: 0, incomplete: 0, impossible: 0 };
  let tested = 0,
    attacks = 0;
  const witnesses = [];
  for (const costs of [
    [1, 1],
    [2, 1],
    [1, 2],
    [2, 2],
  ]) {
    for (const both of [false, true]) {
      for (let d = 0; d <= 5; d++) {
        const p = problem(costs, d, both);
        const { answer: a, snapshot } = exercise(p, solvers);
        const v = a.visits;
        states[a.status]++;
        tested++;
        if (d === 2 && !both) {
          witnesses.push({
            costs,
            status: a.status,
            cost: a.cost,
            path: v.map((x) => x.path),
            record: a.coverage?.obligations ?? null,
          });
        }
        const broken = [
          { ...a, visits: [...v, { path: [], state: "open", failed: -1 }] },
          {
            ...a,
            status: a.status === "incomplete" ? "optimal" : "incomplete",
          },
          { ...a, cost: (a.cost ?? 0) + 1 },
          { ...a, basis: "moved" },
        ];
        if (v.length) {
          broken.push(
            { ...a, visits: v.slice(1) },
            { ...a, visits: v.with(0, { ...v[0], failed: v[0].failed + 1 }) }
          );
        }
        if (v.length > 1) {
          broken.push({ ...a, visits: v.toReversed() });
        }
        if (a.coverage) {
          broken.push({
            ...a,
            coverage: {
              ...a.coverage,
              obligations: a.coverage.obligations + 1,
            },
          });
        }
        for (const altered of broken) {
          const bad = resigned(altered);
          for (const solver of solvers) {
            invariant.equal(solver.verifyChange(p, bad), false);
          }
          attacks++;
        }
        hash.update(JSON.stringify([p, a, snapshot]));
      }
    }
  }
  const no = problem([1, 1], 6);
  no.goal = ["on", 3];
  const fail = exercise(no, solvers);
  invariant.equal(fail.answer.status, "impossible");
  const keys = ["root", "root,0", "root,0,1", "root,1", "root,1,0"];
  const clean = certifySet(runtime, keys, keys);
  invariant.equal(clean.obligations, keys.length);
  const omissions = [];
  for (const drop of keys) {
    invariant.throws(
      () =>
        certifySet(
          runtime,
          keys,
          keys.filter((k) => k !== drop)
        ),
      /Incomplete search certificate/
    );
    omissions.push(drop);
  }
  states.impossible++;
  tested++;
  invariant.deepEqual(
    witnesses.map((w) => w.status),
    ["optimal", "incomplete", "optimal", "optimal"]
  );
  return {
    tested,
    states,
    witnesses,
    attacks,
    omissions,
    digest: hash.digest("hex"),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(await live()));
}
