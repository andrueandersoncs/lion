/** Exercise only the public artifacts available to a new application. */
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
import { collectDeclaredWorkspaceVersions } from "./lockfile-workspace-versions.ts";
import type { PublicPackageInfo } from "./release.ts";
import { findPackedManifestDrift } from "./release-kernel.ts";

const exercise = String.raw`
import { existsSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = p => JSON.parse(readFileSync(p, 'utf8'));
let modules = 0;
let assets = 0;
for (const pkg of Object.keys(read('package.json').dependencies)) {
  const base = 'node_modules/' + pkg + '/';
  const entries = Object.entries(read(base + 'package.json').exports);
  assert(entries.length > 0, pkg);
  for (const [name, path] of entries) {
    assert(existsSync(base + path), base + path);
    if (/\.[cm]?js$/.test(path)) {
      await import(pkg + name.slice(1));
      modules++;
    } else {
      assets++;
    }
  }
}

const core = await import('@lionlang/core');
const { createKernel, evaluate, DatalogEngine, encodeWire, decodeWire, vStr, vRat, rat } = core;

// 1. Canonical 5-in-1 Lisp evaluation & exact rationals
const sumRes = evaluate(['+', 40, 2]);
assert.equal(sumRes.tag, 'ok');
assert.equal(encodeWire(sumRes.value), 42);

// 2. Canonical WFS Datalog+- via createKernel
const k = createKernel();
const dbRes = k.eval([
  'begin',
  ['rel', 'edge', ['quote', ['str', 'str']]],
  ['rel', 'reach', ['quote', ['str', 'str']]],
  ['fact', 'edge', ['quote', 'a'], ['quote', 'b']],
  ['fact', 'edge', ['quote', 'b'], ['quote', 'c']],
  ['rule', 'r1', ['reach', '?x', '?y'], ['edge', '?x', '?y']],
  ['rule', 'r2', ['reach', '?x', '?z'], ['edge', '?x', '?y'], ['reach', '?y', '?z']],
  ['query', ['reach', ['quote', 'a'], '?to']],
]);
assert.equal(dbRes.tag, 'ok');
assert.equal(encodeWire(dbRes.value).length, 2);

// 3. Direct DatalogEngine API & WFS certificate
const eng = new DatalogEngine();
eng.declareRelation('item', [{ tag: 'str' }]);
assert.equal(eng.assertFact('item', [vStr('ok')]).tag, 'ok');
const cert = eng.emitWfsCert('item', [vStr('ok')]);
assert(cert !== undefined);

// 4. Proof engine (prove + verify) & State Machine (check-system)
const proveRes = k.eval([
  'prove',
  ['quote', { kind: 'lra', sys: [{ coeffs: [1], rhs: 0 }, { coeffs: [-1], rhs: -1 }] }],
]);
assert.equal(proveRes.tag, 'ok');
const proveObj = encodeWire(proveRes.value);
assert.equal(proveObj.status, 'unsat');
assert(typeof proveObj.certId === 'string');
const verifyRes = k.eval(['verify', ['quote', proveObj.certId]]);
assert.equal(verifyRes.tag, 'ok');
assert.equal(encodeWire(verifyRes.value).ok, true);

const sysRes = k.eval([
  'check-system',
  ['quote', { kind: 'safety', sys: { states: ['s0', 's1'], init: ['s0'], step: { s0: ['s1'], s1: ['s1'] } }, prop: ['s0', 's1'] }],
]);
assert.equal(sysRes.tag, 'ok');
assert.equal(encodeWire(sysRes.value).status, 'safe');

// 5. Wire roundtrip
const r = vRat(rat(3n, 4n));
assert.deepEqual(decodeWire(encodeWire(r)), r);

// 6. Factory package smoke check
const factory = await import('@lionlang/factory');
assert(factory.isProtectedPath('packages/core/src/index.ts'));
const report = await factory.verifyFactoryTree('factory');
assert(report.ok && report.obligations.length > 0);

console.log(JSON.stringify({ modules, assets, obligations: report.obligations.length }));
`;

export const verifyConsumer = (
  root: string,
  dir: string,
  dependencies: Record<string, string>
): string[] => {
  const errors: string[] = [];
  const check = (cmd: string, args: string[], pattern?: RegExp) => {
    const res = spawnSync(cmd, args, {
      cwd: dir,
      encoding: "utf8",
      timeout: 120_000,
      env: { ...process.env, NODE_PATH: "", NODE_OPTIONS: "", BUN_OPTIONS: "" },
    });
    if (res.status !== 0 || (pattern && !pattern.test(res.stdout ?? ""))) {
      errors.push(
        [cmd, ...args, res.error?.message, res.stderr, res.stdout]
          .join(" ")
          .slice(-2000)
      );
      return false;
    }
    if (args.includes("consumer.mjs")) {
      console.log(cmd, res.stdout.trim());
    }
    return true;
  };
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ private: true, dependencies, overrides: dependencies })
  );
  if (!check("bun", ["install", "--ignore-scripts"])) {
    return errors;
  }
  cpSync(join(root, "factory"), join(dir, "factory"), {
    recursive: true,
    filter: (p) => !p.includes("/.lion"),
  });
  writeFileSync(join(dir, "consumer.mjs"), exercise);
  writeFileSync(join(dir, "addition.json"), '["+",40,2]');

  // Exercise the exact published CLI and flag spellings in the reference.
  const cli = "node_modules/@lionlang/cli/dist/bin.mjs";
  const reference = JSON.parse(
    readFileSync(join(root, "docs-model/pages/reference/cli.json"), "utf8")
  );
  const signatures = new Map<string, Set<string>>();
  JSON.stringify(reference, (_, value: unknown) => {
    if (typeof value !== "string") {
      return value;
    }
    const match = /^`?lion(?: ([a-z]+))? (?:\[|<|\(|>)/.exec(value);
    if (!match) {
      return value;
    }
    const cmd = match[1] ?? "";
    const flags = signatures.get(cmd) ?? new Set<string>();
    for (const f of value.match(/--[a-z-]+/g) ?? []) {
      flags.add(f);
    }
    signatures.set(cmd, flags);
    return value;
  });
  for (const cmd of [
    "",
    "check",
    "fmt",
    "diff",
    "schema",
    "worker",
    "inspect",
    "bundle",
    "holes",
    "ingest",
    "mcp",
    "explain",
    "dis",
  ]) {
    if (!signatures.has(cmd)) {
      errors.push(`Missing CLI reference for ${cmd || "evaluation"}`);
    }
    const help = spawnSync(
      "bun",
      [
        cli,
        ...(cmd === "dis" ? ["dis", "branches"] : cmd ? [cmd] : []),
        "--help",
      ],
      { cwd: dir, encoding: "utf8" }
    );
    if (help.status !== 0) {
      errors.push(`Missing command ${cmd}`);
    }
    const published = new Set(help.stdout?.match(/--[a-z-]+/g) ?? []);
    for (const flag of signatures.get(cmd) ?? []) {
      if (!published.has(flag)) {
        errors.push(`Undocumented implementation gap ${cmd} ${flag}`);
      }
    }
  }
  console.log("Checked CLI reference against packed commands", signatures.size);
  for (const runtime of ["node", "bun"]) {
    check(runtime, ["consumer.mjs"], /"modules":\d+/);
    check(
      runtime,
      ["node_modules/@lionlang/cli/dist/bin.mjs", "addition.json"],
      /\b42\b/
    );
  }
  check(
    "bun",
    ["node_modules/.bin/lion-factory", "validate", "factory"],
    /"ok": true/
  );
  return errors;
};

interface PkgJsonShape {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly name?: unknown;
  readonly private?: unknown;
  readonly version?: unknown;
}

export const verifyPackedTarballs = (
  repoRoot: string,
  packages: readonly PublicPackageInfo[]
): readonly string[] => {
  const wsVersions = collectDeclaredWorkspaceVersions(repoRoot);
  const tmpDir = mkdtempSync(join(tmpdir(), "lion-release-verify-"));
  const dependencies: Record<string, string> = {};
  const errors: string[] = [];
  try {
    for (const pkg of packages) {
      const packRes = spawnSync(
        "bun",
        ["pm", "pack", "--destination", tmpDir, "--quiet"],
        { cwd: join(repoRoot, pkg.dir), encoding: "utf8" }
      );
      if (packRes.status !== 0) {
        errors.push(
          `${pkg.name}: bun pm pack failed: ${(packRes.stderr ?? "").trim()}`
        );
        continue;
      }
      const tgzPath = (packRes.stdout ?? "").trim();
      dependencies[pkg.name] = `file:${tgzPath}`;
      const tarRes = spawnSync(
        "tar",
        ["-xOf", tgzPath, "package/package.json"],
        { encoding: "utf8" }
      );
      if (tarRes.status !== 0) {
        errors.push(`${pkg.name}: failed reading packed package.json`);
        continue;
      }
      const packed = JSON.parse(tarRes.stdout) as PkgJsonShape;
      const packedVer =
        typeof packed.version === "string" ? packed.version : "(missing)";
      const packedDeps = packed.dependencies ?? {};
      const drift = findPackedManifestDrift(
        pkg.name,
        pkg.version,
        packedVer,
        packedDeps,
        wsVersions
      );
      for (const msg of drift) {
        errors.push(msg);
      }
    }
    if (!errors.length) {
      errors.push(...verifyConsumer(repoRoot, tmpDir, dependencies));
    }
  } catch (err) {
    rmSync(tmpDir, { force: true, recursive: true });
    throw err;
  }
  rmSync(tmpDir, { force: true, recursive: true });
  return errors;
};
