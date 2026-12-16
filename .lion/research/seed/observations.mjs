import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inventory } from "../implicit/inventory.mjs";
import { interpret, primitives } from "./seed.mjs";

const path = "specs/lion-compiler.lion.json";
const compiler = JSON.parse(readFileSync(path, "utf8"));
const syntax = ["quote", "begin", "define", "lambda", "cond", "or", "and"];
export function observed() {
  const names = new Set(compiler.functions.map((f) => f.name));
  const seen = new Map();
  function term(x) {
    if (!x || typeof x !== "object") {
      return;
    }
    const descend = (t) => term(t);
    if (!Array.isArray(x)) {
      Object.values(x).forEach(descend);
      return;
    }
    const [op, ...args] = x;
    if (!names.has(op)) {
      seen.set(op, (seen.get(op) ?? 0) + 1);
    }
    if (op === "quote") {
      return;
    }
    if (op === "lambda") {
      return descend(args[1]);
    }
    if (op === "cond") {
      for (const [test, value] of args) {
        descend(test);
        descend(value);
      }
      return;
    }
    args.forEach(descend);
  }
  for (const { body } of compiler.functions) {
    term(body);
  }
  invariant.deepEqual(
    [...seen.keys()].sort(),
    [...syntax, ...primitives].sort()
  );
  const inputs = inventory().specs;
  const machine = interpret(compiler);
  const reference = machine.emitModuleRaw(compiler, path, []);
  const trials = [];
  // Re-run each original source change. A found use is evidence for a
  // particular implementation only. It is not a minimality argument.
  for (const kind of [
    "equivalentTest",
    "missingNull",
    "lostNilPolicy",
    "oneProducer",
    "changedSibling",
  ]) {
    const altered = structuredClone(compiler);
    if (kind === "oneProducer") {
      altered.functions.find((f) => f.name === "emitFunction").nullAsUndefined =
        false;
    } else if (kind === "lostNilPolicy") {
      for (const f of altered.functions) {
        f.nullAsUndefined = undefined;
      }
    } else if (kind === "changedSibling") {
      const f = altered.functions.find((x) => x.name === "tableConstName");
      f.body = ["quote", "changed"];
    } else {
      const f = altered.functions.find(
        (x) => x.name === "matchStringTableCond"
      );
      function erase(a) {
        if (!Array.isArray(a)) {
          return a;
        }
        if (a[0] === "quote") {
          return a;
        }
        if (
          a[0] === "array/at" &&
          a.length === 3 &&
          a[1] === "last" &&
          a[2] === 1
        ) {
          return [...a, kind === "equivalentTest" ? false : null];
        }
        return a.map(erase);
      }
      f.body = erase(f.body);
    }
    const other = interpret(altered).emitModuleRaw(compiler, path, []);
    invariant.equal(
      other === reference,
      kind === "equivalentTest" || kind === "lostNilPolicy",
      kind
    );
    trials.push([kind, other.length - reference.length]);
  }
  const profiles = Object.keys(inputs);
  invariant.equal(profiles.length, 52);
  return { syntax, counts: Object.fromEntries(seen), trials };
}
if (import.meta.main) {
  console.log(JSON.stringify(observed()));
}
