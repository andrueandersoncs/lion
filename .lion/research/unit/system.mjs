import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  compare,
  contents,
  isolated,
  paired,
  reference,
} from "../parity/build.mjs";
import { closure } from "../parity/closure.mjs";
import { checkLean } from "../parity/exact.mjs";
import { materialize } from "./materialize.mjs";

const read = (path) => readFileSync(path, "utf8");
function generation(source, path) {
  execFileSync(process.execPath, ["--no-install", "compile.mjs", path], {
    cwd: source,
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: tmpdir() },
  });
  return contents(path);
}

// Four distinct coordinates in the authored input must have four disjoint
// and exact effects. The second one damages the serialization after proof.
const changes = [
  [
    "compiler/forms/generate.mjs",
    "target: handler(stem),",
    'target: name==="and"?"compileOr":handler(stem),',
    "src/evaluation/base-forms/array.ts",
    "compileAnd(form, scope)",
    "compileOr(form, scope)",
    1,
  ],
  [
    ".lion/proofs/parity/Stage.lean",
    '| .neg => "not"\n  | .was => "was"',
    '| .neg => "was"\n  | .was => "not"',
    "src/evaluation/special-forms/logic.ts",
    'form === "not" ? !made',
    'form === "was" ? !made',
    1,
  ],
  [
    "programs/src/analysis/analyze.ts.ask",
    '$ask(falsy,order === 0, typeof value === "string")',
    '$ask(truthy,order === 0, typeof value === "string")',
    "src/analysis/analyze.ts",
    'order === 0 && typeof value === "string"',
    'order === 0 || typeof value === "string"',
    1,
  ],
  [
    "compiler/modes.mjs",
    'given: ["invMask", "u"],\n    require: ["invMask", "v"]',
    'given: ["invMask", "v"],\n    require: ["invMask", "u"]',
    "src/logic/bmc.ts",
    "invMask[u] && !invMask[v]",
    "invMask[v] && !invMask[u]",
    2,
  ],
];
function damage(root, source, normal) {
  const expected = new Map(normal);
  const inputs = contents(source);
  const touched = [];
  for (const [file, old, next, output, before, after, count] of changes) {
    const program = inputs.get(file).toString();
    invariant.equal(program.split(old).length, 2, file);
    writeFileSync(
      join(source, file),
      program.replace(old, () => next)
    );
    const text = normal.get(output).toString();
    invariant.equal(text.split(before).length, count + 1, output);
    expected.set(output, Buffer.from(text.replaceAll(before, after)));
    touched.push(output);
  }
  const changed = generation(source, join(root, "damaged"));
  compare(expected, changed);
  for (const file of touched) {
    const single = new Map(normal).set(file, changed.get(file));
    invariant.throws(() => compare(normal, single), /different bytes/);
  }
  for (const [file] of changes) {
    writeFileSync(join(source, file), inputs.get(file));
  }
  compare(inputs, contents(source));
  compare(normal, generation(source, join(root, "restored")));
  return touched;
}

export function emit(base) {
  const source = join(base, "source");
  const inventory = materialize(source);
  const deps = join(base, "node_modules");
  mkdirSync(deps);
  symlinkSync(
    realpathSync("node_modules/typescript"),
    join(deps, "typescript"),
    "dir"
  );
  const inputs = contents(source);
  const path = join(base, "core");
  const normal = generation(source, path);
  const authored = compare(inputs, contents(source));
  return { normal, source, path, authored, inventory };
}

export function composed(inspect, client) {
  const tmp = mkdtempSync(join(tmpdir(), "lion-integrated-"));
  try {
    const { source, normal, authored, inventory } = emit(tmp);
    const cost = inspect?.(source);
    const touched = damage(tmp, source, normal);
    // Only here is the original package opened by the comparison. Supplying
    // all 413 files prevents assemble() filling any gap from the reference.
    const independent = compare(isolated(reference), normal);
    let execution;
    const packageProof = paired(
      Object.fromEntries(normal),
      closure,
      (a, b, total) => {
        const checked = checkLean(a, b, total);
        execution = client?.(b);
        return checked;
      }
    );
    const pinned = JSON.parse(read(".lion/proofs/parity/builds.json"));
    invariant.equal(packageProof.revision, pinned.revision);
    invariant.deepEqual(independent, pinned.input);
    invariant.deepEqual(packageProof.input, independent);
    invariant.deepEqual(packageProof.all, pinned.present);
    return { inventory, authored, touched, cost, execution, packageProof };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  if (process.argv[2] === "emit") {
    const target = resolve(process.argv[3]);
    mkdirSync(target);
    const { path, source, authored } = emit(target);
    console.log(JSON.stringify({ path, source, authored }));
  } else {
    console.log(JSON.stringify(composed()));
  }
}
