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
import { probe } from "../bounds/controls.mjs";
import { native as referenceBounds } from "../bounds/native.mjs";
import { prepare } from "../direction/system.mjs";
import { compare, contents, isolated, reference } from "../parity/build.mjs";
import { closure } from "../parity/closure.mjs";
import { checkLean } from "../parity/exact.mjs";
import { thresholds } from "../residual/public.mjs";
import { cold, dependencies, run, source } from "../seed/boot.mjs";
import { examples } from "../unit/client.mjs";
import { observe } from "../witness/controls.mjs";
import { native } from "../witness/native.mjs";
import { order } from "../witness/order.mjs";
import { rebuilding } from "./controls.mjs";
import { files, implementation } from "./migrate.mjs";

const build = (cwd) =>
  execFileSync("node", [resolve(".lion/research/parity/compiler.mjs")], {
    cwd,
  });
export async function system(destination) {
  const dir = destination
    ? resolve(destination)
    : mkdtempSync(join(tmpdir(), "lion-supports-"));
  if (destination) {
    mkdirSync(dir);
  }
  try {
    const input = prepare(),
      { cost, changes, parent } = implementation(input);
    const authored = join(dir, "source"),
      output = join(dir, "restored"),
      core = join(output, "packages/core");
    const specs = source(join(authored, "input"), input.programs);
    for (const [name, body] of Object.entries(input.files)) {
      writeFileSync(join(authored, name), body);
    }
    dependencies(dir);
    const prior = contents(authored);
    run(authored, "generate.mjs", output);
    const unchanged = compare(prior, contents(authored));
    for (const path of files) {
      invariant.ok(
        readFileSync(join(output, path), "utf8") === readFileSync(path, "utf8")
      );
    }
    const { result, independent, checked } = cold(output, specs);
    for (const file of ["bun.lock", "package.json", "vitest.shared.ts"]) {
      copyFileSync(file, join(output, file));
    }
    symlinkSync(resolve("node_modules"), join(output, "node_modules"), "dir");
    build(core);
    copyFileSync(".lion/research/presence/eval.mjs", join(output, "eval.mjs"));
    const report = isolated((base) => {
      reference(base);
      build(base);
      const a = contents(base),
        b = contents(core);
      const published = (m) =>
        new Map(
          [...m].filter(([f]) => f.startsWith("dist/") || f === "package.json")
        );
      const all = compare(a, b);
      return {
        input: independent,
        all,
        published: compare(published(a), published(b)),
        checked: checkLean(base, core, all.files),
        scope: closure(core),
      };
    });
    const entry = "./dist/index.mjs";
    invariant.deepEqual(
      probe(core, entry),
      JSON.parse(JSON.stringify(referenceBounds()))
    );
    const observations = observe(core, entry);
    invariant.deepEqual(
      observations,
      JSON.parse(JSON.stringify({ native: native(), order: order() }))
    );
    return {
      gate: rebuilding(authored),
      parent,
      cost,
      changes,
      observations,
      unchanged,
      compiler: result,
      checked,
      report,
      execution: examples(core),
      api: await thresholds(output),
    };
  } finally {
    if (!destination) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(await system(process.argv[2])));
}
