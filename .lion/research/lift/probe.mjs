import invariant from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { evalLionSync } from "@lionlang/core";
import { inspect } from "./instrument.mjs";

export function claim(expr, n, observed, same) {
  const equality = ["=", expr, ["quote", observed]];
  const body = ["or", ["!=", "x", n], same ? equality : ["not", equality]];
  return [
    "begin",
    ["define", "check", ["lambda", ["x"], body]],
    [
      "query",
      [
        "and",
        ["schema/fits?", "?x", "value/integer?"],
        ["not", ["check", "?x"]],
      ],
    ],
  ];
}
export function outcome(ev, program) {
  try {
    return { ok: ev(program) };
  } catch (e) {
    return { error: e._tag ?? e.name, message: e.message };
  }
}
export function probe(programs) {
  return inspect((instrumented, log) => {
    function check(p) {
      log.length = 0;
      const first = outcome(evalLionSync, p);
      const second = outcome(instrumented, p);
      invariant.deepEqual(second, first, JSON.stringify(p));
      return { ...first, observed: [...log] };
    }
    const records = [];
    for (const [name, expr] of Object.entries(programs)) {
      for (const n of [0, 1, 2]) {
        const plain = check([["lambda", ["x"], expr], n]);
        if ("error" in plain) {
          records.push({ name, n, plain, pass: false, reached: false });
          continue;
        }
        const value = JSON.parse(JSON.stringify(plain.ok));
        invariant.deepEqual(value, plain.ok);
        const positive = check(claim(expr, n, value, true));
        const negative = check(claim(expr, n, value, false));
        const reached = [positive, negative].every((r) =>
          r.observed.includes(name)
        );
        const pass =
          reached &&
          isDeepStrictEqual(positive.ok, []) &&
          isDeepStrictEqual(negative.ok, [{ x: n }]);
        records.push({ name, n, plain, positive, negative, pass, reached });
      }
    }
    return records;
  });
}
if (import.meta.main) {
  const programs = {};
  for (const group of process.argv.slice(2)) {
    const m = await import(`./${group}.mjs`);
    Object.assign(programs, m[group]);
  }
  console.log(JSON.stringify(await probe(programs)));
}
