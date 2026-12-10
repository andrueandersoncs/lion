/**
 * The repository as it was at a commit, for the questions `bun run history ask` puts to the past. `["repo/at", rev, program]` evaluates a quoted Lion program as a probe is evaluated (a fresh logic database, the `repo/*` functions), with every `repo/*` reading the files of commit `rev` instead of the working tree: the commit is checked out into a folder of its own through a private index, so what the program sees is what a checkout of that commit holds. `["repo/since", program]` and `["repo/since", program, rev]` say since when a program has given what it gives at `rev` (HEAD when absent), walking back along first parents: `{"value", "since", "until", "evaluations"}`, and `"broke"` with `"broke_value"` for the newest earlier commit where it gave something else. A program is evaluated again only where something it read changed: each evaluation records the paths its `repo/*` calls read, and commits whose git objects for those paths are all the same give the same value, since evaluation is in memory and reads nothing else. Commands do not run at a commit: `repo/run` there is an error.
 */

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { logicError } from "@lionlang/core/errors/evaluation";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { overEffect } from "@lionlang/core/modules/lib/shared";
import { Cause, Effect, Exit, Schema } from "effect";
import { ownEnvironment } from "./git.ts";
import { probeEnvironment } from "./probes.ts";
import { globBaseDir, REPO_FILE_OPS, resolveLocalTsClosure } from "./repo.ts";

export interface Evaluated {
  readonly exit: Exit.Exit<unknown, unknown>;
  readonly reads: readonly string[];
}

export interface Held {
  readonly broke?: string;
  readonly broke_value?: unknown;
  readonly evaluations: number;
  readonly since: string;
  readonly until: string;
  readonly value: unknown;
}

const MISSING = " missing";

const gitAt = (
  repository: string,
  args: readonly string[],
  input?: string,
  index?: string
): string =>
  execFileSync("git", ["-c", "core.quotePath=false", ...args], {
    cwd: repository,
    encoding: "utf8",
    env:
      index === undefined
        ? ownEnvironment()
        : { ...ownEnvironment(), GIT_INDEX_FILE: index },
    input,
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });

export const resolveCommit = (
  repository: string,
  rev: string
): string | undefined => {
  if (rev.length === 0 || rev.startsWith("-")) {
    return undefined;
  }
  try {
    return gitAt(repository, [
      "rev-parse",
      "--verify",
      "--quiet",
      `${rev}^{commit}`,
    ]).trim();
  } catch (_err) {
    return undefined;
  }
};

export const firstParentChain = (
  repository: string,
  commit: string
): string[] =>
  gitAt(repository, ["rev-list", "--first-parent", commit])
    .split("\n")
    .filter((line) => line !== "");

export const materializeCommit = (
  repository: string,
  commit: string
): string => {
  const base = mkdtempSync(join(tmpdir(), "lion-at-"));
  const tree = join(base, "tree");
  const index = join(base, "index");
  mkdirSync(tree);
  gitAt(repository, ["read-tree", commit], undefined, index);
  gitAt(
    repository,
    ["checkout-index", "--all", "--force", `--prefix=${tree}/`],
    undefined,
    index
  );
  return tree;
};

const removeMaterialized = (tree: string): void => {
  rmSync(dirname(tree), { force: true, recursive: true });
};

const repoPath = (tree: string, path: string): string | undefined => {
  const from = relative(tree, resolve(tree, path));
  return from.startsWith("..") || isAbsolute(from)
    ? undefined
    : from.replaceAll("\\", "/");
};

const realRepoPath = (tree: string, path: string): string | undefined => {
  const full = resolve(tree, path);
  if (!existsSync(full)) {
    return undefined;
  }
  return repoPath(realpathSync.native(tree), realpathSync.native(full));
};

const readsOf = (tree: string, op: string, path: string): string[] => {
  const named = op === "repo/files" ? globBaseDir(path) : path;
  const paths = [repoPath(tree, named), realRepoPath(tree, named)];
  if (op === "repo/exports" || op === "repo/read-closure") {
    const near = existsSync(resolve(tree, path))
      ? resolveLocalTsClosure(tree, path)
      : [];
    for (const file of [path, ...near]) {
      paths.push(repoPath(tree, dirname(file)));
    }
  }
  return paths.filter((p): p is string => p !== undefined);
};

export const trackedEnvironment = (
  tree: string,
  reads: Set<string>
): Record<string, unknown> => {
  const environment: Record<string, unknown> = { ...probeEnvironment(tree) };
  for (const op of REPO_FILE_OPS) {
    const inner = environment[op] as (
      path: string
    ) => Effect.Effect<unknown, unknown>;
    environment[op] = overEffect([Schema.String], (path) => {
      for (const p of readsOf(tree, op, path)) {
        reads.add(p);
      }
      return inner(path);
    });
  }
  environment["repo/run"] = overEffect([Schema.String], (name) =>
    logicError(`repo/run: the command "${name}" does not run at a commit.`)
  );
  return environment;
};

export const evaluateAt = (
  repository: string,
  commit: string,
  program: unknown
): Effect.Effect<Evaluated> =>
  Effect.acquireUseRelease(
    Effect.sync(() => materializeCommit(repository, commit)),
    (tree) =>
      Effect.suspend(() => {
        const reads = new Set<string>();
        const environment = trackedEnvironment(tree, reads);
        return Effect.map(
          Effect.exit(
            Effect.suspend(() =>
              run(program as never, environment as never, {
                database: new LogicDatabase(),
              })
            )
          ),
          (exit) => ({ exit, reads: [...reads].sort() })
        );
      }),
    (tree) => Effect.sync(() => removeMaterialized(tree))
  );

const messageOf = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause);
  return (
    (error instanceof Error ? error.message : String(error)).split(
      "\n",
      1
    )[0] ?? ""
  );
};

export const givenValue = (exit: Exit.Exit<unknown, unknown>): unknown =>
  Exit.isSuccess(exit) ? exit.value : { error: messageOf(exit.cause) };

export const signatures = (
  repository: string,
  commits: readonly string[],
  reads: readonly string[]
): string[] => {
  if (reads.length === 0) {
    return commits.map(() => "");
  }
  const input = commits
    .flatMap((c) => reads.map((p) => `${c}:${p}\n`))
    .join("");
  const lines = gitAt(
    repository,
    ["cat-file", "--batch-check=%(objectname)"],
    input
  ).split("\n");
  return commits.map((_, i) =>
    reads
      .map((_p, j) => {
        const line = lines[i * reads.length + j] ?? "";
        return line.endsWith(MISSING) ? "missing" : line;
      })
      .join(" ")
  );
};

export const heldSince = (
  repository: string,
  program: unknown,
  commit: string
): Effect.Effect<Held> =>
  Effect.gen(function* () {
    const chain = firstParentChain(repository, commit);
    const first = yield* evaluateAt(repository, commit, program);
    const value = givenValue(first.exit);
    const key = JSON.stringify(value);
    let at = 0;
    let reads = first.reads;
    let evaluations = 1;
    while (true) {
      const rest = chain.slice(at);
      const sigs = signatures(repository, rest, reads);
      const next = sigs.findIndex((sig) => sig !== sigs[0]);
      if (next < 0) {
        return {
          evaluations,
          since: chain.at(-1) ?? commit,
          until: commit,
          value,
        };
      }
      const changed = chain[at + next] as string;
      const there = yield* evaluateAt(repository, changed, program);
      evaluations += 1;
      const thereValue = givenValue(there.exit);
      if (JSON.stringify(thereValue) !== key) {
        return {
          broke: changed,
          broke_value: thereValue,
          evaluations,
          since: chain[at + next - 1] as string,
          until: commit,
          value,
        };
      }
      at += next;
      reads = there.reads;
    }
  });

export const timeTravelFunctions = (repository: string) => {
  const commitOf = (name: string, rev: string) => {
    const commit = resolveCommit(repository, rev);
    return commit === undefined
      ? logicError(`${name}: "${rev}" names no commit.`)
      : Effect.succeed(commit);
  };
  return {
    "repo/at": overEffect([Schema.String, Schema.Unknown], (rev, program) =>
      Effect.flatMap(commitOf("repo/at", rev), (commit) =>
        Effect.flatMap(evaluateAt(repository, commit, program), (evaluated) =>
          Exit.isSuccess(evaluated.exit)
            ? Effect.succeed(evaluated.exit.value)
            : logicError(
                `repo/at ${commit.slice(0, 12)}: ${messageOf(evaluated.exit.cause)}`
              )
        )
      )
    ),
    "repo/since": overEffect(
      [Schema.Unknown, Schema.String],
      (program, rev) =>
        Effect.flatMap(commitOf("repo/since", rev ?? "HEAD"), (commit) =>
          heldSince(repository, program, commit)
        ),
      1
    ),
  };
};

export const askEnvironment = (
  repository: string
): Record<string, unknown> => ({
  ...probeEnvironment(repository),
  ...timeTravelFunctions(repository),
});
