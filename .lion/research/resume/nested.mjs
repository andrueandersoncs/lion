// Secondary counterexample found after the scripted traversal tests.
// The inner fold builds nested conditionals. The outer fold composes 95 lambdas.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";

export function nest(n, k = 95, last = 42) {
  return [
    [
      "array/reduce",
      ["array/range", 0, k],
      ["lambda", [], last],
      [
        "eval",
        [
          "array/make",
          "lambda",
          ["quote", ["k", "i"]],
          [
            "array/make",
            "lambda",
            ["quote", []],
            [
              "array/reduce",
              ["array/range", 0, n],
              ["quote", ["k"]],
              [
                "lambda",
                ["t", "j"],
                ["array/make", "cond", ["array/make", true, "t"]],
              ],
            ],
          ],
        ],
      ],
    ],
  ];
}
function cold(cwd, engine, depth) {
  const program = `import {evalLionSync} from "./dist/index.mjs";
 const program=${JSON.stringify(nest(depth))};
 try{ console.log(evalLionSync(program)) }
 catch(e){
   if(e.name!=="RangeError"||!e.message.startsWith("Maximum call stack size exceeded"))throw e;
   console.log("stack");
 }`;
  return execFileSync(engine, ["--input-type=module", "-e", program], {
    encoding: "utf8",
    cwd,
  }).trim();
}
export function nested(original, fresh) {
  const results = {};
  for (const [engine, n] of [
    ["node", 18],
    ["bun", 135],
  ]) {
    const pair = (depth) =>
      [original, fresh].map((cwd) => cold(cwd, engine, depth));
    const ok = pair(1),
      failure = pair(n);
    invariant.deepEqual(ok, ["42", "42"]);
    invariant.deepEqual(failure, ["42", "stack"]);
    results[engine] = { ok, depth: n, failure };
  }
  return results;
}
