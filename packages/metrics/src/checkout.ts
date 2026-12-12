/**
 * Ephemeral git worktree checkout helpers for cross-commit benchmarks and comparisons.
 */

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { Effect } from "effect";
import { cleanGitEnv } from "./git-env.ts";
import { REPOSITORY } from "./sources.ts";

const git = (...args: string[]): Buffer =>
  execFileSync("git", args, {
    cwd: REPOSITORY,
    env: cleanGitEnv(),
    stdio: "pipe",
  });

export const removeCheckout = (directory: string): void => {
  try {
    git("worktree", "remove", "--force", directory);
  } catch {
    // Fall back to direct directory removal if worktree metadata is already detached.
  }
  rmSync(directory, { force: true, recursive: true });
  try {
    git("worktree", "prune");
  } catch {
    // Best-effort prune.
  }
};

export const withCheckout = <A, E, R>(
  commit: string,
  use: (directory: string) => Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> => {
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      // Concurrent comparisons can target the same commit. Each acquisition
      // must own its directory until its own finalizer runs.
      const directory = join(
        REPOSITORY,
        "out/metrics",
        `comparison-${randomUUID()}`
      );
      git("worktree", "add", "--detach", directory, commit);
      return directory;
    }),
    use,
    (directory) => Effect.sync(() => removeCheckout(directory))
  );
};

const listed = (...args: string[]): string[] =>
  git(...args, "-z")
    .toString()
    .split("\u0000")
    .filter((path) => path !== "");

export const copyWorkingTree = (
  name: string,
  build: readonly string[] = []
): string => {
  const directory = join(REPOSITORY, "out/metrics", name);
  if (existsSync(directory)) {
    removeCheckout(directory);
  }
  git("worktree", "add", "--detach", directory, "HEAD");
  const changed = [
    ...listed("diff", "--name-only", "HEAD"),
    ...listed("ls-files", "--others", "--exclude-standard"),
  ];
  for (const path of changed) {
    const from = join(REPOSITORY, path);
    const to = join(directory, path);
    if (existsSync(from)) {
      mkdirSync(dirname(to), { recursive: true });
      cpSync(from, to);
    } else {
      rmSync(to, { force: true });
    }
  }
  const run = (command: string, args: readonly string[]) =>
    execFileSync(command, args, { cwd: directory, stdio: "pipe" });
  try {
    run("bun", ["install", "--frozen-lockfile", "--ignore-scripts"]);
    for (const each of build) {
      run("bunx", ["turbo", "build", `--filter=${each}`]);
    }
    return directory;
  } catch (error) {
    removeCheckout(directory);
    throw error;
  }
};
