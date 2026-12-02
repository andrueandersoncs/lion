import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  FRICTION_LEDGER_PATH,
  gitEnvForCwd,
  isFrictionLedgerPath,
  isMessageRulesPath,
  isPolicyInvariantsPath,
  MESSAGE_RULES_PATH,
  mergeFrictionJson,
  mergeMessageRulesJson,
  mergePolicyInvariantsJson,
  POLICY_INVARIANTS_PATH,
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

const SPEC_TARGET_RE = /"target"\s*:\s*"([^"]+)"/;

/**
 * Extracts the generated `"target"` path from a `specs/*.lion.json` source
 * string, falling back to regex extraction when git merge conflict markers
 * make the spec temporarily invalid JSON so generated `.ts` targets are never
 * misclassified as handwritten conflicts.
 */
export const extractSpecTarget = (raw: string): string | undefined => {
  try {
    const parsed = JSON.parse(raw) as { readonly target?: unknown };
    if (typeof parsed.target === "string" && parsed.target.length > 0) {
      return parsed.target;
    }
  } catch {
    const match = SPEC_TARGET_RE.exec(raw);
    if (match?.[1] !== undefined && match[1].length > 0) {
      return match[1];
    }
  }
  return undefined;
};

/** Collects every generated target declared in `specs/*.lion.json` plus static generated outputs. */
export const generatedPathsOf = (root: string): ReadonlySet<string> => {
  const out = new Set<string>(STATIC_GENERATED_FILES);
  const specsDir = join(root, "specs");
  if (existsSync(specsDir)) {
    for (const file of readdirSync(specsDir)) {
      if (!file.endsWith(".lion.json")) {
        continue;
      }
      const target = extractSpecTarget(
        readFileSync(join(specsDir, file), "utf8")
      );
      if (target !== undefined) {
        out.add(target);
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

type SemanticMergeFn = (
  base: string | undefined,
  ours: string,
  theirs: string
) => {
  readonly merged?: string | undefined;
  readonly ok: boolean;
  readonly reason?: string | undefined;
};

const resolveSemanticConflictInRepo = (
  repoRoot: string,
  filePath: string,
  mergeFn: SemanticMergeFn,
  env?: NodeJS.ProcessEnv
): { readonly error?: string; readonly resolved: boolean } => {
  const effectiveEnv = env === undefined ? gitEnvForCwd(repoRoot) : env;
  const base = readGitStage(repoRoot, `:1:${filePath}`, effectiveEnv);
  const ours = readGitStage(repoRoot, `:2:${filePath}`, effectiveEnv);
  const theirs = readGitStage(repoRoot, `:3:${filePath}`, effectiveEnv);
  if (ours === undefined || theirs === undefined) {
    return {
      error: `Missing :2: or :3: git stage for ${filePath}.`,
      resolved: false,
    };
  }
  const result = mergeFn(base, ours, theirs);
  if (!result.ok || result.merged === undefined) {
    return { error: result.reason ?? "merge conflict", resolved: false };
  }
  writeFileSync(join(repoRoot, filePath), result.merged, "utf8");
  const staged = spawnSync("git", ["add", filePath], {
    cwd: repoRoot,
    env: effectiveEnv,
    stdio: "inherit",
  });
  return staged.status === 0
    ? { resolved: true }
    : { error: `git add ${filePath} failed.`, resolved: false };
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
): { readonly error?: string; readonly resolved: boolean } =>
  resolveSemanticConflictInRepo(repoRoot, ledgerPath, mergeFn, env);

/**
 * Resolves a conflicted `packages/metrics/src/message-rules.json` in `repoRoot`
 * by reading git index stages `:1:`, `:2:`, `:3:`, semantically union-merging
 * via `mergeMessageRulesJson`, writing the merged catalog, and staging it.
 */
export const resolveMessageRulesConflictInRepo = (
  repoRoot: string,
  mergeFn: typeof mergeMessageRulesJson = mergeMessageRulesJson,
  env?: NodeJS.ProcessEnv,
  rulesPath: string = MESSAGE_RULES_PATH
): { readonly error?: string; readonly resolved: boolean } =>
  resolveSemanticConflictInRepo(repoRoot, rulesPath, mergeFn, env);

/**
 * Resolves a conflicted `policy/repo-invariants.json` or
 * `policy/invariants/*.json` in `repoRoot` via `mergePolicyInvariantsJson`.
 */
export const resolvePolicyInvariantsConflictInRepo = (
  repoRoot: string,
  mergeFn: typeof mergePolicyInvariantsJson = mergePolicyInvariantsJson,
  env?: NodeJS.ProcessEnv,
  invariantsPath: string = POLICY_INVARIANTS_PATH
): { readonly error?: string; readonly resolved: boolean } =>
  resolveSemanticConflictInRepo(repoRoot, invariantsPath, mergeFn, env);

/**
 * Auto-merges every conflicted friction ledger (`policy/friction.json` and
 * `policy/friction/*.json`), `packages/metrics/src/message-rules.json`, and
 * declarative policy invariant file (`policy/repo-invariants.json` and
 * `policy/invariants/*.json`) in `conflicted`.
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
    let outcome: { readonly error?: string; readonly resolved: boolean };
    if (isFrictionLedgerPath(file)) {
      outcome = resolveFrictionConflictInRepo(repoRoot, mergeFn, env, file);
    } else if (isMessageRulesPath(file)) {
      outcome = resolveMessageRulesConflictInRepo(
        repoRoot,
        mergeMessageRulesJson,
        env,
        file
      );
    } else if (isPolicyInvariantsPath(file)) {
      outcome = resolvePolicyInvariantsConflictInRepo(
        repoRoot,
        mergePolicyInvariantsJson,
        env,
        file
      );
    } else {
      continue;
    }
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
