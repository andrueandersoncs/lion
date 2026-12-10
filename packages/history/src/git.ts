/**
 * What git knows that the record needs: the commits HEAD reaches, with their parents, times, and messages; the tags; and the commit that added each file of the record. Files git does not have yet were added in the working tree, which counts as one more commit whose parent is HEAD.
 */

import { execFileSync } from "node:child_process";

export interface Commit {
  /** The day, as git writes the committer date: `2026-11-13`. */
  readonly date: string;
  readonly hash: string;
  readonly message: string;
  readonly parents: readonly string[];
  /** Seconds since 1970, the committer date. */
  readonly time: number;
}

export interface Tag {
  /** The commit the tag points to, through an annotated tag object. */
  readonly commit: string;
  readonly name: string;
}

export interface History {
  /** The commit that added each file under the record's folder. */
  readonly added: ReadonlyMap<string, string>;
  /** Every commit HEAD reaches, newest first, and then the working tree. */
  readonly commits: readonly Commit[];
  readonly tags: readonly Tag[];
}

export const WORKING_TREE = "working tree";

const UNIT = "\u001f";

const LEADING_NEWLINE = /^\n/;

const TRAILING_NEWLINES = /\n+$/;

const ALL_ADDED = /^A+$/;

const ALL_DELETED = /^D+$/;

const RECORD = "\u001e";

const REPOSITORY_VARIABLES = new Set([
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

export const ownEnvironment = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter((__p0) => {
      const variable = __p0[0];
      return !REPOSITORY_VARIABLES.has(variable);
    })
  );

const git = (repository: string, ...args: string[]): string => {
  try {
    return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
      cwd: repository,
      encoding: "utf8",
      env: ownEnvironment(),
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (_err) {
    return "";
  }
};

const parseCommits = (text: string): Commit[] =>
  text
    .split(RECORD)
    .map((entry) => entry.replace(LEADING_NEWLINE, ""))
    .filter((entry) => entry !== "")
    .map((entry) => {
      const __d0 = entry.split(UNIT);
      const hash = __d0[0] ?? "";
      const parents = __d0[1] ?? "";
      const time = __d0[2] ?? "0";
      const date = __d0[3] ?? "";
      const message = __d0[4] ?? "";
      return {
        date,
        hash,
        message: message.replace(TRAILING_NEWLINES, ""),
        parents: parents === "" ? [] : parents.split(" "),
        time: Number(time),
      };
    });

const parseTags = (text: string): Tag[] =>
  text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const __d1 = line.split(UNIT);
      const name = __d1[0] ?? "";
      const object = __d1[1] ?? "";
      const peeled = __d1[2] ?? "";
      return { commit: peeled === "" ? object : peeled, name };
    });

const follow = (
  added: Map<string, string>,
  commit: string,
  lines: readonly string[]
) => {
  for (const line of lines) {
    const __d2 = line.split("\t");
    const status = __d2[0] ?? "";
    const first = __d2[1] ?? "";
    const second = __d2[2] ?? "";
    if (ALL_ADDED.test(status)) {
      added.set(first, commit);
    } else if (status.startsWith("R") && second !== "") {
      added.set(second, added.get(first) ?? commit);
      added.delete(first);
    } else if (ALL_DELETED.test(status)) {
      added.delete(first);
    }
  }
};

const mergeHeadHash = (repository: string): string | undefined => {
  const hash = git(
    repository,
    "rev-parse",
    "--verify",
    "-q",
    "MERGE_HEAD"
  ).trim();
  return hash === "" ? undefined : hash;
};

export const workingTreeParents = (
  head: string | undefined,
  mergeHead: string | undefined
): readonly string[] => {
  if (head === undefined) {
    return mergeHead === undefined ? [] : [mergeHead];
  }
  if (mergeHead === undefined || mergeHead === head) {
    return [head];
  }
  return [head, mergeHead];
};

const addedCommits = (
  repository: string,
  folder: string,
  mergeHead?: string
) => {
  const added = new Map<string, string>();
  const refs = mergeHead === undefined ? ["HEAD"] : ["HEAD", mergeHead];
  const log = git(
    repository,
    "log",
    "--reverse",
    "-M100%",
    "--cc",
    "--name-status",
    `--format=${RECORD}%H`,
    ...refs,
    "--",
    `${folder}/`
  );
  for (const block of log.split(RECORD).filter((part) => part !== "")) {
    const __d3 = block.split("\n");
    const commit = __d3[0] ?? "";
    const lines = __d3.slice(1);
    follow(added, commit, lines);
  }
  const staged = git(
    repository,
    "diff",
    "--cached",
    "-M100%",
    "--name-status",
    "HEAD",
    "--",
    `${folder}/`
  );
  for (const line of staged.split("\n")) {
    const __d4 = line.split("\t");
    const status = __d4[0] ?? "";
    const first = __d4[1] ?? "";
    const second = __d4[2] ?? "";
    if (status.startsWith("R") && added.has(first)) {
      added.set(second, added.get(first) ?? WORKING_TREE);
    }
  }
  return added;
};

export const localDay = (now: Date): string =>
  [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, "0"))
    .join("-");

export const readHistory = (
  repository: string,
  folder: string,
  now: Date = new Date()
): History => {
  const mergeHead = mergeHeadHash(repository);
  const refs = mergeHead === undefined ? ["HEAD"] : ["HEAD", mergeHead];
  const commits = parseCommits(
    git(
      repository,
      "log",
      `--format=${RECORD}%H${UNIT}%P${UNIT}%ct${UNIT}%cs${UNIT}%B`,
      ...refs
    )
  );
  const head = git(repository, "rev-parse", "--verify", "-q", "HEAD").trim();
  const resolvedHead = head === "" ? commits[0]?.hash : head;
  const workingTree = {
    date: localDay(now),
    hash: WORKING_TREE,
    message: "",
    parents: workingTreeParents(resolvedHead, mergeHead),
    time: Math.floor(now.getTime() / 1000),
  };
  return {
    added: addedCommits(repository, folder, mergeHead),
    commits: [...commits, workingTree],
    tags: parseTags(
      git(
        repository,
        "for-each-ref",
        "refs/tags",
        `--format=%(refname:short)${UNIT}%(objectname)${UNIT}%(*objectname)`
      )
    ),
  };
};

export const publishedOf = (commit: Commit) => {
  const at = new Date(commit.time * 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  return Number(
    `${at.getUTCFullYear()}${two(at.getUTCMonth() + 1)}${two(at.getUTCDate())}${two(at.getUTCHours())}${two(at.getUTCMinutes())}${two(at.getUTCSeconds())}`
  );
};
