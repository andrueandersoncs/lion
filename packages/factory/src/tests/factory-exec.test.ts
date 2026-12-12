import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { observeTaskRevision } from "../factory-exec.ts";
import { buildInitialFactoryTask } from "../factory-metrics.ts";
import { buildSanitizedGitEnv } from "../harness.ts";

it.prop(
  "only the exact archived landing or a clean matching checkout supplies revision evidence",
  { value: Schema.Int },
  ({ value }) => {
    const cwd = mkdtempSync(join(tmpdir(), "lion-fresh-"));
    const git = (...args: string[]) =>
      execFileSync("git", args, {
        cwd,
        env: buildSanitizedGitEnv(),
        encoding: "utf8",
      }).trim();
    try {
      const task = buildInitialFactoryTask({
        id: "audit",
        input: { title: "Check", goal: "Check the recorded tree" },
        worktreePath: cwd,
        baseSha: "base",
        branch: null,
      });
      const stale = (t: typeof task) =>
        expect(observeTaskRevision(t).gitStatus).not.toBe("");
      stale({ ...task, worktreePath: null });
      stale({ ...task, worktreePath: join(cwd, "removed") });
      stale(task);
      git("init", "-q", "-b", "main");
      git(
        "-c",
        "user.name=Factory",
        "-c",
        "user.email=local@example.invalid",
        "commit",
        "-qm",
        "seed",
        "--allow-empty"
      );
      task.headSha = git("rev-parse", "HEAD");
      expect(observeTaskRevision(task)).toBe(task);
      stale({ ...task, headSha: "moved" });
      writeFileSync(join(cwd, "extra"), String(value));
      stale(task);
      stale({ ...task, mergedSha: task.headSha });
      stale({ ...task, mergedAt: "then", mergedSha: "moved" });
      const archived = { ...task, mergedAt: "then", mergedSha: task.headSha };
      expect(observeTaskRevision(archived)).toBe(archived);
      expect(task.gitStatus).toBe("");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  },
  { arbitrary: { runs: 2 } }
);
