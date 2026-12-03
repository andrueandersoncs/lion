#!/usr/bin/env bun
// Evaluates live capability probes in `research/probes/capabilities/*.json`
// against the current repository HEAD and writes a Lion step JSON file
// asserting `["live_lion_has", feature, has, probe_id]` facts.
//
//   bun live-probes.mjs --repo <repoRoot> --out <step.json>
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildLiveProbesStepProgram,
  evaluateLiveCapabilityProbes,
} from "../../../packages/site-runtime/src/research-live-probes.ts";

const args = process.argv.slice(2);
const flag = (name) => {
  const idx = args.indexOf(`--${name}`);
  return idx === -1 ? undefined : args[idx + 1];
};

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(flag("repo") ?? resolve(scriptDir, "../../.."));
const outPath = flag("out");

const report = await evaluateLiveCapabilityProbes(repoRoot);
if (report.failedCount > 0) {
  for (const r of report.results.filter((item) => !item.ok)) {
    console.error(
      `Live capability probe failed (${r.file} :: ${r.id}): ${r.error}`
    );
  }
  process.exit(1);
}

const program = buildLiveProbesStepProgram(report);
const json = `${JSON.stringify(program, null, 2)}\n`;
if (outPath) {
  writeFileSync(outPath, json, "utf8");
} else {
  process.stdout.write(json);
}
