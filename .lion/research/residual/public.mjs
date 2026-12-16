// Public GF.FAMILY witness, now against an actual build. The emitted
// checkout shares node_modules with the reference, so importing the package
// by name would quietly test the wrong build. Read its own exported entries.
import invariant from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { Effect } from "effect";
import { fixture, publicLimit } from "../family/public.mjs";

const names = ["make", "verify", "replay"];
async function built() {
  const dir = join(realpathSync(process.cwd()), "packages/core");
  const manifest = join(dir, "package.json");
  invariant.equal(realpathSync(manifest), manifest);
  const { name, exports } = JSON.parse(readFileSync(manifest, "utf8"));
  invariant.equal(name, "@lionlang/core");
  const dist = join(dir, "dist");
  invariant.equal(realpathSync(dist), dist);
  for (const child of readdirSync(dist, {
    recursive: true,
    withFileTypes: true,
  })) {
    invariant(child.isFile() || child.isDirectory(), child.name);
  }
  const entry = (id, file) => {
    invariant.equal(exports[id], file);
    const path = resolve(dir, file);
    invariant.equal(realpathSync(path), path);
    return import(pathToFileURL(path).href);
  };
  const effect = (from) => realpathSync(createRequire(from).resolve("effect"));
  invariant.equal(effect(manifest), effect(import.meta.url));
  const core = await entry(".", "./dist/index.mjs");
  const evaluation = await entry("./evaluation", "./dist/evaluation/index.mjs");
  return { core, evaluation };
}

async function inspect(p) {
  const { core, evaluation } = await built();
  const f = fixture(core, p);
  const calls = {};
  for (const name of names) {
    const expr = f.expressions[name],
      expected = f.values[name];
    const {
      value,
      metrics: { steps },
    } = Effect.runSync(
      evaluation.runWithMetrics(expr, core.safeStdlib, { database: f.database })
    );
    invariant.deepEqual(value, expected);
    invariant(Number.isSafeInteger(steps) && steps > 0);
    // Compare the complete proposal, Boolean verifier and replay snapshot in
    // the same live database. Its random instance identifier stays private.
    invariant.deepEqual(f.evaluate(expr, { maxSteps: steps }), expected);
    let actual;
    invariant.throws(
      () => f.evaluate(expr, { maxSteps: steps - 1 }),
      (error) => {
        invariant.equal(error._tag, "ResourceLimitError");
        invariant.equal(error.limit, "steps");
        invariant.equal(error.limitValue, steps - 1);
        actual = error.actual;
        return actual === steps;
      }
    );
    calls[name] = { op: expr[0], steps, below: { cap: steps - 1, actual } };
  }
  const { status, cost, witness } = f.values.make;
  return { calls, status, cost, path: witness.steps.map((s) => s.action.id) };
}

export async function thresholds(root) {
  invariant(isAbsolute(root), "Expected an absolute checkout path");
  const { controls } = await import("../family/cases.mjs");
  const p = controls().recursion;
  const [prior, { stdout }] = await Promise.all([
    publicLimit(),
    promisify(execFile)(
      "bun",
      [
        "--no-install",
        fileURLToPath(import.meta.url),
        "--built",
        JSON.stringify(p),
      ],
      { cwd: root, env: { PATH: process.env.PATH, HOME: process.env.HOME } }
    ),
  ]);
  const result = JSON.parse(stdout);
  const native = names.map((k) => prior.calls[k].steps[0]);
  const counterexample = names.map((k) => prior.calls[k].steps[1]);
  invariant.deepEqual(prior.order, ["native", "candidate"]);
  invariant.deepEqual(native, [1346, 814, 1053]);
  invariant.deepEqual(counterexample, [2370, 1326, 1565]);
  for (const k of ["status", "cost", "path"]) {
    invariant.deepEqual(result[k], prior[k]);
  }
  const candidate = names.map((k) => {
    const old = prior.calls[k],
      now = result.calls[k];
    invariant.equal(now.op, old.op);
    const at = old.boundary.find((row) => row.cap === old.steps[0]);
    invariant.deepEqual(
      at.results.map((r) => r.ok),
      [true, false]
    );
    const below = old.boundary.find((row) => row.cap === old.steps[0] - 1);
    invariant.equal(below.results[0].actual, now.below.actual);
    return now.steps;
  });
  invariant.deepEqual(candidate, native);
  return { equal: true, native, candidate, counterexample, ...result };
}

if (import.meta.main) {
  const arg = process.argv[2];
  console.log(
    JSON.stringify(
      arg === "--built"
        ? await inspect(JSON.parse(process.argv[3]))
        : await thresholds(resolve(arg ?? "."))
    )
  );
}
