import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { typescript } from "../match/census.mjs";
import { nest } from "../resume/nested.mjs";
import { compareHost } from "../resume/observer.mjs";
import { proof } from "./audit.mjs";
import { dependencies } from "./dependencies.mjs";
import { legacy, matrix } from "./matrix.mjs";
import { build, intervene, prepare } from "./system.mjs";

const root = import.meta.dirname;
const script = (path, code, engine = "bun") =>
  JSON.parse(
    execFileSync(engine, ["--input-type=module", "-e", code], {
      cwd: path,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    })
  );
function witnesses(path) {
  const record = {};
  for (const [engine, n] of [
    ["node", 18],
    ["bun", 135],
  ]) {
    const run = (code) =>
      script(
        path,
        `import {evalLionSync} from "./dist/index.mjs";${code}`,
        engine
      );
    const depth = [1, n].map((d) =>
      run(`console.log(evalLionSync(${JSON.stringify(nest(d))}))`)
    );
    const probes = run(`import {LogicVariable} from "./dist/logic/index.mjs";
    function count(term) {
     let i=0;
     const q=new Proxy(new LogicVariable("u"),{getPrototypeOf(t){i++;return Reflect.getPrototypeOf(t)}});
     return evalLionSync(["begin",term,["read"]],{environment:{q,read:()=>i}});
    }
    console.log(JSON.stringify(["q",["cond",["q",1]]].map(count)))`);
    invariant.deepEqual(depth, [42, 42]);
    invariant.deepEqual(probes, [1, 12]);
    record[engine] = { depth, probes };
  }
  return record;
}
const task = prepare(),
  { cost } = task;
const faults = intervene(task.variants);
const { checked, api } = await build(task);
const { report } = checked;
invariant.deepEqual(
  [
    checked.complete.files,
    report.input.files,
    report.checked.files,
    report.all.files,
    report.published.files,
  ],
  [497, 413, 469, 469, 57]
);
invariant.equal(report.checked.corruptRejected, true);
invariant.deepEqual(api.candidate, [1346, 814, 1053]);
const expected = { row: matrix(), prior: legacy(), checks: dependencies() };
const tmp = mkdtempSync(join(tmpdir(), "lion-reopen-"));
let host, nested;
try {
  const { path, independent, complete } = await build(
    task,
    join(tmp, "export")
  );
  invariant.deepEqual(
    [complete, independent],
    [checked.complete, report.input]
  );
  const copy = script(
    path,
    `import {evalLionSync,createSession} from "./dist/index.mjs";
 import {legacy,matrix} from ${JSON.stringify(join(root, "matrix.mjs"))};
 import {dependencies} from ${JSON.stringify(join(root, "dependencies.mjs"))};
 console.log(JSON.stringify({row:matrix(evalLionSync),prior:legacy(evalLionSync),checks:dependencies(createSession)}));`
  );
  invariant.deepEqual(copy, JSON.parse(JSON.stringify(expected)));
  host = compareHost(resolve("packages/core"), path);
  for (const { before, after } of Object.values(host)) {
    invariant.deepEqual(before, after);
    invariant.deepEqual(after.readings, [false, true, 0, true]);
  }
  nested = witnesses(path);
  invariant.deepEqual(nested, witnesses(resolve("packages/core")));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
const { row, prior, checks } = expected;
invariant.deepEqual(prior, {
  total: 8192,
  sha256: "6f3d8dd8602b86f34a3be14b223d8e9170ac25b523151d329a6f57621967660f",
});
invariant.deepEqual(row.old, { together: 24, control: 12 });
invariant.equal(row.oldTrials, 216);
invariant.equal(row.trials, 888);
invariant.equal(row.errors, 294);
invariant.equal(
  row.digest,
  "93d29a17fa9cfb608613593d6c0295de05fe748351df6b798d19884d2c4d880c"
);
invariant.deepEqual(row.disagree, []);
invariant.equal(row.misses, 0);
invariant.deepEqual(checks.unknown, []);
invariant.ok(
  checks.cases.length === 8 && checks.cases.every((x) => x.checks.basis)
);
invariant.deepEqual(checks.counts.implicit, {
  tested: 4,
  argument: 0,
  visible: 1,
  ground: 1,
  scan: 1,
  fresh: 1,
  invariant: 1,
});
invariant.deepEqual(checks.counts.explicit, {
  tested: 4,
  argument: 0,
  visible: 4,
  ground: 1,
  scan: 4,
  fresh: 1,
  invariant: 4,
});
const law = proof();
invariant.deepEqual([law.proof.length, law.rejected], [18, 24]);
const w = row.witnesses;
const metrics = {
  restart: w.together.value === 11 && w.split.value === 22,
  old: Object.keys(row.old).length === 0,
  captured: w.data.value.check && !w.held.value,
  sequence:
    !w.read.value &&
    w.earlier.error === "ArithmeticError" &&
    w.later.value === 22 &&
    w.recovered.value === 22,
  independent: row.misses === 0,
  legacy: prior.total === 8192,
  laws: law.proof.length === 18,
  necessity:
    law.rejected === 24 &&
    faults.normal.some((v, i) => v !== faults.discarded[i]),
  ...checks.metrics,
  identical: report.checked.files === 469 && report.checked.corruptRejected,
  nested: Object.values(nested).every(
    (x) => x.depth[1] === 42 && x.probes[1] === 12
  ),
  smaller: cost.scoped.sites < cost.retained.sites,
  quarter: cost.scoped.sites * 4 <= cost.reference.sites * 3,
};
const read = (f) => readFileSync(resolve(root, f), "utf8");
const measure = (...files) => {
  const c = typescript(Object.fromEntries(files.map((f) => [f, read(f)])));
  return { nodes: c.raw.nodes, bytes: c.raw.bytes, sites: c.total };
};
const common = ["../requests/kernel.mjs", "../requests/questions.mjs"];
const priorCode = measure(...common, "../requests/lion.mjs");
const direct = measure(...common, "lion.mjs");
const current = Object.fromEntries(
  Object.keys(direct).map((k) => [k, direct[k] + cost.law[k]])
);
const code = read("../../proofs/reopen/Reopen.lean");
const price = {
  priorCode,
  current,
  oracle: measure("dependencies.mjs"),
  lean: { lines: code.split("\n").length - 1, bytes: Buffer.byteLength(code) },
};
console.log(
  JSON.stringify({
    cost,
    price,
    checked,
    api,
    faults,
    host,
    nested,
    row,
    prior,
    checks,
    law,
    metrics,
  })
);
