// GF.EXACT. Assemble a complete package in a new directory. Every module owned
// by the candidate is constructed without reading its reference implementation.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { cleanGitEnv } from "../../../packages/metrics/src/git-env.ts";

export const revision = "377bac0c42ec2cbccbf5e6eecebe6adaeceb6390";
const env = { ...cleanGitEnv(), GIT_NO_REPLACE_OBJECTS: "1" };
const git = (...args) =>
  execFileSync("git", args, { env, maxBuffer: 64 * 1024 * 1024 });
const core = "packages/core";
const support = [
  "bun.lock",
  "package.json",
  "vitest.shared.ts",
  "packages/examples/unified-billing-and-contracts.json",
];
const files = () =>
  git("ls-tree", "--name-only", "-rz", revision, "--", core)
    .toString()
    .split("\0")
    .filter(Boolean)
    .map((f) => f.slice(core.length + 1));

// The byte comparison is primary. Digests only identify what the report describes.
export function compare(reference, candidate) {
  invariant.ok(reference.size > 0, "empty reference");
  invariant.deepEqual(
    [...candidate.keys()].sort(),
    [...reference.keys()].sort(),
    "different file sets"
  );
  const hash = createHash("sha256");
  let bytes = 0;
  for (const name of [...reference.keys()].sort()) {
    const left = reference.get(name);
    const right = candidate.get(name);
    invariant.ok(left.equals(right), `different bytes in ${name}`);
    hash.update(JSON.stringify([name, left.length])).update(left);
    bytes += left.length;
  }
  return { files: reference.size, bytes, sha256: hash.digest("hex") };
}

export function contents(dir) {
  const entries = new Map();
  for (const f of readdirSync(dir, { recursive: true })) {
    const file = join(dir, f);
    const stat = lstatSync(file);
    if (stat.isDirectory()) {
      continue;
    }
    invariant.ok(stat.isFile(), `unexpected special file ${f}`);
    entries.set(f, readFileSync(file));
  }
  return entries;
}

function write(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data, { flag: "wx" });
}

export function isolated(fn) {
  const root = mkdtempSync(join(tmpdir(), "lion-parity-"));
  try {
    symlinkSync(resolve("node_modules"), join(root, "node_modules"), "dir");
    for (const name of support) {
      write(join(root, name), git("show", `${revision}:${name}`));
    }
    return fn(join(root, core));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// Read only the shared code from the working tree. A stale file is an error,
// even if the changed function happens to be unreachable from a test.
export function assemble(path, generated) {
  const paths = new Set(files());
  for (const f of Object.keys(generated)) {
    invariant.ok(paths.has(f), `unknown replacement ${f}`);
  }
  for (const f of paths) {
    const source = Object.hasOwn(generated, f)
      ? generated[f]
      : readFileSync(join(core, f));
    write(join(path, f), source);
  }
}

export function reference(path) {
  const archive = git("archive", revision, core);
  execFileSync("tar", ["-xf", "-", "-C", dirname(dirname(path))], {
    input: archive,
  });
  const src = contents(path);
  invariant.deepEqual([...src.keys()].sort(), files().sort());
  return src;
}

export function build(path) {
  execFileSync(process.execPath, ["run", "build"], {
    cwd: path,
    env,
    stdio: "pipe",
  });
  return contents(path);
}

function replayBuild(path) {
  execFileSync("node", [resolve(import.meta.dirname, "compiler.mjs")], {
    cwd: path,
    env,
    stdio: "pipe",
  });
  return contents(path);
}

export function paired(generated, inspect, certify) {
  return isolated((path) => {
    const before = reference(path);
    const original = replayBuild(path);
    const referencePath = join(dirname(path), "original");
    renameSync(path, referencePath);
    assemble(path, generated);
    const after = contents(path);
    const input = compare(before, after);
    const scope = inspect(path);
    const output = replayBuild(path);
    const all = compare(original, output);
    const published = (tree) =>
      new Map(
        [...tree].filter(
          ([name]) => name.startsWith("dist/") || name === "package.json"
        )
      );
    const dist = published(output);
    invariant.ok(dist.has("dist/index.mjs") && dist.has("dist/index.d.mts"));
    return {
      revision,
      input,
      all,
      published: compare(published(original), dist),
      checked: certify(referencePath, path, all.files),
      scope,
    };
  });
}
