import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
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
import { cost, implement } from "./implement.mjs";

const clean = (files) =>
  new Map(
    [...files].filter(
      ([f]) => !(f.startsWith("dist/") || f.endsWith(".tsbuildinfo"))
    )
  );
const parse = (file, ...args) =>
  JSON.parse(
    execFileSync(process.execPath, [join(import.meta.dirname, file), ...args], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    })
  );
const hash = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");

export function emit(root, after) {
  mkdirSync(root);
  for (const f of [
    "bun.lock",
    "package.json",
    "vitest.shared.ts",
    "packages/examples/unified-billing-and-contracts.json",
  ]) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    copyFileSync(f, join(root, f));
  }
  symlinkSync(realpathSync("node_modules"), join(root, "node_modules"), "dir");
  const path = join(root, "packages/core");
  assemble(path, after);
  return path;
}
function check(path, key) {
  const command =
    key === "suite"
      ? ["run", "test", "--reporter=json", "--outputFile=../../suite.json"]
      : ["run", "typecheck"];
  execFileSync(process.execPath, command, {
    cwd: path,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
  });
  if (key !== "suite") {
    return true;
  }
  const report = JSON.parse(
    readFileSync(resolve(path, "../../suite.json"), "utf8")
  );
  const tests = report.testResults
    .flatMap((r) =>
      r.assertionResults.map((x) => [
        r.name.replace(path, ""),
        x.fullName,
        x.status,
      ])
    )
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  invariant.ok(
    report.success && tests.length && tests.every((x) => x[2] === "passed")
  );
  return {
    tests: tests.length,
    files: report.testResults.length,
    names: hash(tests),
  };
}
export const compile = (path) =>
  execFileSync("node", [resolve(".lion/research/parity/compiler.mjs")], {
    cwd: path,
    encoding: "utf8",
    stdio: "pipe",
  });
export function run(path, suite) {
  const pub = parse("public.mjs", path);
  const paths = parse("paths.mjs", path);
  const checked = suite
    ? { typed: check(path, "type"), suite: check(path, "suite") }
    : {};
  return { pub, paths, ...checked };
}
export function paired(fn) {
  const data = implement();
  const root = mkdtempSync(join(tmpdir(), "resume-lion-"));
  try {
    const original = emit(join(root, "reference"), {});
    const fresh = emit(join(root, "candidate"), data.after);
    const old = clean(contents(original)),
      next = clean(contents(fresh));
    const pin = compare(isolated(reference), old);
    const diff = [...old.keys()]
      .filter((f) => !old.get(f).equals(next.get(f)))
      .sort();
    invariant.deepEqual(diff, Object.keys(data.after).sort());
    for (const file of diff) {
      invariant.equal(old.get(file).toString() === data.before[file], true);
      invariant.equal(next.get(file).toString() === data.after[file], true);
    }
    const retained = (files) =>
      new Map([...files].filter(([file]) => !diff.includes(file)));
    const common = compare(retained(old), retained(next));
    const support = new Map();
    for (const f of [
      "bun.lock",
      "package.json",
      "vitest.shared.ts",
      "packages/examples/unified-billing-and-contracts.json",
    ]) {
      support.set(f, readFileSync(f));
    }
    const inputs = {
      revision,
      pin,
      common,
      diff,
      package: compare(next, next),
      support: compare(support, support),
      bun: Bun.version,
    };
    return fn({ original, fresh, data, inputs });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  if (process.argv[2] === "emit") {
    const dir = resolve(process.argv[3]);
    invariant.ok(!existsSync(dir));
    const path = emit(dir, implement().after);
    compile(path);
    console.log(path);
  } else {
    const suite = process.argv.includes("--suite");
    const result = paired(({ original, fresh, inputs, data }) => {
      const baseline = run(original, suite);
      const candidate = run(fresh, suite);
      invariant.deepEqual(candidate, baseline);
      if (suite) {
        return { inputs, typed: candidate.typed, suite: candidate.suite };
      }
      return { inputs, cost: cost(data), candidate };
    });
    console.log(JSON.stringify(result));
  }
}
