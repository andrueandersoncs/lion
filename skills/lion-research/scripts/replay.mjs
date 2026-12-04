#!/usr/bin/env node
// Builds model.json from the steps, in order, and stops at the first that
// fails.
//
//   node replay.mjs
//
// Run it in the research folder. It runs every steps/*.json in one lion CLI
// invocation against a single in-memory database (falling back to step-by-step
// on older CLIs that only accept one file or when the failing step is not
// named), and replaces model.json only when all of them pass. A step written
// as steps/<name>.src.json is first written out as steps/<name>.json, with
// each "@utc-minutes" and "@utc-text" in it replaced by the function of that
// name from this skill's assets, so a frame can use the time functions without
// holding a copy of them. Runs under node or bun.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { lion } from "./lion.mjs";

const SOURCE = /\.src\.json$/;
const STEP_PREFIX_RE = /^(\d+)([a-z]*)-(.*)$/;

const compareStrings = (a, b) => {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
};

/**
 * Natural step-filename comparator: compares leading numeric prefixes by
 * integer value (so `100-foo.json` sorts after `99f-bar.json`, never before
 * `11-baz.json`), then optional letter suffix (`99d < 99e < 99f`), then rest.
 */
export const compareStepNames = (a, b) => {
  const ma = STEP_PREFIX_RE.exec(a);
  const mb = STEP_PREFIX_RE.exec(b);
  if (!(ma && mb)) {
    return compareStrings(a, b);
  }
  const numDiff = Number(ma[1]) - Number(mb[1]);
  if (numDiff !== 0) {
    return numDiff;
  }
  const suffixDiff = compareStrings(ma[2] ?? "", mb[2] ?? "");
  if (suffixDiff !== 0) {
    return suffixDiff;
  }
  return compareStrings(ma[3] ?? "", mb[3] ?? "");
};
const assets = join(dirname(fileURLToPath(import.meta.url)), "..", "assets");
const helper = (name) =>
  JSON.parse(readFileSync(join(assets, `${name}.json`), "utf8"));

/** A program with each "@name" in it replaced by what `helpers` holds for it. */
export const expanded = (program, helpers) => {
  if (typeof program === "string" && program.startsWith("@")) {
    return program.slice(1) in helpers ? helpers[program.slice(1)] : program;
  }
  if (Array.isArray(program)) {
    return program[0] === "quote"
      ? program
      : program.map((part) => expanded(part, helpers));
  }
  return program !== null && typeof program === "object"
    ? Object.fromEntries(
        Object.entries(program).map(([key, part]) => [
          key,
          expanded(part, helpers),
        ])
      )
    : program;
};

const stepNamedIn = (output, steps) =>
  steps.find(
    (step) =>
      output.includes(`${step}:`) ||
      output.includes(`'${step}'`) ||
      output.includes(`"${step}"`)
  );

/**
 * Runs `steps` in order into `building` using `run` (defaults to `lion`).
 * Passes every step in one CLI invocation so the database is loaded and saved
 * once; falls back to sequential invocations if an older CLI rejects multiple
 * program files or fails without naming a step.
 */
export const replaySteps = (steps, building, run = lion) => {
  if (steps.length === 0) {
    return { invocations: 0, mode: "batch", ok: true };
  }
  rmSync(building, { force: true });
  const batch = run([...steps, "--database", building]);
  if (batch.status === 0) {
    return { invocations: 1, mode: "batch", ok: true };
  }
  const batchOutput = `${batch.stderr ?? ""}${batch.stdout ?? ""}`.trim();
  const namedStep = stepNamedIn(batchOutput, steps);
  if (steps.length === 1 || namedStep !== undefined) {
    rmSync(building, { force: true });
    return {
      invocations: 1,
      mode: "batch",
      ok: false,
      output: batchOutput,
      step: namedStep ?? steps[0],
    };
  }
  rmSync(building, { force: true });
  let invocations = 1;
  for (const step of steps) {
    const result = run([step, "--database", building]);
    invocations += 1;
    if (result.status !== 0) {
      rmSync(building, { force: true });
      return {
        invocations,
        mode: "sequential",
        ok: false,
        output: `${result.stderr ?? ""}${result.stdout ?? ""}`.trim(),
        step,
      };
    }
  }
  return { invocations, mode: "sequential", ok: true };
};

export const replayBatch = replaySteps;

const main = () => {
  if (!existsSync("steps")) {
    console.error(
      "There is no steps folder here. Run this in the research folder."
    );
    process.exit(1);
  }
  const helpers = {
    "utc-minutes": helper("utc-minutes"),
    "utc-text": helper("utc-text"),
  };
  for (const name of readdirSync("steps").filter((file) => SOURCE.test(file))) {
    const program = JSON.parse(readFileSync(join("steps", name), "utf8"));
    writeFileSync(
      join("steps", name.replace(SOURCE, ".json")),
      `${JSON.stringify(expanded(program, helpers))}\n`
    );
  }
  const stepPaths = readdirSync("steps")
    .filter((file) => file.endsWith(".json") && !SOURCE.test(file))
    .sort(compareStepNames)
    .map((name) => join("steps", name));
  if (stepPaths.length === 0) {
    console.error("There are no step files in steps/.");
    process.exit(1);
  }
  let liveStepPath;
  const capDir = join("probes", "capabilities");
  const liveRunner = join(
    dirname(fileURLToPath(import.meta.url)),
    "live-probes.mjs"
  );
  if (
    existsSync(capDir) &&
    existsSync(liveRunner) &&
    readdirSync(capDir).some((file) => file.endsWith(".json"))
  ) {
    liveStepPath = "live-probes.building.json";
    const repoRoot = resolve(process.cwd(), "..");
    const probed = spawnSync(
      "bun",
      [liveRunner, "--repo", repoRoot, "--out", liveStepPath],
      { encoding: "utf8" }
    );
    if (probed.status !== 0) {
      rmSync(liveStepPath, { force: true });
      console.error(
        probed.stderr || probed.stdout || "Live capability probes failed."
      );
      process.exit(1);
    }
    stepPaths.push(liveStepPath);
  }
  const building = "model.building.json";
  const result = replaySteps(stepPaths, building);
  if (liveStepPath) {
    rmSync(liveStepPath, { force: true });
  }
  if (!result.ok) {
    console.error(result.output);
    console.error(`Stopped at ${result.step}. model.json is as it was.`);
    process.exit(1);
  }
  renameSync(building, "model.json");
  console.log(
    `model.json rebuilt from ${stepPaths.length} steps (${result.mode}).`
  );
};

// True when this file is the program that was started, by whatever path:
// the skill is often installed as a link.
const started = () => {
  try {
    return (
      realpathSync(process.argv[1] ?? "") ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
};

if (started()) {
  main();
}
