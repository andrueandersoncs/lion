import ensure from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const repo = process.cwd();
const { MUTATIONS } = await import(`${repo}/packages/metrics/src/mutations.ts`);
const m = MUTATIONS[141];
const cwd = mkdtempSync(join(tmpdir(), "lion-acyclic-"));
const run = (cmd, ...args) =>
  execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
    timeout: 30_000,
  });
try {
  run("git", "clone", "-q", "--local", repo, cwd);
  run("bun", "install", "--frozen-lockfile", "--ignore-scripts");
  const file = join(cwd, m.file);
  const src = readFileSync(file, "utf8");
  ensure.equal(src.split(m.find).length, 2);
  const path = "packages/core/src/logic/tests/cycle-probe.test.ts";
  writeFileSync(
    join(cwd, path),
    `import {expect,it} from '@effect/vitest';
 import {Effect} from "effect";
 import {LogicDatabase} from "@/logic/database";
 import {attempt} from "./programs";
 it.effect("rejects value creation in a recursive rule before any rows exist",()=>Effect.gen(function*(){
 const r=yield* attempt(["begin",["relation","counter",["x"]],["rule",["counter",["number/add","?x",1]],["counter","?x"]]],new LogicDatabase());
 expect(r.ok).toBe(false);expect(r.ok?"":r.message).toContain("introduces a new value");
 }));`
  );
  for (const mutant of [false, true]) {
    if (mutant) {
      writeFileSync(file, src.replace(m.find, m.replace));
    }
    const out = join(cwd, "out.json");
    let code = 0;
    try {
      run(
        "bunx",
        "vitest",
        "run",
        path,
        "--reporter=json",
        `--outputFile=${out}`
      );
    } catch (e) {
      code = e.status;
    }
    const report = JSON.parse(readFileSync(out, "utf8"));
    const a = report.testResults[0].assertionResults[0];
    console.log(
      JSON.stringify({
        id: 141,
        mutant,
        code,
        name: a.fullName,
        status: a.status,
        error: a.failureMessages[0]?.split("\n")[0],
      })
    );
    ensure.equal(code, Number(mutant));
    ensure.equal(a.status, mutant ? "failed" : "passed");
    if (mutant) {
      ensure.match(a.failureMessages[0], /expected true to be false/);
    }
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
