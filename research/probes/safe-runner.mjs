// Shared immutable-ledger runner for Lion research probes.
//
// Default behavior is strictly read-only (prints probe output to stdout without
// modifying `research/sources/`). To persist a new baseline snapshot, pass:
//   --write                    write to the script's default path ONLY if NOT already cited in research/steps/*.json
//   --snapshot <filename.txt>  write a brand-new immutable file under research/sources/ (refuses to overwrite existing or cited files)
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

const CITED_SOURCE_RE = /research\/sources\/[A-Za-z0-9._-]+\.txt/g;

/**
 * Collects every `research/sources/*.txt` path cited anywhere in
 * `research/steps/*.json` or `research/model.json`.
 */
export const collectCitedResearchSources = (repoRoot = process.cwd()) => {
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
  if (existsSync(modelPath)) {
    scanText(readFileSync(modelPath, "utf8"));
  }
  return cited;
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
