import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { bound, example } from "./bound.mjs";
import { problem } from "./oracle.mjs";
import { search } from "./solve.mjs";
import { examples, extraRead, tables } from "./tables.mjs";
import { analyze } from "./view.mjs";

const row = (n, mask) =>
  Array.from({ length: n }, (_, i) => i).filter((i) => mask & (2 ** i));
const normalize = (cuts) =>
  [...new Set(cuts.map((x) => JSON.stringify(x)))]
    .map((x) => JSON.parse(x))
    .sort();
export function replay(dir) {
  const input = [],
    expected = [];
  let omitted = 0;
  const check = (size, family, receipt) => {
    input.push({ size, family, tree: receipt.tree });
    expected.push(receipt.cuts);
    const invalid = [{ pending: true }];
    if (receipt.tree.support?.length) {
      const { support, children } = receipt.tree;
      invalid.push(
        { support, children: children.slice(1) },
        { support: support.slice(1), children: children.slice(1) },
        { success: true }
      );
    } else if (receipt.tree.success) {
      invalid.push({ support: [], children: [] });
    }
    for (const tree of invalid) {
      input.push({ size, family, tree });
      expected.push(null);
      omitted++;
    }
  };
  for (let mask = 0; mask < 256; mask++) {
    const family = row(8, mask).map((i) => row(3, i));
    const instance = problem(3, family);
    check(3, family.toReversed(), search(instance));
  }
  const observed = bound();
  const checks = [];
  for (const test of observed.cases) {
    const e = example(test.count, test.position);
    const { verified, sensitivity, proposals, receipt } = analyze(e.base);
    invariant.deepEqual(sensitivity, test.native);
    invariant.ok(verified);
    invariant.deepEqual(proposals, [e.cut.map((id) => ["leaf", id])]);
    const names = ["a", ...e.supports[1]];
    const family = e.supports.map((xs) => xs.map((id) => names.indexOf(id)));
    check(names.length, family, receipt);
    checks.push({
      position: test.position,
      visits: receipt.visits,
      price: receipt.cost,
      proposals,
      verified,
    });
  }
  const positives = expected.length - omitted;
  const register = (p, r) => {
    const packed = { ...p, size: p.initial.length };
    input.push(
      { ...packed, tree: r.tree },
      { ...packed, tree: { pending: true } },
      {
        ...packed,
        tree: r.tree.success
          ? { support: [], children: [] }
          : { success: true },
      }
    );
    expected.push(r.cuts, null, null);
    omitted += 2;
  };
  const reads = {
    tables: tables(register),
    examples: examples(register),
    extra: extraRead(register),
  };
  const text = JSON.stringify(input);
  const run = execFileSync(
    "lean",
    ["--run", ".lion/proofs/changes/Read.lean"],
    {
      input: `${text}\n`,
      maxBuffer: 16 * 1024 * 1024,
      encoding: "utf8",
      env: { ...process.env, LEAN_PATH: dir },
    }
  )
    .trim()
    .split("\n");
  const solutions = JSON.parse(run.pop());
  invariant.equal(solutions.length, expected.length);
  for (const [index, result] of solutions.entries()) {
    const cuts = result?.all ?? null;
    if (cuts === null) {
      invariant.equal(expected[index], null, index.toString());
      continue;
    }
    const price = cuts.reduce(
      (n, c) => Math.min(n, c.length),
      Number.POSITIVE_INFINITY
    );
    const minima = normalize(cuts.filter((c) => c.length === price));
    invariant.deepEqual(normalize(result.minima), minima, index.toString());
    invariant.deepEqual(minima, expected[index], index.toString());
  }
  const digest = (s) => createHash("sha256").update(s).digest("hex");
  return {
    observed,
    checks,
    accepted: expected.length - omitted,
    positives,
    reads,
    rejected: omitted,
    decoder: run,
    input: digest(text),
    output: digest(JSON.stringify(solutions)),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(replay(process.argv[2])));
}
