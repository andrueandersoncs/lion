import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { evalLionSync } from "@lionlang/core";
import { cases } from "../requests/cases.mjs";
import { interpret as previous } from "../requests/lion.mjs";
import { interpret } from "./lion.mjs";

const decode = (p) => JSON.parse(JSON.stringify(p));
const invoke = (fn, p) => {
  try {
    return { value: fn(decode(p)) };
  } catch (e) {
    return { error: e._tag ?? e.name, message: e.message };
  }
};

export function example({
  current = true,
  changed = true,
  other = false,
  kind = "together",
  level = 0,
  width = 0,
  bad = 0,
  id = 1,
  active = 11,
  inactive = 22,
} = {}) {
  const grant = ["g", id],
    test = ["g", id + 1];
  const check = ["proof/valid?", "p", ["quote", grant]];
  const invert = (x) => ["cond", [x, false], ["else", true]];
  const denied = current ? invert(check) : check;
  const stop = ["number/divide", 1, 0],
    yes = bad === 1 ? stop : active,
    no = bad === 2 ? stop : inactive;
  const wait = ["cond", [test, true], ["else", true]];
  const prefix = Array.from({ length: width }, () => [false, stop]);
  const outside = ["cond", [wait, no]];
  const together = ["cond", ...prefix, [denied, yes], [wait, no]];
  const part = ["cond", [denied, stop], ["else", true]];
  const expression = {
    together,
    split: ["cond", ...prefix, [denied, yes], ["else", outside]],
    data: { wait, check },
    leaf: ["cond", [denied, stop], ["else", { wait, check }]],
    read: ["begin", wait, check],
    match: [
      "match",
      wait,
      [true, ["lambda", ["x"], check]],
      ["lambda", ["x"], stop],
    ],
    lookup: [
      "match",
      test,
      [true, ["lambda", ["x"], "x"]],
      ["lambda", ["x"], check],
    ],
    eval: ["eval", ["quote", together]],
    earlier: ["begin", part, wait, no],
    later: ["begin", part, ["begin", wait, no]],
    control: ["cond", [denied, yes], [test, no], ["else", check]],
    held: ["cond", [denied, stop], ["else", ["cond", [wait, check]]]],
    recovered: ["begin", ["cond", [denied, 1], ["else", stop]], wait, no],
    repeat: ["begin", ["begin", part, wait], no],
    proof: {
      old: check,
      why: ["why", grant],
      actual: ["proof/prove", grant],
      again: ["begin", test, check],
    },
    row: {
      check,
      goal: ["query", ["g", "?i"]],
      answers: ["find", "?i", ["g", "?i"]],
    },
  }[kind];
  if (expression === undefined) {
    throw new Error("Unknown probe");
  }
  let term = expression;
  const next = current !== changed;
  const write = (v) => [v ? "fact" : "retract", grant];
  for (let i = 0; i < level; i++) {
    term = ["assuming", write(i % 2 === 0 ? next : !next), term];
  }
  return decode([
    "begin",
    ["relation", "g", ["x"]],
    ["fact", grant, ...(other ? [test] : [])],
    ["define", "p", ["proof/prove", grant]],
    ...(current ? [] : [write(false)]),
    ["assuming", write(level === 0 ? next : !next), term],
  ]);
}

export function matrix(run = evalLionSync) {
  const distinct = new Set(),
    byKind = {},
    digest = createHash("sha256"),
    disagree = [],
    old = {};
  let trials = 0,
    errors = 0,
    oldTrials = 0,
    misses = 0;
  for (const kind of [
    "together",
    "split",
    "data",
    "leaf",
    "read",
    "match",
    "lookup",
    "eval",
    "earlier",
    "later",
    "control",
    "held",
    "recovered",
    "repeat",
    "proof",
    "row",
  ]) {
    const counts = { trials: 0, errors: 0, differences: 0 };
    for (let bits = 0; bits < 8; bits++) {
      for (const level of [0, 1, 2]) {
        for (const width of [0, 3]) {
          for (const bad of [0, 1, 2]) {
            const params = {
              current: Boolean(bits & 1),
              changed: Boolean(bits & 2),
              other: Boolean(bits & 4),
              kind,
              level,
              width,
              bad,
            };
            const p = example(params);
            const key = JSON.stringify(p);
            if (distinct.has(key)) {
              continue;
            }
            distinct.add(key);
            const native = invoke(run, p),
              candidate = invoke(interpret, p);
            if (!same(candidate, native)) {
              if (disagree.length < 6) {
                disagree.push({ params, native, candidate });
              }
              counts.differences++;
              misses++;
            }
            if (
              [
                "together",
                "split",
                "control",
                "data",
                "leaf",
                "held",
                "row",
              ].includes(kind) &&
              bad === 0
            ) {
              const prior = invoke(previous, p);
              oldTrials++;
              if (!same(prior, native)) {
                old[kind] = (old[kind] ?? 0) + 1;
              }
            }
            counts.trials++;
            counts.errors += Number("error" in native);
            digest.update(JSON.stringify([p, native, candidate]));
          }
        }
      }
    }
    trials += counts.trials;
    errors += counts.errors;
    byKind[kind] = counts;
  }
  const witnesses = Object.fromEntries(
    [
      "together",
      "split",
      "read",
      "data",
      "earlier",
      "later",
      "recovered",
      "held",
    ].map((kind) => [kind, invoke(run, example({ kind }))])
  );
  return {
    trials,
    errors,
    byKind,
    misses,
    disagree,
    oldTrials,
    old,
    witnesses,
    digest: digest.digest("hex"),
  };
}

export function legacy(run = evalLionSync) {
  const digest = createHash("sha256");
  let total = 0;
  for (const { program } of cases()) {
    const native = run(program),
      candidate = interpret(program);
    invariant.deepEqual(candidate, native);
    digest.update(JSON.stringify([program, native, candidate]));
    total++;
  }
  return { total, sha256: digest.digest("hex") };
}

if (import.meta.main) {
  console.log(
    JSON.stringify(process.argv.includes("--legacy") ? legacy() : matrix())
  );
}
