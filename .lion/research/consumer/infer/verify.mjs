import invariant from "node:assert/strict";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assemble, isolated, paired } from "../../parity/build.mjs";
import { closure } from "../../parity/closure.mjs";
import { demandCosts, measure, sum } from "../../parity/cost.mjs";
import { checkLean } from "../../parity/exact.mjs";
import { elaborate, readTypes } from "./compile.mjs";
import { migrate } from "./migrate.mjs";

function account({ source, erased, stats, errors }) {
  const inputs = (obj) =>
    sum(...Object.entries(obj).map(([name, text]) => measure(name, text)));
  const original = inputs(source);
  const programs = inputs(erased);
  const exceptions = measure("correction.json", `${JSON.stringify(errors)}\n`);
  const compiler = measure(
    "compile.mjs",
    readFileSync(join(import.meta.dirname, "compile.mjs"), "utf8")
  );
  const reference = demandCosts().written.reference;
  const candidate = sum(programs, exceptions, compiler);
  for (const k of [
    "files",
    "bytes",
    "nodes",
    "lines",
    "branches",
    "cognitive",
  ]) {
    candidate[k] += reference[k] - original[k];
  }
  // The common extractor contains the deepest control in this snapshot.
  for (const k of ["maxNesting", "maxAstDepth"]) {
    invariant.ok(reference[k] >= original[k]);
    candidate[k] = Math.max(reference[k], candidate[k]);
  }
  const corrections = Object.values(errors).flat().length;
  invariant.equal(corrections, stats.falseAlarm + stats.misses);
  invariant.equal(original.branches - programs.branches, stats.erased);
  const charged = candidate.branches + corrections;
  return {
    reference,
    original,
    programs,
    exceptions,
    compiler,
    candidate,
    corrections,
    charged,
    net: reference.branches - charged,
  };
}
function check(data) {
  const { errors, erased, source } = data;
  return isolated((path) => {
    assemble(path, erased);
    const sites = readTypes(path);
    // No reference access is needed for either call to the elaborator.
    const raw = elaborate(sites, {});
    const recovered = elaborate(sites, errors);
    invariant.deepEqual(recovered, source);
    const unmatched = Object.keys(raw).filter((f) => raw[f] !== source[f]);
    invariant.deepEqual(unmatched, Object.keys(errors));
    let omitted = 0;
    for (const file of unmatched) {
      const local = { [file]: sites[file] };
      for (const index of errors[file]) {
        const except = errors[file].filter((i) => i !== index);
        invariant.notEqual(
          elaborate(local, { [file]: except })[file],
          source[file]
        );
        omitted++;
      }
    }
    const minimal = mkdtempSync(join(tmpdir(), "lion-types-"));
    try {
      const copy = join(minimal, "core");
      cpSync(path, copy, { recursive: true });
      const deps = join(minimal, "node_modules");
      mkdirSync(join(deps, "@types"), { recursive: true });
      symlinkSync(resolve("node_modules/effect"), join(deps, "effect"), "dir");
      invariant.throws(
        () => readTypes(copy),
        /Incomplete type basis|Missing declaration/
      );
      symlinkSync(
        resolve("node_modules/@types/node"),
        join(deps, "@types/node"),
        "dir"
      );
      invariant.deepEqual(elaborate(readTypes(copy), errors), source);
    } finally {
      rmSync(minimal, { recursive: true, force: true });
    }
    const file = unmatched[0];
    for (const bad of [{ extra: [0] }, { [file]: [-1] }, { [file]: [0, 0] }]) {
      invariant.throws(() => elaborate(sites, bad));
    }
    // An independent test changes only the reply type in a fresh module.
    const probe = "src/receiver.ts";
    function typed(extra) {
      writeFileSync(
        join(path, probe),
        `declare const x:{a:number}${extra}; x.a;`
      );
      return elaborate(readTypes(path), {})[probe];
    }
    invariant.ok(typed("|undefined").endsWith("x?.a;"));
    invariant.ok(typed("").endsWith("x.a;"));
    return {
      omitted,
      files: unmatched.length,
      malformed: 3,
      missingBasisRejected: true,
      typeSensitive: true,
    };
  });
}
export function verify() {
  const data = migrate();
  const controls = check(data);
  const cost = account(data);
  invariant.equal(cost.corrections, controls.omitted);
  const packageProof = paired(data.out, closure, checkLean);
  return { stats: data.stats, controls, cost, packageProof };
}
if (import.meta.main) {
  console.log(JSON.stringify(verify()));
}
