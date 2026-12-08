// Generated from specs/metrics/merge-driver.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Git merge driver helpers for deterministic generated outputs (`CHANGELOG.md`, `DECISIONS.md`, `docs/changelog.html`, docs, guidelines, and site artifacts). Under git's `merge-ort`, custom merge drivers run in memory before merged source files are written to disk. Therefore `resolveGeneratedMerge` keeps `%A` (conflict-free, zero conflict markers) and records `%P` in a sentinel file inside `<git-dir>/lion-generated-merged`. Once git finishes writing the merged tree, `.husky/post-merge` / `.husky/post-rewrite` consumes the sentinel and runs only the regenerators needed (`history write`, `docs`, and/or `site-runtime artifacts`).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] matchesArtifactPath matches capability-atlas, docs/artifacts/*, and manifest artifact files while rejecting docs, history, and handwritten paths (proved: true, proof/valid?: true)
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDocsModelRepoPath, mergeDocsModelRepoJson } from "./docs-model-merge.ts";
import { ARTIFACT_OUTPUT_FILES, ARTIFACT_OUTPUT_PREFIXES, GENERATED_PREFIXES, HISTORY_OUTPUT_FILES, STATIC_GENERATED_FILES } from "./generated-paths.ts";
import { gitEnvForCwd } from "./git-env.ts";
import { mergeBiomeSpecBlock, mergeGitattributesSpecBlock } from "./marker-block-merge.ts";
import { isOpsProofProgramPath, mergeOpsProofProgramJson, OPS_FORMAL_SPEC_PATH, OPS_TLA_MODEL_PATH } from "./ops-proof-merge.ts";
import { formatCompactLionJson as formatCompactLionJsonImpl, mergeDocsModelPageJson as mergeDocsModelPageJsonImpl, mergeFrictionJson as mergeFrictionJsonImpl, mergeFrictionJsonTexts as mergeFrictionJsonTextsImpl, mergeFrictionLessonsJson as mergeFrictionLessonsJsonImpl, mergeLatticeRatchet as mergeLatticeRatchetImpl, mergeLionFactDocJson as mergeLionFactDocJsonImpl, mergeLionProgramJson as mergeLionProgramJsonImpl, mergeMessageRulesJson as mergeMessageRulesJsonImpl, mergePackageJsonExports as mergePackageJsonExportsImpl, mergePolicyInvariantsJson as mergePolicyInvariantsJsonImpl, mergeResearchReadmeMarkdown as mergeResearchReadmeMarkdownImpl, type SemanticMergeResult } from "./semantic-merge-engines.ts";
import { isUniversalLionJsonPath as isUniversalLionJsonPathImpl, mergeUniversalLionJson as mergeUniversalLionJsonImpl } from "./universal-json-merge.ts";

export { isOpsProofProgramPath, mergeOpsProofProgramJson, OPS_FORMAL_SPEC_PATH, OPS_TLA_MODEL_PATH } from "./ops-proof-merge.ts";
export type { FrictionMergeResult, LionFactDocMergeSpec, LionProgramMergeOptions, MessageRulesMergeResult, PolicyInvariantsMergeResult, SemanticMergeResult } from "./semantic-merge-engines.ts";

export interface RegenActions {
  readonly artifacts: boolean;
  readonly docs: boolean;
  readonly history: boolean;
}

export interface SemanticMergeRule {
  readonly gitattributesPatterns: readonly string[];
  readonly match: (repoPath: string) => boolean;
  readonly merge: (
    baseText: string | undefined,
    oursText: string,
    theirsText: string,
    options?: { readonly preferOursOnConflict?: boolean }
  ) => SemanticMergeResult;
  readonly name: string;
  readonly preferOursInGeneratedFallback?: boolean | undefined;
}

export interface SemanticUnionMerger {
  readonly gitattributePatterns: readonly string[];
  readonly id: string;
  readonly match: (repoPath: string) => boolean;
  readonly merge: (
    baseText: string | undefined,
    oursText: string,
    theirsText: string
  ) => SemanticMergeResult;
}

export type SemanticUnionMergeResult = SemanticMergeResult;

export const GENERATED_MERGE_DRIVER_NAME = "lion-generated";

export const GENERATED_MERGE_DRIVER_CMD = "bun run packages/metrics/merge-generated.ts %O %A %B %P";

export const LION_MERGE_FILE_DRIVER_NAME = "lion-merge-file";

export const LION_MERGE_FILE_DRIVER_CMD = "bun run packages/cli/src/bin.ts ast merge-file %O %A %B --out %A";

export const MERGED_SENTINEL_NAME = "lion-generated-merged";

export const FRICTION_LEDGER_PATH = "policy/friction.json";

export const FRICTION_LEDGER_PREFIX = "policy/friction/";

export const MESSAGE_RULES_PATH = "packages/metrics/src/message-rules.json";

export const POLICY_INVARIANTS_PATH = "policy/repo-invariants.json";

export const POLICY_INVARIANTS_PREFIX = "policy/invariants/";

export const AFFECTED_RULES_PATH = "packages/metrics/src/affected.json";

export const HISTORY_CORE_PATH = "history/core.json";

export const formatCompactLionJson = formatCompactLionJsonImpl;

export const mergeDocsModelPageJson = mergeDocsModelPageJsonImpl;

export const mergeLionFactDocJson = mergeLionFactDocJsonImpl;

export const mergeFrictionJson = mergeFrictionJsonImpl;

export const mergeFrictionLessonsJson = mergeFrictionLessonsJsonImpl;

export const mergeFrictionJsonTexts = mergeFrictionJsonTextsImpl;

export const mergeLatticeRatchet = mergeLatticeRatchetImpl;

export const mergeMessageRulesJson = mergeMessageRulesJsonImpl;

export const mergeResearchReadmeMarkdown = mergeResearchReadmeMarkdownImpl;

export const mergeLionProgramJson = mergeLionProgramJsonImpl;

export const mergePolicyInvariantsJson = mergePolicyInvariantsJsonImpl;

export const mergePackageJsonExports = mergePackageJsonExportsImpl;

export const isUniversalLionJsonPath = isUniversalLionJsonPathImpl;

export const mergeUniversalLionJson = mergeUniversalLionJsonImpl;

export const RESEARCH_README_PATH = "research/README.md";

export const VITEST_LOCK_SENTINEL_NAME = "lion-vitest-lock.sha256";

const WHITESPACE_RE = /\s+/;

export const isMessageRulesPath = (repoPath: string): boolean =>
  repoPath === MESSAGE_RULES_PATH;

export const isPolicyInvariantsPath = (repoPath: string): boolean => {
  if (repoPath === POLICY_INVARIANTS_PATH) {
    {
      return true;
    }
  }
  if (!((repoPath.startsWith(POLICY_INVARIANTS_PREFIX) && repoPath.endsWith(".json")))) {
    {
      return false;
    }
  }
  const rest = repoPath.slice(POLICY_INVARIANTS_PREFIX.length);
  return (rest.length > (".json").length) && !(rest.includes("/"));
};

export const isFrictionLedgerPath = (repoPath: string): boolean => {
  if (repoPath === FRICTION_LEDGER_PATH) {
    {
      return true;
    }
  }
  if (!((repoPath.startsWith(FRICTION_LEDGER_PREFIX) && repoPath.endsWith(".json")))) {
    {
      return false;
    }
  }
  const rest = repoPath.slice(FRICTION_LEDGER_PREFIX.length);
  return (rest.length > (".json").length) && !(rest.includes("/"));
};

const isHistoryOutputPath = (path: string): boolean =>
  ((HISTORY_OUTPUT_FILES as readonly string[])).includes(path);

export const resolveGitDir = (repoRoot: string, env?: NodeJS.ProcessEnv): string | undefined => {
  const effectiveEnv = env === undefined ? gitEnvForCwd(repoRoot) : env;
  const res = spawnSync("git", ["rev-parse", "--git-dir"], { "cwd": repoRoot, "encoding": "utf8", "env": effectiveEnv });
  const dir = res.status === 0 ? res.stdout.trim() : "";
  return dir.length > 0 ? resolve(repoRoot, dir) : undefined;
};

export const installMergeDriver = (repoRoot: string, driverCmd: string = GENERATED_MERGE_DRIVER_CMD, env?: NodeJS.ProcessEnv): boolean => {
  const opts = { "cwd": repoRoot, "encoding": ("utf8" as const), "env": (env === undefined ? gitEnvForCwd(repoRoot) : env) };
  const setName = spawnSync("git", ["config", "--local", `merge.${GENERATED_MERGE_DRIVER_NAME}.name`, "Lion generated outputs merge driver"], opts);
  if (setName.status !== 0) {
    {
      return false;
    }
  }
  const setDriver = spawnSync("git", ["config", "--local", `merge.${GENERATED_MERGE_DRIVER_NAME}.driver`, driverCmd], opts);
  spawnSync("git", ["config", "--unset-all", "core.hooksPath"], opts);
  if (setDriver.status !== 0) {
    {
      return false;
    }
  }
  return installLionMergeFileDriver(repoRoot, LION_MERGE_FILE_DRIVER_CMD, env);
};

/** Installs the `lion-merge-file` structural 3-way Lion JSON-AST git merge driver (`lion merge-file %O %A %B --out %A`) in `.git/config` alongside `lion-generated`. */
export const installLionMergeFileDriver = (repoRoot: string, driverCmd: string = LION_MERGE_FILE_DRIVER_CMD, env?: NodeJS.ProcessEnv): boolean => {
  const opts = { "cwd": repoRoot, "encoding": ("utf8" as const), "env": (env === undefined ? gitEnvForCwd(repoRoot) : env) };
  const setName = spawnSync("git", ["config", "--local", `merge.${LION_MERGE_FILE_DRIVER_NAME}.name`, "Lion structural JSON-AST merge driver (lion merge-file)"], opts);
  if (setName.status !== 0) {
    {
      return false;
    }
  }
  const setDriver = spawnSync("git", ["config", "--local", `merge.${LION_MERGE_FILE_DRIVER_NAME}.driver`, driverCmd], opts);
  return setDriver.status === 0;
};

export const resolveGeneratedMerge = (options: {
  readonly basePath?: string | undefined;
  readonly currentPath: string;
  readonly gitDir?: string | undefined;
  readonly otherPath?: string | undefined;
  readonly repoPath: string;
}): void => {
  const semanticRule = findSemanticMergeRule(options.repoPath);
  if ((((semanticRule !== undefined) && (options.basePath !== undefined)) && (options.otherPath !== undefined)) && resolveSemanticMergeFile({ "basePath": options.basePath, "currentPath": options.currentPath, "otherPath": options.otherPath, "preferOursOnConflict": semanticRule.preferOursInGeneratedFallback, "repoPath": options.repoPath })) {
    {
      return;
    }
  }
  const content = readFileSync(options.currentPath);
  writeFileSync(options.currentPath, content);
  if ((options.gitDir !== undefined) && (options.repoPath.length > 0)) {
    {
      appendFileSync(join(options.gitDir, MERGED_SENTINEL_NAME), `${options.repoPath}\n`);
    }
  }
};

export const consumeMergedGeneratedPaths = (gitDir: string): readonly string[] => {
  const sentinel = join(gitDir, MERGED_SENTINEL_NAME);
  if (!(existsSync(sentinel))) {
    {
      return [];
    }
  }
  const lines = (((readFileSync(sentinel, "utf8")).split("\n")).map(((line) => line.trim()))).filter(((line) => line.length > 0));
  rmSync(sentinel, { "force": true });
  return ([...(new Set(lines))]).sort();
};

export const isDocGeneratedPath = (path: string): boolean =>
  !(isHistoryOutputPath(path)) && (STATIC_GENERATED_FILES.has(path) || GENERATED_PREFIXES.some(((prefix) => path.startsWith(prefix))));

/** Returns true when a repository path matches any manifest-listed site-runtime artifact file or prefix (such as packages/examples/capability-atlas.json or docs/artifacts/*). */
export const matchesArtifactPath = (path: string, artifactFiles: readonly string[], artifactPrefixes: readonly string[]): boolean =>
  (artifactFiles).includes(path) || (artifactPrefixes).some(((prefix) => (path).startsWith(prefix)));

/** Returns true when a repository path is regenerated by `bun run --cwd packages/site-runtime artifacts` according to policy/generated-artifacts.json. */
export const isArtifactGeneratedPath = (path: string): boolean =>
  matchesArtifactPath(path, ARTIFACT_OUTPUT_FILES, ARTIFACT_OUTPUT_PREFIXES);

export const regenActionsFor = (paths: readonly string[]): RegenActions =>
  ({ "artifacts": paths.some(isArtifactGeneratedPath), "docs": paths.some(((path) => isDocGeneratedPath(path) && !(isArtifactGeneratedPath(path)))), "history": paths.some(isHistoryOutputPath) });

export const isDocsModelPagePath = (repoPath: string): boolean =>
  repoPath.startsWith("docs-model/pages/") && repoPath.endsWith(".json");

export const isPackageJsonPath = (repoPath: string): boolean => {
  if (!((repoPath.startsWith("packages/") && repoPath.endsWith("/package.json")))) {
    return false;
  }
  const middle = repoPath.slice(9, -13);
  return (middle.length > 0) && !(middle.includes("/"));
};

export const resolveFrictionMerge = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly otherPath: string;
}): boolean =>
  resolveSemanticMergeFile({ ...(options), "repoPath": FRICTION_LEDGER_PATH });

export const resolveMessageRulesMerge = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly otherPath: string;
}): boolean =>
  resolveSemanticMergeFile({ ...(options), "repoPath": MESSAGE_RULES_PATH });

export const isResearchReadmePath = (repoPath: string): boolean =>
  repoPath === RESEARCH_README_PATH;

export const resolvePolicyInvariantsMerge = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly otherPath: string;
}): boolean =>
  resolveSemanticMergeFile({ ...(options), "repoPath": POLICY_INVARIANTS_PATH });

export const findSemanticUnionMerger = (repoPath: string): SemanticUnionMerger | undefined =>
  SEMANTIC_UNION_MERGERS.find(((entry) => entry.match(repoPath)));

export const isSemanticUnionPath = (repoPath: string): boolean =>
  findSemanticMergeRule(repoPath) !== undefined;

export const resolveSemanticUnionMerge = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly merger: SemanticUnionMerger;
  readonly otherPath: string;
}): SemanticMergeResult => {
  const result = options.merger.merge(readFileSync(options.basePath, "utf8"), readFileSync(options.currentPath, "utf8"), readFileSync(options.otherPath, "utf8"));
  if (result.ok) {
    {
      writeFileSync(options.currentPath, result.merged, "utf8");
    }
  }
  return result;
};

export const findSemanticMergeRule = (repoPath: string): SemanticMergeRule | undefined =>
  SEMANTIC_MERGE_RULES.find(((rule) => rule.match(repoPath)));

export const resolveSemanticMergeFile = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly otherPath: string;
  readonly preferOursOnConflict?: boolean | undefined;
  readonly repoPath: string;
}): boolean => {
  const rule = findSemanticMergeRule(options.repoPath);
  if (rule === undefined) {
    {
      return false;
    }
  }
  const result = rule.merge(readFileSync(options.basePath, "utf8"), readFileSync(options.currentPath, "utf8"), readFileSync(options.otherPath, "utf8"), (options.preferOursOnConflict === true ? { "preferOursOnConflict": true } : undefined));
  if (!(result.ok)) {
    {
      return false;
    }
  }
  writeFileSync(options.currentPath, result.merged, "utf8");
  return true;
};

export const clearStaleVitestCaches = (repoRoot: string): readonly string[] => {
  const candidates = [join(repoRoot, "node_modules", ".vitest-cache"), join(repoRoot, "node_modules", ".vite")];
  const packagesDir = join(repoRoot, "packages");
  if (existsSync(packagesDir)) {
    {
      for (const entry of readdirSync(packagesDir, { "withFileTypes": true })) {
        {
          if (entry.isDirectory()) {
            {
              candidates.push(join(packagesDir, entry.name, "node_modules", ".vitest-cache"), join(packagesDir, entry.name, "node_modules", ".vite"));
            }
          }
        }
      }
    }
  }
  const cleared = [] as string[];
  for (const dir of candidates) {
    {
      if (existsSync(dir)) {
        {
          rmSync(dir, { "force": true, "recursive": true });
          cleared.push(dir);
        }
      }
    }
  }
  return cleared;
};

export const syncVitestCacheWithLockfile = (repoRoot: string, gitDir: string | undefined = resolveGitDir(repoRoot), force: unknown = false): { readonly cleared: readonly string[]; readonly lockChanged: boolean } => {
  const lockPath = join(repoRoot, "bun.lock");
  const currentHash = existsSync(lockPath) ? ((createHash("sha256")).update(readFileSync(lockPath))).digest("hex") : undefined;
  const sentinelPath = gitDir === undefined ? undefined : join(gitDir, VITEST_LOCK_SENTINEL_NAME);
  const previousHash = (sentinelPath !== undefined) && existsSync(sentinelPath) ? (readFileSync(sentinelPath, "utf8")).trim() : undefined;
  const lockChanged = (currentHash !== undefined) && (previousHash !== currentHash);
  const cleared = force || lockChanged ? clearStaleVitestCaches(repoRoot) : [];
  if ((sentinelPath !== undefined) && (currentHash !== undefined)) {
    {
      writeFileSync(sentinelPath, `${currentHash}\n`, "utf8");
    }
  }
  return { cleared, lockChanged };
};

export const parseHeadParentCount = (revListLine: string): number => {
  const parts = ((revListLine.trim()).split(WHITESPACE_RE)).filter(((token) => token.length > 0));
  return Math.max(0, (parts.length - 1));
};

export const shouldRegenerateAfterMerge = (input: {
  readonly kind: "merge" | "other" | "rebase";
  readonly parentCount: number;
}): boolean =>
  (input.kind !== "merge") || (input.parentCount >= 2);

export const SEMANTIC_MERGE_RULES: readonly SemanticMergeRule[] = [{ "gitattributesPatterns": [FRICTION_LEDGER_PATH, `${FRICTION_LEDGER_PREFIX}*.json`], "match": isFrictionLedgerPath, "merge": mergeFrictionJson, "name": "friction-ledger", "preferOursInGeneratedFallback": true }, { "gitattributesPatterns": [MESSAGE_RULES_PATH], "match": isMessageRulesPath, "merge": mergeMessageRulesJson, "name": "message-rules" }, { "gitattributesPatterns": [RESEARCH_README_PATH], "match": isResearchReadmePath, "merge": mergeResearchReadmeMarkdown, "name": "research-readme" }, { "gitattributesPatterns": [POLICY_INVARIANTS_PATH, `${POLICY_INVARIANTS_PREFIX}*.json`], "match": isPolicyInvariantsPath, "merge": mergePolicyInvariantsJson, "name": "policy-invariants" }, { "gitattributesPatterns": [AFFECTED_RULES_PATH], "match": ((repoPath) => repoPath === AFFECTED_RULES_PATH), "merge": ((base, ours, theirs, opts) => mergeLionProgramJson(base, ours, theirs, { "label": "affected-rules", "preferOursOnConflict": opts?.preferOursOnConflict })), "name": "affected-rules" }, { "gitattributesPatterns": [HISTORY_CORE_PATH], "match": ((repoPath) => repoPath === HISTORY_CORE_PATH), "merge": ((base, ours, theirs, opts) => mergeLionProgramJson(base, ours, theirs, { "label": "history-core", "preferOursOnConflict": opts?.preferOursOnConflict })), "name": "history-core" }, { "gitattributesPatterns": [".gitattributes"], "match": ((repoPath) => repoPath === ".gitattributes"), "merge": ((base, ours, theirs) => mergeGitattributesSpecBlock(base, ours, theirs)), "name": "gitattributes-spec-targets" }, { "gitattributesPatterns": ["biome.jsonc"], "match": ((repoPath) => repoPath === "biome.jsonc"), "merge": ((base, ours, theirs) => mergeBiomeSpecBlock(base, ours, theirs)), "name": "biome-spec-targets" }, { "gitattributesPatterns": ["docs-model/repo/*.json"], "match": isDocsModelRepoPath, "merge": ((base, ours, theirs) => mergeDocsModelRepoJson(base, ours, theirs)), "name": "docs-model-repo" }, { "gitattributesPatterns": ["docs-model/pages/**/*.json"], "match": isDocsModelPagePath, "merge": ((base, ours, theirs, opts) => mergeDocsModelPageJson(base, ours, theirs, opts)), "name": "docs-model-pages" }, { "gitattributesPatterns": ["packages/*/package.json"], "match": isPackageJsonPath, "merge": ((base, ours, theirs, opts) => mergePackageJsonExports(base, ours, theirs, opts)), "name": "package-json-exports" }, { "gitattributesPatterns": [OPS_FORMAL_SPEC_PATH, OPS_TLA_MODEL_PATH], "match": isOpsProofProgramPath, "merge": ((base, ours, theirs, opts) => mergeOpsProofProgramJson(base, ours, theirs, opts)), "name": "ops-proof-programs" }, { "gitattributesPatterns": ["*.lion.json", "*.json"], "match": isUniversalLionJsonPath, "merge": ((base, ours, theirs) => mergeUniversalLionJson(base, ours, theirs)), "name": "universal-lion-json" }];

export const SEMANTIC_UNION_MERGERS: readonly SemanticUnionMerger[] = SEMANTIC_MERGE_RULES.map(((rule) => ({ "gitattributePatterns": rule.gitattributesPatterns, "id": rule.name, "match": rule.match, "merge": ((baseText, oursText, theirsText) => rule.merge(baseText, oursText, theirsText)) })));
