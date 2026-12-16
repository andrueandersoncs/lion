import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { prepare } from "../commit/system.mjs";
import { compare, contents, isolated, reference } from "../parity/build.mjs";
import { closure } from "../parity/closure.mjs";
import { checkLean } from "../parity/exact.mjs";
import { thresholds } from "../residual/public.mjs";
import { cold, dependencies, run, source } from "../seed/boot.mjs";
import { coverage } from "../seed/coverage.mjs";
import { examples } from "../unit/client.mjs";
import { language, migrate } from "./migrate.mjs";
import { price } from "./price.mjs";

const build = (cwd) =>
  execFileSync("node", [resolve(".lion/research/parity/compiler.mjs")], {
    cwd,
  });
const publish = (m) =>
  new Map(
    [...m].filter(([f]) => f.startsWith("dist/") || f === "package.json")
  );
function prove(path, input) {
  return isolated((base) => {
    reference(base);
    build(base);
    const a = contents(base),
      b = contents(path);
    const all = compare(a, b);
    return {
      input,
      all,
      published: compare(publish(a), publish(b)),
      checked: checkLean(base, path, all.files),
      scope: closure(path),
    };
  });
}
const read = (f) => readFileSync(join(import.meta.dirname, f), "utf8");
function exercise(target, entry) {
  const test = read("native.mjs")
    .replace('"@lionlang/core"', JSON.stringify(`./packages/core/${entry}`))
    .replaceAll("../../../packages/", "./packages/");
  invariant.ok(!test.includes("@lionlang/core"));
  const file = "exercise.mjs";
  writeFileSync(join(target, file), test);
  try {
    return JSON.parse(run(target, file));
  } finally {
    rmSync(join(target, file));
  }
}
export function assemble(base = prepare()) {
  const pack = migrate(base),
    files = language(base);
  const cost = price(base, pack, files);
  return { pack, files, base, cost };
}
export function emit(dir, data) {
  const { base, files, pack } = data;
  const root = join(dir, "source"),
    target = join(dir, "restored");
  const input = join(root, "input");
  const programs = { ...base.programs };
  for (const [file, value] of Object.entries(pack.input)) {
    if (file.endsWith(".ts")) {
      programs[file] = value;
    }
  }
  const specs = source(input, programs);
  for (const [file, value] of Object.entries(pack.input)) {
    if (file.endsWith(".json")) {
      writeFileSync(join(input, file), value);
    }
  }
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(root, name), text, { flag: "wx" });
  }
  dependencies(dir);
  const before = contents(root);
  for (const [k, text] of Object.entries(pack.input)) {
    invariant.equal(before.get(`input/${k}`).toString(), text);
  }
  run(root, "generate.mjs", target);
  const authored = compare(before, contents(root));
  return { authored, target, specs };
}
export async function system(data, destination) {
  const dir = destination
    ? resolve(destination)
    : mkdtempSync(join(tmpdir(), "lion-signs-"));
  if (destination) {
    mkdirSync(dir);
  }
  try {
    const { target, specs, authored } = emit(dir, data);
    for (const [file, text] of Object.entries(specs)) {
      invariant.equal(
        readFileSync(join(target, file), "utf8") === text,
        true,
        file
      );
    }
    const { result: compiler, independent, checked } = cold(target, specs);
    for (const name of ["bun.lock", "package.json", "vitest.shared.ts"]) {
      copyFileSync(name, join(target, name));
    }
    symlinkSync(resolve("node_modules"), join(target, "node_modules"), "dir");
    const path = join(target, "packages/core");
    build(path);
    const report = prove(path, independent);
    const sourceCases = exercise(target, "src/index.ts"),
      built = exercise(target, "dist/index.mjs");
    invariant.deepEqual(sourceCases, built);
    copyFileSync(
      resolve(".lion/research/presence/eval.mjs"),
      join(target, "eval.mjs")
    );
    const execution = examples(path);
    const api = await thresholds(target);
    const scope = coverage({ report, checked });
    return {
      authored,
      compiler,
      checked,
      report,
      execution,
      api,
      scope,
      built,
    };
  } finally {
    if (!destination) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
if (import.meta.main) {
  const data = assemble();
  console.log(
    JSON.stringify({
      cost: data.cost,
      ...(await system(data, process.argv[2])),
    })
  );
}
