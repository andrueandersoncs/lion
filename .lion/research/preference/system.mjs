import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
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
import { prepare } from "../direction/system.mjs";
import { compare, contents, isolated, reference } from "../parity/build.mjs";
import { closure } from "../parity/closure.mjs";
import { checkLean } from "../parity/exact.mjs";
import { thresholds } from "../residual/public.mjs";
import { cold, dependencies, run, source } from "../seed/boot.mjs";
import { examples } from "../unit/client.mjs";
import { files, implement, path, reversed } from "./assemble.mjs";
import { held } from "./held.mjs";
import { induction } from "./induction.mjs";
import { windows } from "./window.mjs";

const build = (cwd) =>
  execFileSync("node", [resolve(".lion/research/parity/compiler.mjs")], {
    cwd,
  });
async function changed(dir, authored) {
  const src = join(dir, "changed"),
    dest = join(dir, "alternate"),
    core = join(dest, "packages/core");
  cpSync(authored, src, { recursive: true });
  const name = join(src, "input", path);
  const alt = reversed(JSON.parse(readFileSync(name, "utf8")));
  writeFileSync(name, JSON.stringify(alt));
  run(src, "generate.mjs", dest);
  // This is a deliberately incompatible execution. The old theorem
  // about the small value must fail before the alternate may be tested.
  const result = spawnSync(process.execPath, ["--no-install", "cold.mjs"], {
    cwd: dest,
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: tmpdir() },
  });
  invariant.notEqual(result.status, 0);
  const error = result.stderr;
  invariant.ok(
    error.includes(path) && error.includes("prefersByKey"),
    error.slice(-950)
  );
  for (const f of ["bun.lock", "package.json", "vitest.shared.ts"]) {
    copyFileSync(f, join(dest, f));
  }
  symlinkSync(resolve("node_modules"), join(dest, "node_modules"), "dir");
  build(core);
  const entry = join(core, "dist/index.mjs");
  return {
    rejected: true,
    observations: await held(entry, true),
    windows: await windows(entry, true),
  };
}
export async function system(destination) {
  const dir = destination
    ? resolve(destination)
    : mkdtempSync(join(tmpdir(), "lion-preference-"));
  if (destination) {
    mkdirSync(dir);
  }
  try {
    const input = prepare(),
      { cost, changed: changes } = implement(input);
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
    const entry = join(core, "dist/index.mjs");
    const observations = await held(entry, false),
      ranges = await windows(entry, false);
    const checkedInduction = await induction(entry);
    const alternate = await changed(dir, authored);
    return {
      cost,
      changes,
      observations,
      ranges,
      induction: checkedInduction,
      alternate,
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
