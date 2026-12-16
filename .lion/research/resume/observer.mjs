import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { compile, paired } from "./system.mjs";

export function inspect(api) {
  const traces = [];
  const look = () => {
    const frames = new Error("caller").stack
      .split("\n")
      .slice(1)
      .map((s) => s.trim().split(" ")[1]);
    // Observe function names only. No file name, package root or line number.
    const names = frames
      .slice(0, 7)
      .map((x) => (/^[A-Za-z_$][\w$]*$/.test(x) ? x : "-"));
    traces.push(names);
    return names.includes("runAll");
  };
  const environment = { ...api.safeStdlib, look };
  const probes = [
    ["look"],
    ["value/identity", ["look"]],
    ["cond", [["look"], 1], ["else", 0]],
    ["value/identity", ["begin", ["look"], ["look"]]],
  ];
  const readings = probes.map((program) =>
    api.evalLionSync(program, { environment })
  );
  return { readings, traces };
}

export function stack(core, source) {
  const worker = `import {inspect} from ${JSON.stringify(import.meta.path)};
 import * as api from ${JSON.stringify(join(core, source ? "src/index.ts" : "dist/index.mjs"))};
 console.log(JSON.stringify(inspect(api)));`;
  return JSON.parse(
    execFileSync(process.execPath, ["-e", worker], {
      cwd: core,
      encoding: "utf8",
    })
  );
}

// Count synchronous protocol calls on one local object. This observer
// needs neither stack inspection nor changes to the global environment.
export function protocol(original, fresh) {
  const worker = `import {evalLionSync} from "./dist/index.mjs";
 import {LogicVariable} from "./dist/logic/index.mjs";
 function read(op) {
    let reads=0;
    const q=new Proxy(new LogicVariable("u"),{getPrototypeOf(t){
      reads++;return Reflect.getPrototypeOf(t);
    }});
    return evalLionSync(["begin",op,["count"]],{environment:{q,count:()=>reads}});
 }
 console.log(JSON.stringify(["q",["cond",["q",1]]].map(read)));`;
  const result = {};
  for (const engine of ["bun", "node"]) {
    const counts = [original, fresh].map((cwd) =>
      JSON.parse(
        execFileSync(engine, ["--input-type=module", "-e", worker], {
          cwd,
          encoding: "utf8",
        })
      )
    );
    invariant.deepEqual(counts, [
      [1, 12],
      [1, 10],
    ]);
    result[engine] = counts;
  }
  return result;
}

export function compareHost(original, fresh) {
  const out = {};
  for (const [mode, source] of [
    ["source", true],
    ["built", false],
  ]) {
    const before = stack(original, source),
      after = stack(fresh, source);
    invariant.equal(before.readings[0], after.readings[0]);
    out[mode] = { before, after };
  }
  return out;
}
if (import.meta.main) {
  console.log(
    JSON.stringify(
      paired(({ original, fresh }) => {
        compile(original);
        compile(fresh);
        return compareHost(original, fresh);
      })
    )
  );
}
