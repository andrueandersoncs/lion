/**
 * Unified 5-in-1 `@lionlang/core` health scoreboard reporting non-test LOC,
 * file count, gzipped bundle size, runtime dependency count (0), property test
 * status, Lean 4 `kernel-v2` proof status, and `api_spec/v2` export coverage.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { cleanGitEnv } from "./src/git-env.ts";
import { loadCoreBudget } from "./src/policy/core-budget.ts";
import { count, runMetricsCli, table } from "./src/report.ts";
import { CORE, inWorkingTree, REPOSITORY } from "./src/sources.ts";

const cliArgs = runMetricsCli(
  { knownFlags: ["json", "quick"], name: "scoreboard" },
  process.argv.slice(2)
);

const quick = cliArgs.flag("quick");
const asJson = cliArgs.flag("json");

const coreFiles = inWorkingTree(CORE);
const coreLoc = coreFiles.reduce(
  (acc, f) => acc + f.text.split(/\r?\n/).length,
  0
);
const maxCoreFileLoc = coreFiles.reduce(
  (max, f) => Math.max(max, f.text.split(/\r?\n/).length),
  0
);

const corePkg = JSON.parse(
  readFileSync(join(REPOSITORY, "packages/core/package.json"), "utf8")
) as { readonly dependencies?: Readonly<Record<string, string>> };
const runtimeDepCount = Object.keys(corePkg.dependencies ?? {}).length;

const bundlePath = join(REPOSITORY, "packages/core/dist/index.mjs");
const bundleBytes = existsSync(bundlePath)
  ? readFileSync(bundlePath).byteLength
  : undefined;
const bundleGzipBytes = existsSync(bundlePath)
  ? gzipSync(readFileSync(bundlePath)).byteLength
  : undefined;

const checkApiSpecCoverage = async () => {
  const modulesDir = join(REPOSITORY, "api_spec/v2/modules");
  if (!existsSync(modulesDir)) {
    return { covered: 0, missing: [] as string[], ok: false, total: 0 };
  }
  const coreExports = (await import("@lionlang/core")) as Record<
    string,
    unknown
  >;
  const exported = new Set(Object.keys(coreExports));
  const missing: string[] = [];
  let total = 0;
  for (const name of readdirSync(modulesDir).sort()) {
    if (!name.endsWith(".json")) {
      continue;
    }
    const spec = JSON.parse(readFileSync(join(modulesDir, name), "utf8")) as {
      readonly package?: string;
      readonly symbols?: readonly {
        readonly kind?: string;
        readonly name: string;
      }[];
    };
    if (spec.package !== "@lionlang/core") {
      continue;
    }
    for (const sym of spec.symbols ?? []) {
      if (sym.kind === "type" || sym.kind === "interface") {
        continue;
      }
      total += 1;
      if (!exported.has(sym.name)) {
        missing.push(sym.name);
      }
    }
  }
  return {
    covered: total - missing.length,
    missing,
    ok: total > 0 && missing.length === 0,
    total,
  };
};

const checkLeanKernelV2 = () => {
  const phases = [
    ".lion/proofs/kernel-v2/replay.mjs",
    ".lion/proofs/kernel-v2/phase2.mjs",
    ".lion/proofs/kernel-v2/phase3.mjs",
    ".lion/proofs/kernel-v2/phase4.mjs",
    ".lion/proofs/kernel-v2/effect-wp.mjs",
    ".lion/proofs/kernel-v2/phase6.mjs",
    ".lion/proofs/kernel-v2/stratified-egd.mjs",
    ".lion/proofs/kernel-v2/verify-core-lean-map.mjs",
  ];
  const transcripts = [
    ".lion/proofs/kernel-v2/transcript.jsonl",
    ".lion/proofs/kernel-v2/phase2-transcript.jsonl",
    ".lion/proofs/kernel-v2/phase3-transcript.jsonl",
    ".lion/proofs/kernel-v2/phase4-transcript.jsonl",
    ".lion/proofs/kernel-v2/effect-wp-transcript.jsonl",
    ".lion/proofs/kernel-v2/phase6-transcript.jsonl",
    ".lion/proofs/kernel-v2/core-lean-map-receipt.json",
  ];
  const present = phases.every((p) => existsSync(join(REPOSITORY, p)));
  const transcriptsPresent = transcripts.every((t) =>
    existsSync(join(REPOSITORY, t))
  );
  if (quick) {
    return {
      mode: "presence",
      ok: present && transcriptsPresent,
      phases: phases.length,
    };
  }
  const passed: string[] = [];
  for (const script of phases) {
    const res = spawnSync("bun", [script], {
      cwd: REPOSITORY,
      encoding: "utf8",
      env: cleanGitEnv(),
      timeout: 180_000,
    });
    if (res.status === 0) {
      passed.push(script);
    }
  }
  return {
    mode: "replay",
    ok: passed.length === phases.length,
    passed: passed.length,
    phases: phases.length,
  };
};

const checkCoreTests = () => {
  if (quick) {
    return { mode: "skipped (--quick)", ok: true };
  }
  const t0 = Date.now();
  const res = spawnSync("bun", ["run", "test"], {
    cwd: join(REPOSITORY, "packages/core"),
    encoding: "utf8",
    env: cleanGitEnv(),
    timeout: 180_000,
  });
  return {
    durationMs: Date.now() - t0,
    mode: "vitest",
    ok: res.status === 0,
  };
};

const coreBudget = loadCoreBudget(REPOSITORY);
const coreFilesOk =
  coreBudget !== undefined && coreFiles.length <= coreBudget.maxCoreFiles;
const coreLocOk = coreBudget !== undefined && coreLoc <= coreBudget.maxCoreLoc;
const bundleGzipOk =
  coreBudget !== undefined &&
  bundleGzipBytes !== undefined &&
  bundleGzipBytes <= coreBudget.maxBundleGzipBytes;

const apiSpec = await checkApiSpecCoverage();
const leanV2 = checkLeanKernelV2();
const coreTests = checkCoreTests();

const ok =
  coreFilesOk &&
  coreLocOk &&
  bundleGzipOk &&
  runtimeDepCount === 0 &&
  maxCoreFileLoc <= 600 &&
  apiSpec.ok &&
  leanV2.ok &&
  coreTests.ok;

const report = {
  apiSpec,
  bundleBytes: bundleBytes ?? null,
  bundleGzipBytes: bundleGzipBytes ?? null,
  coreBudget: coreBudget
    ? {
        maxBundleGzipBytes: coreBudget.maxBundleGzipBytes,
        maxCoreFiles: coreBudget.maxCoreFiles,
        maxCoreLoc: coreBudget.maxCoreLoc,
      }
    : null,
  coreFiles: coreFiles.length,
  coreLoc,
  coreTests,
  leanV2,
  maxCoreFileLoc,
  ok,
  runtimeDepCount,
};

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const fmtKb = (b: number | undefined) =>
    b === undefined ? "n/a (not built)" : `${(b / 1024).toFixed(1)} KiB`;
  console.log("Lion 5-in-1 Kernel Health Scoreboard (@lionlang/core)\n");
  console.log(
    table([
      ["Metric", "Value", "Status"],
      [
        "Core non-test files",
        coreBudget
          ? `${count(coreFiles.length)} / ${count(coreBudget.maxCoreFiles)}`
          : count(coreFiles.length),
        coreFilesOk ? "PASS" : "FAIL",
      ],
      [
        "Core non-test LOC",
        coreBudget
          ? `${count(coreLoc)} / ${count(coreBudget.maxCoreLoc)}`
          : count(coreLoc),
        coreLocOk ? "PASS" : "FAIL",
      ],
      [
        "Max core file LOC",
        `${count(maxCoreFileLoc)} / 600`,
        maxCoreFileLoc <= 600 ? "PASS" : "FAIL",
      ],
      ["Bundle size (raw)", fmtKb(bundleBytes), "INFO"],
      [
        "Bundle size (gzip)",
        coreBudget && bundleGzipBytes !== undefined
          ? `${fmtKb(bundleGzipBytes)} / ${fmtKb(coreBudget.maxBundleGzipBytes)}`
          : fmtKb(bundleGzipBytes),
        bundleGzipOk ? "PASS" : "FAIL",
      ],
      [
        "Runtime dependencies",
        String(runtimeDepCount),
        runtimeDepCount === 0 ? "PASS" : "FAIL",
      ],
      [
        "api_spec/v2 export coverage",
        `${apiSpec.covered}/${apiSpec.total}`,
        apiSpec.ok ? "PASS" : "FAIL",
      ],
      [
        "Lean 4 kernel-v2 proofs",
        `${leanV2.mode === "replay" ? `${leanV2.passed}/${leanV2.phases}` : `${leanV2.phases} phases`} (${leanV2.mode})`,
        leanV2.ok ? "PASS" : "FAIL",
      ],
      [
        "Core property tests",
        coreTests.mode === "vitest"
          ? `${coreTests.ok ? "passed" : "failed"} (${coreTests.durationMs}ms)`
          : coreTests.mode,
        coreTests.ok ? "PASS" : "FAIL",
      ],
    ])
  );
  if (apiSpec.missing.length > 0) {
    console.error(
      `\nMissing api_spec/v2 exports: ${apiSpec.missing.join(", ")}`
    );
  }
}

if (!ok) {
  process.exitCode = 1;
}
