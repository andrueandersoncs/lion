import invariant from "node:assert/strict";
import { runInThisContext } from "node:vm";
import { compile } from "./language.mjs";

export function move() {
  const original = "(a,b)=>{if(a() == b()) return true; return false;}";
  const extracted =
    "(a,b)=>{const value = a() == b(); if(value) return true; return false;}";
  const test = (source, first) => {
    const calls = [];
    const code = compile(source);
    const result = runInThisContext(code)(
      () => {
        calls.push("read");
        return first;
      },
      () => {
        calls.push("act");
        return false;
      }
    );
    return { source, code, result, calls };
  };
  const before = test(original, true);
  const after = test(extracted, true);
  const explicit = test(extracted.replace("==", "&&"), true);
  invariant.deepEqual(before.calls, ["read", "act"]);
  invariant.deepEqual(after.calls, ["read"]);
  invariant.notEqual(before.result, after.result);
  invariant.equal(explicit.result, before.result);
  invariant.deepEqual(explicit.calls, before.calls);
  return { before, after, explicit };
}
