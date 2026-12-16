import invariant from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { evalLionSync } from "@lionlang/core";
import { reader } from "../term/evidence.mjs";
import { bind, cell } from "./language.mjs";

const native = (g, t, f) => ["cond", [g, t], [true, f]];
const lifted = (g, t, f) => cell(g, t, f, true);
const forms = { native, bind, inline: cell, lifted };
const each = (fn) =>
  Object.fromEntries(Object.entries(forms).map(([k, make]) => [k, fn(make)]));
const fail = ["array/at", ["quote", []], 0];

// Neither the declaration nor any reference spells out the generated name.
// The outer binding is created at run time before entering the conditional.
function dynamic(id, cut) {
  const name = [
    "string/concat",
    ["quote", id.slice(0, cut)],
    ["quote", id.slice(cut)],
  ];
  const change = (op, v) => ["eval", ["array/make", ["quote", op], name, v]];
  return {
    read: ["eval", name],
    declare: (v) => change("define", v),
    write: (v) => change("set!", v),
  };
}

export function capture(id, cut, n, yes, run = evalLionSync) {
  const { read, declare, write } = dynamic(id, cut);
  const equals = ["=", read, n];
  function observe(make) {
    const pick = (v) => (yes ? make(true, v, fail) : make(false, fail, v));
    return run([
      "begin",
      declare(n),
      ["define", "now", pick(read)],
      ["define", "later", pick(["lambda", [], equals])],
      ["define", "escaped", ["later"]],
      ["define", "guarded", make(equals, true, false)],
      pick(write(n + 1)),
      { now: "now", escaped: "escaped", guarded: "guarded", outer: read },
    ]);
  }
  return {
    native: observe(native),
    inline: observe(cell),
    lifted: observe(lifted),
  };
}

// The chosen arm writes a Boolean. A second read of the introduced guard
// binding can make the formerly unchosen failing arm run as well.
export function overwrite(cut, value, run = evalLionSync) {
  const { read, declare, write } = dynamic("saved", cut);
  return each((make) => {
    const branch = make(true, ["begin", write(value), true], fail);
    try {
      return run(["begin", declare(true), branch, read]);
    } catch (error) {
      if (error._tag !== "IndexOutOfBoundsError") {
        throw error;
      }
      return { error: error._tag, message: error.message };
    }
  });
}

// All lower limits must have failed on the first step past the limit.
export function minimum(yes, prefix, run = evalLionSync) {
  const before = Array.from({ length: prefix }, () => ["value/identity", true]);
  return each((make) => {
    const branch = make(
      yes,
      ["value/identity", true],
      ["value/identity", false]
    );
    const program = ["begin", ...before, branch];
    for (let cap = 0; cap <= prefix + 8; cap++) {
      try {
        invariant.equal(run(program, { limits: { maxSteps: cap } }), yes);
        return cap;
      } catch (error) {
        if (error._tag !== "ResourceLimitError") {
          throw error;
        }
        invariant.equal(error.limit, "steps");
        invariant.equal(error.limitValue, cap);
        invariant.equal(error.actual, cap + 1);
      }
    }
    throw new Error("No success in the tested range");
  });
}

// Ask the same existential as a query and as a proof in fresh databases.
// The observer sees the actual proof result through Lion field reads.
export function evidence(present, value, variable, run = evalLionSync) {
  const read = (request) =>
    run([
      "begin",
      ["relation", "r", ["key"]],
      ...(present ? [["fact", ["r", value]]] : []),
      request,
    ]);
  return each((make) => {
    const term = [
      ["lambda", ["p"], make("p", true, false)],
      ["r", variable],
    ];
    const goal = ["exists", [variable], term];
    return {
      value: JSON.parse(JSON.stringify(read(term))),
      query: read(["query", goal]),
      head: read(reader(goal)),
      proof: JSON.parse(JSON.stringify(read(["proof/prove", goal]))),
    };
  });
}

export function scope(run = evalLionSync) {
  const slot = [false, true].map((yes) => capture("slot", 2, 8, yes, run));
  const saved = overwrite(2, false, run);
  const unchanged = overwrite(2, true, run);
  const limits = [false, true].map((yes) => minimum(yes, 0, run));
  const empty = evidence(false, 1, "?x", run);
  const full = evidence(true, 1, "?x", run);
  return {
    metrics: {
      capture:
        slot.every(
          ({ native: a, inline: b }) => a.now === 8 && b.now === null
        ) &&
        saved.native === false &&
        saved.bind.error === "IndexOutOfBoundsError" &&
        unchanged.bind === true,
      suspend: slot.every(
        ({ native: a, inline: b, lifted: c }) =>
          same(a, c) &&
          a.escaped &&
          !b.escaped &&
          a.guarded &&
          !b.guarded &&
          a.outer === 9 &&
          b.outer === 8
      ),
      work: limits.every(
        ({ native: a, bind: b, inline: i, lifted: l }) =>
          a < b && a < i && a < l
      ),
      proof:
        Object.values(empty).every(
          (x) => same(x.query, []) && !x.proof.proved
        ) &&
        Object.values(full).every((x) => same(x.query, [{}])) &&
        full.native.head === null &&
        full.bind.head === "implies" &&
        full.native.proof.proved &&
        full.bind.proof.proved &&
        !full.inline.proof.proved &&
        !full.lifted.proof.proved,
    },
    slot,
    saved,
    unchanged,
    limits,
    empty,
    full,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(scope(), null, 2));
}
