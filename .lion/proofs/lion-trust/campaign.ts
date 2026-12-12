/** Replay from a clean, built checkout. Set LOGS to a capture directory, JOBS to concurrency. Optional zero-based catalog IDs. */
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

const root = process.cwd();
if (
  execFileSync("git", ["status", "--porcelain"], {
    cwd: root,
    encoding: "utf8",
  }).trim()
) {
  throw new Error("Commit changes before replaying against HEAD");
}
const { MUTATIONS } = await import(`${root}/packages/metrics/src/mutations.ts`);
const { check } = await import(`${root}/packages/metrics/src/mutation.ts`);
const { mutationResult } = await import(
  `${root}/packages/metrics/src/mutation-runner.ts`
);
const logs = process.env.LOGS ?? tmpdir();
const selected = process.argv.slice(2).map(Number);
const indices = selected.length ? selected : MUTATIONS.map((_, i) => i);
const run = (cwd, bin, ...args) =>
  execFileSync(bin, args, {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
    maxBuffer: 33_554_432,
  }).trim();
const rev = run(root, "git", "rev-parse", "HEAD");
const cache = new Map();
const out = join(
  logs,
  process.env.RESULT || `lion-mutations-${randomUUID()}.jsonl`
);
if (existsSync(out)) {
  throw new Error(`Refusing to mix captures in ${out}`);
}
console.log("Capture", out);
const digest = (v) => createHash("sha256").update(v).digest("hex");
const test = async (cwd, tests, pkg = "core") => {
  const f = join(dir, `${randomUUID()}.json`);
  const at = Date.now();
  const child = spawn(
    "bunx",
    [
      "vitest",
      "run",
      "--maxWorkers=1",
      "--reporter=json",
      `--outputFile=${f}`,
      ...tests,
    ],
    {
      cwd: join(cwd, "packages", pkg),
      stdio: ["ignore", "ignore", "pipe"],
      detached: true,
    }
  );
  let err = "";
  child.stderr.on("data", (b) => {
    err = (err + b).slice(-900);
  });
  const timer = setTimeout(() => {
    if (child.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
    }
  }, 600_000);
  const code = await new Promise((r) => child.on("close", r));
  clearTimeout(timer);
  if (!existsSync(f)) {
    throw new Error(`missing report ${code} ${err}`);
  }
  const data = JSON.parse(readFileSync(f, "utf8"));
  rmSync(f);
  const testsRun = data.testResults.flatMap((r) => r.assertionResults);
  const failures = testsRun
    .filter((a) => a.status === "failed")
    .map((a) => a.fullName);
  const hash = digest(
    JSON.stringify(
      data.testResults
        .flatMap((s) =>
          s.assertionResults.map((a) => [
            relative(realpathSync(cwd), realpathSync(s.name)),
            a.fullName,
          ])
        )
        .sort()
    )
  );
  try {
    return {
      ok: mutationResult(code, data),
      ms: Date.now() - at,
      n: testsRun.length,
      hash,
      failures,
    };
  } catch (error) {
    throw new Error(
      `${String(error)} ${JSON.stringify({ code, tests: data.numTotalTests, failures: failures.slice(0, 2), err: err.slice(-220) })}`
    );
  }
};
const workers = Number(process.env.JOBS ?? 4);
if (
  !(
    Number.isSafeInteger(workers) &&
    workers >= 1 &&
    indices.length &&
    indices.every((i) => MUTATIONS[i]) &&
    new Set(indices).size === indices.length
  )
) {
  throw new Error("Invalid sample or worker count");
}
const dir = mkdtempSync(join(tmpdir(), "lion-campaign-"));
console.log(dir, rev, indices.length);
const roots: string[] = [];
try {
  for (let i = 0; i < workers; i++) {
    const work = join(dir, String(i));
    roots.push(work);
    run(root, "git", "clone", "-q", "--local", root, work);
    if (!run(work, "git", "branch", "--list", "main")) {
      run(work, "git", "branch", "main", "origin/main");
    }
    run(work, "bun", "install", "--frozen-lockfile", "--ignore-scripts");
    for (const pkg of [
      "cli",
      "core",
      "ui",
      "arch",
      "store",
      "typesafe-ai",
      "factory",
      "server",
      "contracts",
      "repl",
    ]) {
      const from = join(root, "packages", pkg, "dist");
      if (existsSync(from)) {
        cpSync(from, join(work, "packages", pkg, "dist"), { recursive: true });
      }
    }
  }
  let next = 0;
  await Promise.all(
    roots.map(async (work) => {
      while (next < indices.length) {
        const id = indices[next++];
        const m = MUTATIONS[id];
        const sample = {
          id,
          rev,
          name: m.name,
          file: m.file,
          key: digest(JSON.stringify(m)),
        };
        try {
          sample.source = digest(readFileSync(join(work, m.file)));
          let control = true;
          sample.verdict = await check(m, work, async (w, tests, pkg) => {
            const key = JSON.stringify([tests, pkg]);
            if (control) {
              control = false;
              if (!cache.has(key)) {
                cache.set(key, test(w, tests, pkg));
              }
              sample.control = await cache.get(key);
              return sample.control.ok;
            }
            sample.mutated = await test(w, tests, pkg);
            if (sample.mutated.hash !== sample.control.hash) {
              throw new Error("test population changed");
            }
            return sample.mutated.ok;
          });
        } catch (e) {
          sample.verdict = "error";
          sample.error = String(e).slice(0, 600);
        }
        if (sample.verdict !== "caught") {
          process.exitCode = 1;
        }
        appendFileSync(out, `${JSON.stringify(sample)}\n`);
        console.log(
          id,
          sample.verdict,
          sample.mutated?.ms,
          sample.error?.slice(0, 130) ?? ""
        );
      }
    })
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
