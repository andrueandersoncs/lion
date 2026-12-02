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
  GENERATED_PREFIXES,
  HISTORY_OUTPUT_FILES,
  STATIC_GENERATED_FILES,
} from "./generated-paths.ts";
import { gitEnvForCwd } from "./git-env.ts";

export const GENERATED_MERGE_DRIVER_NAME = "lion-generated";
export const GENERATED_MERGE_DRIVER_CMD =
  "bun run packages/metrics/merge-generated.ts %O %A %B %P";
export const MERGED_SENTINEL_NAME = "lion-generated-merged";
export const FRICTION_LEDGER_PATH = "policy/friction.json";
export const FRICTION_LEDGER_PREFIX = "policy/friction/";
export const MESSAGE_RULES_PATH = "packages/metrics/src/message-rules.json";
export const POLICY_INVARIANTS_PATH = "policy/repo-invariants.json";
export const POLICY_INVARIANTS_PREFIX = "policy/invariants/";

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

export type SemanticMergeResult =
  | {
      readonly conflicts: readonly [];
      readonly merged: string;
      readonly ok: true;
    }
  | {
      readonly conflicts: readonly string[];
      readonly merged?: undefined;
      readonly ok: false;
      readonly reason: string;
    };

export type FrictionMergeResult = SemanticMergeResult;
export type MessageRulesMergeResult = SemanticMergeResult;

export interface LionFactDocMergeSpec {
  readonly keyOf: (atom: unknown) => string | undefined;
  readonly label: string;
  readonly preferOursOnConflict?: boolean | undefined;
  readonly rejectDuplicateKeys?: boolean | undefined;
  readonly requireEmptyPrefix?: boolean | undefined;
}

interface ParsedLionFactDoc {
  readonly entries: readonly { readonly atom: unknown; readonly key: string }[];
  readonly prefix: readonly unknown[];
}

const parseLionFactDoc = (
  text: string,
  spec: LionFactDocMergeSpec
): ParsedLionFactDoc | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed) || parsed[0] !== "begin" || parsed.length < 2) {
      return undefined;
    }
    const last = parsed.at(-1);
    const prefix = parsed.slice(1, -1);
    if (
      !Array.isArray(last) ||
      last[0] !== "fact" ||
      (spec.requireEmptyPrefix === true && prefix.length > 0)
    ) {
      return undefined;
    }
    const entries: { readonly atom: unknown; readonly key: string }[] = [];
    const seen = new Set<string>();
    for (let i = 1; i < last.length; i += 1) {
      const atom = last[i];
      const key = spec.keyOf(atom);
      if (
        key === undefined ||
        (spec.rejectDuplicateKeys === true && seen.has(key))
      ) {
        return undefined;
      }
      seen.add(key);
      entries.push({ atom, key });
    }
    return { entries, prefix };
  } catch {
    return undefined;
  }
};

const resolveThreeWayItem = <T>(
  baseSerialized: string | undefined,
  ours: T | undefined,
  theirs: T | undefined,
  preferOursOnConflict = false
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
  if (preferOursOnConflict) {
    return { item: ours ?? theirs, ok: true };
  }
  return { ok: false };
};

/**
 * Generic 3-way semantic union-merger for Lion `["begin", ...prefix, ["fact", ...]]`
 * JSON documents. Reconciles declaration/rule prefixes and merges fact atoms by
 * `spec.keyOf` in deterministic order (`base`, then `ours`, then `theirs`),
 * failing safely with conflicting keys when both sides diverge on the same key.
 */
export const mergeLionFactDocJson = (
  baseText: string | undefined,
  oursText: string,
  theirsText: string,
  spec: LionFactDocMergeSpec
): SemanticMergeResult => {
  const base =
    baseText === undefined ? undefined : parseLionFactDoc(baseText, spec);
  const ours = parseLionFactDoc(oursText, spec);
  const theirs = parseLionFactDoc(theirsText, spec);
  if (
    (baseText !== undefined && base === undefined) ||
    ours === undefined ||
    theirs === undefined
  ) {
    return {
      conflicts: [],
      ok: false,
      reason: `invalid ${spec.label} JSON structure`,
    };
  }

  const resolvedPrefix = spec.requireEmptyPrefix
    ? { item: [] as readonly unknown[], ok: true }
    : resolveThreeWayItem(
        base === undefined ? undefined : JSON.stringify(base.prefix),
        ours.prefix,
        theirs.prefix,
        spec.preferOursOnConflict === true
      );
  if (!resolvedPrefix.ok || resolvedPrefix.item === undefined) {
    return {
      conflicts: ["<rules-prefix>"],
      ok: false,
      reason: `conflicting edits to ${spec.label} relation/rule declarations`,
    };
  }

  const baseEntries = base?.entries ?? [];
  const baseMap = new Map<string, string>(
    baseEntries.map((entry) => [entry.key, JSON.stringify(entry.atom)])
  );
  const oursMap = new Map<string, unknown>(
    ours.entries.map((entry) => [entry.key, entry.atom])
  );
  const theirsMap = new Map<string, unknown>(
    theirs.entries.map((entry) => [entry.key, entry.atom])
  );
  const orderedKeys = [
    ...new Set(
      [...baseEntries, ...ours.entries, ...theirs.entries].map((e) => e.key)
    ),
  ];

  const mergedFacts: unknown[] = [];
  const conflicts: string[] = [];
  const preferOurs = spec.preferOursOnConflict === true;
  for (const key of orderedKeys) {
    const resolved = resolveThreeWayItem(
      baseMap.get(key),
      oursMap.get(key),
      theirsMap.get(key),
      preferOurs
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
      reason: `conflicting edits to ${spec.label} key(s): ${conflicts.join(", ")}`,
    };
  }
  const mergedDoc = ["begin", ...resolvedPrefix.item, ["fact", ...mergedFacts]];
  return {
    conflicts: [],
    merged: `${JSON.stringify(mergedDoc, null, 2)}\n`,
    ok: true,
  };
};

const frictionLessonKey = (atom: unknown): string | undefined =>
  Array.isArray(atom) &&
  atom.length >= 7 &&
  atom[0] === "friction_lesson" &&
  typeof atom[1] === "string"
    ? atom[1]
    : undefined;

/**
 * Canonical 3-way semantic union-merger for `policy/friction.json` and
 * `policy/friction/*.json`, keyed by `friction_lesson` `id`.
 */
export const mergeFrictionJson = (
  baseText: string | undefined,
  oursText: string,
  theirsText: string,
  options?: { readonly preferOursOnConflict?: boolean }
): FrictionMergeResult =>
  mergeLionFactDocJson(baseText, oursText, theirsText, {
    keyOf: frictionLessonKey,
    label: "friction_lesson",
    preferOursOnConflict: options?.preferOursOnConflict,
    rejectDuplicateKeys: true,
    requireEmptyPrefix: true,
  });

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
 * semantically union-merged JSON to `currentPath`.
 */
export const resolveFrictionMerge = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly otherPath: string;
}): boolean =>
  resolveSemanticMergeFile({ ...options, repoPath: FRICTION_LEDGER_PATH });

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

/**
 * Canonical 3-way semantic union-merger for `packages/metrics/src/message-rules.json`,
 * keyed by `stated`/`kept` rule name and `reads` message text.
 */
export const mergeMessageRulesJson = (
  baseText: string | undefined,
  oursText: string,
  theirsText: string,
  options?: { readonly preferOursOnConflict?: boolean }
): MessageRulesMergeResult =>
  mergeLionFactDocJson(baseText, oursText, theirsText, {
    keyOf: messageRuleFactKey,
    label: "message-rules",
    preferOursOnConflict: options?.preferOursOnConflict,
  });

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
 * Canonical 3-way semantic union-merger for `research/README.md`, keyed by
 * Markdown run id (``| `<run>` ``) in the `## Runs` table.
 */
export const mergeResearchReadmeMarkdown = (
  baseText: string | undefined,
  oursText: string,
  theirsText: string,
  options?: { readonly preferOursOnConflict?: boolean }
): SemanticMergeResult => {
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

  const preferOurs = options?.preferOursOnConflict === true;
  const resolvedPrefix = resolveThreeWayItem(
    base === undefined ? undefined : JSON.stringify(base.prefix),
    ours.prefix,
    theirs.prefix,
    preferOurs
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
    theirs.suffix,
    preferOurs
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
      theirsMap.get(key),
      preferOurs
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

export type PolicyInvariantsMergeResult = SemanticMergeResult;

const SINGLETON_RATCHET_RELATIONS = new Set([
  "complexity_ceiling",
  "mutation_stale_ceiling",
  "spec_coverage_floor",
]);

const policyFormKey = (form: unknown): string => {
  if (Array.isArray(form)) {
    if (form[0] === "relation" && typeof form[1] === "string") {
      return `relation:${form[1]}`;
    }
    if (
      form[0] === "fact" &&
      form.length === 2 &&
      Array.isArray(form[1]) &&
      typeof form[1][0] === "string" &&
      SINGLETON_RATCHET_RELATIONS.has(form[1][0])
    ) {
      return `threshold:${form[1][0]}`;
    }
  }
  return `form:${JSON.stringify(form)}`;
};

const parsePolicyProgramForms = (
  text: string
): readonly { readonly form: unknown; readonly key: string }[] | undefined => {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!Array.isArray(parsed) || parsed[0] !== "begin") {
      return undefined;
    }
    const entries: { readonly form: unknown; readonly key: string }[] = [];
    const seen = new Set<string>();
    for (const form of parsed.slice(1)) {
      const key = policyFormKey(form);
      if (seen.has(key)) {
        return undefined;
      }
      seen.add(key);
      entries.push({ form, key });
    }
    return entries;
  } catch {
    return undefined;
  }
};

/**
 * Semantic 3-way merger for `policy/repo-invariants.json` and
 * `policy/invariants/*.json`. Preserves base order and cleanly merges disjoint
 * concurrent additions/deletions of relations, facts, and rules; fails safely
 * with conflict keys if both branches modify the same relation or ratchet
 * threshold differently.
 */
export const mergePolicyInvariantsJson = (
  baseText: string | undefined,
  oursText: string,
  theirsText: string
): SemanticMergeResult => {
  const base = baseText === undefined ? [] : parsePolicyProgramForms(baseText);
  const ours = parsePolicyProgramForms(oursText);
  const theirs = parsePolicyProgramForms(theirsText);
  if (base === undefined || ours === undefined || theirs === undefined) {
    return {
      conflicts: [],
      ok: false,
      reason: "invalid policy invariants JSON structure",
    };
  }

  const baseMap = new Map<string, string>(
    base.map((entry) => [entry.key, JSON.stringify(entry.form)])
  );
  const oursMap = new Map<string, unknown>(
    ours.map((entry) => [entry.key, entry.form])
  );
  const theirsMap = new Map<string, unknown>(
    theirs.map((entry) => [entry.key, entry.form])
  );
  const orderedKeys = [
    ...new Set([...base, ...ours, ...theirs].map((entry) => entry.key)),
  ];

  const mergedForms: unknown[] = [];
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
      mergedForms.push(resolved.item);
    }
  }
  if (conflicts.length > 0) {
    return {
      conflicts,
      ok: false,
      reason: `conflicting edits to policy invariant key(s): ${conflicts.join(", ")}`,
    };
  }
  return {
    conflicts: [],
    merged: `${JSON.stringify(["begin", ...mergedForms], null, 2)}\n`,
    ok: true,
  };
};

/**
 * Resolves a 3-way merge of `policy/repo-invariants.json` or
 * `policy/invariants/*.json` in place by writing the semantically merged Lion
 * program to `currentPath`. Returns `false` on a true same-key conflict so git
 * falls back cleanly.
 */
export const resolvePolicyInvariantsMerge = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly otherPath: string;
}): boolean => {
  const result = mergePolicyInvariantsJson(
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

/**
 * Single declarative registry of all Lion fact files that support semantic
 * 3-way union merging across `merge-generated`, `merge-main`, and `regen`.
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
        candidates.push(join(packagesDir, entry.name, "node_modules", ".vite"));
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
