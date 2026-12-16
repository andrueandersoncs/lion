import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { audit } from "../branch/charge.mjs";
import { prepare } from "../direction/system.mjs";
import { inventory } from "../implicit/inventory.mjs";
import { typescript } from "../match/census.mjs";
import { compare, contents, isolated, reference } from "../parity/build.mjs";
import { closure } from "../parity/closure.mjs";
import { checkLean } from "../parity/exact.mjs";
import { thresholds } from "../residual/public.mjs";
import { examples } from "../unit/client.mjs";
import {
  cold,
  dependencies,
  read,
  replacement,
  retired,
  run,
  source,
} from "./boot.mjs";

function count(files, calls = 0) {
  const c = typescript(files);
  return { nodes: c.raw.nodes, sites: c.total + calls, bytes: c.raw.bytes };
}
const choose = (files) => Object.fromEntries(retired.map((f) => [f, files[f]]));
function cost({ files, programs, result }) {
  const original = count(choose(inventory().tool)),
    subset = choose(programs);
  const library = JSON.parse(files["library.json"]);
  const calls = Object.values(subset).flatMap(
    (s) => audit(s, library).applications
  );
  invariant.ok(calls.every((r) => r.name.startsWith("$ask") && !r.hidden));
  const removed = count(subset, calls.length);
  // Keep the complete library. Even definitions that become dead are charged.
  const added = count({ ...replacement(), "cold.mjs": read("cold.mjs") });
  const delta = (baseline, prior) =>
    Object.fromEntries(
      Object.keys(added).map((k) => [k, baseline[k] + added[k] - prior[k]])
    );
  const baseline = result.after;
  const referenceCost = { nodes: 580_803, sites: 29_310, bytes: 4_691_475 };
  const after = delta(baseline, removed);
  return {
    original,
    removed,
    uses: calls.length,
    added,
    baseline,
    after,
    reference: referenceCost,
    alone: delta(referenceCost, original),
    ceiling: referenceCost.sites - baseline.sites + removed.sites,
    strict: after.sites + result.strict - baseline.sites,
  };
}
const build = (path) =>
  execFileSync("node", [resolve(".lion/research/parity/compiler.mjs")], {
    cwd: path,
  });
export async function system(dir) {
  const data = prepare();
  const costs = cost(data);
  const root = join(dir, "source"),
    target = join(dir, "restored");
  const specs = source(join(root, "input"), data.programs);
  for (const [key, value] of Object.entries(data.files)) {
    writeFileSync(join(root, key), value);
  }
  dependencies(dir);
  const before = contents(root);
  run(root, "generate.mjs", target);
  const authored = compare(before, contents(root));
  const { result, independent, checked } = cold(target, specs);
  const path = join(target, "packages/core");
  for (const name of ["bun.lock", "package.json", "vitest.shared.ts"]) {
    copyFileSync(name, join(target, name));
  }
  symlinkSync(resolve("node_modules"), join(target, "node_modules"), "dir");
  build(path);
  copyFileSync(
    resolve(".lion/research/presence/eval.mjs"),
    join(target, "eval.mjs")
  );
  const report = isolated((base) => {
    reference(base);
    build(base);
    const a = contents(base),
      b = contents(path);
    const published = (tree) =>
      new Map(
        [...tree].filter(([f]) => f.startsWith("dist/") || f === "package.json")
      );
    const all = compare(a, b);
    const proof = checkLean(base, path, all.files);
    return {
      input: independent,
      all,
      published: compare(published(a), published(b)),
      checked: proof,
      scope: closure(path),
    };
  });
  const execution = examples(path);
  const api = await thresholds(target);
  return {
    cost: costs,
    authored,
    compiler: result,
    checked,
    report,
    execution,
    api,
  };
}
export async function verify(destination) {
  const dir = destination
    ? resolve(destination)
    : mkdtempSync(join(tmpdir(), "lion-rebuild-"));
  try {
    if (destination) {
      mkdirSync(dir);
    }
    return await system(dir);
  } finally {
    if (!destination) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(await verify(process.argv[2])));
}
