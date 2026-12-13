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
import { analyzeTypeScriptCorpus } from "./quality-analysis.ts";
import { listNonTestPackageTs } from "./quality-inventory.ts";
import type { PublicPackageInfo } from "./release.ts";
import { findPackedManifestDrift } from "./release-kernel.ts";

const exercise = String.raw`
import {existsSync, readFileSync, writeFileSync, cpSync} from 'node:fs'
import assert from 'node:assert/strict'
const read = p => JSON.parse(readFileSync(p, 'utf8'))
let modules=0,assets=0
for(const pkg of Object.keys(read('package.json').dependencies)){
  const base='node_modules/'+pkg+'/'
  const entries=Object.entries(read(base+'package.json').exports)
  assert(entries.length>0,pkg)
  for(const [name,path] of entries){
    assert(existsSync(base+path),base+path)
    if(/\.[cm]?js$/.test(path)){
      await import(pkg+name.slice(1))
      modules++
    }else assets++
  }
}
const factory=await import('@lionlang/factory')
const {evalLion,makeTrue,verifyChange,approveChange}=await import('@lionlang/core')
const programs='node_modules/@lionlang/factory/dist/lion/'
const p=read(programs+'deployment.json')
const q=makeTrue(p)
assert.equal(q.status,'optimal')
assert.equal(q.cost,2)
assert(verifyChange(p,q))
assert(!verifyChange({...p,revision:'different'},q))
assert.throws(()=>approveChange(p,q,'wrong'))
const after=approveChange(p,q,q.digest)
assert.deepEqual(await evalLion([...after,['query',p.goal]]),[{}])
const scope=factory.lionImportProblem({edges:read('core-imports.json'),components:['errors','logic'],removable:[['errors','logic'],['logic','errors']],retain:[['logic','errors']],budget:4})
const repair=makeTrue(scope)
assert(verifyChange(scope,repair))
assert.equal(repair.status,'optimal')
const graph=approveChange(scope,repair,repair.digest)
assert.deepEqual(await evalLion([...graph,['query',['cycle',1]]]),[])
assert.deepEqual(await evalLion([...graph,['query',['reaches','logic','errors']]]),[{}])
const adjudication=await evalLion(read(programs+'improvement-model.json'))
assert(adjudication.safetyValid && adjudication.liveValid && adjudication.refinementValid)
assert.equal(adjudication.bug.proved,false)
assert.equal(adjudication.bug.depth,2)
const scheduling=read(programs+'improvement.json')
const selected=await evalLion([...scheduling,['fact',['finding',1,0],['finding',2,1],['requires',1,2]],{selected:['find','?i',['dispatch','?i']],why:['proof/valid?',['why',['dispatch',2]]],after:['assuming',['retract',['finding',2,1]],['find','?i',['dispatch','?i']]]}])
assert.deepEqual(selected.selected,[2])
assert.deepEqual(selected.after,[1])
assert.equal(selected.why,true)
assert(factory.isProtectedPath('specs/proof-kernel.lion.json'))
assert.equal((await factory.loadStagePoliciesFromFactory()).find(p=>p.stage==='review').routes.success,'verify')
const report=await factory.verifyFactoryTree('factory')
assert(report.ok && report.obligations.some(o=>o.applicable))
assert(report.obligations.filter(o=>o.applicable).every(o=>o.proved && o.valid && !o.vacuous))
assert((await (await factory.openIntentDatabase('factory/intent/intent-db.json')).verify()).ok)
assert(factory.parseAutomationSchedules('factory').length>0)
cpSync('factory','broken',{recursive:true})
writeFileSync('broken/workers/foreman/worker.md','---\nworkerRole: custom\n---\nMissing foreman.\n')
assert.equal((await factory.verifyFactoryTree('broken')).ok,false)
assert((await factory.diffFactoryTrees('factory','broken')).gainedViolations.length>0)
const server=await factory.startFactoryStudioServer({factoryDir:'factory',repoRoot:process.cwd(),port:0,autoResume:false,enableScheduler:false,autonomyMode:'manual'})
try{
  for(const route of ['/','/assets/styles.css','/assets/live-shell.js','/api/ops/ui','/inspect/workflow.json','/inspect/','/plan/']){
    const res=await fetch(new URL(route,server.url))
    assert.equal(res.status,200,route)
    const body=await res.text()
    assert(body.length>0,route)
    if(route==='/inspect/workflow.json'){
      const workflow=await evalLion(JSON.parse(body))
      assert(workflow.handoffReachableFromVerify && workflow.transitions.length>0)
      assert(workflow.reachableWithoutDirectHandoff.includes('implement'))
      assert(!workflow.reachableWithoutDirectHandoff.includes('handoff'))
    }
    if(route==='/inspect/'){
      const script=body.match(/src="([^"]+\.js)"/)?.[1]
      assert(script && (await fetch(new URL(script,res.url))).ok,route+' bundle')
    }
  }
}finally{await server.close()}
console.log(JSON.stringify({modules,assets,obligations:report.obligations.length}))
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
  const files = listNonTestPackageTs(root).filter((f) =>
    f.startsWith("packages/core/src/")
  );
  writeFileSync(
    join(dir, "core-imports.json"),
    JSON.stringify(analyzeTypeScriptCorpus(root, files).importEdges)
  );
  writeFileSync(join(dir, "consumer.mjs"), exercise);
  writeFileSync(join(dir, "addition.json"), '["number/add",40,2]');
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
  check(
    "bun",
    [
      "node_modules/.bin/lion-factory",
      "intent-verify",
      "factory/intent/intent-db.json",
    ],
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
  const errors = [] as string[];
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
        typeof packed.version === "string"
          ? (packed.version as string)
          : "(missing)";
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
