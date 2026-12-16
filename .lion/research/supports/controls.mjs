import invariant from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checker, optimizer, variants } from "../optima/compile.mjs";
import { dependencies } from "../seed/boot.mjs";
import { challenges } from "./challenges.mjs";
import { certify } from "./reader.mjs";

function verdict(files) {
  try {
    certify(files);
    return "ok";
  } catch (e) {
    return e.message.split(" context ")[0];
  }
}
export function controls() {
  const results = {},
    counts = {};
  for (const { id, files, expected } of challenges()) {
    const v = verdict(files);
    invariant.ok(!Object.hasOwn(results, id));
    invariant.equal(v === "ok", expected, id);
    results[id] = v;
    counts[v] = (counts[v] ?? 0) + 1;
  }
  const source = variants().original;
  // Unlike the out of grammar low-first fault, both mutations below
  // are well formed minimum-plus expressions on the same two successors.
  const edits = (lo, hi) => ({
    [optimizer]: source[optimizer].replace(
      "Math.min(low.cost, high.cost + price)",
      lo
    ),
    [checker]: source[checker].replace(
      "Math.min(visit(l), price + visit(h))",
      hi
    ),
  });
  const omit = edits(
    "Math.min(low.cost, high.cost)",
    "Math.min(visit(l),visit(h))"
  );
  const transfer = edits(
    "Math.min(low.cost + price, high.cost)",
    "Math.min(price + visit(l),visit(h))"
  );
  for (const pair of [omit, transfer]) {
    for (const path of [optimizer, checker]) {
      invariant.equal(
        verdict({ ...source, [path]: pair[path] }),
        "different price"
      );
    }
    invariant.equal(verdict(pair), "different price");
  }
  const alternative = edits(
    "Math.min(high.cost + price, low.cost)",
    "Math.min(visit(l),visit(h)+price)"
  );
  invariant.equal(verdict(alternative), "ok");
  invariant.equal(verdict({ [optimizer]: source[optimizer] }) === "ok", false);
  return { counts, results };
}

// Run the actual generator on its own input. Change only the shared policy,
// then restore it. Check what it generated on the rejected run, not just
// the exit code. The scratch output is never promoted to a usable build.
export function rebuilding(authored) {
  const dir = mkdtempSync(join(tmpdir(), "lion-assertion-"));
  try {
    dependencies(dir);
    const cwd = join(dir, "candidate");
    cpSync(authored, cwd, { recursive: true });
    const module = join(cwd, "rule.mjs"),
      rule = readFileSync(module, "utf8");
    const inputs = variants();
    const changed =
      'choice.combine = (a,b) => "((p: number, q: number) => p === Number.POSITIVE_INFINITY ? q : p)(" + a + ", " + b + ")";';
    const execute = (name, mutation, goal) => {
      writeFileSync(module, `${rule}\n${mutation}\n`);
      const path = join(dir, name);
      const trial = spawnSync(
        process.execPath,
        ["--no-install", "generate.mjs", path],
        {
          cwd,
          encoding: "utf8",
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            TMPDIR: tmpdir(),
          },
        }
      );
      for (const [file, text] of Object.entries(goal)) {
        invariant.ok(
          readFileSync(join(path, "packages/core", file), "utf8") === text,
          name
        );
      }
      invariant.equal(trial.status === 0, !mutation, trial.stderr.slice(-320));
      if (mutation) {
        invariant.match(trial.stderr, /TypeError: outside supported language/);
      }
      return trial.status;
    };
    return [
      execute("incorrect", changed, inputs.both),
      execute("repaired", "", inputs.original),
    ];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(controls()));
}
