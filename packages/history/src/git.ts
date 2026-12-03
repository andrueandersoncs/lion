/**
 * What git knows that the record needs: the commits HEAD reaches, with their
 * parents, times, and messages; the tags; and the commit that added each file
 * of the record. Files git does not have yet were added in the working tree,
 * which counts as one more commit whose parent is HEAD.
 */
import { execFileSync } from "node:child_process";

/** The commit that stands for the working tree: what is not committed yet. */
export const WORKING_TREE = "working tree";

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

const UNIT = "\u001f";
const LEADING_NEWLINE = /^\n/;
const TRAILING_NEWLINES = /\n+$/;
const RECORD = "\u001e";

/**
 * The variables that name a repository, as `git rev-parse --local-env-vars`
 * lists them. A git hook sets some of them for the repository it runs in.
 */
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

/**
 * The environment without the variables that name a repository, so that git
 * run in a folder reads and writes the repository of that folder, also
 * inside a git hook, which names its own.
 */
export const ownEnvironment = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([variable]) => !REPOSITORY_VARIABLES.has(variable)
    )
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
  } catch {
    // No HEAD yet, or not a repository: git knows nothing.
    return "";
  }
};

const parseCommits = (text: string): Commit[] =>
  text
    .split(RECORD)
    .map((entry) => entry.replace(LEADING_NEWLINE, ""))
    .filter((entry) => entry !== "")
    .map((entry) => {
      const [hash = "", parents = "", time = "0", date = "", message = ""] =
        entry.split(UNIT);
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
      const [name = "", object = "", peeled = ""] = line.split(UNIT);
      return { commit: peeled === "" ? object : peeled, name };
    });

/** Follows `--name-status` lines through additions, renames, and deletions. */
const follow = (
  added: Map<string, string>,
  commit: string,
  lines: readonly string[]
) => {
  for (const line of lines) {
    const [status = "", first = "", second = ""] = line.split("\t");
    if (status.startsWith("A")) {
      added.set(first, commit);
    } else if (status.startsWith("R")) {
      added.set(second, added.get(first) ?? commit);
      added.delete(first);
    } else if (status.startsWith("D")) {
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

/** Parents of the synthetic working-tree commit, including `MERGE_HEAD` during a merge. */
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
    "--name-status",
    `--format=${RECORD}%H`,
    ...refs,
    "--",
    `${folder}/`
  );
  for (const block of log.split(RECORD).filter((part) => part !== "")) {
    const [commit = "", ...lines] = block.split("\n");
    follow(added, commit, lines);
  }
  // A file renamed in the index keeps the commit that added it.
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
    const [status = "", first = "", second = ""] = line.split("\t");
    if (status.startsWith("R") && added.has(first)) {
      added.set(second, added.get(first) ?? WORKING_TREE);
    }
  }
  return added;
};

/** Formats a `Date` as its local calendar day (`YYYY-MM-DD`), matching git `%cs`. */
export const localDay = (now: Date): string =>
  [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, "0"))
    .join("-");

/**
 * Reads the history of `repository`. `folder` is the record's folder, whose
 * files are traced to the commit that added them. `now` dates the working
 * tree. During an in-progress git merge (`MERGE_HEAD` present), commits from
 * both `HEAD` and `MERGE_HEAD` are included so the record stays complete
 * before the merge commit is written.
 */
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
  const workingTree: Commit = {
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

/** The commit's time as the integer the research sources date by: YYYYMMDDHHMMSS, in UTC. */
export const publishedOf = (commit: Commit) => {
  const at = new Date(commit.time * 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  return Number(
    `${at.getUTCFullYear()}${two(at.getUTCMonth() + 1)}${two(at.getUTCDate())}${two(at.getUTCHours())}${two(at.getUTCMinutes())}${two(at.getUTCSeconds())}`
  );
};
