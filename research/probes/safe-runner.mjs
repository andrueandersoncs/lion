// Shared immutable-ledger runner for Lion research probes.
//
// Default behavior is strictly read-only (prints probe output to stdout without
// modifying `research/sources/`). To persist a new baseline snapshot, pass:
//   --write                    write to the script's default path ONLY if NOT already cited in research/steps/*.json
//   --snapshot <filename.txt>  write a brand-new immutable file under research/sources/ (refuses to overwrite existing or cited files)
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

const CITED_SOURCE_RE = /research\/sources\/[A-Za-z0-9._-]+\.txt/g;

/**
 * Collects every `research/sources/*.txt` path cited anywhere in
 * `research/steps/*.json` or `research/model.json`.
 */
export const collectCitedResearchSources = (
  repoRoot = process.cwd(),
  options = {}
) => {
  const includeModel = options.includeModel !== false;
  const cited = new Set();
  const scanText = (text) => {
    const matches = text.match(CITED_SOURCE_RE);
    if (matches !== null) {
      for (const m of matches) {
        cited.add(m);
      }
    }
  };
  const stepsDir = join(repoRoot, "research", "steps");
  if (existsSync(stepsDir)) {
    for (const entry of readdirSync(stepsDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".json")) {
        scanText(readFileSync(join(stepsDir, entry.name), "utf8"));
      }
    }
  }
  const modelPath = join(repoRoot, "research", "model.json");
  if (includeModel && existsSync(modelPath)) {
    scanText(readFileSync(modelPath, "utf8"));
  }
  return cited;
};

const readPackageVersion = (repoRoot, relPath) => {
  const full = join(repoRoot, relPath);
  if (!existsSync(full)) {
    return "unknown";
  }
  try {
    const parsed = JSON.parse(readFileSync(full, "utf8"));
    return typeof parsed?.version === "string" ? parsed.version : "unknown";
  } catch {
    return "unknown";
  }
};

/**
 * Collects a consistent probe provenance header (short git HEAD commit,
 * `@lionlang/core` and `@lionlang/cli` versions, and ISO date).
 */
export const probeHeader = (repoRoot = process.cwd(), options = {}) => {
  let commit = "unknown";
  try {
    commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    commit = "unknown";
  }
  const coreVersion = readPackageVersion(
    repoRoot,
    "packages/core/package.json"
  );
  const cliVersion = readPackageVersion(repoRoot, "packages/cli/package.json");
  const day = options.day ?? new Date().toISOString().slice(0, 10);
  const line = options.title
    ? `${options.title} — HEAD ${commit} (@lionlang/core@${coreVersion}), ${day}`
    : `@lionlang/cli ${cliVersion} built at commit ${commit} (core ${coreVersion}), ${day}`;
  return { cliVersion, commit, coreVersion, day, line };
};

const summarizeSamples = (samples, result) => {
  const sorted = [...samples].sort((a, b) => a - b);
  const medianMs = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const minMs = sorted[0] ?? 0;
  const maxMs = sorted.at(-1) ?? 0;
  return {
    maxMs,
    medianMs,
    minMs,
    ms: Number(medianMs.toFixed(2)),
    result,
    samples,
  };
};

/** Times a synchronous function over `runs` iterations and returns median/min/max ms. */
export const measureMs = (fn, runs = 1) => {
  const count = Math.max(1, Math.floor(runs));
  const samples = [];
  let result;
  for (let i = 0; i < count; i += 1) {
    const t0 = performance.now();
    result = fn(i);
    samples.push(performance.now() - t0);
  }
  return summarizeSamples(samples, result);
};

/** Times an async function over `runs` iterations and returns median/min/max ms. */
export const measureMsAsync = async (fn, runs = 1) => {
  const count = Math.max(1, Math.floor(runs));
  const samples = [];
  let result;
  for (let i = 0; i < count; i += 1) {
    const t0 = performance.now();
    result = await fn(i);
    samples.push(performance.now() - t0);
  }
  return summarizeSamples(samples, result);
};

const parseSnapshotArg = (argv) => {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--snapshot" && argv[i + 1] !== undefined) {
      return argv[i + 1];
    }
    if (typeof arg === "string" && arg.startsWith("--snapshot=")) {
      return arg.slice("--snapshot=".length);
    }
  }
  return undefined;
};

/**
 * Emits probe output to stdout by default (read-only). When `--write` or
 * `--snapshot <name.txt>` is explicitly passed, writes to `research/sources/`
 * while strictly refusing to overwrite any committed source already cited by
 * `research/steps/*.json`.
 */
export const emitOrSnapshot = (
  repoRoot,
  defaultRelPath,
  content,
  argv = process.argv.slice(2)
) => {
  const snapshotName = parseSnapshotArg(argv);
  const explicitWrite = argv.includes("--write");
  if (snapshotName === undefined && !explicitWrite) {
    process.stdout.write(content);
    return { path: undefined, written: false };
  }

  const rootAbs = resolve(repoRoot);
  const cited = collectCitedResearchSources(rootAbs);
  const normalizedDefault = defaultRelPath.replaceAll("\\", "/");
  const targetRel =
    snapshotName === undefined
      ? normalizedDefault
      : `research/sources/${basename(snapshotName.endsWith(".txt") ? snapshotName : `${snapshotName}.txt`)}`;
  const targetAbs = resolve(rootAbs, targetRel);
  const relFromRoot = relative(rootAbs, targetAbs).replaceAll("\\", "/");

  if (!relFromRoot.startsWith("research/sources/")) {
    throw new Error(
      `Refusing to write research probe output outside research/sources/: ${targetRel}`
    );
  }
  if (cited.has(relFromRoot)) {
    throw new Error(
      `Refusing to overwrite committed cited research source "${relFromRoot}" (immutable evidence ledger). Pass --snapshot <new-filename.txt> instead.`
    );
  }
  if (snapshotName !== undefined && existsSync(targetAbs)) {
    throw new Error(
      `Refusing to overwrite existing research snapshot "${relFromRoot}". Choose a fresh --snapshot filename.`
    );
  }

  mkdirSync(dirname(targetAbs), { recursive: true });
  writeFileSync(targetAbs, content, "utf8");
  console.error(
    `[safe-runner] wrote immutable research source: ${relFromRoot}`
  );
  return { path: relFromRoot, written: true };
};

const SURVEY_SKIPPED = new Set(["node_modules", "dist", "tests"]);
const PLAIN_SHELL_WORD = /^[\w./:=-]+$/;

const listSurveyFiles = (path) =>
  statSync(path).isDirectory()
    ? readdirSync(path)
        .filter((name) => !SURVEY_SKIPPED.has(name))
        .sort()
        .flatMap((name) => listSurveyFiles(join(path, name)))
    : [path];

const searchSurveyPattern = ({ label, pattern, paths }) => {
  const found = paths
    .flatMap(listSurveyFiles)
    .map((file) => ({
      file,
      lines: readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => pattern.test(line)).length,
    }))
    .filter(({ lines }) => lines > 0);
  const total = found.reduce((sum, { lines }) => sum + lines, 0);
  return [
    `${label}: ${total} lines`,
    ...found.map(({ file, lines }) => `  ${file}: ${lines}`),
  ].join("\n");
};

const runSurveyCommand = ([command, ...args]) => {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const printed = `${error.stdout ?? ""}${error.stderr ?? ""}`;
    return `${printed}(exit ${error.status ?? "?"})`;
  }
};

/**
 * Shared survey runner for `research/probes/si-built*` probes: executes a list
 * of commands and repository regex searches, then emits via `emitOrSnapshot`.
 */
export const runToolSurvey = (usageScript, commands, searches) => {
  const [id] = process.argv.slice(2);
  if (id === undefined) {
    console.error(`Usage: node ${usageScript} <source id>`);
    process.exit(1);
  }
  const header = probeHeader(process.cwd());
  const shown = (word) => (PLAIN_SHELL_WORD.test(word) ? word : `'${word}'`);
  const parts = [
    `Lion's own tools and searches of the repository, run for the self-improvement research run with ${header.line}.`,
  ];
  for (const { shows, run: command } of commands) {
    parts.push(
      "",
      `$ ${command.map(shown).join(" ")}   (${shows})`,
      runSurveyCommand(command).trimEnd()
    );
  }
  for (const searched of searches) {
    parts.push(
      "",
      `$ grep -rcE '${searched.pattern.source}' ${searched.paths.join(" ")}   (${searched.shows}; built code, dependencies, and tests left out)`,
      searchSurveyPattern(searched)
    );
  }
  return emitOrSnapshot(
    process.cwd(),
    `research/sources/${id}.txt`,
    `${parts.join("\n")}\n`
  );
};
