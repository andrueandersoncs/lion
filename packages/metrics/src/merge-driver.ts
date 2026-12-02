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
  mergeFrictionJson,
  STATIC_GENERATED_FILES,
} from "./regen.ts";

export const GENERATED_MERGE_DRIVER_NAME = "lion-generated";
export const GENERATED_MERGE_DRIVER_CMD =
  "bun run packages/metrics/merge-generated.ts %O %A %B %P";
export const MERGED_SENTINEL_NAME = "lion-generated-merged";
export const FRICTION_LEDGER_PATH = "policy/friction.json";

const HISTORY_OUTPUT_SET = new Set<string>(HISTORY_OUTPUT_FILES);

/** Resolves the git directory for `repoRoot` (handles linked worktrees). */
export const resolveGitDir = (
  repoRoot: string,
  env?: NodeJS.ProcessEnv
): string | undefined => {
  const res = spawnSync("git", ["rev-parse", "--git-dir"], {
    cwd: repoRoot,
    encoding: "utf8",
    ...(env === undefined ? {} : { env }),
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
    ...(env === undefined ? {} : { env }),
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
 * union merging for `policy/friction.json`), recording generated outputs in
 * `<gitDir>/lion-generated-merged` for post-merge / post-rewrite regeneration.
 */
export const resolveGeneratedMerge = (options: {
  readonly basePath?: string | undefined;
  readonly currentPath: string;
  readonly gitDir?: string | undefined;
  readonly otherPath?: string | undefined;
  readonly repoPath: string;
}): void => {
  if (
    options.repoPath === FRICTION_LEDGER_PATH &&
    options.basePath !== undefined &&
    options.otherPath !== undefined
  ) {
    const merged = mergeFrictionJsonTexts(
      readFileSync(options.basePath, "utf8"),
      readFileSync(options.currentPath, "utf8"),
      readFileSync(options.otherPath, "utf8")
    );
    writeFileSync(options.currentPath, merged, "utf8");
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
  !HISTORY_OUTPUT_SET.has(path) &&
  (STATIC_GENERATED_FILES.has(path) ||
    GENERATED_PREFIXES.some((prefix) => path.startsWith(prefix)));

/** Classifies which regenerator(s) need to run for the auto-merged generated paths. */
export const regenActionsFor = (paths: readonly string[]): RegenActions => ({
  docs: paths.some(isDocGeneratedPath),
  history: paths.some((path) => HISTORY_OUTPUT_SET.has(path)),
});

/**
 * Pure 3-way semantic union merge for `policy/friction.json`, delegating to the
 * single canonical `mergeFrictionJson` implementation in `regen.ts`. Returns
 * `undefined` on true same-id divergence (unless `preferOursOnConflict` is
 * enabled) or malformed JSON so git emits conflict markers.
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
 * Convenience wrapper over `mergeFrictionLessonsJson` that prefers `ours` on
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
 * Resolves a 3-way merge of `policy/friction.json` in place by writing the
 * semantically union-merged JSON to `currentPath`. Returns `false` on a true
 * same-id conflict so the merge driver can exit non-zero.
 */
export const resolveFrictionMerge = (options: {
  readonly basePath: string;
  readonly currentPath: string;
  readonly otherPath: string;
}): boolean => {
  const merged = mergeFrictionLessonsJson(
    readFileSync(options.basePath, "utf8"),
    readFileSync(options.currentPath, "utf8"),
    readFileSync(options.otherPath, "utf8")
  );
  if (merged === undefined) {
    return false;
  }
  writeFileSync(options.currentPath, merged, "utf8");
  return true;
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
