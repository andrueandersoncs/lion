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
import {
  appendFileSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import {
  GENERATED_PREFIXES,
  HISTORY_OUTPUT_FILES,
  STATIC_GENERATED_FILES,
} from "./regen.ts";
import { REPOSITORY } from "./sources.ts";

export const GENERATED_MERGE_DRIVER_NAME = "lion-generated";
export const GENERATED_MERGE_DRIVER_CMD =
  "bun run packages/metrics/merge-generated.ts %O %A %B %P";
export const MERGED_SENTINEL_NAME = "lion-generated-merged";
export const FRICTION_LEDGER_PATH = "policy/friction.json";
export const FRICTION_LEDGER_PREFIX = "policy/friction/";
export const MESSAGE_RULES_PATH = "packages/metrics/src/message-rules.json";

/** True for `packages/metrics/src/message-rules.json`. */
export const isMessageRulesPath = (repoPath: string): boolean =>
  repoPath === MESSAGE_RULES_PATH;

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

/** Git environment variables exported by hooks that override `cwd` repository discovery. */
export const REPO_GIT_ENV_KEYS: ReadonlySet<string> = new Set([
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_DIR",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_WORK_TREE",
]);

/** Returns a copy of `env` stripped of repository-pinning `GIT_*` hook variables. */
export const cleanGitEnv = (
  env: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(env).filter(([key]) => !REPO_GIT_ENV_KEYS.has(key))
  );

/**
 * Returns `env` sanitized for spawning `git` in `cwd`: strips outer hook
 * `GIT_DIR` / `GIT_INDEX_FILE` / `GIT_WORK_TREE` variables whenever `cwd`
 * points outside `repoRoot` (such as a temp repo in tests or another worktree).
 */
export const gitEnvForCwd = (
  cwd: string,
  repoRoot: string = REPOSITORY,
  env: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv =>
  resolve(cwd) === resolve(repoRoot) ? env : cleanGitEnv(env);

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
 * union merging for any file matched by `SEMANTIC_UNION_MERGERS`), recording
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
  const merger = findSemanticUnionMerger(options.repoPath);
  if (
    merger !== undefined &&
    options.basePath !== undefined &&
    options.otherPath !== undefined
  ) {
    resolveSemanticUnionMerge({
      basePath: options.basePath,
      currentPath: options.currentPath,
      merger,
      otherPath: options.otherPath,
    });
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

const isDocGeneratedPath = (path: string): boolean =>
  !isHistoryOutputPath(path) &&
  (STATIC_GENERATED_FILES.has(path) ||
    GENERATED_PREFIXES.some((prefix) => path.startsWith(prefix)));

/** Classifies which regenerator(s) need to run for the auto-merged generated paths. */
export const regenActionsFor = (paths: readonly string[]): RegenActions => ({
  docs: paths.some(isDocGeneratedPath),
  history: paths.some(isHistoryOutputPath),
});

type FrictionLessonAtom = readonly [string, string, ...unknown[]];

export type FrictionMergeResult =
  | { readonly merged: string; readonly ok: true }
  | {
      readonly conflicts: readonly string[];
      readonly ok: false;
      readonly reason: string;
    };

const parseFrictionLessons = (
  raw: string
): readonly FrictionLessonAtom[] | undefined => {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      !Array.isArray(parsed) ||
      parsed.length !== 2 ||
      parsed[0] !== "begin" ||
      !Array.isArray(parsed[1]) ||
      parsed[1][0] !== "fact"
    ) {
      return undefined;
    }
    const atoms: FrictionLessonAtom[] = [];
    const seen = new Set<string>();
    for (let i = 1; i < parsed[1].length; i += 1) {
      const atom = parsed[1][i];
      if (
        !Array.isArray(atom) ||
        atom.length < 7 ||
        atom[0] !== "friction_lesson" ||
        typeof atom[1] !== "string" ||
        seen.has(atom[1])
      ) {
        return undefined;
      }
      seen.add(atom[1]);
      atoms.push(atom as unknown as FrictionLessonAtom);
    }
    return atoms;
  } catch {
    return undefined;
  }
};

type LessonMergeOutcome =
  | { readonly atom?: FrictionLessonAtom | undefined; readonly ok: true }
  | { readonly ok: false };

const resolveLessonEntry = (
  baseSerialized: string | undefined,
  ours: FrictionLessonAtom | undefined,
  theirs: FrictionLessonAtom | undefined,
  preferOursOnConflict = false
): LessonMergeOutcome => {
  const oursSerialized = ours === undefined ? undefined : JSON.stringify(ours);
  const theirsSerialized =
    theirs === undefined ? undefined : JSON.stringify(theirs);
  if (
    oursSerialized === theirsSerialized ||
    theirsSerialized === baseSerialized
  ) {
    return { atom: ours, ok: true };
  }
  if (oursSerialized === baseSerialized) {
    return { atom: theirs, ok: true };
  }
  if (preferOursOnConflict) {
    return { atom: ours ?? theirs, ok: true };
  }
  return { ok: false };
};

/**
 * Canonical 3-way semantic union-merger for `policy/friction.json` and
 * `policy/friction/*.json`, keyed by `friction_lesson` `id`. Preserves order
 * (`base`, then new `ours`, then new `theirs`) and cleanly merges disjoint
 * additions, updates, or deletions across branches; fails safely with
 * conflicting `id`s if both sides modified the same `id` to different values
 * (unless `preferOursOnConflict` is enabled).
 */
export const mergeFrictionJson = (
  baseText: string | undefined,
  oursText: string,
  theirsText: string,
  options?: { readonly preferOursOnConflict?: boolean }
): FrictionMergeResult => {
  const base = baseText === undefined ? [] : parseFrictionLessons(baseText);
  const ours = parseFrictionLessons(oursText);
  const theirs = parseFrictionLessons(theirsText);
  if (base === undefined || ours === undefined || theirs === undefined) {
    return {
      conflicts: [],
      ok: false,
      reason: "invalid friction ledger JSON structure",
    };
  }

  const baseMap = new Map<string, string>(
    base.map((atom) => [atom[1], JSON.stringify(atom)])
  );
  const oursMap = new Map<string, FrictionLessonAtom>(
    ours.map((atom) => [atom[1], atom])
  );
  const theirsMap = new Map<string, FrictionLessonAtom>(
    theirs.map((atom) => [atom[1], atom])
  );
  const orderedIds = [
    ...new Set([...base, ...ours, ...theirs].map((a) => a[1])),
  ];

  const merged: FrictionLessonAtom[] = [];
  const conflicts: string[] = [];
  const preferOurs = options?.preferOursOnConflict === true;
  for (const id of orderedIds) {
    const resolved = resolveLessonEntry(
      baseMap.get(id),
      oursMap.get(id),
      theirsMap.get(id),
      preferOurs
    );
    if (!resolved.ok) {
      conflicts.push(id);
    } else if (resolved.atom !== undefined) {
      merged.push(resolved.atom);
    }
  }
  if (conflicts.length > 0) {
    return {
      conflicts,
      ok: false,
      reason: `conflicting edits to friction_lesson id(s): ${conflicts.join(", ")}`,
    };
  }
  return {
    merged: `${JSON.stringify(["begin", ["fact", ...merged]], null, 2)}\n`,
    ok: true,
  };
};

/**
 * Convenience wrapper over `mergeFrictionJson` returning the merged JSON text
 * or `undefined` on same-id conflict / malformed input.
 */
export const mergeFrictionLessonsJson = (
  baseText: string,
  oursText: string,
  theirsText: string,
  options?: { readonly preferOursOnConflict?: boolean }
): string | undefined => {
  const result = mergeFrictionJson(baseText, oursText, theirsText, options);
  return result.ok ? result.merged : undefined;
};

/**
 * Convenience wrapper over `mergeFrictionJson` that prefers `ours` on
 * same-id divergence and falls back to `oursText` on malformed JSON.
 */
export const mergeFrictionJsonTexts = (
  baseText: string,
  oursText: string,
  theirsText: string
): string =>
  mergeFrictionLessonsJson(baseText, oursText, theirsText, {
    preferOursOnConflict: true,
  }) ?? oursText;

/**
 * Resolves a 3-way merge of a friction ledger in place by writing the
 * semantically union-merged JSON to `currentPath`. Returns `false` on a true
 * same-id conflict so the merge driver can exit non-zero.
 */
export const resolveFrictionMerge = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly otherPath: string;
}): boolean => {
  const result = mergeFrictionJson(
    readFileSync(options.basePath, "utf8"),
    readFileSync(options.currentPath, "utf8"),
    readFileSync(options.otherPath, "utf8")
  );
  if (!result.ok) {
    return false;
  }
  writeFileSync(options.currentPath, result.merged, "utf8");
  return true;
};

export interface MessageRulesMergeResult {
  readonly conflicts: readonly string[];
  readonly merged?: string;
  readonly ok: boolean;
  readonly reason?: string;
}

interface ParsedMessageRulesDoc {
  readonly facts: readonly unknown[];
  readonly prefix: readonly unknown[];
}

const parseMessageRulesDoc = (
  text: string
): ParsedMessageRulesDoc | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed) || parsed[0] !== "begin" || parsed.length < 2) {
      return undefined;
    }
    const last = parsed.at(-1);
    if (!Array.isArray(last) || last[0] !== "fact") {
      return undefined;
    }
    return {
      facts: last.slice(1),
      prefix: parsed.slice(1, -1),
    };
  } catch {
    return undefined;
  }
};

const messageRuleFactKey = (fact: unknown): string => {
  if (Array.isArray(fact) && typeof fact[0] === "string") {
    const head = fact[0];
    if ((head === "stated" || head === "kept") && typeof fact[1] === "string") {
      return `${head}:${fact[1]}`;
    }
    if (head === "reads") {
      return `reads:${JSON.stringify(fact[1])}`;
    }
  }
  return `raw:${JSON.stringify(fact)}`;
};

const resolveThreeWayItem = <T>(
  baseSerialized: string | undefined,
  ours: T | undefined,
  theirs: T | undefined
): { readonly item?: T | undefined; readonly ok: boolean } => {
  const oursSerialized = ours === undefined ? undefined : JSON.stringify(ours);
  const theirsSerialized =
    theirs === undefined ? undefined : JSON.stringify(theirs);
  if (
    oursSerialized === theirsSerialized ||
    theirsSerialized === baseSerialized
  ) {
    return { item: ours, ok: true };
  }
  if (oursSerialized === baseSerialized) {
    return { item: theirs, ok: true };
  }
  return { ok: false };
};

/**
 * Canonical 3-way semantic union-merger for `packages/metrics/src/message-rules.json`.
 * Preserves declaration/rule prefix forms (reconciling 1-sided edits cleanly)
 * and merges the trailing `["fact", ...]` block keyed by `stated`/`kept` rule
 * name and `reads` message text, so concurrent additions across branches never
 * conflict while conflicting edits to the same key still fail safely.
 */
export const mergeMessageRulesJson = (
  baseText: string | undefined,
  oursText: string,
  theirsText: string
): MessageRulesMergeResult => {
  const base =
    baseText === undefined ? undefined : parseMessageRulesDoc(baseText);
  const ours = parseMessageRulesDoc(oursText);
  const theirs = parseMessageRulesDoc(theirsText);
  if (
    (baseText !== undefined && base === undefined) ||
    ours === undefined ||
    theirs === undefined
  ) {
    return {
      conflicts: [],
      ok: false,
      reason: "invalid message-rules.json structure",
    };
  }

  const resolvedPrefix = resolveThreeWayItem(
    base === undefined ? undefined : JSON.stringify(base.prefix),
    ours.prefix,
    theirs.prefix
  );
  if (!resolvedPrefix.ok || resolvedPrefix.item === undefined) {
    return {
      conflicts: ["<rules-prefix>"],
      ok: false,
      reason:
        "conflicting edits to message-rules.json relation/rule declarations",
    };
  }

  const baseFacts = base?.facts ?? [];
  const baseMap = new Map<string, string>(
    baseFacts.map((fact) => [messageRuleFactKey(fact), JSON.stringify(fact)])
  );
  const oursMap = new Map<string, unknown>(
    ours.facts.map((fact) => [messageRuleFactKey(fact), fact])
  );
  const theirsMap = new Map<string, unknown>(
    theirs.facts.map((fact) => [messageRuleFactKey(fact), fact])
  );
  const orderedKeys = [
    ...new Set(
      [...baseFacts, ...ours.facts, ...theirs.facts].map(messageRuleFactKey)
    ),
  ];

  const mergedFacts: unknown[] = [];
  const conflicts: string[] = [];
  for (const key of orderedKeys) {
    const resolved = resolveThreeWayItem(
      baseMap.get(key),
      oursMap.get(key),
      theirsMap.get(key)
    );
    if (!resolved.ok) {
      conflicts.push(key);
    } else if (resolved.item !== undefined) {
      mergedFacts.push(resolved.item);
    }
  }
  if (conflicts.length > 0) {
    return {
      conflicts,
      ok: false,
      reason: `conflicting edits to message-rules key(s): ${conflicts.join(", ")}`,
    };
  }
  const mergedDoc = ["begin", ...resolvedPrefix.item, ["fact", ...mergedFacts]];
  return {
    conflicts: [],
    merged: `${JSON.stringify(mergedDoc, null, 2)}\n`,
    ok: true,
  };
};

/**
 * Resolves a 3-way merge of `packages/metrics/src/message-rules.json` in place
 * by writing the semantically union-merged JSON to `currentPath`. Returns
 * `false` on a true same-key conflict so the merge driver can exit non-zero.
 */
export const resolveMessageRulesMerge = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly otherPath: string;
}): boolean => {
  const result = mergeMessageRulesJson(
    readFileSync(options.basePath, "utf8"),
    readFileSync(options.currentPath, "utf8"),
    readFileSync(options.otherPath, "utf8")
  );
  if (!result.ok || result.merged === undefined) {
    return false;
  }
  writeFileSync(options.currentPath, result.merged, "utf8");
  return true;
};

/** Relative repository path to the research run index. */
export const RESEARCH_README_PATH = "research/README.md";

/** Returns `true` when `repoPath` is `research/README.md`. */
export const isResearchReadmePath = (repoPath: string): boolean =>
  repoPath === RESEARCH_README_PATH;

const MARKDOWN_TABLE_SEP_RE = /^\|(?:\s*:?-+:?\s*\|)+$/;
const RESEARCH_ROW_KEY_RE = /^\|\s*`([^`]+)`/;

interface ParsedResearchReadme {
  readonly prefix: string;
  readonly rows: readonly { readonly key: string; readonly line: string }[];
  readonly suffix: string | null;
}

const parseResearchReadme = (
  text: string
): ParsedResearchReadme | undefined => {
  const lines = text.split("\n");
  const runsHeadingIdx = lines.findIndex((line) => line.trim() === "## Runs");
  if (runsHeadingIdx === -1) {
    return undefined;
  }
  let headerIdx = -1;
  for (let i = runsHeadingIdx + 1; i < lines.length - 1; i += 1) {
    const line = lines[i] ?? "";
    const next = lines[i + 1] ?? "";
    if (
      line.trimStart().startsWith("|") &&
      MARKDOWN_TABLE_SEP_RE.test(next.trim())
    ) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx === -1) {
    return undefined;
  }
  const sepIdx = headerIdx + 1;
  let rowEndIdx = sepIdx + 1;
  const rows: { readonly key: string; readonly line: string }[] = [];
  const seenKeys = new Set<string>();
  while (rowEndIdx < lines.length) {
    const line = lines[rowEndIdx] ?? "";
    if (!line.trimStart().startsWith("|")) {
      break;
    }
    const match = RESEARCH_ROW_KEY_RE.exec(line.trimStart());
    const key = match?.[1];
    if (key === undefined || seenKeys.has(key)) {
      return undefined;
    }
    seenKeys.add(key);
    rows.push({ key, line });
    rowEndIdx += 1;
  }
  return {
    prefix: lines.slice(0, sepIdx + 1).join("\n"),
    rows,
    suffix: rowEndIdx < lines.length ? lines.slice(rowEndIdx).join("\n") : null,
  };
};

/**
 * Canonical 3-way semantic union-merger for `research/README.md`.
 * Merges prose before and after the `## Runs` Markdown table cleanly on
 * 1-sided edits, and merges table rows keyed by run id (``| `<run>` ``),
 * preserving base order plus concurrent additions from both branches without
 * duplicating or dropping rows, while failing safely on conflicting edits to
 * the same run id.
 */
export const mergeResearchReadmeMarkdown = (
  baseText: string | undefined,
  oursText: string,
  theirsText: string
): SemanticUnionMergeResult => {
  const base =
    baseText === undefined ? undefined : parseResearchReadme(baseText);
  const ours = parseResearchReadme(oursText);
  const theirs = parseResearchReadme(theirsText);
  if (
    (baseText !== undefined && base === undefined) ||
    ours === undefined ||
    theirs === undefined
  ) {
    return {
      conflicts: [],
      ok: false,
      reason: "invalid research/README.md Runs table structure",
    };
  }

  const resolvedPrefix = resolveThreeWayItem(
    base === undefined ? undefined : JSON.stringify(base.prefix),
    ours.prefix,
    theirs.prefix
  );
  if (!resolvedPrefix.ok || resolvedPrefix.item === undefined) {
    return {
      conflicts: ["<prefix>"],
      ok: false,
      reason: "conflicting edits to research/README.md prose before ## Runs",
    };
  }

  const resolvedSuffix = resolveThreeWayItem(
    base === undefined ? undefined : JSON.stringify(base.suffix),
    ours.suffix,
    theirs.suffix
  );
  if (!resolvedSuffix.ok || resolvedSuffix.item === undefined) {
    return {
      conflicts: ["<suffix>"],
      ok: false,
      reason: "conflicting edits to research/README.md prose after ## Runs",
    };
  }

  const baseRows = base?.rows ?? [];
  const baseMap = new Map<string, string>(
    baseRows.map((row) => [row.key, JSON.stringify(row.line)])
  );
  const oursMap = new Map<string, string>(
    ours.rows.map((row) => [row.key, row.line])
  );
  const theirsMap = new Map<string, string>(
    theirs.rows.map((row) => [row.key, row.line])
  );
  const orderedKeys = [
    ...new Set([...baseRows, ...ours.rows, ...theirs.rows].map((r) => r.key)),
  ];

  const mergedRows: string[] = [];
  const conflicts: string[] = [];
  for (const key of orderedKeys) {
    const resolved = resolveThreeWayItem(
      baseMap.get(key),
      oursMap.get(key),
      theirsMap.get(key)
    );
    if (!resolved.ok) {
      conflicts.push(key);
    } else if (resolved.item !== undefined) {
      mergedRows.push(resolved.item);
    }
  }
  if (conflicts.length > 0) {
    return {
      conflicts,
      ok: false,
      reason: `conflicting edits to research/README.md run(s): ${conflicts.join(", ")}`,
    };
  }

  const parts = [
    resolvedPrefix.item,
    ...mergedRows,
    ...(resolvedSuffix.item === null ? [] : [resolvedSuffix.item]),
  ];
  return {
    conflicts: [],
    merged: parts.join("\n"),
    ok: true,
  };
};

export interface SemanticUnionMergeResult {
  readonly conflicts?: readonly string[];
  readonly merged?: string;
  readonly ok: boolean;
  readonly reason?: string;
}

export interface SemanticUnionMerger {
  readonly gitattributePatterns: readonly string[];
  readonly id: string;
  readonly match: (repoPath: string) => boolean;
  readonly merge: (
    baseText: string | undefined,
    oursText: string,
    theirsText: string
  ) => SemanticUnionMergeResult;
}

/**
 * Single declarative registry of all semantic 3-way union-merged repository
 * files. Consumed by `resolveGeneratedMerge()`, `packages/metrics/merge-generated.ts`,
 * `packages/metrics/src/regen.ts`, and `packages/metrics/src/policy.ts`
 * (which verifies every declared pattern is mapped to `merge=lion-generated`
 * in `.gitattributes`).
 */
export const SEMANTIC_UNION_MERGERS: readonly SemanticUnionMerger[] = [
  {
    gitattributePatterns: ["policy/friction.json", "policy/friction/*.json"],
    id: "friction-ledger",
    match: isFrictionLedgerPath,
    merge: (baseText, oursText, theirsText) =>
      mergeFrictionJson(baseText, oursText, theirsText),
  },
  {
    gitattributePatterns: [MESSAGE_RULES_PATH],
    id: "message-rules",
    match: isMessageRulesPath,
    merge: mergeMessageRulesJson,
  },
  {
    gitattributePatterns: [RESEARCH_README_PATH],
    id: "research-readme",
    match: isResearchReadmePath,
    merge: mergeResearchReadmeMarkdown,
  },
];

/** Returns the registered semantic-union merger for `repoPath`, if any. */
export const findSemanticUnionMerger = (
  repoPath: string
): SemanticUnionMerger | undefined =>
  SEMANTIC_UNION_MERGERS.find((entry) => entry.match(repoPath));

/** Returns `true` when `repoPath` is handled by `SEMANTIC_UNION_MERGERS`. */
export const isSemanticUnionPath = (repoPath: string): boolean =>
  findSemanticUnionMerger(repoPath) !== undefined;

/**
 * Resolves a 3-way semantic union merge in place for any registered
 * `SemanticUnionMerger`, writing merged output to `currentPath` on success.
 */
export const resolveSemanticUnionMerge = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly merger: SemanticUnionMerger;
  readonly otherPath: string;
}): SemanticUnionMergeResult => {
  const result = options.merger.merge(
    readFileSync(options.basePath, "utf8"),
    readFileSync(options.currentPath, "utf8"),
    readFileSync(options.otherPath, "utf8")
  );
  if (result.ok && result.merged !== undefined) {
    writeFileSync(options.currentPath, result.merged, "utf8");
  }
  return result;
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
