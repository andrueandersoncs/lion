// Fresh-process probe of observable host limits. Do not infer an arity limit
// from a finite boundary sample. JIT decisions and stack sizes vary by host.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { assemble, build, isolated } from "../build.mjs";
import { generate } from "./generate.mjs";

export function compiled(action) {
  return isolated((path) => {
    assemble(path, generate());
    build(path);
    return action(path);
  });
}
function probe(path, exec) {
  const script = `
 import {evalLionSync} from ${JSON.stringify(resolve(path, "dist/index.mjs"))};
 const points = [10,128,512,1024,1536,2048,3072,4096,6144,8192,10240,12288,14336,16384,20480,32768];
 for(const size of points){
   const expr=["and", ...Array(size).fill(true)];
   let observation;
   try{observation=evalLionSync(expr)}catch(e){observation=[e.name,e.message.slice(0,100)]}
   console.log(JSON.stringify({size,observation}));
 }`;
  return execFileSync(exec, ["--input-type=module", "-e", script], {
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .map((row) => JSON.parse(row));
}
export function boundaries(candidate) {
  for (const exec of ["node", process.execPath]) {
    const base = probe("packages/core", exec);
    const other = probe(candidate, exec);
    invariant.deepEqual(
      base.map((r) => r.size),
      other.map((r) => r.size)
    );
    const diff = base.flatMap((r, i) =>
      JSON.stringify(r) === JSON.stringify(other[i])
        ? []
        : [{ base: r, candidate: other[i] }]
    );
    console.log(
      JSON.stringify({
        host: exec === process.execPath ? "bun" : "node",
        cases: base.length,
        original: base.filter((r) => r.observation === true).length,
        changed: other.filter((r) => r.observation === true).length,
        diff,
      })
    );
  }
}
if (import.meta.main) {
  compiled(boundaries);
}
