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
import { dirname, join, resolve } from "node:path";
import { inventory } from "../implicit/inventory.mjs";
import {
  compare,
  contents,
  isolated,
  reference,
  revision,
} from "../parity/build.mjs";
import { adapter } from "./adapter.mjs";
export const retired = ["barrel", "stmts", "core"].map(
  (n) => `packages/metrics/src/extract-ts-${n}.ts`
);
export const read = (n) => readFileSync(join(import.meta.dirname, n), "utf8");
export const replacement = () => ({
  ...adapter(),
  "packages/metrics/src/seed.mjs": read("seed.mjs"),
});
function put(name, data) {
  mkdirSync(dirname(name), { recursive: true });
  writeFileSync(name, data, { flag: "wx" });
}
export function source(root, custom) {
  const { specs, core, other, tool } = inventory();
  const files = { ...(custom ?? { ...core, ...tool }), ...specs, ...other };
  for (const f of retired) {
    invariant.ok(Object.hasOwn(files, f));
    delete files[f];
  }
  Object.assign(files, replacement());
  for (const [name, data] of Object.entries(files)) {
    put(join(root, name), data);
  }
  const targets = new Set(
    Object.values(specs).map((s) => JSON.parse(s).target)
  );
  invariant.equal(targets.size, 52);
  for (const file of targets) {
    invariant.ok(!Object.hasOwn(files, file));
  }
  const list = execFileSync(
    "git",
    [
      "--no-replace-objects",
      "ls-tree",
      "--name-only",
      "-rz",
      revision,
      "--",
      "packages/core",
    ],
    { encoding: "utf8" }
  );
  for (const f of list.split("\0")) {
    if (f && !Object.hasOwn(files, f) && !targets.has(f)) {
      put(join(root, f), readFileSync(f));
    }
  }
  put(join(root, "cold.mjs"), read("cold.mjs"));
  return specs;
}
export function dependencies(dir) {
  mkdirSync(join(dir, "node_modules"));
  for (const name of ["effect", "typescript"]) {
    symlinkSync(
      realpathSync(`node_modules/${name}`),
      join(dir, "node_modules", name),
      "dir"
    );
  }
}
export const run = (cwd, file, ...params) =>
  execFileSync(process.execPath, ["--no-install", file, ...params], {
    cwd,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: tmpdir() },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
export function cold(target, specs) {
  const result = JSON.parse(run(target, "cold.mjs"));
  const tree = contents(join(target, "packages/core"));
  const independent = compare(isolated(reference), tree);
  const generated = new Map(),
    actual = new Map();
  for (const data of Object.values(specs)) {
    const { target: file } = JSON.parse(data);
    generated.set(file, readFileSync(file));
    actual.set(file, readFileSync(join(target, file)));
  }
  const checked = compare(generated, actual);
  return { result, independent, checked };
}
if (import.meta.main) {
  const dir = process.argv[2]
    ? resolve(process.argv[2])
    : mkdtempSync(join(tmpdir(), "lion-seed-"));
  const path = join(dir, "target");
  try {
    dependencies(dir);
    const specs = source(path);
    console.log(JSON.stringify(cold(path, specs)));
  } finally {
    if (!process.argv[2]) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
