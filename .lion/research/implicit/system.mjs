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
import { dirname, join, resolve } from "node:path";
import {
  assemble,
  compare,
  contents,
  isolated,
  reference,
  revision,
} from "../parity/build.mjs";
import { closure } from "../parity/closure.mjs";
import { checkLean } from "../parity/exact.mjs";
import { examples } from "../unit/client.mjs";
import { analyze } from "./score.mjs";

const core = "packages/core/";
function archive(paths) {
  const root = mkdtempSync(join(tmpdir(), "lion-source-"));
  try {
    const data = execFileSync(
      "git",
      ["--no-replace-objects", "archive", revision, ...paths],
      { maxBuffer: 64 * 1024 * 1024 }
    );
    execFileSync("tar", ["xf", "-", "-C", root], { input: data });
    return contents(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
export function emit(dir, data) {
  const source = join(dir, "source"),
    input = join(source, "input"),
    target = join(dir, "restored"),
    path = join(target, core);
  mkdirSync(source);
  for (const name of data.modules ?? ["language.mjs", "generate.mjs"]) {
    copyFileSync(
      join(
        data.compilerRoot ?? import.meta.dirname,
        data.sources?.[name] ?? name
      ),
      join(source, name)
    );
  }
  const owned = {},
    outside = {};
  for (const [f, text] of Object.entries({
    ...data.programs,
    ...data.shared,
  })) {
    if (f.startsWith(core)) {
      owned[f.slice(core.length)] = text;
    } else {
      outside[f] = text;
    }
    if (f.startsWith("specs/")) {
      const file = JSON.parse(text).target;
      if (!file.startsWith(core)) {
        outside[file] = readFileSync(file, "utf8");
      }
    }
  }
  invariant.equal(Object.keys(owned).length, 176);
  invariant.equal(Object.keys(outside).length, 84);
  assemble(join(input, core), owned);
  for (const [f, text] of Object.entries(outside)) {
    mkdirSync(dirname(join(input, f)), { recursive: true });
    writeFileSync(join(input, f), text, { flag: "wx" });
  }
  const before = contents(source);
  mkdirSync(join(dir, "node_modules"));
  symlinkSync(
    realpathSync("node_modules/typescript"),
    join(dir, "node_modules/typescript"),
    "dir"
  );
  execFileSync(process.execPath, ["--no-install", "generate.mjs", target], {
    cwd: source,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: tmpdir() },
  });
  const authored = compare(before, contents(source));
  const independent = compare(isolated(reference), contents(path));
  const complete = compare(
    archive(["packages/core", ...Object.keys(outside).sort()]),
    contents(target)
  );
  for (const name of ["bun.lock", "package.json", "vitest.shared.ts"]) {
    copyFileSync(name, join(target, name));
  }
  symlinkSync(
    realpathSync("node_modules"),
    join(target, "node_modules"),
    "dir"
  );
  execFileSync("node", [resolve(".lion/research/parity/compiler.mjs")], {
    cwd: path,
    encoding: "utf8",
  });
  copyFileSync(
    resolve(".lion/research/presence/eval.mjs"),
    join(target, "eval.mjs")
  );
  const tree = contents(path);
  const pinned = JSON.parse(
    readFileSync(".lion/proofs/parity/builds.json", "utf8")
  );
  invariant.deepEqual(compare(tree, tree), pinned.present);
  return { authored, complete, independent, path };
}
export function system(data) {
  const dir = mkdtempSync(join(tmpdir(), "lion-inference-"));
  try {
    const { authored, complete, independent, path } = emit(dir, data);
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
    return { authored, complete, report, execution };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  const data = analyze();
  if (process.argv[2] === "emit") {
    const dir = resolve(process.argv[3]);
    mkdirSync(dir);
    console.log(JSON.stringify(emit(dir, data)));
  } else {
    console.log(JSON.stringify(system(data)));
  }
}
