import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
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
  assemble,
  compare,
  contents,
  isolated,
  reference,
} from "../parity/build.mjs";
import { closure } from "../parity/closure.mjs";
import { checkLean } from "../parity/exact.mjs";
import { examples } from "../unit/client.mjs";
import { restore } from "./restore.mjs";

export function emit(dir, data) {
  const source = join(dir, "source"),
    path = join(dir, "packages/core");
  mkdirSync(source);
  for (const name of ["phase.mjs", "compile.mjs", "generate.mjs"]) {
    copyFileSync(join(import.meta.dirname, name), join(source, name));
  }
  writeFileSync(
    join(source, "correction.json"),
    `${JSON.stringify(data.errors)}\n`,
    { flag: "wx" }
  );
  assemble(join(source, "core"), data.programs);
  const before = contents(source);
  const modules = join(dir, "node_modules");
  mkdirSync(join(modules, "@types"), { recursive: true });
  for (const name of ["effect", "typescript", "@types/node"]) {
    symlinkSync(
      realpathSync(`node_modules/${name}`),
      join(modules, name),
      "dir"
    );
  }
  mkdirSync(join(dir, "packages"));
  execFileSync(process.execPath, ["--no-install", "generate.mjs", path], {
    cwd: source,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: tmpdir() },
  });
  const normal = contents(path);
  const independent = compare(isolated(reference), normal);
  const authored = compare(before, contents(source));
  // Link the build dependencies only after the source comparison.
  for (const name of ["bun.lock", "package.json", "vitest.shared.ts"]) {
    copyFileSync(name, join(dir, name));
  }
  symlinkSync(
    realpathSync("node_modules"),
    join(dir, "packages/node_modules"),
    "dir"
  );
  execFileSync("node", [resolve(".lion/research/parity/compiler.mjs")], {
    cwd: path,
    encoding: "utf8",
  });
  copyFileSync(join(import.meta.dirname, "eval.mjs"), join(dir, "eval.mjs"));
  const tree = contents(path);
  const pinned = JSON.parse(
    readFileSync(".lion/proofs/parity/builds.json", "utf8")
  );
  invariant.deepEqual(compare(tree, tree), pinned.present);
  return { authored, independent, path };
}
export function system(data) {
  const dir = mkdtempSync(join(tmpdir(), "lion-typed-"));
  try {
    const { authored, independent, path } = emit(dir, data);
    const report = isolated((base) => {
      reference(base);
      execFileSync("node", [resolve(".lion/research/parity/compiler.mjs")], {
        cwd: base,
        encoding: "utf8",
      });
      const before = contents(base),
        after = contents(path);
      const published = (tree) =>
        new Map(
          [...tree].filter(
            ([f]) => f.startsWith("dist/") || f === "package.json"
          )
        );
      const all = compare(before, after);
      const checked = checkLean(base, path, all.files);
      return {
        input: independent,
        all,
        published: compare(published(before), published(after)),
        checked,
        scope: closure(path),
      };
    });
    const execution = examples(path);
    return { authored, report, execution };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  const data = restore();
  if (process.argv[2] === "emit") {
    const dir = resolve(process.argv[3]);
    mkdirSync(dir);
    console.log(JSON.stringify(emit(dir, data)));
  } else {
    console.log(JSON.stringify(system(data)));
  }
}
