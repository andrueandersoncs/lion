/**
 * Git merge driver helpers for deterministic generated outputs (`CHANGELOG.md`,
 * `DECISIONS.md`, `docs/changelog.html`, docs, guidelines, and site artifacts).
 *
 * Under git's `merge-ort`, custom merge drivers run in memory before merged
 * source files are written to disk. Therefore `resolveGeneratedMerge` keeps
 * `%A` (conflict-free, zero conflict markers) and records `%P` in a sentinel
 * file inside `<git-dir>/lion-generated-merged`. Once git finishes writing the
 * merged tree, `.husky/post-merge` / `.husky/post-rewrite` consumes the
 * sentinel and runs only the regenerators needed (`history write` and/or
 * `docs`).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import {
  isDocsModelRepoPath,
  mergeDocsModelRepoJson,
} from "./docs-model-merge.ts";
import {
  GENERATED_PREFIXES,
  HISTORY_OUTPUT_FILES,
  STATIC_GENERATED_FILES,
} from "./generated-paths.ts";
import { gitEnvForCwd } from "./git-env.ts";
import {
  mergeBiomeSpecBlock,
  mergeGitattributesSpecBlock,
} from "./marker-block-merge.ts";
import {
  formatCompactLionJson as formatCompactLionJsonImpl,
  mergeFrictionJson as mergeFrictionJsonImpl,
  mergeFrictionJsonTexts as mergeFrictionJsonTextsImpl,
  mergeFrictionLessonsJson as mergeFrictionLessonsJsonImpl,
  mergeLionFactDocJson as mergeLionFactDocJsonImpl,
  mergeLionProgramJson as mergeLionProgramJsonImpl,
  mergeMessageRulesJson as mergeMessageRulesJsonImpl,
  mergePolicyInvariantsJson as mergePolicyInvariantsJsonImpl,
  mergeResearchReadmeMarkdown as mergeResearchReadmeMarkdownImpl,
  type SemanticMergeResult,
} from "./semantic-merge-engines.ts";

export type {
  FrictionMergeResult,
  LionFactDocMergeSpec,
  LionProgramMergeOptions,
  MessageRulesMergeResult,
  PolicyInvariantsMergeResult,
  SemanticMergeResult,
} from "./semantic-merge-engines.ts";

export const GENERATED_MERGE_DRIVER_NAME = "lion-generated";
export const GENERATED_MERGE_DRIVER_CMD =
  "bun run packages/metrics/merge-generated.ts %O %A %B %P";
export const MERGED_SENTINEL_NAME = "lion-generated-merged";
export const FRICTION_LEDGER_PATH = "policy/friction.json";
export const FRICTION_LEDGER_PREFIX = "policy/friction/";
export const MESSAGE_RULES_PATH = "packages/metrics/src/message-rules.json";
export const POLICY_INVARIANTS_PATH = "policy/repo-invariants.json";
export const POLICY_INVARIANTS_PREFIX = "policy/invariants/";
export const AFFECTED_RULES_PATH = "packages/metrics/src/affected.json";
export const HISTORY_CORE_PATH = "history/core.json";

/** True for `packages/metrics/src/message-rules.json`. */
export const isMessageRulesPath = (repoPath: string): boolean =>
  repoPath === MESSAGE_RULES_PATH;

/** True for `policy/repo-invariants.json` or any top-level `policy/invariants/<topic>.json` file. */
export const isPolicyInvariantsPath = (repoPath: string): boolean => {
  if (repoPath === POLICY_INVARIANTS_PATH) {
    return true;
  }
  if (
    !(
      repoPath.startsWith(POLICY_INVARIANTS_PREFIX) &&
      repoPath.endsWith(".json")
    )
  ) {
    return false;
  }
  const rest = repoPath.slice(POLICY_INVARIANTS_PREFIX.length);
  return rest.length > ".json".length && !rest.includes("/");
};

/** True for `policy/friction.json` or any top-level `policy/friction/<topic>.json` ledger file. */
export const isFrictionLedgerPath = (repoPath: string): boolean => {
  if (repoPath === FRICTION_LEDGER_PATH) {
    return true;
  }
  if (
    !(repoPath.startsWith(FRICTION_LEDGER_PREFIX) && repoPath.endsWith(".json"))
  ) {
    return false;
  }
  const rest = repoPath.slice(FRICTION_LEDGER_PREFIX.length);
  return rest.length > ".json".length && !rest.includes("/");
};

const isHistoryOutputPath = (path: string): boolean =>
  (HISTORY_OUTPUT_FILES as readonly string[]).includes(path);

/** Resolves the git directory for `repoRoot` (handles linked worktrees). */
export const resolveGitDir = (
  repoRoot: string,
  env?: NodeJS.ProcessEnv
): string | undefined => {
  const effectiveEnv = env === undefined ? gitEnvForCwd(repoRoot) : env;
  const res = spawnSync("git", ["rev-parse", "--git-dir"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: effectiveEnv,
  });
  const dir = res.status === 0 ? res.stdout.trim() : "";
  return dir.length > 0 ? resolve(repoRoot, dir) : undefined;
};

/** Idempotently installs the `lion-generated` merge driver in local git config. */
export const installMergeDriver = (
  repoRoot: string,
  driverCmd: string = GENERATED_MERGE_DRIVER_CMD,
  env?: NodeJS.ProcessEnv
): boolean => {
  const opts = {
    cwd: repoRoot,
    encoding: "utf8" as const,
    env: env === undefined ? gitEnvForCwd(repoRoot) : env,
  };
  const setName = spawnSync(
    "git",
    [
      "config",
      "--local",
      `merge.${GENERATED_MERGE_DRIVER_NAME}.name`,
      "Lion generated outputs merge driver",
    ],
    opts
  );
  if (setName.status !== 0) {
    return false;
  }
  const setDriver = spawnSync(
    "git",
    [
      "config",
      "--local",
      `merge.${GENERATED_MERGE_DRIVER_NAME}.driver`,
      driverCmd,
    ],
    opts
  );
  return setDriver.status === 0;
};

/**
 * Resolves a conflicted generated file cleanly (or performs 3-way semantic
 * union merging for any file matched by `SEMANTIC_MERGE_RULES`), recording
 * generated outputs in `<gitDir>/lion-generated-merged` for post-merge /
 * post-rewrite regeneration.
 */
export const resolveGeneratedMerge = (options: {
  readonly basePath?: string | undefined;
  readonly currentPath: string;
  readonly gitDir?: string | undefined;
  readonly otherPath?: string | undefined;
  readonly repoPath: string;
}): void => {
  const semanticRule = findSemanticMergeRule(options.repoPath);
  if (
    semanticRule !== undefined &&
    options.basePath !== undefined &&
    options.otherPath !== undefined &&
    resolveSemanticMergeFile({
      basePath: options.basePath,
      currentPath: options.currentPath,
      otherPath: options.otherPath,
      preferOursOnConflict: semanticRule.preferOursInGeneratedFallback,
      repoPath: options.repoPath,
    })
  ) {
    return;
  }
  const content = readFileSync(options.currentPath);
  writeFileSync(options.currentPath, content);
  if (options.gitDir !== undefined && options.repoPath.length > 0) {
    appendFileSync(
      join(options.gitDir, MERGED_SENTINEL_NAME),
      `${options.repoPath}\n`
    );
  }
};

/** Reads and removes `<gitDir>/lion-generated-merged`, returning unique sorted paths. */
export const consumeMergedGeneratedPaths = (
  gitDir: string
): readonly string[] => {
  const sentinel = join(gitDir, MERGED_SENTINEL_NAME);
  if (!existsSync(sentinel)) {
    return [];
  }
  const lines = readFileSync(sentinel, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  rmSync(sentinel, { force: true });
  return [...new Set(lines)].sort();
};

export interface RegenActions {
  readonly docs: boolean;
  readonly history: boolean;
}

/** True when `path` is a generated documentation/guideline/site output (excluding history pages). */
export const isDocGeneratedPath = (path: string): boolean =>
  !isHistoryOutputPath(path) &&
  (STATIC_GENERATED_FILES.has(path) ||
    GENERATED_PREFIXES.some((prefix) => path.startsWith(prefix)));

/** Classifies which regenerator(s) need to run for the auto-merged generated paths. */
export const regenActionsFor = (paths: readonly string[]): RegenActions => ({
  docs: paths.some(isDocGeneratedPath),
  history: paths.some(isHistoryOutputPath),
});

/**
 * Pure zero-I/O 3-way semantic merge engines and compact Lion JSON formatter
 * live in the Lion-extracted module `./semantic-merge-engines.ts` (generated
 * from `specs/metrics/semantic-merge-engines.lion.json`) and are re-exported
 * here to preserve the public `merge-driver.ts` surface.
 */
export const formatCompactLionJson = formatCompactLionJsonImpl;
export const mergeLionFactDocJson = mergeLionFactDocJsonImpl;
export const mergeFrictionJson = mergeFrictionJsonImpl;
export const mergeFrictionLessonsJson = mergeFrictionLessonsJsonImpl;
export const mergeFrictionJsonTexts = mergeFrictionJsonTextsImpl;
export const mergeMessageRulesJson = mergeMessageRulesJsonImpl;
export const mergeResearchReadmeMarkdown = mergeResearchReadmeMarkdownImpl;
export const mergeLionProgramJson = mergeLionProgramJsonImpl;
export const mergePolicyInvariantsJson = mergePolicyInvariantsJsonImpl;

/**
 * Resolves a 3-way merge of a friction ledger in place by writing the
 * semantically union-merged JSON to `currentPath`.
 */
export const resolveFrictionMerge = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly otherPath: string;
}): boolean =>
  resolveSemanticMergeFile({ ...options, repoPath: FRICTION_LEDGER_PATH });

/**
 * Resolves a 3-way merge of `packages/metrics/src/message-rules.json` in place
 * by writing the semantically union-merged JSON to `currentPath`.
 */
export const resolveMessageRulesMerge = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly otherPath: string;
}): boolean =>
  resolveSemanticMergeFile({ ...options, repoPath: MESSAGE_RULES_PATH });

/** Relative repository path to the research run index. */
export const RESEARCH_README_PATH = "research/README.md";

/** Returns `true` when `repoPath` is `research/README.md`. */
export const isResearchReadmePath = (repoPath: string): boolean =>
  repoPath === RESEARCH_README_PATH;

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

/** Resolves a 3-way merge of `policy/repo-invariants.json` or `policy/invariants/*.json` in place. */
export const resolvePolicyInvariantsMerge = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly otherPath: string;
}): boolean =>
  resolveSemanticMergeFile({ ...options, repoPath: POLICY_INVARIANTS_PATH });

/**
 * Single declarative registry of all Lion fact and program files that support
 * semantic 3-way union merging across `merge-generated`, `merge-main`, and `regen`.
 */
export const SEMANTIC_MERGE_RULES: readonly SemanticMergeRule[] = [
  {
    gitattributesPatterns: [
      FRICTION_LEDGER_PATH,
      `${FRICTION_LEDGER_PREFIX}*.json`,
    ],
    match: isFrictionLedgerPath,
    merge: mergeFrictionJson,
    name: "friction-ledger",
    preferOursInGeneratedFallback: true,
  },
  {
    gitattributesPatterns: [MESSAGE_RULES_PATH],
    match: isMessageRulesPath,
    merge: mergeMessageRulesJson,
    name: "message-rules",
  },
  {
    gitattributesPatterns: [RESEARCH_README_PATH],
    match: isResearchReadmePath,
    merge: mergeResearchReadmeMarkdown,
    name: "research-readme",
  },
  {
    gitattributesPatterns: [
      POLICY_INVARIANTS_PATH,
      `${POLICY_INVARIANTS_PREFIX}*.json`,
    ],
    match: isPolicyInvariantsPath,
    merge: mergePolicyInvariantsJson,
    name: "policy-invariants",
  },
  {
    gitattributesPatterns: [AFFECTED_RULES_PATH],
    match: (repoPath) => repoPath === AFFECTED_RULES_PATH,
    merge: (base, ours, theirs, opts) =>
      mergeLionProgramJson(base, ours, theirs, {
        label: "affected-rules",
        preferOursOnConflict: opts?.preferOursOnConflict,
      }),
    name: "affected-rules",
  },
  {
    gitattributesPatterns: [HISTORY_CORE_PATH],
    match: (repoPath) => repoPath === HISTORY_CORE_PATH,
    merge: (base, ours, theirs, opts) =>
      mergeLionProgramJson(base, ours, theirs, {
        label: "history-core",
        preferOursOnConflict: opts?.preferOursOnConflict,
      }),
    name: "history-core",
  },
  {
    gitattributesPatterns: [".gitattributes"],
    match: (repoPath) => repoPath === ".gitattributes",
    merge: (base, ours, theirs) =>
      mergeGitattributesSpecBlock(base, ours, theirs),
    name: "gitattributes-spec-targets",
  },
  {
    gitattributesPatterns: ["biome.jsonc"],
    match: (repoPath) => repoPath === "biome.jsonc",
    merge: (base, ours, theirs) => mergeBiomeSpecBlock(base, ours, theirs),
    name: "biome-spec-targets",
  },
  {
    gitattributesPatterns: ["docs-model/repo/*.json"],
    match: isDocsModelRepoPath,
    merge: (base, ours, theirs) => mergeDocsModelRepoJson(base, ours, theirs),
    name: "docs-model-repo",
  },
];

export type SemanticUnionMergeResult = SemanticMergeResult;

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

/** Unified view of `SEMANTIC_MERGE_RULES` for declarative policy & conflict-resolution callers. */
export const SEMANTIC_UNION_MERGERS: readonly SemanticUnionMerger[] =
  SEMANTIC_MERGE_RULES.map((rule) => ({
    gitattributePatterns: rule.gitattributesPatterns,
    id: rule.name,
    match: rule.match,
    merge: (baseText, oursText, theirsText) =>
      rule.merge(baseText, oursText, theirsText),
  }));

/** Looks up the registered semantic-union merger matching `repoPath`, if any. */
export const findSemanticUnionMerger = (
  repoPath: string
): SemanticUnionMerger | undefined =>
  SEMANTIC_UNION_MERGERS.find((entry) => entry.match(repoPath));

/** True when `repoPath` is handled by `SEMANTIC_UNION_MERGERS` / `SEMANTIC_MERGE_RULES`. */
export const isSemanticUnionPath = (repoPath: string): boolean =>
  findSemanticMergeRule(repoPath) !== undefined;

/** Resolves a 3-way semantic union merge in place for any `SemanticUnionMerger`. */
export const resolveSemanticUnionMerge = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly merger: SemanticUnionMerger;
  readonly otherPath: string;
}): SemanticMergeResult => {
  const result = options.merger.merge(
    readFileSync(options.basePath, "utf8"),
    readFileSync(options.currentPath, "utf8"),
    readFileSync(options.otherPath, "utf8")
  );
  if (result.ok) {
    writeFileSync(options.currentPath, result.merged, "utf8");
  }
  return result;
};

/** Looks up the semantic 3-way merge rule matching `repoPath`, if any. */
export const findSemanticMergeRule = (
  repoPath: string
): SemanticMergeRule | undefined =>
  SEMANTIC_MERGE_RULES.find((rule) => rule.match(repoPath));

/**
 * Resolves a 3-way semantic merge in place for any `repoPath` registered in
 * `SEMANTIC_MERGE_RULES`. Returns `false` if no rule matches or on conflict.
 */
export const resolveSemanticMergeFile = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly otherPath: string;
  readonly preferOursOnConflict?: boolean | undefined;
  readonly repoPath: string;
}): boolean => {
  const rule = findSemanticMergeRule(options.repoPath);
  if (rule === undefined) {
    return false;
  }
  const result = rule.merge(
    readFileSync(options.basePath, "utf8"),
    readFileSync(options.currentPath, "utf8"),
    readFileSync(options.otherPath, "utf8"),
    options.preferOursOnConflict === true
      ? { preferOursOnConflict: true }
      : undefined
  );
  if (!result.ok) {
    return false;
  }
  writeFileSync(options.currentPath, result.merged, "utf8");
  return true;
};

export const VITEST_LOCK_SENTINEL_NAME = "lion-vitest-lock.sha256";

/**
 * Removes Vitest and Vite module-resolution cache directories under `repoRoot`
 * (`node_modules/.vitest-cache`, `node_modules/.vite`, and each package's
 * `node_modules/.vite`) so upgraded dependencies never fail with stale cached
 * module paths.
 */
export const clearStaleVitestCaches = (repoRoot: string): readonly string[] => {
  const candidates: string[] = [
    join(repoRoot, "node_modules", ".vitest-cache"),
    join(repoRoot, "node_modules", ".vite"),
  ];
  const packagesDir = join(repoRoot, "packages");
  if (existsSync(packagesDir)) {
    for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        candidates.push(
          join(packagesDir, entry.name, "node_modules", ".vitest-cache"),
          join(packagesDir, entry.name, "node_modules", ".vite")
        );
      }
    }
  }
  const cleared: string[] = [];
  for (const dir of candidates) {
    if (existsSync(dir)) {
      rmSync(dir, { force: true, recursive: true });
      cleared.push(dir);
    }
  }
  return cleared;
};

/**
 * Hashes `bun.lock` against `<gitDir>/lion-vitest-lock.sha256` and clears stale
 * Vitest/Vite module caches whenever `bun.lock` has changed (or when `force` is
 * true), leaving caches warm when `bun.lock` is unchanged.
 */
export const syncVitestCacheWithLockfile = (
  repoRoot: string,
  gitDir: string | undefined = resolveGitDir(repoRoot),
  force = false
): { readonly cleared: readonly string[]; readonly lockChanged: boolean } => {
  const lockPath = join(repoRoot, "bun.lock");
  const currentHash = existsSync(lockPath)
    ? createHash("sha256").update(readFileSync(lockPath)).digest("hex")
    : undefined;
  const sentinelPath =
    gitDir === undefined ? undefined : join(gitDir, VITEST_LOCK_SENTINEL_NAME);
  const previousHash =
    sentinelPath !== undefined && existsSync(sentinelPath)
      ? readFileSync(sentinelPath, "utf8").trim()
      : undefined;
  const lockChanged = currentHash !== undefined && previousHash !== currentHash;
  const cleared = force || lockChanged ? clearStaleVitestCaches(repoRoot) : [];
  if (sentinelPath !== undefined && currentHash !== undefined) {
    writeFileSync(sentinelPath, `${currentHash}\n`, "utf8");
  }
  return { cleared, lockChanged };
};

const WHITESPACE_RE = /\s+/;

/**
 * Parses `git rev-list --parents -n 1 HEAD` output (`<commit> <p1> [<p2> ...]`)
 * into the number of parent commits (`0` for root, `1` for normal/ff commit,
 * `>= 2` for merge commits).
 */
export const parseHeadParentCount = (revListLine: string): number => {
  const parts = revListLine
    .trim()
    .split(WHITESPACE_RE)
    .filter((token) => token.length > 0);
  return Math.max(0, parts.length - 1);
};

/**
 * Returns `false` when `--post-merge` fires on a fast-forward pull (`parentCount < 2`),
 * preventing stale `lion-generated-merged` sentinels from triggering redundant
 * `docs` / `history write` runs after `git merge --ff-only`.
 */
export const shouldRegenerateAfterMerge = (input: {
  readonly kind: "merge" | "other" | "rebase";
  readonly parentCount: number;
}): boolean => input.kind !== "merge" || input.parentCount >= 2;
