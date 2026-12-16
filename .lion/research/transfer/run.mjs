import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { evalLionSync, stdlib } from "@lionlang/core";
import { definitionsForSpec } from "../../../packages/metrics/src/extract-ts-barrel.ts";
import { catalog } from "../executed/catalog.mjs";
import { corpus } from "../executed/corpus.mjs";
import { compare, pairs } from "../orbits/pairs.mjs";
import { compile } from "./goal.mjs";

export function check(clauses, entries, loaded) {
  const definitions = definitionsForSpec({
    functions: entries.map((e) => e.f),
  });
  const observed = new Set(),
    environment = { ...stdlib };
  let calls = 0;
  for (const { name } of entries) {
    invariant.ok(!(name in stdlib));
    const fn = loaded[name];
    invariant.equal(typeof fn, "function");
    environment[name] = (...args) => {
      const answer = fn(...args);
      observed.add(name);
      calls++;
      return answer;
    };
  }
  const decisions = [];
  for (const { left, right, ground, literals } of clauses) {
    const { first, samples, pins } = compare(left, right, undefined, literals);
    let witness = null;
    for (let i = 0; i < samples.length; i += 64) {
      const chunk = samples.slice(i, i + 64);
      const request = ["array/make", ...chunk.map((t) => ground(t.args))];
      const a = evalLionSync(["begin", ...definitions, request], {
        environment: stdlib,
      });
      const b = evalLionSync(request, { environment });
      invariant.deepEqual(
        a,
        chunk.map((t) => t.x)
      );
      invariant.deepEqual(
        b,
        chunk.map((t) => t.y)
      );
      witness ??= chunk.find((t) => !(t.x && t.y)) ?? null;
    }
    decisions.push({
      variables: left.params.length,
      pins,
      classes: samples.length,
      first,
      witness,
    });
  }
  return {
    decisions,
    calls,
    observed: [...observed].sort(),
    holds: decisions.every((r) => !r.witness),
  };
}

export async function run() {
  const { rows } = await corpus(),
    all = catalog();
  const groups = Object.groupBy(pairs().entries, (e) => e.path);
  const accepted = [],
    excluded = [];
  for (const [i, r] of rows.entries()) {
    if (r.status !== "source-other") {
      continue;
    }
    const { path, index, name } = r;
    const spec = JSON.parse(readFileSync(path, "utf8"));
    const claim = spec.theorems[index];
    invariant.equal(name, claim.name);
    invariant.deepEqual([path, index], [all[i].path, all[i].index]);
    const bindings = groups[path] ?? [];
    let clauses;
    try {
      clauses = compile(claim.goal, bindings);
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error;
      }
      excluded.push({ path, index, why: error.message });
      continue;
    }
    const item = check(clauses, bindings, await import(resolve(spec.target)));
    invariant.ok(item.observed.every((f) => all[i].mentioned.includes(f)));
    accepted.push({ path, index, ...item });
  }
  const list = accepted.flatMap((r) => r.decisions);
  const summary = {
    inventory: accepted.length + excluded.length,
    claims: accepted.length,
    modules: new Set(accepted.map((r) => r.path)).size,
    conjuncts: list.length,
    quantified: list.filter((c) => c.variables > 0).length,
    representatives: list.reduce((s, r) => s + r.classes, 0),
    largest: Math.max(...list.map((r) => r.classes)),
    different: list.filter((c) => c.first).length,
    claimsFalse: accepted.filter((r) => !r.holds).length,
    observed: accepted.filter((r) => r.calls > 0).length,
    calls: accepted.reduce((s, r) => s + r.calls, 0),
    exports: new Set(
      accepted.flatMap((r) => r.observed.map((f) => `${r.path}#${f}`))
    ).size,
  };
  return { summary, accepted, excluded };
}
if (import.meta.main) {
  console.log(JSON.stringify(await run()));
}
