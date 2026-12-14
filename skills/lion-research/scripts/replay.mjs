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
// legacy "@utc-minutes" and "@utc-text" markers expanded via compact native
// time/* compatibility shims (LEGACY_UTC_SHIMS) so historical frames keep
// working while new steps call time/parse, time/fromParts, time/diff, and
// time/format directly. Runs under node or bun.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMain, lion, projectTopic } from "./lion.mjs";

const SOURCE = /\.src\.json$/;
const STEP_TS_RE = /^(\d{8}-\d{6})-(.+)$/;
const STEP_NUM_RE = /^(\d+)([a-z]*)-(.*)$/;
const REPLAY_CACHE_DIR = ".cache";
const REPLAY_CACHE_FILE = join(REPLAY_CACHE_DIR, "replay-cache.json");

const parseStepKey = (file) => {
  const name = basename(file);
  const tsMatch = STEP_TS_RE.exec(name);
  if (tsMatch) {
    return { name, num: 0, suffix: "", tier: 1, ts: tsMatch[1] ?? "" };
  }
  const numMatch = STEP_NUM_RE.exec(name);
  if (numMatch) {
    return {
      name,
      num: Number.parseInt(numMatch[1] ?? "0", 10),
      suffix: numMatch[2] ?? "",
      tier: 0,
      ts: "",
    };
  }
  return { name, num: 0, suffix: "", tier: 2, ts: "" };
};

/**
 * Deterministic natural comparator for research step filenames:
 * - Tier 0: numbered steps (`00-`, `01-`, ..., `99-`, `100-`, `111-`) sorted
 *   numerically by leading integer, then optional letter suffix, then full name.
 * - Tier 1: conflict-free timestamp-slug steps (`YYYYMMDD-HHMMSS-<slug>.json`)
 *   sorted chronologically strictly after numbered steps.
 * - Tier 2: any other filenames sorted lexicographically.
 */
export const compareStepNames = (a, b) => {
  const ka = parseStepKey(a);
  const kb = parseStepKey(b);
  if (ka.tier !== kb.tier) {
    return ka.tier - kb.tier;
  }
  if (ka.tier === 0) {
    if (ka.num !== kb.num) {
      return ka.num - kb.num;
    }
    if (ka.suffix !== kb.suffix) {
      return ka.suffix < kb.suffix ? -1 : 1;
    }
  } else if (ka.tier === 1 && ka.ts !== kb.ts) {
    return ka.ts < kb.ts ? -1 : 1;
  }
  if (ka.name === kb.name) {
    return 0;
  }
  return ka.name < kb.name ? -1 : 1;
};

export const REPO_GIT_ENV_KEYS = new Set([
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_CONFIG",
  "GIT_CONFIG_COUNT",
  "GIT_CONFIG_PARAMETERS",
  "GIT_DIR",
  "GIT_GRAFT_FILE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_OBJECT_DIRECTORY",
  "GIT_PREFIX",
  "GIT_REPLACE_REF_BASE",
  "GIT_SHALLOW_FILE",
  "GIT_WORK_TREE",
]);

export const cleanGitEnv = (env = process.env) =>
  Object.fromEntries(
    Object.entries(env).filter(([k]) => !REPO_GIT_ENV_KEYS.has(k))
  );

/**
 * Computes a deterministic SHA-256 fingerprint of the enclosing git repository's
 * HEAD commit and working-tree status across packages/, research/, policy/, and
 * skills/, so live repo/* probes never reuse stale cached replay snapshots.
 */
export const computeRepoFingerprint = (repoRoot, runGitFn) => {
  const execGit =
    runGitFn ??
    ((args) => {
      const r = spawnSync("git", args, {
        cwd: repoRoot,
        encoding: "utf8",
        env: cleanGitEnv(),
      });
      return r.status === 0 ? (r.stdout ?? "") : null;
    });
  const head = execGit(["rev-parse", "HEAD"]);
  if (head === null) {
    return "non-git";
  }
  const status =
    execGit([
      "status",
      "--porcelain=v1",
      "--",
      "packages/",
      "research/",
      "policy/",
      "skills/",
    ]) ?? "";
  return createHash("sha256")
    .update(`head:${head.trim()}\nstatus:${status}\n`)
    .digest("hex");
};

/**
 * Computes a deterministic SHA-256 cache key covering the sorted step files,
 * optional live-probes step, optional Lion runtime/CLI binaries, and optional
 * git HEAD + dirty-tree fingerprint.
 */
export const computeReplayCacheKey = (
  stepPaths,
  extraPaths = [],
  repoFingerprint = ""
) => {
  const hash = createHash("sha256");
  hash.update("lion-replay-cache-v2\n");
  if (repoFingerprint) {
    hash.update(`repo:${repoFingerprint}\n`);
  }
  for (const file of [...stepPaths, ...extraPaths]) {
    const cacheLabel =
      basename(file).startsWith("live-probes.") &&
      file.endsWith(".building.json")
        ? "live-probes.building.json"
        : file;
    hash.update(`file:${cacheLabel}\n`);
    if (existsSync(file)) {
      hash.update(readFileSync(file));
    } else {
      hash.update("<missing>");
    }
    hash.update("\n");
  }
  return hash.digest("hex");
};

/**
 * Extracts compact verbatim context excerpts around each quoted claim along
 * with the full-text SHA-256 digest of each source file, enabling offline
 * quote verification without committing multi-MB raw HTML boilerplate to git.
 */
export const buildExcerptManifest = (
  claims,
  sourcesDir,
  contextChars = 240
) => {
  const bySource = new Map();
  for (const claim of claims) {
    if (!(claim?.source && typeof claim?.quote === "string")) {
      continue;
    }
    const list = bySource.get(claim.source) ?? [];
    list.push(claim);
    bySource.set(claim.source, list);
  }
  const entries = [];
  for (const [sourceId, sourceClaims] of [...bySource.entries()].sort((a, b) =>
    a[0] < b[0] ? -1 : 1
  )) {
    const file = join(sourcesDir, `${sourceId}.txt`);
    if (!existsSync(file)) {
      continue;
    }
    const raw = readFileSync(file, "utf8");
    const fullSha256 = createHash("sha256").update(raw, "utf8").digest("hex");
    const excerpts = [];
    for (const c of sourceClaims) {
      const idx = raw.indexOf(c.quote);
      if (idx === -1) {
        continue;
      }
      const start = Math.max(0, idx - contextChars);
      const end = Math.min(raw.length, idx + c.quote.length + contextChars);
      excerpts.push({
        claimId: c.id ?? "",
        end,
        excerpt: raw.slice(start, end),
        start,
      });
    }
    entries.push({
      excerpts,
      fullBytes: Buffer.byteLength(raw, "utf8"),
      fullSha256,
      source: sourceId,
    });
  }
  return { entries, version: 1 };
};
/**
 * Compact native `time/*` compatibility shims retiring the legacy 8.5 KB
 * `assets/utc-minutes.json` and `assets/utc-text.json` hand-rolled calendar
 * macros while keeping existing `.src.json` frames 100% backward-compatible.
 */
export const LEGACY_UTC_SHIMS = Object.freeze({
  "utc-minutes": [
    "lambda",
    ["year", "month", "day", "hour", "minute", "offset"],
    [
      "number/divide",
      ["time/fromParts", "year", "month", "day", "hour", "minute", 0, "offset"],
      60_000,
    ],
  ],
  "utc-text": [
    "lambda",
    ["minutes"],
    [
      "begin",
      [
        "define",
        "parts",
        [
          "string/split",
          [
            "time/format",
            ["number/multiply", "minutes", 60_000],
            ["quote", "minute"],
          ],
          ["quote", "T"],
        ],
      ],
      [
        "string/concat",
        ["array/at", "parts", 0],
        ["quote", " "],
        ["string/slice", ["array/at", "parts", 1], 0, 5],
        ["quote", " UTC"],
      ],
    ],
  ],
});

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

const isReplayCacheHit = (cacheKey) => {
  if (!(existsSync("model.json") && existsSync(REPLAY_CACHE_FILE))) {
    return false;
  }
  try {
    const cached = JSON.parse(readFileSync(REPLAY_CACHE_FILE, "utf8"));
    const modelSha = createHash("sha256")
      .update(readFileSync("model.json"))
      .digest("hex");
    return cached.cacheKey === cacheKey && cached.modelSha256 === modelSha;
  } catch {
    return false;
  }
};

const writeReplayCache = (cacheKey, stepCount) => {
  const tmpCacheFile = join(
    REPLAY_CACHE_DIR,
    `replay-cache.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
  );
  try {
    mkdirSync(REPLAY_CACHE_DIR, { recursive: true });
    const modelSha256 = createHash("sha256")
      .update(readFileSync("model.json"))
      .digest("hex");
    writeFileSync(
      tmpCacheFile,
      `${JSON.stringify({ cacheKey, modelSha256, steps: stepCount }, null, 2)}\n`
    );
    renameSync(tmpCacheFile, REPLAY_CACHE_FILE);
  } catch {
    rmSync(tmpCacheFile, { force: true });
    // Non-fatal: cache write failure does not affect model.json validity.
  }
};

const main = () => {
  if (!existsSync("steps")) {
    console.error(
      "There is no steps folder here. Run this in the research folder."
    );
    process.exit(1);
  }
  for (const name of readdirSync("steps").filter((file) => SOURCE.test(file))) {
    const program = JSON.parse(readFileSync(join("steps", name), "utf8"));
    writeFileSync(
      join("steps", name.replace(SOURCE, ".json")),
      `${JSON.stringify(expanded(program, LEGACY_UTC_SHIMS))}\n`
    );
  }
  const noCache = process.argv.includes("--no-cache");
  const stepPaths = readdirSync("steps")
    .filter((file) => file.endsWith(".json") && !SOURCE.test(file))
    .sort(compareStepNames)
    .map((name) => join("steps", name));
  if (stepPaths.length === 0) {
    console.error("There are no step files in steps/.");
    process.exit(1);
  }
  const project = projectTopic();
  if (project) {
    project.apply(
      ".",
      stepPaths.map((path) => basename(path))
    );
    console.log(
      `Verified ${stepPaths.length} research steps in ${project.path}.`
    );
    return;
  }
  const runNonce = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  mkdirSync(REPLAY_CACHE_DIR, { recursive: true });
  let liveStepPath;
  const building = join(REPLAY_CACHE_DIR, `model.${runNonce}.building.json`);
  const capDir = join("probes", "capabilities");
  const liveRunner = join(
    dirname(fileURLToPath(import.meta.url)),
    "live-probes.mjs"
  );
  try {
    if (
      existsSync(capDir) &&
      existsSync(liveRunner) &&
      readdirSync(capDir).some((file) => file.endsWith(".json"))
    ) {
      liveStepPath = join(
        REPLAY_CACHE_DIR,
        `live-probes.${runNonce}.building.json`
      );
      const repoRoot = resolve(process.cwd(), "..");
      const probed = spawnSync(
        "bun",
        [liveRunner, "--repo", repoRoot, "--out", liveStepPath],
        { encoding: "utf8" }
      );
      if (probed.status !== 0) {
        console.error(
          probed.stderr || probed.stdout || "Live capability probes failed."
        );
        process.exit(1);
      }
      stepPaths.push(liveStepPath);
    }
    const repoRoot = resolve(process.cwd(), "..");
    const cliBin = resolve(process.cwd(), "../packages/cli/dist/bin.mjs");
    const repoFingerprint = computeRepoFingerprint(repoRoot);
    const cacheKey = computeReplayCacheKey(
      stepPaths,
      existsSync(cliBin) ? [cliBin] : [],
      repoFingerprint
    );
    if (!noCache && isReplayCacheHit(cacheKey)) {
      console.log(
        `model.json up to date from ${stepPaths.length} steps (sha256 cache hit).`
      );
      return;
    }
    const result = replaySteps(stepPaths, building);
    if (!result.ok) {
      console.error(result.output);
      console.error(`Stopped at ${result.step}. model.json is as it was.`);
      process.exit(1);
    }
    renameSync(building, "model.json");
    writeReplayCache(cacheKey, stepPaths.length);
    console.log(
      `model.json rebuilt from ${stepPaths.length} steps (${result.mode}).`
    );
  } finally {
    if (liveStepPath) {
      rmSync(liveStepPath, { force: true });
    }
    rmSync(building, { force: true });
  }
};

if (isMain(import.meta.url)) {
  main();
}
