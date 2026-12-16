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
import { compare, contents, isolated, reference } from "../parity/build.mjs";
import { run } from "../seed/boot.mjs";
import { assemble, emit } from "../signs/system.mjs";
import { controls } from "./cohort.mjs";
import { repair } from "./repair.mjs";

function evaluate(target, entry, items) {
  const code = `import { createSession } from "./packages/core/${entry}";
const certs=${JSON.stringify(items.map((x) => x.cert))};
console.log(JSON.stringify(certs.map(cert=>createSession().evalSync(["proof/valid?",["quote",cert]]))));`;
  writeFileSync(join(target, "public.mjs"), code);
  return JSON.parse(run(target, "public.mjs"));
}
export function testSystem(basis, destination) {
  const root = destination
    ? resolve(destination)
    : mkdtempSync(join(tmpdir(), "lion-domain-"));
  if (destination) {
    mkdirSync(root);
  }
  try {
    const { data, price, path } = repair(basis);
    const { target, specs, authored } = emit(root, data);
    const compiler = JSON.parse(run(target, "cold.mjs"));
    const all = contents(join(target, "packages/core"));
    const original = isolated(reference);
    const local = path.slice("packages/core/".length);
    invariant.ok(!original.get(local).equals(all.get(local)));
    const other = compare(
      original,
      new Map(
        [...all].map(([name, t]) => [
          name,
          name === local ? original.get(name) : t,
        ])
      )
    );
    const generated = new Map(),
      actual = new Map();
    for (const text of Object.values(specs)) {
      const file = JSON.parse(text).target;
      generated.set(file, readFileSync(file));
      actual.set(file, readFileSync(join(target, file)));
    }
    const checked = compare(generated, actual);
    for (const name of ["bun.lock", "package.json", "vitest.shared.ts"]) {
      copyFileSync(name, join(target, name));
    }
    symlinkSync(resolve("node_modules"), join(target, "node_modules"), "dir");
    const cwd = join(target, "packages/core");
    execFileSync("node", [resolve(".lion/research/parity/compiler.mjs")], {
      cwd,
    });
    const items = controls();
    const source = evaluate(target, "src/index.ts", items);
    const built = evaluate(target, "dist/index.mjs", items);
    invariant.deepEqual(source, built);
    invariant.deepEqual(
      built,
      items.map((x) => x.expected)
    );
    const changed = items.filter((r, i) => r.now !== built[i]).map((x) => x.id);
    return {
      authored,
      compiler,
      inputs: other.files,
      changedInput: local,
      checked,
      price,
      tests: items.length,
      accepted: built.filter(Boolean).length,
      changed,
    };
  } finally {
    if (!destination) {
      rmSync(root, { recursive: true, force: true });
    }
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(testSystem(assemble(), process.argv[2])));
}
