import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { evalLionSync, stdlib } from "@lionlang/core";
import { definitionsForSpec } from "../../../packages/metrics/src/extract-ts-barrel.ts";
import { catalog } from "../executed/catalog.mjs";
import { corpus } from "../executed/corpus.mjs";
import { inventory } from "../implicit/inventory.mjs";
import { constants, evaluate, key, size, source } from "./language.mjs";
import { representatives } from "./orders.mjs";
import { target } from "./target.mjs";

const hash = (text) => createHash("sha256").update(text).digest("hex");
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function compare(left, right, points = representatives, literals = []) {
  const a = constants(left),
    b = constants(right);
  invariant.ok(a && b);
  const types = left.params.map((p) => p[1]);
  invariant.deepEqual(
    types,
    right.params.map((p) => p[1])
  );
  invariant.equal(left.returns, right.returns);
  const pins = [...new Set([...a, ...b, ...literals])].sort((x, y) => x - y);
  const seen = new Set();
  const samples = [];
  let first = null;
  for (const args of points(types, pins)) {
    invariant.equal(args.length, types.length);
    for (const [i, v] of args.entries()) {
      invariant.equal(typeof v, types[i]);
      if (types[i] === "number") {
        invariant.ok(Number.isSafeInteger(v) && !Object.is(v, -0));
      }
    }
    const k = key(args, pins);
    invariant.ok(!seen.has(k), "Duplicate class");
    seen.add(k);
    const x = evaluate(left, args),
      y = evaluate(right, args);
    if (!Object.is(x, y)) {
      first ??= { args, x, y };
    }
    samples.push({ args, x, y });
  }
  invariant.equal(
    BigInt(seen.size),
    size(types, pins),
    "Incomplete enumeration"
  );
  return { samples, first, pins };
}

export function pairs() {
  const known = new Map(catalog().map((row) => [row.path, row.exported]));
  const entries = [],
    excluded = [];
  for (const [path, text] of Object.entries(inventory().specs).sort(
    ([a], [b]) => (a < b ? -1 : 1)
  )) {
    const spec = JSON.parse(text),
      module = readFileSync(spec.target, "utf8");
    const fns = spec.functions.filter(
      (f) => !f.runtimeOnly && f.export !== false
    );
    invariant.deepEqual(
      fns.map((f) => f.name),
      known.get(path)
    );
    for (const f of fns) {
      const name = f.name,
        left = source(f),
        right = target(module, name);
      const record = { path, name };
      if (!(left && right)) {
        excluded.push({
          ...record,
          source: Boolean(left),
          target: Boolean(right),
        });
        continue;
      }
      invariant.ok(constants(right));
      invariant.deepEqual(left.params, right.params);
      invariant.equal(left.returns, right.returns);
      const digest = hash(
        JSON.stringify([hash(text), hash(module), name, left, right])
      );
      entries.push({ ...record, digest, file: spec.target, f, left, right });
    }
  }
  invariant.equal(entries.length + excluded.length, 295);
  return { entries, excluded };
}

export async function run() {
  const { entries, excluded } = pairs();
  const trials = [];
  const prior = await corpus();
  const other = new Map(prior.files.map((f) => [f.path, f.reached]));
  for (const { path, name, file, f, left, right, digest } of entries) {
    const { samples, first, pins } = compare(left, right);
    const actual = (await import(resolve(file)))[name];
    const definitions = definitionsForSpec({ functions: [f] });
    for (let start = 0; start < samples.length; start += 64) {
      const batch = samples.slice(start, start + 64);
      const program = [
        "begin",
        ...definitions,
        ["array/make", ...batch.map(({ args }) => [name, ...args])],
      ];
      const observed = evalLionSync(program, { environment: stdlib });
      invariant.equal(observed.length, batch.length);
      for (const [i, { args, x, y }] of batch.entries()) {
        invariant.equal(observed[i], x, `${name} Lion ${args}`);
        invariant.equal(actual(...args), y, `${name} TypeScript ${args}`);
      }
    }
    const reached = other.get(path);
    trials.push({
      path,
      name,
      digest,
      pins,
      count: samples.length,
      first,
      outputs: hash(JSON.stringify(samples)),
      identical: equal(left.expr, right.expr),
      newModule: !reached.length,
      previous: reached.includes(name),
    });
  }
  const lengths = trials.map((r) => r.count);
  return {
    trials,
    excluded,
    summary: {
      total: entries.length + excluded.length,
      paired: entries.length,
      source: entries.length + excluded.filter((r) => r.source).length,
      target: entries.length + excluded.filter((r) => r.target).length,
      modules: new Set(trials.map((r) => r.path)).size,
      newModules: [
        ...new Set(trials.filter((r) => r.newModule).map((r) => r.path)),
      ],
      previous: trials.filter((r) => r.previous).length,
      identical: trials.filter((r) => r.identical).length,
      classes: lengths.reduce((a, b) => a + b, 0),
      max: Math.max(...lengths),
      mismatches: trials.filter((r) => r.first).length,
    },
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(await run()));
}
