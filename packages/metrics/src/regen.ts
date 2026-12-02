import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  FRICTION_LEDGER_PATH,
  gitEnvForCwd,
  isFrictionLedgerPath,
  mergeFrictionJson,
} from "./merge-driver.ts";

/** History-generated pages rewritten by `bun run history write`. */
export const HISTORY_OUTPUT_FILES = [
  "CHANGELOG.md",
  "DECISIONS.md",
  "docs/changelog.html",
] as const;

/** Generated doc, build, and project-record files rebuilt deterministically by `bun run regen`. */
export const STATIC_GENERATED_FILES: ReadonlySet<string> = new Set([
  "AGENTS.md",
  "CHANGELOG.md",
  "CLAUDE.md",
  "DECISIONS.md",
  "README.md",
  "docs/changelog.html",
  "docs/docs.html",
  "docs/index.html",
  "docs/lion-artifact-runtime.js",
  "docs/lion-worker.js",
  "docs/llms-full.txt",
  "docs/llms.txt",
  "docs/playground.html",
  "packages/core/README.md",
]);

/** Directory prefixes whose files are fully generated from `docs-model/` or artifacts. */
export const GENERATED_PREFIXES: readonly string[] = [
  "docs/artifacts/",
  "guidelines/",
];

/** Collects every generated target declared in `specs/*.lion.json` plus static generated outputs. */
export const generatedPathsOf = (root: string): ReadonlySet<string> => {
  const out = new Set<string>(STATIC_GENERATED_FILES);
  const specsDir = join(root, "specs");
  if (existsSync(specsDir)) {
    for (const file of readdirSync(specsDir)) {
      if (!file.endsWith(".lion.json")) {
        continue;
      }
      try {
        const parsed = JSON.parse(
          readFileSync(join(specsDir, file), "utf8")
        ) as { readonly target?: unknown };
        if (typeof parsed.target === "string" && parsed.target.length > 0) {
          out.add(parsed.target);
        }
      } catch {
        // Malformed spec JSON will be reported by `extract`.
      }
    }
  }
  return out;
};

/** True when `path` is a generated output that `bun run regen` can safely rebuild from source. */
export const isGeneratedPath = (
  path: string,
  generatedTargets: ReadonlySet<string>
): boolean =>
  generatedTargets.has(path) ||
  GENERATED_PREFIXES.some((prefix) => path.startsWith(prefix));

/** Partitions conflicted file paths into generated outputs vs handwritten sources. */
export const classifyConflicts = (
  conflictedFiles: readonly string[],
  generatedTargets: ReadonlySet<string>
): {
  readonly generated: readonly string[];
  readonly handwritten: readonly string[];
} => {
  const generated: string[] = [];
  const handwritten: string[] = [];
  for (const file of conflictedFiles) {
    if (isGeneratedPath(file, generatedTargets)) {
      generated.push(file);
    } else {
      handwritten.push(file);
    }
  }
  return { generated, handwritten };
};

/** Hashes each existing file in `files` relative to `root` (`""` when absent). */
export const snapshotFileHashes = (
  root: string,
  files: readonly string[] = HISTORY_OUTPUT_FILES
): ReadonlyMap<string, string> => {
  const hashes = new Map<string, string>();
  for (const file of files) {
    const full = join(root, file);
    if (!existsSync(full)) {
      hashes.set(file, "");
      continue;
    }
    const digest = createHash("sha256")
      .update(readFileSync(full))
      .digest("hex");
    hashes.set(file, digest);
  }
  return hashes;
};

/**
 * True when `history write` exited non-zero but actually updated one or more
 * generated history outputs (e.g. `docs/changelog.html` changed template across
 * a merge), meaning one convergence pass can settle self-referencing probes.
 */
export const shouldRetryHistoryWrite = (
  beforeHashes: ReadonlyMap<string, string>,
  afterHashes: ReadonlyMap<string, string>,
  exitCode: number
): boolean => {
  if (exitCode === 0) {
    return false;
  }
  const keys = new Set([...beforeHashes.keys(), ...afterHashes.keys()]);
  for (const key of keys) {
    if (beforeHashes.get(key) !== afterHashes.get(key)) {
      return true;
    }
  }
  return false;
};

const readGitStage = (
  repoRoot: string,
  spec: string,
  env?: NodeJS.ProcessEnv
): string | undefined => {
  const res = spawnSync("git", ["show", spec], {
    cwd: repoRoot,
    encoding: "utf8",
    env: env === undefined ? gitEnvForCwd(repoRoot) : env,
  });
  return res.status === 0 ? res.stdout : undefined;
};

/**
 * Resolves a conflicted friction ledger (`policy/friction.json` or
 * `policy/friction/<topic>.json`) in `repoRoot` by reading git index stages
 * `:1:`, `:2:`, `:3:`, union-merging via `mergeFrictionJson`, writing the
 * merged ledger, and staging it with `git add`.
 */
export const resolveFrictionConflictInRepo = (
  repoRoot: string,
  mergeFn: typeof mergeFrictionJson = mergeFrictionJson,
  env?: NodeJS.ProcessEnv,
  ledgerPath: string = FRICTION_LEDGER_PATH
): { readonly error?: string; readonly resolved: boolean } => {
  const effectiveEnv = env === undefined ? gitEnvForCwd(repoRoot) : env;
  const base = readGitStage(repoRoot, `:1:${ledgerPath}`, effectiveEnv);
  const ours = readGitStage(repoRoot, `:2:${ledgerPath}`, effectiveEnv);
  const theirs = readGitStage(repoRoot, `:3:${ledgerPath}`, effectiveEnv);
  if (ours === undefined || theirs === undefined) {
    return {
      error: `Missing :2: or :3: git stage for ${ledgerPath}.`,
      resolved: false,
    };
  }
  const result = mergeFn(base, ours, theirs);
  if (!result.ok) {
    return { error: result.reason, resolved: false };
  }
  writeFileSync(join(repoRoot, ledgerPath), result.merged, "utf8");
  const staged = spawnSync("git", ["add", ledgerPath], {
    cwd: repoRoot,
    env: effectiveEnv,
    stdio: "inherit",
  });
  return staged.status === 0
    ? { resolved: true }
    : { error: `git add ${ledgerPath} failed.`, resolved: false };
};

/**
 * Auto-merges every conflicted friction ledger (`policy/friction.json` and
 * `policy/friction/*.json`) in `conflicted`, returning the resolved paths,
 * failures, and remaining conflicted paths.
 */
export const resolveFrictionConflictsInRepo = (
  repoRoot: string,
  conflicted: readonly string[],
  mergeFn: typeof mergeFrictionJson = mergeFrictionJson,
  env?: NodeJS.ProcessEnv
): {
  readonly failed: readonly { readonly error: string; readonly path: string }[];
  readonly remaining: readonly string[];
  readonly resolved: readonly string[];
} => {
  const resolved: string[] = [];
  const failed: { readonly error: string; readonly path: string }[] = [];
  const resolvedSet = new Set<string>();
  for (const file of conflicted) {
    if (!isFrictionLedgerPath(file)) {
      continue;
    }
    const outcome = resolveFrictionConflictInRepo(repoRoot, mergeFn, env, file);
    if (outcome.resolved) {
      resolved.push(file);
      resolvedSet.add(file);
    } else {
      failed.push({
        error: outcome.error ?? "unknown error",
        path: file,
      });
    }
  }
  return {
    failed,
    remaining: conflicted.filter((file) => !resolvedSet.has(file)),
    resolved,
  };
};
